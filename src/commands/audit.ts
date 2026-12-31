import type { Command } from 'commander';
import { catalog, choice, num, pageOptions, param, query, route, segment, get } from '../catalog.js';
import { integer } from '../config.js';
import { input } from '../io.js';
import { usage } from '../errors.js';
import { listOf } from './web.js';

export function audit(root: Command) {
  const group = root
    .command('audit')
    .description('Audit a domain (start and wait), or read an existing audit');
  const base = '/v1/site-audit';
  for (const shortcut of [false, true]) {
    const cmd = group
      .command((shortcut ? 'run' : 'start') + ' <domain>', { isDefault: shortcut, hidden: shortcut })
      .description('Start a site audit')
      .option('--max-pages <n|all>', 'Crawl budget (default all)', (s) =>
        s === 'all' ? s : integer(s, '--max-pages', 1, 5000000),
      )
      .option('--subdomains')
      .option('--sources <list>', 'Comma-separated sources', listOf(['links', 'sitemaps', 'urls']))
      .option('--urls-file <path>', 'Seed URLs, one per line')
      .option('--sample')
      .option('--no-external')
      .option('--no-resources')
      .option('--previous <id>')
      .option('--wait', 'Poll and return the summary');
    choice(cmd, 'mode', ['full', 'status']);
    num(cmd, 'speed', 2, 50);
    route(cmd, 'POST', base, '1/5 pages + 1/browser or proxy', async ([domain], f) => {
      const urls = f.urlsFile
        ? (await input(String(f.urlsFile)))
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      if (urls && (!urls.length || urls.length > 10000)) usage('Supply 1 to 10,000 URLs');
      const body = {
        domain,
        maxPages: f.maxPages,
        subdomains: f.subdomains,
        sources: (f.sources as string | undefined)?.split(','),
        urls,
        mode: f.mode,
        sample: f.sample,
        checkExternal: f.external === false ? false : undefined,
        checkResources: f.resources === false ? false : undefined,
        previous: f.previous,
        speed: f.speed,
      };
      return { path: base, body: JSON.stringify(body), waitFor: shortcut || f.wait ? 'audit' : undefined };
    });
    if (shortcut) catalog.pop();
  }
  for (const op of 'list status summary issues issue pages links redirects duplicates orphans templates sitemaps structure log history diff export cancel'.split(
    ' ',
  )) {
    const args =
      op === 'list' ? '' : ' <id>' + (op === 'issue' ? ' <issueCode>' : op === 'diff' ? ' <previousId>' : '');
    const cmd = group
      .command(op + args)
      .description(op === 'cancel' ? 'Stop a running audit' : 'Read audit ' + op);
    const path =
      base +
      (op === 'list' ? '' : '/{id}') +
      (['list', 'status'].includes(op)
        ? ''
        : op === 'issue'
          ? '/issues/{issue}'
          : op === 'diff'
            ? '/diff/{previousId}'
            : '/' + op);
    if (op === 'cancel') {
      route(cmd, 'POST', path, '0', ([id]) => ({ path: base + '/' + segment(id!) + '/cancel' }));
      continue;
    }
    param(cmd);
    if (!['status', 'summary', 'structure', 'issues'].includes(op)) pageOptions(cmd, 1000);
    if (op === 'pages' || op === 'links') {
      cmd
        .option('--filters', 'List filter definitions')
        .option('--filter <key=value>', 'API filter, e.g. status=404');
      if (op === 'pages') cmd.option('--url <url>');
      route(cmd, 'GET', path, '0', ([id], f) => {
        const q = query(f, 'url limit cursor');
        if (f.filter) {
          const s = String(f.filter),
            i = s.indexOf('=');
          if (i > 0) q.set(s.slice(0, i), s.slice(i + 1));
          else q.set('status', s);
        }
        return { path: base + '/' + segment(id!) + '/' + op + (f.filters ? '/filters' : ''), query: q };
      });
      catalog.push({
        command: 'audit ' + op + ' --filters',
        method: 'GET',
        path: path + '/filters',
        credits: '0',
        description: 'Available filters',
      });
    } else get(cmd, path, '0', '', 'limit cursor');
  }
}
