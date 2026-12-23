/**
 * ماژول resolve سفارشی Node: نگاشت `server-only` به یک ماژول خالی.
 *
 * فقط در محیط تست فعال است (از طریق register-server-only-stub.mjs).
 * هدف: اجازهٔ رندر کردن کامپوننت‌های کلاینت در تست tsx، وقتی یکی از
 * ماژول‌های گراف import به `server-only` میرسد.
 */
const EMPTY_MODULE = 'data:text/javascript,';

export function resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') {
    return {
      url: `${EMPTY_MODULE}export default {};`,
      shortCircuit: true,
      format: 'module',
    };
  }
  return nextResolve(specifier, context);
}
