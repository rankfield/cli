import type { Command } from 'commander';
import { choice, get, pageOptions, param, route, query } from '../catalog.js';
import { input } from '../io.js';
import { usage } from '../errors.js';

export function media(root: Command) {
  const groups = {
    news: 'search outlets journalists journalist mentions match',
    newsletters: 'search profile mentions sponsors trending trends match contacts',
    podcasts: 'search episodes show lookup people person mentions trending match contacts',
  };
  for (const [group, ops] of Object.entries(groups)) {
    const parent = root.command(group).description('Search ' + group + ' and look up sources');
    const nl = group === 'newsletters',
      news = group === 'news';
    for (const op of ops.split(' ')) {
      const path = '/v1/' + group + '/' + op;
      const pending =
        (news && ['journalists', 'journalist', 'match'].includes(op)) ||
        (nl && ['mentions', 'match'].includes(op)) ||
        (!news && !nl && op === 'match');
      const tag = pending ? ' [rollout pending]' : '';
      if (op === 'match' && !nl) {
        const cmd = parent
          .command('match')
          .description('Match an article to ' + group + tag)
          .requiredOption('--title <title>')
          .requiredOption('--text <text|@file>');
        route(cmd, 'POST', path, 'unlisted', async (_, f) => {
          const value = String(f.text);
          return {
            path,
            body: JSON.stringify({
              title: f.title,
              text: value.startsWith('@') ? await input(value.slice(1)) : value,
            }),
          };
        });
        continue;
      }
      if (['show', 'person', 'journalist'].includes(op)) {
        get(
          param(parent.command(op + ' <id>').description('Get a ' + op + tag)),
          path + '/{id}',
          news ? 'unlisted' : '1',
        );
        continue;
      }
      const key = ['lookup', 'sponsors', 'trending'].includes(op)
        ? ''
        : op === 'mentions'
          ? 'domain'
          : ['profile', 'match', 'contacts'].includes(op)
            ? nl
              ? 'newsletter'
              : 'show'
            : 'q';
      const cmd = param(
        parent
          .command(op + (key ? ' <' + (key === 'q' ? 'query' : key) + '>' : ''))
          .description(op + ' in ' + group + tag),
      );
      if (!['profile', 'contacts', 'lookup'].includes(op)) pageOptions(cmd);
      if (op === 'lookup')
        cmd
          .option('--apple-id <id>')
          .option('--url <url>')
          .option('--domain <domain>')
          .option('--feed <url>');
      if (op === 'sponsors') cmd.option('--newsletter <id>').option('--brand <domain>');
      if (op === 'trending') {
        if (nl) choice(cmd, 'period', ['day', 'week', 'month', '90days', 'all']).option('--industry <slug>');
        else choice(cmd, 'chart', ['shows', 'episodes']).option('--country <code>');
      }
      const cost = news
        ? op === 'journalists'
          ? 'unlisted'
          : '2/100 articles'
        : op === 'contacts'
          ? '5 if found'
          : nl
            ? ((
                {
                  search: '2 + 1/extra 100',
                  profile: '1',
                  sponsors: '5',
                  trending: '2',
                  trends: '2',
                } as Record<string, string>
              )[op] ?? 'unlisted')
            : ['lookup', 'trending'].includes(op)
              ? '1'
              : '2';
      route(cmd, 'GET', path, cost, ([value], f) => {
        const q = query(
          f,
          'limit cursor period industry country chart appleId url domain feed:feedUrl newsletter brand',
        );
        if (key) q.set(key, value!);
        const selectors =
          op === 'lookup'
            ? ['appleId', 'url', 'domain', 'feedUrl', 'podcastIndexId']
            : op === 'sponsors'
              ? ['newsletter', 'brand']
              : [];
        if (selectors.length && selectors.filter((k) => q.has(k)).length !== 1)
          usage('Choose one of ' + selectors.join(', '));
        return { path, query: q };
      });
    }
  }
}
