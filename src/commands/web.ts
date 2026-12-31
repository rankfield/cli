import type { Command } from 'commander';
import { choice, get, num, param, pageOptions, query, route } from '../catalog.js';
import { integer } from '../config.js';
import { usage } from '../errors.js';
import { batch, target, engines, markets } from './batch.js';

export function listOf(values: string[]) {
  return (s: string) => {
    if (s.split(',').some((v) => !values.includes(v))) usage('Choose from ' + values.join(', '));
    return s;
  };
}
export function web(root: Command) {
  const definitions = [
    [
      'scrape',
      'url',
      'scrape',
      '1 (+1 image)',
      'Extract page Markdown, links and metadata',
      'scope include query maxPassages passageChars render screenshot viewport keepTrackingParams maxAge',
    ],
    [
      'map',
      'site',
      'map',
      '1',
      'Discover URLs from sitemaps, feeds and links',
      'limit crawl subdomains search sources maxAge',
    ],
    [
      'links',
      'url',
      'html/link-extraction',
      '1',
      'Extract links and wait for collection',
      'view type maxAge waitSec:wait',
    ],
    ['bot-view', 'url', 'bot-view', '1', 'Check what crawlers see', 'agents rendered maxAge'],
    ['check', 'url', 'live-checks', '1', 'Test a page or backlink live', 'linkTo maxAge'],
    [
      'brand',
      'domain',
      'brand',
      '5 (10 styleguide)',
      'Get brand assets and colors',
      'styleguide roles screenshot viewport maxAge',
    ],
    ['tech', 'domain', 'tech', '5 if found', 'Identify technologies', 'includeUnsure maxAge'],
  ] as const;
  for (const [name, key, slug, cost, desc, keys] of definitions) {
    const path = '/v1/' + slug;
    const cmd = root.command(name + ' <' + key + '>').description(desc);
    num(cmd, 'max-age', 0, name === 'links' ? 3600 : 2592000);
    if (name === 'brand' || name === 'scrape') {
      choice(cmd, 'screenshot', ['viewport', 'fullPage']);
      choice(cmd, 'viewport', ['mobile', 'desktop']);
      cmd.option('--screenshot-out <file>', 'Write WebP bytes');
    }
    switch (name) {
      case 'scrape':
        choice(cmd, 'scope', ['page', 'main', 'all']);
        choice(cmd, 'render', ['auto', 'never', 'always']);
        num(cmd, 'max-passages', 1, 20);
        num(cmd, 'passage-chars', 200, 2000);
        cmd
          .option(
            '--include <parts>',
            'Comma-separated response parts',
            listOf(
              'content links images headings metadata structuredData language signals highlights'.split(' '),
            ),
          )
          .option('--query <words>', 'Find relevant passages')
          .option('--keep-tracking-params')
          .option('--only-markdown', 'Write content.markdown')
          .option('--fail-on-http-error', 'Exit 6 for origin HTTP errors');
        break;
      case 'map':
        num(cmd, 'limit', 1, 50000);
        num(cmd, 'crawl', 0, 100);
        cmd
          .option('--search <words>')
          .option('--subdomains')
          .option('--sources <list>', 'Comma-separated sources', listOf(['links', 'feeds', 'sitemaps']));
        break;
      case 'links':
        choice(cmd, 'view', ['unique', 'occurrences']);
        choice(cmd, 'type', ['all', 'internal', 'external']);
        num(cmd, 'wait-sec', 1, 85);
        cmd.option('--no-wait', 'Return the 202 receipt');
        break;
      case 'check':
        cmd.alias('live-check').option('--link-to <target>');
        break;
      case 'bot-view':
        cmd.option('--agents <list>', 'Crawler names or groups').option('--rendered');
        break;
      case 'brand': {
        cmd.option('--styleguide').option('--roles');
        const search = param(cmd.command('search <name>').description('Find a brand by name'));
        num(search, 'limit', 1, 10);
        search
          .option('--verify')
          .option('--country <iso2>', 'Country code', (s) =>
            /^[a-z]{2}$/i.test(s) ? s : usage('Expected ISO2 country'),
          );
        get(search, path + '/search', '1 + 5/open', 'name', 'limit verify country');
        break;
      }
      case 'tech':
        cmd.option('--include-unsure');
        break;
    }
    route(cmd, 'GET', path, cost, ([arg], f, client) => {
      const q = query(f, keys);
      for (const [k, v] of Object.entries(target(key, arg!))) q.set(k, v);
      if (f.screenshotOut && !f.screenshot) usage('--screenshot-out requires --screenshot');
      if (name === 'links')
        return {
          path,
          query: q,
          waitFor: f.wait ? 'links' : undefined,
          seconds: client.ctx.timeout || Number(f.waitSec ?? 60) + 15,
        };
      const timed = name !== 'tech';
      if (f.timeout !== undefined && timed) q.set('timeout', String(integer(f.timeout, '--timeout', 1, 60)));
      const seconds =
        timed && f.timeout !== undefined
          ? Number(f.timeout) + 15
          : client.ctx.timeout || (name === 'map' ? 45 : 35);
      return { path, query: q, kind: name, seconds };
    });
    batch(cmd, path, key, cost, keys);
  }
  const sites = param(
    pageOptions(root.command('sites-using <tool>').description('Find sites using a technology'), 1000),
  ).option('--include-unsure');
  get(sites, '/v1/sites-using', '1/2 sites', 'tool', 'includeUnsure limit cursor');
  get(
    param(sites.command('tools').description('List technologies')).option('--include-unsure'),
    '/v1/sites-using/tools',
    '0',
    '',
    'includeUnsure',
  );
  const ai = param(root.command('ai-crawlers <domain>').description('Inspect crawler access')).option(
    '--crawlers <list>',
  );
  get(ai, '/v1/ai-crawlers', '1', 'domain', 'crawlers');
  get(
    pageOptions(param(ai.command('sites <crawler>').description('List sites by crawler'))),
    '/v1/ai-crawlers/sites',
    '1/10 sites',
    'crawler',
    'limit cursor',
  );
  const suggest = root.command('suggest').description('Keyword autocomplete and batch jobs');
  for (const [engine, path] of Object.entries(engines)) {
    const cmd = suggest.command(engine + ' <query>').description('Get ' + engine + ' predictions');
    if (engine === 'bing') choice(cmd, 'market', markets);
    get(cmd, path, '1', 'query', 'market');
  }
  batch(suggest, '/v1/{engine}', 'query', '1');
}
