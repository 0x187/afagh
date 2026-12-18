import { strict as assert } from 'node:assert';
import { actionFail, actionOk, AppError, Errors, presentError } from '../src/lib/error-engine';

let pass = 0;
const ok = (name: string, fn: () => void) => { fn(); pass++; console.log(`  ✓ ${name}`); };

console.log('\n- error-engine -');

ok('AppError typed', () => {
  const e = Errors.forbidden('دسترسی ندارید.');
  assert.equal(e.code, 'FORBIDDEN');
  assert.equal(e.message, 'دسترسی ندارید.');
  assert.ok(e.nextStep.length > 5);
});

ok('technical error normalized', () => {
  const p = presentError(new Error('duplicate key violates unique constraint'));
  assert.equal(p.code, 'INTERNAL');
  assert.equal(p.message, 'در انجام این عملیات مشکلی پیش آمد.');
});

ok('safe persian preserved', () => {
  const p = presentError(new Error('مهلت حذف و اضافه بسته است.'));
  assert.equal(p.message, 'مهلت حذف و اضافه بسته است.');
});

ok('actionFail shape', () => {
  const r = actionFail(new Error('ETIMEDOUT'));
  assert.equal(r.ok, false);
  assert.equal(r.errorCode, 'TIMEOUT');
  assert.ok(r.nextStep);
});

ok('actionOk shape', () => {
  const r = actionOk({ id: 1 });
  assert.deepEqual(r, { ok: true, id: 1 });
});

console.log(`\n${pass} checks passed.`);
