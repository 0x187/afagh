import { createRequire } from 'module';

// Stub server-only for modules that import it outside Next runtime.
const requireCjs = createRequire(import.meta.url);
const serverOnlyId = requireCjs.resolve('server-only');
(requireCjs as any).cache[serverOnlyId] = {
  id: serverOnlyId, filename: serverOnlyId, loaded: true, exports: {}, children: [], paths: [],
};

const {
  SETTING_BY_KEY,
  encryptSettingValue,
  decryptSettingValue,
} = require('../src/lib/settings') as typeof import('../src/lib/settings');
const { isPiiCiphertext, decryptPii } = require('../src/lib/pii') as typeof import('../src/lib/pii');

let pass = 0, fail = 0;
function ok(cond: boolean, label: string) {
  if (cond) { pass++; console.log('  ? ' + label); }
  else { fail++; console.log('  ? ' + label); }
}
function throws(fn: () => unknown): boolean {
  try { fn(); return false; } catch { return true; }
}

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const before: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) before[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try { return fn(); }
  finally {
    for (const k of Object.keys(vars)) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
  }
}

const TEST_KEY = '0123456789abcdef'.repeat(4);
const secretDef = SETTING_BY_KEY['PAY_MERCHANT_KEY'];
const plainDef = SETTING_BY_KEY['UNIVERSITY_NAME'];

(async () => {
  console.log('Settings secret encryption');

  ok(!!secretDef && secretDef.type === 'secret', 'fixture: PAY_MERCHANT_KEY is a secret setting');
  ok(!!plainDef && plainDef.type !== 'secret', 'fixture: UNIVERSITY_NAME is a non-secret setting');

  withEnv({ AFAGH_PII_KEY: TEST_KEY, NODE_ENV: 'test' }, () => {
    const plain = 'my-merchant-key-123';
    const stored = encryptSettingValue(secretDef, plain);
    ok(isPiiCiphertext(stored), 'save secret: stored DB value is ciphertext envelope');
    ok(stored !== plain, 'save secret: stored value is not plaintext');
    ok(decryptPii(stored) === plain, 'save secret: ciphertext decrypts back to original value');
    ok(decryptSettingValue(secretDef, stored) === plain, 'read secret: decryptSettingValue returns plaintext');

    const stored2 = encryptSettingValue(secretDef, stored);
    ok(stored2 === stored, 'save secret: already-ciphertext value is not double-encrypted');

    ok(encryptSettingValue(secretDef, '') === '', 'empty secret stays empty (clear semantics)');
    ok(decryptSettingValue(secretDef, '') === '', 'empty secret decrypts to empty');
  });

  withEnv({ AFAGH_PII_KEY: TEST_KEY, NODE_ENV: 'test' }, () => {
    const legacy = 'legacy-plain-secret';
    ok(decryptSettingValue(secretDef, legacy) === legacy, 'legacy plaintext read works (transparent migration)');
  });

  withEnv({ AFAGH_PII_KEY: TEST_KEY, NODE_ENV: 'test' }, () => {
    const plain = 'non-secret-value';
    ok(encryptSettingValue(plainDef, plain) === plain, 'non-secret value is not encrypted on save');
    ok(decryptSettingValue(plainDef, plain) === plain, 'non-secret value is not decrypted on read');
  });

  withEnv({ AFAGH_PII_KEY: TEST_KEY, NODE_ENV: 'production' }, () => {
    const cipher = encryptSettingValue(secretDef, 'real-secret');
    // Tamper ciphertext payload
    const parts = cipher.split(':');
    const data = parts[3];
    const flipped = (data.slice(-1) === '0' ? '1' : '0');
    const tampered = [...parts.slice(0, 3), data.slice(0, -1) + flipped].join(':');

    const result = decryptSettingValue(secretDef, tampered);
    ok(result === undefined, 'tampered ciphertext in prod does not leak into caller (treated as missing)');
    ok(result !== tampered, 'tampered ciphertext is never returned');
    ok(typeof result !== 'string' || !result.includes('v1:'), 'ciphertext envelope is never returned');

    // Also confirm decryptPii itself throws (the primitive is fail-closed)
    ok(throws(() => decryptPii(tampered)), 'decryptPii primitive still throws on tampered ciphertext');
  });

  withEnv({ AFAGH_PII_KEY: undefined, NODE_ENV: 'production' }, () => {
    // A ciphertext cannot be decrypted without key in prod; must not leak ciphertext.
    const cipher = withEnv({ AFAGH_PII_KEY: TEST_KEY, NODE_ENV: 'test' }, () => encryptSettingValue(secretDef, 'real-secret'));
    const result = decryptSettingValue(secretDef, cipher);
    ok(result === undefined, 'ciphertext with missing key in prod is treated as missing (no leak)');
  });

  console.log(`\nResult: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
