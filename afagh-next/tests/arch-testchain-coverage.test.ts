/**
 * Architecture guard — test chain coverage.
 *
 * Ensures no test file on disk can silently fall out of `npm test`:
 *  1. `scripts/run-tests.mjs --list` discovers every `tests/**\/*.test.{ts,tsx}` on disk
 *     (independently cross-checked against a recursive walk here).
 *  2. `package.json` `scripts.test` either delegates to `scripts/run-tests.mjs`
 *     or explicitly lists every discovered test file.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

function walkTests(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkTests(full));
    else if (e.isFile() && (e.name.endsWith('.test.ts') || e.name.endsWith('.test.tsx'))) {
      out.push(relative(root, full).split('\\').join('/'));
    }
  }
  return out.sort();
}

let pass = 0, fail = 0;
const ok = (cond: boolean, name: string, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const onDisk = walkTests(join(root, 'tests'));
console.log(`— test chain coverage (${onDisk.length} files on disk) —`);
ok(onDisk.length > 0, 'at least one test file exists on disk', `count=${onDisk.length}`);

const listed = spawnSync(process.execPath, ['scripts/run-tests.mjs', '--list'], {
  cwd: root,
  encoding: 'utf8',
  shell: false,
});
ok(listed.status === 0, 'runner --list exits 0', listed.stderr || `exit=${listed.status}`);

let runnerFiles: string[] = [];
let runnerTotal = 0;
try {
  const parsed = JSON.parse(listed.stdout);
  runnerFiles = [...parsed.files].sort();
  runnerTotal = parsed.totalDiscovered;
} catch (e: any) {
  ok(false, 'runner --list outputs valid JSON', e?.message ?? String(e));
}

ok(
  runnerTotal === onDisk.length && JSON.stringify(runnerFiles) === JSON.stringify(onDisk),
  'runner discovers every .test.ts and .test.tsx file on disk',
  `runnerTotal=${runnerTotal}, onDisk=${onDisk.length}, missing=${onDisk.filter((f) => !runnerFiles.includes(f)).join(',')}`,
);

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const testScript: string = pkg.scripts?.test ?? '';
const usesRunner = /scripts[\\/]run-tests\.mjs/.test(testScript);
const unlisted = onDisk.filter((f) => !testScript.includes(f));
ok(
  usesRunner || unlisted.length === 0,
  'package.json scripts.test invokes scripts/run-tests.mjs or explicitly lists every test file',
  `usesRunner=${usesRunner}, unlisted count=${unlisted.length}: ${unlisted.slice(0, 10).join(', ')}`,
);

console.log(`\n${fail ? '✗' : '✓'} ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
