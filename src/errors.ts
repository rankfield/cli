export class RankfieldError extends Error {
  constructor(
    message: string,
    readonly exit: number = 1,
  ) {
    super(message);
  }
}
export function usage(message: string): never {
  throw new RankfieldError(message, 2);
}
export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function clean(value: string) {
  return value
    .replace(/ls_[A-Za-z0-9_-]{43}/g, (key) => key.slice(0, 7) + '...' + key.slice(-4))
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}
export function exitFor(status: number, reason = '') {
  if (status === 401) return 3;
  if (
    status === 402 ||
    (status === 429 &&
      /daily|quota|keyless_hour_limit|keyless[_ -]?(limit|exhausted)|free credits|credits.exhausted/i.test(
        reason,
      ))
  )
    return 4;
  if ([429, 503].includes(status)) return 5;
  if ([403, 415, 422].includes(status)) return 6;
  return status >= 400 && status < 500 ? 2 : 1;
}
export function httpError(status: number, body: string, headers: Headers) {
  let data: Record<string, unknown> = {};
  try {
    data = record(JSON.parse(body));
  } catch {
    /* plaintext gateway response */
  }
  const err = record(data.error);
  const id = headers.get('x-request-id');
  const delay = headers.get('retry-after');
  const remaining = headers.get('x-rankfield-credits-remaining');
  const code = String(err.code ?? data.code ?? '');
  const exit = exitFor(status, code + ' ' + body);
  const lines = [`HTTP ${status} ${code} ${body}`];
  if (id) lines.push('Request ID ' + id);
  if (delay) lines.push('Retry after ' + delay + (/^\d+$/.test(delay) ? ' seconds' : ''));
  if (exit === 3)
    lines.push('Run rankfield auth login or export RANKFIELD_API_KEY. https://dashboard.rankfield.dev');
  if (exit === 4) {
    if (remaining !== null) lines.push(remaining + ' credits remaining');
    if (!body.includes('https://'))
      lines.push(
        status === 429 ? 'https://dashboard.rankfield.dev/signup' : 'https://dashboard.rankfield.dev/billing',
      );
  }
  return new RankfieldError(lines.join('\n'), exit);
}
