import { Command, Option } from 'commander';
import { integer, loadStore, resolveConfig, type Global } from './config.js';
import { Client, type RequestSpec } from './client.js';
import { emit, emitPages } from './format.js';
import { follow, poll, type JobKind } from './poll.js';
import { paginate } from './paginate.js';
import { usage } from './errors.js';

export interface Entry {
  command: string;
  method: string;
  path: string;
  credits: string;
  description: string;
}
export const catalog: Entry[] = [];
export type Flags = Global & Record<string, unknown>;
export interface Plan extends RequestSpec {
  waitFor?: JobKind;
  kind?: string;
  results?: URLSearchParams;
  all?: boolean;
}
export type Action = (args: string[], flags: Flags, client: Client) => Plan | Promise<Plan>;
export function repeat(v: string, old: string[] = []) {
  return [...old, v];
}
export function pairs(params: URLSearchParams, values: unknown) {
  for (const pair of (values ?? []) as string[]) {
    const i = pair.indexOf('=');
    if (i < 1) usage('Expected key=value');
    params.append(pair.slice(0, i), pair.slice(i + 1));
  }
  return params;
}
export function segment(v: string) {
  if (!v || v === '.' || v === '..') usage('Invalid path segment');
  return encodeURIComponent(v);
}
export function pageOptions(cmd: Command, max?: number) {
  return cmd
    .option('--limit <n>', 'Rows per page', (s) => integer(s, '--limit', 1, max))
    .option('--cursor <value>', 'Resume a list')
    .option('--all', 'Follow cursors')
    .option('--max-pages <n>', 'Pagination cap (10, 0 for unlimited)', (s) => integer(s, '--max-pages'));
}
export function param(cmd: Command) {
  return cmd.option('--param <key=value>', 'Extra API filter, repeatable', repeat);
}
export function choice(cmd: Command, name: string, values: string[], desc = '') {
  return cmd.addOption(new Option('--' + name + ' <value>', desc).choices(values));
}
export function num(cmd: Command, name: string, min: number, max: number) {
  return cmd.option('--' + name + ' <n>', min + '–' + max, (s) => integer(s, '--' + name, min, max));
}
export function query(f: Flags, names: string) {
  const q = new URLSearchParams();
  for (const pair of names.split(' ')) {
    const [name = '', key = name] = pair.split(':');
    if (f[name] !== undefined) q.set(key, String(f[name]));
  }
  return pairs(q, f.param);
}
export function route(cmd: Command, method: string, path: string, credits: string, action: Action) {
  const parts: string[] = [];
  for (let c: Command | null = cmd; c?.parent; c = c.parent) parts.unshift(c.name());
  catalog.push({ command: parts.join(' '), method, path, credits, description: cmd.description() });
  cmd.action(async () => {
    const f = cmd.optsWithGlobals<Flags>();
    const ctx = resolveConfig(f, await loadStore());
    const client = new Client(ctx);
    const args = cmd.processedArgs.flat().filter((a): a is string => typeof a === 'string');
    if (args.some((a) => !a.trim())) usage('Arguments must not be empty');
    let plan: Plan = { method, ...(await action(args, f, client)) };
    if (ctx.format === 'md' && plan.kind !== 'scrape' && !f.format) ctx.format = 'auto';
    if (ctx.format === 'md' && plan.kind !== 'scrape')
      usage('Markdown is available for single-page scrape only');
    if (f.onlyMarkdown && !f.json) ctx.format = 'md';
    let reply = await client.send(plan);
    const kind = plan.waitFor;
    if (kind && (reply.status === 202 || kind === 'batch' || kind === 'audit')) {
      const statusPath = follow(reply, kind, kind === 'export' ? '/v1/jobs' : plan.path);
      const done = await poll(client, reply, kind, statusPath, ctx.timeout || 3600);
      if (kind === 'links') reply = done;
      else {
        const suffix = kind === 'audit' ? '/summary' : kind === 'export' ? '/download' : '/results';
        plan = {
          path: statusPath.split('?')[0] + suffix,
          query: plan.results,
          download: kind === 'export' || plan.results?.has('format'),
          all: kind === 'batch',
        };
        reply = await client.send(plan);
      }
    }
    const all = (f.all || f.paginate || plan.all) && !reply.streamed && reply.status !== 202;
    const output = {
      kind: plan.kind,
      screenshotOut: f.screenshotOut as string | undefined,
      outDir: f.outDir as string | undefined,
      failOnHttpError: !!f.failOnHttpError,
    };
    if (all) {
      const pages = paginate(client, plan, reply, Number(f.maxPages ?? (plan.all ? 0 : 10)));
      await emitPages(client, pages, output);
    } else await emit(client, [reply], output);
  });
}
export function get(cmd: Command, path: string, credits: string, keys = '', options = '', download = false) {
  route(cmd, 'GET', path, credits, (args, f, client) => {
    const q = query(f, options);
    let index = 0;
    const url = path.replace(/\{\w+\}/g, () => segment(args[index++]!));
    for (const k of keys.split(' ').filter(Boolean)) q.set(k, args[index++]!);
    const file = download && ['csv', 'jsonl'].includes(client.ctx.format) && !f.all;
    if (file) q.set('format', client.ctx.format);
    return { path: url, query: q, download: file, waitFor: f.wait ? 'export' : undefined };
  });
}
