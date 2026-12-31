import { randomUUID } from 'node:crypto';
import type { Command } from 'commander';
import { catalog, choice, pageOptions, query, route, segment, type Flags } from '../catalog.js';
import { lines } from '../io.js';
import { usage } from '../errors.js';

export const engines: Record<string, string> = {
  bing: '/v1/bing/suggest',
  ddg: '/v1/ddg/suggest',
  yahoo: '/v1/yahoo/search-predictions',
};
export const markets = [
  'en-US',
  'en-GB',
  'en-CA',
  'en-AU',
  'en-IN',
  'en-NG',
  'fr-FR',
  'de-DE',
  'es-ES',
  'pt-BR',
];
export function target(key: string, value: string) {
  return { [key === 'site' ? (/^https?:\/\//i.test(value) ? 'url' : 'domain') : key]: value };
}
export function batch(parent: Command, base: string, key: string, cost: string, options = '') {
  const links = parent.name() === 'links',
    suggest = parent.name() === 'suggest',
    scrape = parent.name() === 'scrape',
    tech = parent.name() === 'tech';
  const limit = links ? 600 : parent.name() === 'map' ? 1000 : 10000;
  const path = base + '/jobs';
  const pendingTag = tech ? ' [rollout pending]' : '';
  const cmd = parent
    .command('batch ' + (suggest ? '<engine> ' : '') + '<inputs...>')
    .description('Submit up to ' + limit + ' items from arguments, a file or stdin (-)' + pendingTag)
    .option('--idempotency-key <key>', 'Replay a previous submission safely')
    .option('--wait', 'Wait and retrieve results')
    .option('--max-pages <n>', 'Maximum result pages', (s) =>
      /^\d+$/.test(s) ? Number(s) : usage('Invalid page cap'),
    );
  if (scrape) cmd.option('--out-dir <dir>', 'Save each result separately (implies --wait)');
  if (links || suggest)
    choice(cmd, 'delivery', links ? ['standard', 'priority'] : ['live', 'priority', 'standard']);
  if (suggest) choice(cmd, 'market', markets);
  const jobs = (engine: string) => {
    if (!suggest) return path;
    if (!Object.hasOwn(engines, engine)) usage('Choose bing, ddg or yahoo');
    return engines[engine] + '/jobs';
  };
  const resultQuery = (f: Flags, format: string) => {
    const q = query(f, links ? 'view type' : '');
    if (links && ['csv', 'jsonl'].includes(format)) q.set('format', format);
    return q;
  };
  route(cmd, 'POST', path, cost + ' per item', async (args, f, client) => {
    const engine = suggest ? args.shift()! : '';
    const actual = jobs(engine);
    const inputs = await lines(args, limit);
    const extras = Object.fromEntries(
      options
        .split(' ')
        .filter((k) => k && f[k] !== undefined)
        .map((k) => [k, f[k]]),
    );
    // Web jobs take the JSON forms of list options.
    for (const key of ['sources', 'include', 'agents'])
      if (typeof extras[key] === 'string') extras[key] = extras[key].split(',');
    if (links && f.type) usage('--type applies to results, not batch submission');
    if (suggest && f.market && engine !== 'bing') usage('--market requires bing');
    const body = links
      ? { urls: inputs, delivery: f.delivery, view: f.view, maxAge: f.maxAge }
      : suggest
        ? { queries: inputs, delivery: f.delivery, market: f.market }
        : { items: inputs.map((value) => ({ ...target(key, value), ...extras })) };
    const id = String(f.idempotencyKey ?? randomUUID());
    const allowed = links
      ? /^[A-Za-z0-9_.-]{1,100}$/
      : suggest
        ? /^[A-Za-z0-9_.:-]{1,128}$/
        : /^[ -~]{1,200}$/;
    if (!allowed.test(id) || !id.trim()) usage('Invalid idempotency key');
    if (client.ctx.verbose) client.log('Idempotency-Key ' + id);
    return {
      path: actual,
      body: JSON.stringify(body),
      headers: new Headers({ 'Idempotency-Key': id }),
      waitFor: cmd.opts().wait || f.outDir ? 'batch' : undefined,
      results: resultQuery(f, client.ctx.format),
    };
  });
  const group = parent.command('job').description('Manage a batch');
  for (const op of ['status', 'results', 'cancel']) {
    const child = group
      .command(op + ' ' + (suggest ? '[engineOrId] [id]' : '<id>'))
      .description(
        links && op === 'cancel' ? 'Explain the server cancellation limitation' : op + ' for a batch',
      );
    if (suggest) choice(child, 'engine', Object.keys(engines), 'Engine when only an ID is supplied (bing)');
    if (op === 'results') {
      pageOptions(child);
      if (scrape) child.option('--out-dir <dir>', 'Write individual pages');
    }
    if (links && op === 'cancel') {
      child.action(() =>
        usage(
          'Rankfield link extraction has no cancellation endpoint. Use links job status <id> to check progress.',
        ),
      );
      continue;
    }
    const suffix = op === 'status' ? '' : '/' + op;
    route(child, op === 'cancel' ? 'POST' : 'GET', path + '/{id}' + suffix, '0', (args, f, client) => {
      if (!args.length) usage('Missing job ID');
      const id = args.pop()!;
      const url = jobs(args[0] ?? String(f.engine ?? 'bing')) + '/' + segment(id) + suffix;
      const q = op === 'results' ? resultQuery(f, client.ctx.format) : new URLSearchParams();
      for (const k of ['limit', 'cursor']) if (op === 'results' && f[k] !== undefined) q.set(k, String(f[k]));
      return { path: url, query: q, download: q.has('format') };
    });
  }
  if (suggest) {
    const templates = catalog.filter((e) => e.path.startsWith(base + '/jobs'));
    for (const row of templates) {
      catalog.splice(
        catalog.indexOf(row),
        1,
        ...Object.entries(engines).map(([engine, url]) => ({
          ...row,
          command: row.command + ' ' + engine,
          path: row.path.replace(base, url),
        })),
      );
    }
  }
}
