import type { Command } from 'commander';
import { pairs, repeat, route } from '../catalog.js';
import { integer } from '../config.js';
import { usage } from '../errors.js';
import { input } from '../io.js';

export function api(root: Command) {
  const cmd = root
    .command('api <methodOrPath> [path]')
    .description('Call a Rankfield API path, GET by default')
    .option('-q, --query <key=value>', 'Append a query parameter', repeat)
    .option('-H, --header <name:value>', 'Set a header', repeat)
    .option('-d, --data <json>', 'JSON, @file, or - for stdin')
    .option('-i, --include', 'Write response headers to stderr')
    .option('--idempotency-key <key>')
    .option('--paginate', 'Follow GET cursors')
    .option('--cursor <value>')
    .option('--max-pages <n>', 'Pagination cap (default 10)', (s) => integer(s, '--max-pages'));
  route(cmd, 'ANY', '/v1/*', 'varies', async ([arg, path], f) => {
    const method = path ? arg!.toUpperCase() : 'GET';
    if (!['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'].includes(method))
      usage('Invalid method');
    if (f.paginate && method !== 'GET') usage('Only GET supports --paginate');
    const headers = new Headers();
    for (const line of (f.header ?? []) as string[]) {
      const i = line.indexOf(':'),
        key = line.slice(0, i).trim();
      if (
        i < 1 ||
        /^(host|authorization|x-api-key|x-rankfield-key|api-key|content-length|transfer-encoding)$/i.test(key)
      )
        usage('Invalid or reserved header. Set credentials with RANKFIELD_API_KEY.');
      try {
        headers.append(key, line.slice(i + 1).trim());
      } catch {
        usage('Invalid header');
      }
    }
    if (f.idempotencyKey) headers.set('Idempotency-Key', String(f.idempotencyKey));
    const q = pairs(new URLSearchParams(), f.query);
    if (f.cursor) q.set('cursor', String(f.cursor));
    let body = f.data as string | undefined;
    if (body !== undefined) {
      if (['GET', 'HEAD'].includes(method)) usage('Specify a method that accepts a body');
      if (body.startsWith('@') || body === '-') body = await input(body.replace(/^@/, ''));
      try {
        JSON.parse(body);
      } catch {
        usage('Expected valid JSON data');
      }
    }
    const url = path ?? arg!;
    if (!url.startsWith('/')) usage('Supply a relative path beginning with /');
    const split = url.indexOf('?');
    if (split >= 0) new URLSearchParams(url.slice(split + 1)).forEach((v, k) => q.append(k, v));
    return {
      path: split < 0 ? url : url.slice(0, split),
      query: q,
      headers,
      method,
      body,
      include: !!f.include,
      download: !f.paginate,
    };
  });
}
