import { join, resolve } from 'node:path';
import type { Client, Reply } from './client.js';
import type { Context } from './config.js';
import { clean, RankfieldError, record, usage } from './errors.js';
import { atomic, write } from './io.js';

const collections = [
  'items',
  'results',
  'rows',
  'data',
  'predictions',
  'suggestions',
  'urls',
  'backlinks',
  'referrers',
  'destinations',
  'outbound',
  'referringDomains',
  'outboundDomains',
  'linkedDomains',
  'anchors',
  'pages',
  'links',
  'issues',
  'domains',
  'sites',
  'tools',
  'articles',
  'outlets',
  'journalists',
  'newsletters',
  'posts',
  'podcasts',
  'shows',
  'episodes',
  'people',
  'technologies',
  'audits',
  'redirects',
  'templates',
  'sitemaps',
  'orphans',
  'networks',
  'ips',
  'groups',
  'matches',
  'mentions',
  'sponsors',
  'contacts',
  'history',
  'records',
];
export function rows(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const d = record(data);
  for (const k of collections) if (Array.isArray(d[k])) return d[k];
  const arrays = Object.values(d).filter(Array.isArray);
  return arrays.length === 1 ? arrays[0]! : [data];
}
function field(v: unknown) {
  return typeof v === 'string' ? v : (JSON.stringify(v) ?? '');
}
function table(values: unknown[], csv: boolean, color: boolean) {
  if (!values.length) return '';
  const records = values.map((v) =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? record(v) : { '': v },
  );
  const keys = [...new Set(records.flatMap((r) => Object.keys(r)))];
  const matrix = records.map((r) => keys.map((k) => field(r[k])));
  if (keys.length > 1 || keys[0]) matrix.unshift(keys);
  if (csv)
    return (
      matrix
        .map((row) =>
          row
            .map((cell) => (/[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell))
            .join(','),
        )
        .join('\r\n') + '\r\n'
    );
  const safe = matrix.map((row) => row.map((s) => clean(s).replace(/[\n\t]/g, ' ')));
  const sizes = keys.map((_, i) => safe.reduce((max, row) => Math.max(max, row[i]!.length), 0));
  if (sizes.reduce((a, b) => a + b + 2, 0) > (process.stdout.columns || 120) && keys.length > 1)
    return (
      records
        .map((row) =>
          Object.entries(row)
            .map(([k, v]) => clean(k + '  ' + field(v)))
            .join('\n'),
        )
        .join('\n\n') + '\n'
    );
  return (
    safe
      .map((row, i) => {
        const line = row
          .map((v, j) => v.padEnd(sizes[j]!))
          .join('  ')
          .trimEnd();
        return i === 0 && color && keys[0] ? '\x1b[1m' + line + '\x1b[0m' : line;
      })
      .join('\n') + '\n'
  );
}
export function render(ctx: Context, pages: Reply[], kind = '') {
  if (!pages.length) return '';
  const tty = !!process.stdout.isTTY && !ctx.output;
  const color = ctx.color && tty && !('NO_COLOR' in process.env) && process.env.FORCE_COLOR !== '0';
  const first = pages[0]!;
  const data = record(first.data);
  const fmt =
    ctx.format === 'auto'
      ? kind === 'scrape' && typeof record(data.content).markdown === 'string'
        ? 'md'
        : kind === 'map' && !tty && Array.isArray(data.urls)
          ? 'text'
          : tty
            ? 'table'
            : 'json'
      : ctx.format;
  if (first.status === 202 && fmt !== 'table') return first.raw;
  if (fmt === 'json') return pages.length === 1 ? first.raw : '[' + pages.map((p) => p.raw).join(',') + ']\n';
  if (fmt === 'md') {
    const md = record(data.content).markdown;
    if (typeof md !== 'string')
      throw new RankfieldError('No Markdown content in this response. Use --json for the full result.');
    return md;
  }
  const all = pages.flatMap((p) => rows(p.data));
  if (fmt === 'jsonl') return all.map((v) => JSON.stringify(v) + '\n').join('');
  if (fmt === 'csv') return table(all, true, false);
  if (data.inGraph === false || data.in_graph === false) return 'Not in Rankfield link graph yet\n';
  if (kind === 'map' && fmt === 'text' && Array.isArray(data.urls))
    return all.map((v) => String(record(v).url ?? v) + '\n').join('');
  if (fmt === 'text' && all.every((v) => typeof v === 'string')) return all.join('\n') + '\n';
  const human = all.map((v) => {
    const obj = record(v);
    if (obj.inGraph === false || obj.in_graph === false)
      return String(obj.domain ?? obj.target ?? '') + '  Not in Rankfield link graph yet';
    if (record(obj.screenshot).data) {
      const { data: bytes, ...info } = record(obj.screenshot);
      return { ...obj, screenshot: info };
    }
    return v;
  });
  if (!human.length) return clean(first.raw) + '\n';
  return table(human, false, color);
}
export interface OutputOptions {
  kind?: string;
  screenshotOut?: string;
  outDir?: string;
  failOnHttpError?: boolean;
}
export async function emit(client: Client, pages: Reply[], opts: OutputOptions = {}) {
  const first = pages[0]!;
  if (first.streamed) return;
  const data = record(first.data);
  const id = first.headers.get('x-request-id');
  const detail = id ? ' (request ' + id + ')' : '';
  const blocked = data.blocked != null && data.blocked !== false;
  if (data.incompleteReason) client.log('Incomplete: ' + field(data.incompleteReason));
  if (data.broken === null) client.log('Link check inconclusive (broken: null)');
  if (opts.screenshotOut && !blocked) {
    const bytes = record(data.screenshot).data;
    if (typeof bytes !== 'string') throw new RankfieldError('Missing screenshot' + detail, blocked ? 6 : 1);
    const buf = Buffer.from(bytes, 'base64');
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP')
      throw new RankfieldError('Invalid WebP screenshot' + detail);
    if (client.ctx.output && resolve(opts.screenshotOut) === resolve(client.ctx.output))
      usage('Choose different output and screenshot files');
    await atomic(opts.screenshotOut, buf);
  }
  if (opts.outDir) {
    let index = 0;
    for (const page of pages) index = await saveItems(page, opts.outDir, index);
  }
  const failed = blocked || (opts.failOnHttpError && Number(data.status) >= 400);
  if (!failed || client.ctx.format !== 'md' || typeof record(data.content).markdown === 'string')
    await write(client.ctx.output, render(client.ctx, pages, opts.kind));
  if (failed)
    throw new RankfieldError(
      (blocked ? 'Blocked: ' + field(data.blocked) : 'Origin HTTP ' + data.status) + detail,
      6,
    );
}
export function local(data: unknown): Reply {
  return { status: 200, headers: new Headers(), data, raw: JSON.stringify(data) + '\n' };
}

async function saveItems(page: Reply, dir: string, index: number) {
  for (const row of rows(page.data)) {
    const item = record(row),
      result = record(item.result ?? row);
    const md = record(result.content).markdown;
    const n = Number.isSafeInteger(item.index) ? Number(item.index) : index;
    const filename = String(n).padStart(5, '0') + (typeof md === 'string' ? '.md' : '.json');
    await write(join(dir, filename), typeof md === 'string' ? md : JSON.stringify(row) + '\n');
    index++;
  }

  return index;
}

// Emit a page at a time, with backpressure. A failed page leaves an existing -o file intact.
export async function emitPages(client: Client, source: AsyncIterable<Reply>, opts: OutputOptions) {
  const ctx = client.ctx;
  const json = ctx.format === 'json' || (ctx.format === 'auto' && (ctx.output || !process.stdout.isTTY));
  if (!json && ctx.format !== 'jsonl') {
    // A CSV header needs the union of columns. Tables need final column widths.
    const pages: Reply[] = [];
    for await (const page of source) pages.push(page);
    return emit(client, pages, opts);
  }
  async function* chunks() {
    let index = 0,
      pending: string | undefined,
      multiple = false;
    for await (const page of source) {
      if (opts.outDir) index = await saveItems(page, opts.outDir, index);
      const text = render(ctx, [page], opts.kind).replace(/ls_[A-Za-z0-9_-]{43}/g, clean);
      if (!json) yield Buffer.from(text);
      else {
        if (pending !== undefined) {
          yield Buffer.from((multiple ? '' : '[') + pending + ',');
          multiple = true;
        }
        pending = text;
      }
    }
    if (pending !== undefined) yield Buffer.from(pending + (multiple ? ']\n' : ''));
  }
  if (ctx.output) await atomic(ctx.output, chunks());
  else for await (const chunk of chunks()) await write(undefined, chunk.toString());
}
