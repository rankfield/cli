import type { Command } from 'commander';
import { choice, get, num, pageOptions, param, query, route, segment } from '../catalog.js';
import { usage } from '../errors.js';

export function graph(root: Command) {
  get(
    root.command('strength <domain>').description('Look up Site Strength'),
    '/v1/domains/{domain}/site-strength',
    '1',
  );
  const domains = root.command('domains').description('Referring and outbound domains, networks and exports');
  for (const [op, slug, cost] of [
    ['referring', 'referring-domains', '1'],
    ['profile', 'referrer-profile', '2'],
    ['referrers', 'referrers', '2 + 1/extra 100'],
    ['outbound', 'outbound-domains', '2 + 1/extra 100'],
  ] as const) {
    const cmd = param(domains.command(op + ' <domain>').description('Get ' + slug));
    const file = ['referrers', 'outbound'].includes(op);
    if (file) {
      pageOptions(cmd).option('--wait', 'Wait for an export');
      num(cmd, 'min-strength', 0, 100);
      choice(cmd, 'sort', ['strength_desc', 'strength_asc']);
    }
    get(cmd, '/v1/domains/{domain}/' + slug, cost, '', 'limit cursor minStrength:minSiteStrength sort', file);
  }
  const net = pageOptions(
    param(domains.command('networks <domain>').description('Group referring domains by IP or network')),
  );
  choice(net, 'group-by', ['ip', 'block', 'network']);
  get(net, '/v1/referring-networks', '8 + 3/extra 100', 'target', 'limit cursor groupBy:group_by');
  const exp = domains.command('export').description('Manage a domain export');
  for (const [op, method, suffix] of [
    ['status', 'GET', ''],
    ['download', 'GET', '/download'],
    ['cancel', 'DELETE', ''],
    ['resume', 'POST', '/resume'],
  ] as const) {
    route(
      exp.command(op + ' <id>').description(op + ' an export'),
      method,
      '/v1/jobs/{id}' + suffix,
      '0',
      ([id]) => ({ path: '/v1/jobs/' + segment(id!) + suffix, download: op === 'download' }),
    );
  }
  const backlinks = root.command('backlinks').description('Explore inbound links, anchors and competitors');
  const internal = root.command('internal-links').description('Explore internal links');
  const prices: Record<string, string> = {
    summary: '5',
    pages: '5',
    history: '2',
    concentration: '5',
    gap: '10 + 3/extra 100',
  };
  for (const parent of [backlinks, internal]) {
    const inbound = parent === backlinks;
    for (const op of (inbound
      ? 'summary list domains linked anchors pages broken history ips concentration gap'
      : 'list pages anchors'
    ).split(' ')) {
      const slug: Record<string, string> = {
        list: '',
        domains: 'referring-domains',
        linked: 'linked-domains',
        ips: 'referring-ips',
        gap: 'link-gap',
      };
      const path = '/v1/' + parent.name() + (op === 'list' ? '' : '/' + (slug[op] ?? op));
      const cmd = param(parent.command(op + ' <target>').description('Get ' + parent.name() + ' ' + op));
      const paged = !inbound || !['summary', 'pages', 'history'].includes(op);
      if (paged) pageOptions(cmd);
      if (op === 'list') cmd.option(inbound ? '--kind <kind>' : '--mode <mode>');
      if (op === 'broken') choice(cmd, 'http-code', ['3xx', '4xx']);
      if (op === 'gap') cmd.requiredOption('--competitors <domains>', 'Comma-separated domains');
      const cost = inbound ? prices[op] : op === 'list' ? '1/18 links' : undefined;
      get(
        cmd,
        path,
        cost ?? '8 + 3/extra 100',
        'target',
        (paged ? 'limit cursor ' : '') + 'kind mode competitors httpCode:http_code',
      );
    }
  }
  for (const op of ['bulk', 'metrics']) {
    const path = '/v1/backlinks/' + (op === 'metrics' ? 'domain-metrics' : op),
      max = op === 'metrics' ? 100 : 200;
    route(
      param(backlinks.command(op + ' <domains...>').description('Check up to ' + max + ' domains')),
      'GET',
      path,
      '1/10 sites',
      (args, f) => {
        const targets = args.flatMap((v) => v.split(','));
        if (targets.length > max || targets.some((v) => !v)) usage('Expected 1 to ' + max + ' domains');
        const q = query(f, '');
        q.set('targets', targets.join(','));
        return { path, query: q };
      },
    );
  }
}
