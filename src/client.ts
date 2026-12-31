import { setTimeout as sleep } from 'node:timers/promises';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import type { Context } from './config.js';
import { clean, httpError, RankfieldError, usage, record } from './errors.js';
import { atomic, redactStream } from './io.js';

export interface RequestSpec {
  path: string;
  method?: string;
  query?: URLSearchParams;
  headers?: Headers;
  body?: string;
  seconds?: number;
  include?: boolean;
  download?: boolean;
}
export interface Reply {
  status: number;
  headers: Headers;
  raw: string;
  data: unknown;
  streamed?: boolean;
}
export function retryMs(value: string | null) {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, time - Date.now()) : undefined;
}
export function urlFor(base: string, path: string, query?: URLSearchParams) {
  if (!/^\/(?!\/)|^https?:\/\//i.test(path)) usage('Expected an API path beginning with /');
  let url: URL;
  try {
    url = new URL(path.startsWith('/') ? base + path : path);
  } catch {
    usage('Invalid API path');
  }
  if (url.origin !== new URL(base).origin || url.username || url.password || url.hash || path.includes('\\'))
    usage('Refusing an unsafe or cross-origin API path');
  query?.forEach((v, k) => url.searchParams.append(k, v));
  for (const k of url.searchParams.keys()) {
    if (/^(api[-_]?key|key|access_token|token|authorization)$/i.test(k))
      usage('Use RANKFIELD_API_KEY instead of query credentials');
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.href);
  } catch {
    usage('Invalid URL encoding');
  }
  if (/ls_[\w-]{43}/.test(decoded)) usage('Refusing an API key in a URL');
  return url;
}
export class Client {
  constructor(readonly ctx: Context) {}
  private notices = new Set<string>();
  log(message: string, once = false) {
    if (this.ctx.quiet || (once && this.notices.has(message))) return;
    if (once) this.notices.add(message);
    process.stderr.write(clean(message) + '\n');
  }
  private trace(res: Response, request: string, start: number, include?: boolean) {
    const h = res.headers;
    if (include) h.forEach((v, k) => this.log(k + ': ' + v));
    const notice = h.get('x-rankfield-notice');
    if (notice) this.log(notice, true);
    const left = h.get('x-rankfield-credits-remaining');
    const charged = h.get('x-rankfield-charged');
    if (this.ctx.verbose) {
      const meta = [
        'x-request-id',
        'x-rankfield-cache',
        'x-rankfield-charged',
        'x-rankfield-facts',
        'x-rankfield-credits-remaining',
      ];
      this.log(
        [
          request,
          res.status,
          Date.now() - start + 'ms',
          ...meta.filter((k) => h.has(k)).map((k) => k + '=' + h.get(k)),
          charged === '0' ? '[0 credits]' : '',
        ]
          .join(' ')
          .trim(),
      );
    }
    if (left !== null && /^\d+$/.test(left.trim()) && Number(left.trim()) < 50)
      this.log('Low balance: ' + left.trim() + ' credits remaining', true);
    if (charged === '0') this.log('0 credits charged', true);
  }
  async send(spec: RequestSpec): Promise<Reply> {
    const c = this.ctx,
      method = spec.method ?? 'GET';
    const url = urlFor(c.baseUrl, spec.path, spec.query);
    const headers = new Headers(spec.headers);
    if (c.key) headers.set('Authorization', 'Bearer ' + c.key);
    if (spec.body !== undefined && !headers.has('content-type'))
      headers.set('content-type', 'application/json');
    const retries = method === 'GET' || (method === 'POST' && headers.get('idempotency-key')) ? c.retries : 0;
    const request = method + ' ' + url;
    for (let i = 0; ; i++) {
      const start = Date.now();
      const signal = AbortSignal.timeout((spec.seconds ?? (c.timeout || 35)) * 1000);
      let res: Response | undefined,
        streaming = false;
      const backoff = Math.min(30000, 500 * 3 ** i + Math.floor(Math.random() * 200));
      try {
        res = await fetch(url, { method, headers, body: spec.body, redirect: 'manual', signal });
        this.trace(res, request, start, spec.include);
        const { status, headers: h } = res;
        const json = /(?:^|[+/])json(?:;|$)/i.test(h.get('content-type') ?? '');
        if (
          res.ok &&
          status !== 202 &&
          spec.download &&
          !json &&
          res.body &&
          (h.has('content-type') || h.has('content-disposition'))
        ) {
          streaming = true;
          const stream = redactStream(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]));
          if (c.output) await atomic(c.output, stream);
          else await pipeline(stream, process.stdout, { end: false });
          return { status, headers: h, raw: '', data: null, streamed: true };
        }
        const raw = await res.text();
        if (!res.ok) {
          const err = httpError(status, raw, h);
          const delay = retryMs(h.get('retry-after'));
          const busy = [429, 503].includes(status) && delay !== undefined && delay <= 30000 && err.exit === 5;
          if (i < retries && (busy || [500, 502, 504].includes(status)) && (delay ?? 0) <= 30000) {
            await this.pause(status + ' ' + (h.get('x-request-id') ?? ''), delay ?? backoff);
            continue;
          }
          throw err;
        }
        let data: unknown = raw;
        if (raw) {
          try {
            data = JSON.parse(raw);
          } catch {
            if (json) throw new RankfieldError('Invalid JSON response');
          }
        }
        return { status, headers: h, raw, data };
      } catch (e) {
        const id = res?.headers.get('x-request-id');
        if (e instanceof RankfieldError) {
          if (id && !e.message.includes(id)) e.message += '\nRequest ID ' + id;
          throw e;
        }
        const cause = String(record(record(e).cause).code ?? record(e).code ?? '');
        const timeout = signal.aborted || /TIMEOUT|ETIMEDOUT/.test(cause);
        const message = timeout
          ? 'Request timed out'
          : 'Request failed: ' + (e as Error).message + ' ' + cause;
        if (
          !streaming &&
          i < retries &&
          (timeout || /ECONNRESET|EAI_AGAIN|ENOTFOUND|UND_ERR_SOCKET|ECONNREFUSED|EPIPE/.test(cause))
        ) {
          await this.pause(message, backoff);
          continue;
        }
        throw new RankfieldError(message + (id ? '\nRequest ID ' + id : ''), timeout ? 5 : 1);
      }
    }
  }
  async pause(reason: string, ms: number) {
    this.log(reason + ' — retrying in ' + ms / 1000 + 's');
    await sleep(ms);
  }
}
