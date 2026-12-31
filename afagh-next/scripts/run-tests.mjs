#!/usr/bin/env node
/**
 * Cross-platform test discovery & runner for tests/**\/*.test.{ts,tsx}.
 *
 * Replaces the hand-maintained `tsx tests/... && tsx tests/...` chain in package.json
 * so newly added test files cannot silently fall out of CI.
 *
 * Usage:
 *   node scripts/run-tests.mjs [--list] [--only <substr>]... [--concurrency <n>]
 *                              [--timeout <ms>] [--legacy <path>] [--quiet]
 *
 * Env:
 *   TEST_FILE_TIMEOUT_MS  per-file timeout in ms (default 180000)
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireCjs = createRequire(import.meta.url);

// Per-file extra tsx flags that legacy package.json used and some tests still need
// (server-only stub for modules importing 'server-only' outside Next's runtime).
const BUILTIN_EXTRA_ARGS = new Map([
  ['tests/curriculum-ui-render.test.tsx', ['--import', './tests/helpers/register-server-only-stub.mjs']],
  ['tests/leave-tuition.test.ts', ['--import', './tests/helpers/register-server-only-stub.mjs']],
  ['tests/leave-withdrawal-invoice.test.ts', ['--import', './tests/helpers/register-server-only-stub.mjs']],
  ['tests/record-reversal-behavior.test.ts', ['--import', './tests/helpers/register-server-only-stub.mjs']],
  ['tests/payment-callback-idempotency.test.ts', ['--import', './tests/helpers/register-server-only-stub.mjs']],
  ['tests/charge-by-formula-idempotency.test.ts', ['--import', './tests/helpers/register-server-only-stub.mjs']],
  ['tests/leave-withdrawal-invoice-behavior.test.ts', ['--import', './tests/helpers/register-server-only-stub.mjs']],
]);

function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function discoverTestFiles(dir = path.join(ROOT, 'tests')) {
  const out = [];
  function walk(current) {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        walk(full);
      } else if (entry.isFile() && (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx'))) {
        out.push(toPosix(path.relative(ROOT, full)));
      }
    }
  }
  walk(dir);
  return out.sort();
}

/** Extract explicit test files and per-file tsx flags from a legacy `tsx ... && tsx ...` command. */
export function parseLegacyScript(script) {
  const files = new Set();
  const extraArgs = new Map();
  if (typeof script !== 'string') return { files, extraArgs };

  for (const segment of script.split('&&')) {
    const trimmed = segment.trim();
    if (!/(?:^|\s)tsx(?:\s|$)/.test(trimmed)) continue;
    const afterTsx = trimmed.slice(trimmed.search(/(?:^|\s)tsx(?:\s|$)/) + (trimmed.match(/^(?:\s*)tsx/) ? 3 : 4));
    const tokens = afterTsx.trim().split(/\s+/).filter(Boolean);
    const fileIdx = tokens.findIndex((t) => /^(?:\.\/)?tests\/.+\.test\.tsx?$/.test(t));
    if (fileIdx === -1) continue;
    const relFile = toPosix(tokens[fileIdx].replace(/^\.\//, ''));
    files.add(relFile);
    const flags = tokens.slice(0, fileIdx).filter((t) => t !== 'npx');
    if (flags.length) extraArgs.set(relFile, flags);
  }
  return { files, extraArgs };
}

function readLegacyScript(legacyPath) {
  const abs = path.resolve(ROOT, legacyPath || 'package.json');
  const raw = fs.readFileSync(abs, 'utf8');
  if (abs.endsWith('.json')) {
    return JSON.parse(raw)?.scripts?.test ?? '';
  }
  return raw;
}

function parseArgs(argv) {
  const opts = {
    list: false,
    only: [],
    concurrency: 1,
    timeoutMs: Number(process.env.TEST_FILE_TIMEOUT_MS) > 0 ? Number(process.env.TEST_FILE_TIMEOUT_MS) : 180_000,
    legacy: 'package.json',
    quiet: false,
  };
  const nextValue = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} requires a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') opts.list = true;
    else if (arg === '--quiet') opts.quiet = true;
    else if (arg === '--only') opts.only.push(nextValue(i++, arg));
    else if (arg.startsWith('--only=')) opts.only.push(arg.slice('--only='.length));
    else if (arg === '--concurrency') opts.concurrency = Number(nextValue(i++, arg));
    else if (arg.startsWith('--concurrency=')) opts.concurrency = Number(arg.slice('--concurrency='.length));
    else if (arg === '--timeout') opts.timeoutMs = Number(nextValue(i++, arg));
    else if (arg.startsWith('--timeout=')) opts.timeoutMs = Number(arg.slice('--timeout='.length));
    else if (arg === '--legacy') {
      // Optional value: --legacy or --legacy <file>
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) opts.legacy = argv[++i];
      else opts.legacy = 'package.json';
    } else if (arg.startsWith('--legacy=')) opts.legacy = arg.slice('--legacy='.length) || 'package.json';
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/run-tests.mjs [--list] [--only <substr>] [--concurrency <n>] [--timeout <ms>] [--legacy [path]] [--quiet]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1) {
    throw new Error(`--concurrency must be a positive integer, got ${opts.concurrency}`);
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) {
    throw new Error(`--timeout must be a positive number of ms, got ${opts.timeoutMs}`);
  }
  return opts;
}

function killTree(child) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    // Fall back to killing the direct child below.
  }
  try { child.kill('SIGKILL'); } catch { /* already exited */ }
}

const MAX_CAPTURE = 32 * 1024 * 1024;

function runOne(file, extraArgs, timeoutMs, tsxCli) {
  return new Promise((resolve) => {
    const started = Date.now();
    // پرچم‌های `--import` متعلق به node است؛ tsx-cli آن‌ها را به پروسهٔ فرزندش منتقل
    // نمی‌کند، پس از NODE_OPTIONS می‌فرستیم تا stub (server-only) در همهٔ لایه‌ها اعمال شود.
    const isImportPair = extraArgs[0] === '--import';
    const importFromEnv = isImportPair
      ? `--import=${pathToFileURL(path.resolve(ROOT, extraArgs[1])).href}`
      : '';
    const child = spawn(process.execPath, [tsxCli, ...(isImportPair ? [] : extraArgs), file], {
      cwd: ROOT,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, importFromEnv].filter(Boolean).join(' ') },
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { if (stdout.length < MAX_CAPTURE) stdout += d; });
    child.stderr.on('data', (d) => { if (stderr.length < MAX_CAPTURE) stderr += d; });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);

    const finish = (code, signal, spawnError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        file,
        ok: !timedOut && !spawnError && code === 0,
        code,
        signal,
        timedOut,
        error: spawnError ? String(spawnError.message || spawnError) : undefined,
        durationMs: Date.now() - started,
        stdout,
        stderr,
      });
    };

    child.on('error', (err) => finish(null, null, err));
    child.on('close', (code, signal) => finish(code, signal, null));
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tsxCli = requireCjs.resolve('tsx/cli');
  const allDiscovered = discoverTestFiles();
  const totalDiscovered = allDiscovered.length;

  const selected = opts.only.length
    ? allDiscovered.filter((f) => opts.only.some((sub) => f.includes(sub)))
    : allDiscovered;

  if (opts.list) {
    console.log(JSON.stringify({ totalDiscovered, count: selected.length, files: selected }, null, 2));
    process.exit(totalDiscovered === 0 ? 1 : 0);
  }

  let legacyInfo = { files: new Set(), extraArgs: new Map() };
  let legacyUsesRunner = false;
  try {
    const legacyScript = readLegacyScript(opts.legacy);
    legacyUsesRunner = legacyScript.includes('scripts/run-tests.mjs');
    legacyInfo = parseLegacyScript(legacyScript);
  } catch (err) {
    if (!opts.quiet) console.warn(`[run-tests] Could not read legacy script (${err.message}); continuing without legacy metadata.`);
  }

  // `unchained` = discovered files missing from a legacy explicit chain.
  // When package.json already delegates to this runner, discovery is automatic so nothing is unchained.
  const unchained = legacyUsesRunner
    ? []
    : (legacyInfo.files.size > 0 ? allDiscovered.filter((f) => !legacyInfo.files.has(f)) : []);

  const extraArgsFor = (file) => legacyInfo.extraArgs.get(file) ?? BUILTIN_EXTRA_ARGS.get(file) ?? [];

  if (totalDiscovered === 0) {
    console.error('[run-tests] No test files discovered under tests/ — failing.');
  }
  if (opts.only.length && selected.length === 0) {
    console.error(`[run-tests] --only filter (${opts.only.join(', ')}) matched 0 files — failing.`);
  }

  const started = Date.now();
  const results = new Array(selected.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= selected.length) return;
      const file = selected[idx];
      const res = await runOne(file, extraArgsFor(file), opts.timeoutMs, tsxCli);
      results[idx] = res;
      const secs = (res.durationMs / 1000).toFixed(1);
      if (res.ok) {
        if (!opts.quiet) console.log(`PASS ${file} (${secs}s)`);
      } else {
        const reason = res.timedOut
          ? `TIMEOUT after ${(opts.timeoutMs / 1000).toFixed(0)}s`
          : `exit=${res.code ?? 'null'}${res.signal ? ` signal=${res.signal}` : ''}`;
        console.error(`\nFAIL ${file} (${reason}, ${secs}s)`);
        if (res.error) console.error(`spawn error: ${res.error}`);
        if (res.stdout.trim()) console.error(`--- stdout ---\n${res.stdout}`);
        if (res.stderr.trim()) console.error(`--- stderr ---\n${res.stderr}`);
        console.error(`--- end ${file} ---\n`);
      }
    }
  }

  const workerCount = Math.min(opts.concurrency, Math.max(1, selected.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const durationMs = Date.now() - started;
  const passed = results.filter((r) => r?.ok).length;
  const failed = results.length - passed;

  const summary = {
    totalDiscovered,
    executed: results.length,
    passed,
    failed,
    unchained,
    durationMs,
    failures: results.filter((r) => r && !r.ok).map((r) => ({
      file: r.file,
      code: r.code,
      signal: r.signal,
      timedOut: r.timedOut,
      durationMs: r.durationMs,
      ...(r.error ? { error: r.error } : {}),
    })),
    files: results.filter(Boolean).map((r) => ({
      file: r.file,
      status: r.ok ? 'passed' : 'failed',
      code: r.code,
      durationMs: r.durationMs,
      timedOut: r.timedOut,
    })),
  };

  const outDir = path.join(ROOT, '.test-results');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');

  console.log(
    `\n[run-tests] ${passed}/${results.length} passed, ${failed} failed, ${totalDiscovered} discovered on disk` +
    (unchained.length ? `, ${unchained.length} unchained from legacy` : '') +
    ` — ${(durationMs / 1000).toFixed(1)}s`,
  );
  console.log(`[run-tests] Summary written to .test-results/summary.json`);

  process.exit(failed > 0 || totalDiscovered === 0 || (opts.only.length > 0 && selected.length === 0) ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(2);
  });
}
