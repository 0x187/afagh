/**
 * Data-layer architecture guard: drizzle.config.ts schema glob coverage and
 * schema.ts header comment agreement with measured pgTable definitions.
 * Offline, read-only (never runs drizzle-kit generate).
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NEXT = path.join(HERE, '..');

let pass = 0;
const fail: string[] = [];
const t = (name: string, fn: () => void): void => {
  try {
    fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e: any) {
    fail.push(name + ': ' + (e?.message ?? e));
    console.log('  ✗ ' + name + '\n      ' + (e?.message ?? e));
  }
};

const configSrc = readFileSync(path.join(NEXT, 'drizzle.config.ts'), 'utf8');
const schemaArrayMatch = configSrc.match(/\bschema\s*:\s*\[([^\]]*)\]/);
const cfgSchema: string[] = schemaArrayMatch
  ? [...schemaArrayMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1])
  : [];

console.log('\n══ drizzle.config.ts schema patterns ══');
t('schema array includes ./src/db/schema.ts and ./src/db/schema-*.ts', () => {
  assert.ok(schemaArrayMatch, 'cfg.schema array not found');
  assert.ok(cfgSchema.includes('./src/db/schema.ts'));
  assert.ok(cfgSchema.includes('./src/db/schema-*.ts'));
});

const dbDir = path.join(NEXT, 'src/db');
const fragments = readdirSync(dbDir).filter(f => /^schema-[^.]+\.ts$/.test(f)).sort();
const patternEntries = cfgSchema;

t('all schema-* fragments resolve to real files under src/db', () => {
  assert.equal(fragments.length, 8, `expected 8 schema-*.ts fragments, found ${fragments.length}`);
  for (const f of fragments) {
    assert.ok(existsSync(path.join(dbDir, f)), `${f} missing on disk`);
    const rel = `./src/db/${f}`;
    assert.ok(
      patternEntries.some(p => p === rel || (p.startsWith('./src/db/') && p.includes('*') && new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$').test(rel))),
      `${rel} not covered by drizzle.config.ts schema patterns`,
    );
  }
});

const pgTableCount = (src: string) => (src.match(/\bpgTable\s*\(/g) || []).length;
const schemaSrc = readFileSync(path.join(dbDir, 'schema.ts'), 'utf8');
const schemaCount = pgTableCount(schemaSrc);
const fragmentCounts = Object.fromEntries(
  fragments.map(f => [f, pgTableCount(readFileSync(path.join(dbDir, f), 'utf8'))]),
);
const fragmentTotal = Object.values(fragmentCounts).reduce((a, b) => a + b, 0);
const total = schemaCount + fragmentTotal;

console.log('\n══ Measured pgTable definitions ══');
t('measured counts: schema.ts = 260, fragments = 25, total = 285', () => {
  assert.equal(schemaCount, 260, `schema.ts has ${schemaCount} pgTable( definitions`);
  assert.equal(fragmentTotal, 25, `fragments have ${fragmentTotal} pgTable( definitions: ${JSON.stringify(fragmentCounts)}`);
  assert.equal(total, 285);
});

t('schema.ts header comment agrees with measured counts', () => {
  const header = schemaSrc.slice(0, schemaSrc.indexOf('import {'));
  assert.match(header, new RegExp(`schema\\.ts\\):\\s*${schemaCount}\\s*جدول`));
  assert.match(header, /8 قطعهٔ schema-\*\.ts/);
  assert.match(header, new RegExp(`${total}\\s*جدول`));
  assert.match(configSrc, new RegExp(`schema\\.ts \\(${schemaCount} tables\\) \\+ 8 schema-\\*\\.ts fragments \\(${fragmentTotal} tables\\) = ${total} pgTable tables`));
});

t('no stale «73» table-count phrase remains', () => {
  const stale = /\b73\s*(?:جدول|tables?)\b|(?:جداول|tables?)[^.\n]{0,40}\b73\b/i;
  assert.doesNotMatch(schemaSrc, stale);
  assert.doesNotMatch(configSrc, stale);
  const docsDir = path.join(NEXT, 'docs');
  if (existsSync(docsDir)) {
    for (const f of readdirSync(docsDir).filter(f => f.endsWith('.md'))) {
      assert.doesNotMatch(readFileSync(path.join(docsDir, f), 'utf8'), stale, `stale 73 phrase in docs/${f}`);
    }
  }
});

console.log(`\n${pass} passed, ${fail.length} failed`);
if (fail.length) {
  console.error(fail.join('\n'));
  process.exit(1);
}
process.exit(0);
