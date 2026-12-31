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
  // Single-entity summary responses carry nested breakdown arrays (e.g. history); keep the summary object intact.
  if ('site_strength' in d && 'referring_domains' in d && 'backlinks' in d) return [data];
  if ('profile' in d && 'domain' in d && 'colors' in d) return [data];
  if ('summary' in d && 'companies' in d && 'robotsTxt' in d) return [data];
  for (const k of collections) if (Array.isArray(d[k])) return d[k];
  const arrays = Object.values(d).filter(Array.isArray);
  return arrays.length === 1 ? arrays[0]! : [data];
}
function withNewline(s: string) {
  return !s || s.endsWith('\n') ? s : s + '\n';
}
function humanSummary(data: Record<string, unknown>, kind: string, color: boolean): string | null {
  const heading = (title: string) => (color ? '\x1b[1m' + title + '\x1b[0m' : title);
  // Backlinks summary
  if ('target' in data && 'site_strength' in data && 'backlinks' in data && 'referring_domains' in data) {
    const attrs = record(data.referring_links_attributes);
    const lines = [
      `${heading(String(data.target))}  Site Strength ${data.site_strength ?? 'n/a'}  Backlinks ${data.backlinks}  Referring domains ${data.referring_domains} (dofollow ${data.referring_domains_dofollow ?? 0}, nofollow ${data.referring_domains_nofollow ?? 0})  Anchors ${data.anchors ?? 0}`,
    ];
    if (Object.keys(attrs).length) {
      lines.push(
        'Links: ' +
          Object.entries(attrs)
            .map(([k, v]) => `${k}=${v}`)
            .join(', '),
      );
    }
    const topDomains = Array.isArray(data.top_referring_domains) ? data.top_referring_domains.slice(0, 5) : [];
    if (topDomains.length) {
      lines.push('', heading('Top referring domains'), table(topDomains, false, color).trimEnd());
    }
    const topAnchors = Array.isArray(data.top_anchors) ? data.top_anchors.slice(0, 5) : [];
    if (topAnchors.length) {
      lines.push('', heading('Top anchors'), table(topAnchors, false, color).trimEnd());
    }
    return lines.join('\n') + '\n';
  }
  // Tech stack
  if (kind === 'tech' && Array.isArray(data.technologies)) {
    const techs = (data.technologies as unknown[]).map((t) => {
      const o = record(t);
      return {
        name: o.name ?? o.id ?? '',
        categories: Array.isArray(o.categories) ? o.categories.join(', ') : '',
        version: o.version ?? '',
        sure: o.sure ?? '',
        tiers: Array.isArray(o.tiers) ? o.tiers.join(', ') : '',
      };
    });
    const header = `${heading(String(data.domain ?? ''))}  status=${data.liveHttpStatus ?? data.status ?? ''}  technologies=${techs.length}`;
    return techs.length ? header + '\n\n' + table(techs, false, color) : header + '\n';
  }
  // Brand profile
  if (kind === 'brand' && 'profile' in data) {
    const p = record(data.profile);
    const val = (k: string) => record(p[k]).value;
    const palette = Array.isArray(p.palette)
      ? (p.palette as unknown[])
          .map((c) => {
            const o = record(c);
            return `${o.hex ?? ''}${o.role ? ` (${o.role})` : ''}`;
          })
          .join(', ')
      : '';
    const logos = Array.isArray(p.logos)
      ? (p.logos as unknown[])
          .slice(0, 4)
          .map((l) => {
            const o = record(l);
            const u = typeof o.url === 'string' && o.url.startsWith('data:') ? '[inline SVG]' : String(o.url ?? 'none');
            return `${o.type ?? 'logo'}: ${u}`;
          })
          .join(' | ')
      : '';
    const fonts = Array.isArray(data.fonts)
      ? (data.fonts as unknown[])
          .slice(0, 5)
          .map((f) => String(record(f).family ?? ''))
          .filter(Boolean)
          .join(', ')
      : '';
    const social = Array.isArray(p.social)
      ? (p.social as unknown[])
          .slice(0, 6)
          .map((s) => `${record(s).network ?? ''}: ${record(s).url ?? ''}`)
          .join(', ')
      : '';
    const card: [string, unknown][] = [
      ['domain', data.domain],
      ['name', val('name') ?? record(data.name).value],
      ['description', val('description') ?? record(data.description).value],
      ['palette', palette],
      ['logos', logos],
      ['fonts', fonts],
      ['email', val('email')],
      ['phone', val('phone')],
      ['social', social],
    ];
    return (
      card
        .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
        .map(([k, v]) => `${heading(k.padEnd(12))} ${clean(String(v)).replace(/[\n\t]/g, ' ')}`)
        .join('\n') + '\n'
    );
  }
  // Bot View
  if (kind === 'bot-view' && 'summary' in data && Array.isArray(data.companies)) {
    const s = record(data.summary);
    const items: Record<string, unknown>[] = [];
    for (const c of data.companies as unknown[]) {
      const co = record(c);
      for (const a of (Array.isArray(co.agents) ? co.agents : []) as unknown[]) {
        const ag = record(a);
        items.push({
          company: co.company ?? '',
          agent: ag.token ?? '',
          purpose: ag.purpose ?? '',
          allowed: ag.allowed ?? '',
          rule: record(ag.page).rule ?? '',
        });
      }
    }
    const header = `${heading(String(data.url ?? ''))}  robots.txt=${s.robotsTxt ?? ''}  allowed=${s.allowed ?? 0}  blocked=${s.blocked ?? 0}`;
    return items.length ? header + '\n\n' + table(items, false, color) : header + '\n';
  }
  return null;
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
  if (first.status === 202 && fmt !== 'table') return withNewline(first.raw);
  if (fmt === 'json')
    return pages.length === 1 ? withNewline(first.raw) : '[' + pages.map((p) => p.raw).join(',') + ']\n';
  if (fmt === 'md') {
    const md = record(data.content).markdown;
    if (typeof md !== 'string')
      throw new RankfieldError('No Markdown content in this response. Use --json for the full result.');
    return withNewline(md);
  }
  const all = pages.flatMap((p) => rows(p.data));
  if (fmt === 'jsonl') return all.map((v) => JSON.stringify(v) + '\n').join('');
  if (fmt === 'csv') return table(all, true, false);
  if (data.inGraph === false || data.in_graph === false) return 'Not in Rankfield link graph yet\n';
  if (kind === 'map' && fmt === 'text' && Array.isArray(data.urls))
    return all.map((v) => String(record(v).url ?? v) + '\n').join('');
  if (fmt === 'text' && all.every((v) => typeof v === 'string')) return all.join('\n') + '\n';
  if (fmt === 'table' && pages.length === 1) {
    const summary = humanSummary(data, kind, color);
    if (summary !== null) return summary;
  }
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
  if (!human.length) return withNewline(clean(first.raw));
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
  const rawBlocked = data.blocked != null && data.blocked !== false;
  const partialTech =
    opts.kind === 'tech' && Array.isArray(data.technologies) && data.technologies.length > 0;
  const blocked = rawBlocked && !partialTech;
  if (rawBlocked && partialTech) {
    const vendor = record(data.blocked).vendor;
    client.log(
      'Homepage blocked/challenged' +
        (vendor ? ' (' + vendor + ')' : '') +
        '; technologies detected from DNS/TLS',
      true,
    );
  }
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
      const raw = json ? page.raw : render(ctx, [page], opts.kind);
      const text = raw.replace(/ls_[A-Za-z0-9_-]{43}/g, clean);
      if (!json) yield Buffer.from(text);
      else {
        if (pending !== undefined) {
          yield Buffer.from((multiple ? '' : '[') + pending + ',');
          multiple = true;
        }
        pending = text;
      }
    }
    if (pending !== undefined)
      yield Buffer.from(pending + (multiple ? ']\n' : pending.endsWith('\n') ? '' : '\n'));
  }
  if (ctx.output) await atomic(ctx.output, chunks());
  else for await (const chunk of chunks()) await write(undefined, chunk.toString());
}
