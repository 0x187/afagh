export function maskNationalCode(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.length <= 4) return '*'.repeat(s.length);
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}

export function maskMobile(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.length <= 4) return '*'.repeat(s.length);
  return `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}

export function maskBirthCert(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s) return '';
  if (s.length <= 2) return '*'.repeat(s.length);
  return `${'*'.repeat(s.length - 2)}${s.slice(-2)}`;
}
