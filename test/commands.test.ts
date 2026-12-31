import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { mock } from './helper.js';

const cases: [string, string, string?, unknown?][] = [
  [
    'scrape https://x.org --scope main --include links,images --keep-tracking-params --max-age 3 --query foo --passage-chars 201 --max-passages 2 --render always --timeout 10',
    'scrape?url=https://x.org&scope=main&include=links,images&keepTrackingParams=true&maxAge=3&query=foo&passageChars=201&maxPassages=2&render=always&timeout=10',
  ],
  [
    'map x.org --crawl 3 --limit 10 --subdomains --sources links,feeds --search seo',
    'map?domain=x.org&crawl=3&limit=10&subdomains=true&sources=links,feeds&search=seo',
  ],
  ['map https://x.org/a', 'map?url=https://x.org/a'],
  [
    'links x --view unique --type external --wait-sec 33 --max-age 60',
    'html/link-extraction?url=x&view=unique&type=external&wait=33&maxAge=60',
  ],
  ['live-check x --link-to y', 'live-checks?url=x&linkTo=y'],
  ['bot-view x --agents GPTBot,ClaudeBot --rendered', 'bot-view?url=x&agents=GPTBot,ClaudeBot&rendered=true'],
  [
    'brand x --styleguide --roles --viewport mobile',
    'brand?domain=x&styleguide=true&roles=true&viewport=mobile',
  ],
  [
    'brand search test --country us --limit 2 --verify',
    'brand/search?name=test&country=us&limit=2&verify=true',
  ],
  ['tech x --include-unsure', 'tech?domain=x&includeUnsure=true'],
  [
    'sites-using wp --include-unsure --limit 2 --cursor abc',
    'sites-using?tool=wp&includeUnsure=true&limit=2&cursor=abc',
  ],
  ['sites-using tools --param q=abc', 'sites-using/tools?q=abc'],
  ['ai-crawlers x --crawlers all', 'ai-crawlers?domain=x&crawlers=all'],
  ['ai-crawlers sites GPTBot --param tld=com', 'ai-crawlers/sites?crawler=GPTBot&tld=com'],
  ['suggest bing test --market en-NG', 'bing/suggest?query=test&market=en-NG'],
  ['suggest ddg test', 'ddg/suggest?query=test'],
  ['suggest yahoo test', 'yahoo/search-predictions?query=test'],
  [
    'audit start x --max-pages 20 --sources sitemaps,urls --urls-file urls.txt --no-external --no-resources --mode status --speed 2 --sample --previous a --subdomains',
    'site-audit',
    'POST',
    {
      domain: 'x',
      maxPages: 20,
      sources: ['sitemaps', 'urls'],
      urls: ['https://x.org/a'],
      checkExternal: false,
      checkResources: false,
      mode: 'status',
      speed: 2,
      sample: true,
      previous: 'a',
      subdomains: true,
    },
  ],
  ['audit list', 'site-audit'],
  ['audit status a', 'site-audit/a'],
  ['audit issue a title --limit 2', 'site-audit/a/issues/title?limit=2'],
  ['audit diff a b', 'site-audit/a/diff/b'],
  ['audit cancel a', 'site-audit/a/cancel', 'POST'],
  ['audit links a --filters', 'site-audit/a/links/filters'],
  ['audit pages a --filter status=404', 'site-audit/a/pages?status=404'],
  ['strength x', 'domains/x/site-strength'],
  ['domains referring x', 'domains/x/referring-domains'],
  ['domains profile x', 'domains/x/referrer-profile'],
  ['domains outbound x --cursor x', 'domains/x/outbound-domains?cursor=x'],
  [
    'domains referrers x --min-strength 20 --sort strength_desc',
    'domains/x/referrers?minSiteStrength=20&sort=strength_desc',
  ],
  ['domains networks x --group-by ip', 'referring-networks?target=x&group_by=ip'],
  ['domains export status a', 'jobs/a'],
  ['domains export resume a', 'jobs/a/resume', 'POST'],
  ['domains export cancel a', 'jobs/a', 'DELETE'],
  ['backlinks list x --kind text --param dofollow=true', 'backlinks?target=x&kind=text&dofollow=true'],
  ['backlinks domains x', 'backlinks/referring-domains?target=x'],
  ['backlinks linked x', 'backlinks/linked-domains?target=x'],
  ['backlinks broken x --http-code 4xx', 'backlinks/broken?target=x&http_code=4xx'],
  ['backlinks gap x --competitors a,b', 'backlinks/link-gap?target=x&competitors=a,b'],
  ['backlinks ips x', 'backlinks/referring-ips?target=x'],
  ['backlinks bulk a b', 'backlinks/bulk?targets=a,b'],
  ['backlinks metrics a b', 'backlinks/domain-metrics?targets=a,b'],
  ['internal-links list x --mode all', 'internal-links?target=x&mode=all'],
  ['news journalist j', 'news/journalist/j'],
  ['news outlets x', 'news/outlets?q=x'],
  ['news journalists x', 'news/journalists?q=x'],
  [
    'news match --title hi --text @urls.txt',
    'news/match',
    'POST',
    { title: 'hi', text: 'https://x.org/a\n' },
  ],
  ['newsletters profile abc', 'newsletters/profile?newsletter=abc'],
  ['newsletters contacts abc', 'newsletters/contacts?newsletter=abc'],
  ['newsletters sponsors --brand x', 'newsletters/sponsors?brand=x'],
  ['newsletters trending --period week --industry ai', 'newsletters/trending?period=week&industry=ai'],
  ['newsletters trends ai', 'newsletters/trends?q=ai'],
  ['newsletters match x --limit 4', 'newsletters/match?newsletter=x&limit=4'],
  ['podcasts episodes x', 'podcasts/episodes?q=x'],
  ['podcasts lookup --apple-id 2', 'podcasts/lookup?appleId=2'],
  ['podcasts lookup --feed x', 'podcasts/lookup?feedUrl=x'],
  ['podcasts people x', 'podcasts/people?q=x'],
  ['podcasts person a', 'podcasts/person/a'],
  ['podcasts show a', 'podcasts/show/a'],
  ['podcasts match --title hi --text hello', 'podcasts/match', 'POST', { title: 'hi', text: 'hello' }],
  ['podcasts contacts a', 'podcasts/contacts?show=a'],
  ['podcasts trending --country us --chart episodes', 'podcasts/trending?country=us&chart=episodes'],
  ['api /v1/future -q key1=value -q foo=x=y', 'future?key1=value&foo=x=y'],
  ['api POST /v1/future -d - -H X-Test:hi -i', 'future', 'POST', { a: 1 }],
];
for (const op of 'summary issues pages links redirects duplicates orphans templates sitemaps structure log history export'.split(
  ' ',
))
  cases.push(['audit ' + op + ' a', 'site-audit/a/' + op]);
for (const op of 'summary anchors pages history concentration'.split(' '))
  cases.push(['backlinks ' + op + ' x', 'backlinks/' + op + '?target=x']);
for (const op of ['anchors', 'pages'])
  cases.push(['internal-links ' + op + ' x', 'internal-links/' + op + '?target=x']);
for (const name of ['news', 'newsletters', 'podcasts']) {
  cases.push([
    name + ' search x --limit 2 --cursor a --param lang=en',
    name + '/search?q=x&limit=2&cursor=a&lang=en',
  ]);
  cases.push([name + ' mentions x', name + '/mentions?domain=x']);
}
for (const [command, path, method = 'GET', body] of cases) {
  test(command, async (t) => {
    const { run, dir, calls } = await mock(t);
    await writeFile(join(dir, 'urls.txt'), 'https://x.org/a\n');
    const r = await run([...command.split(' '), '--json'], {}, '{"a":1}');
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out), { ok: true });
    assert.equal(calls.length, 1);
    const actual = calls[0]!;
    const expected = new URL('http://localhost/v1/' + path);
    assert.equal(actual.url.pathname, expected.pathname);
    assert.equal(actual.method, method);
    assert.deepEqual([...actual.url.searchParams].sort(), [...expected.searchParams].sort());
    assert.deepEqual(actual.body ? JSON.parse(actual.body) : undefined, body);
    if (command.includes('-H')) {
      assert.equal(actual.headers['x-test'], 'hi');
      assert.match(r.err, /x-request-id: test-id/);
    }
  });
}
for (const [name, path, key] of [
  ['map', 'map', 'domain'],
  ['tech', 'tech', 'domain'],
  ['brand', 'brand', 'domain'],
  ['check', 'live-checks', 'url'],
  ['scrape', 'scrape', 'url'],
  ['bot-view', 'bot-view', 'url'],
  ['links', 'html/link-extraction', 'urls'],
  ['suggest', 'bing/suggest', 'queries'],
  ['suggest', 'ddg/suggest', 'queries'],
  ['suggest', 'yahoo/search-predictions', 'queries'],
] as const) {
  test('batch lifecycle ' + path, async (t) => {
    const { calls, run } = await mock(t);
    const engine = name === 'suggest' ? [path.split('/')[0]!] : [];
    const args = [name, 'batch', ...engine, 'a', 'b'];
    const result = await run(args);
    assert.equal(result.code, 0, result.err);
    const call = calls[0]!;
    assert.equal(call.method, 'POST');
    assert.equal(call.url.pathname, '/v1/' + path + '/jobs');
    assert.match(String(call.headers['idempotency-key']), /^[a-f0-9-]{36}$/);
    assert.deepEqual(
      JSON.parse(call.body),
      key === 'queries' || key === 'urls'
        ? { [key]: ['a', 'b'] }
        : { items: [{ [key]: 'a' }, { [key]: 'b' }] },
    );
    for (const action of ['status', 'results', 'cancel']) {
      const res = await run([name, 'job', action, ...engine, 'abc']);
      if (name === 'links' && action === 'cancel') {
        assert.equal(res.code, 2);
        continue;
      }
      assert.equal(res.code, 0, res.err);
      assert.equal(
        calls.at(-1)?.url.pathname,
        call.url.pathname + '/abc' + (action === 'status' ? '' : '/' + action),
      );
      assert.equal(calls.at(-1)?.method, action === 'cancel' ? 'POST' : 'GET');
    }
  });
}
test('screenshot, raw JSON, Markdown and map pipes', async (t) => {
  const data = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
  const { run, dir } = await mock(t, () => ({
    data: { content: { markdown: '# Example' }, screenshot: { data }, urls: [{ url: 'https://x' }] },
  }));
  const args = ['scrape', 'https://x', '--screenshot', 'viewport', '--screenshot-out', 'image.webp'];
  assert.equal((await run(args)).out, '# Example\n');
  assert.deepEqual(await readFile(join(dir, 'image.webp')), Buffer.from(data, 'base64'));
  assert.equal(JSON.parse((await run([...args, '--json'])).out).screenshot.data, data);
  assert.equal((await run(['map', 'x'])).out, 'https://x\n');
});
test('skill print, dry-run, safe install and overwrite guard', async (t) => {
  const { run, dir, calls } = await mock(t);
  const print = await run(['skill', 'print']);
  assert.match(print.out, /name: rankfield/);
  const args = ['skill', 'install', '--target', 'all', '--project'];
  const dry = await run([...args, '--dry-run', '--json']);
  assert.equal(JSON.parse(dry.out).length, 4);
  assert.deepEqual(await readdir(dir), []);
  assert.equal((await run(args)).code, 0);
  const path = join(dir, '.codex/skills/rankfield/SKILL.md');
  assert.equal(await readFile(path, 'utf8'), print.out);
  await writeFile(path, 'custom');
  assert.equal((await run(args)).code, 2);
  assert.equal(await readFile(path, 'utf8'), 'custom');
  assert.equal(calls.length, 0);
});
test('CSV preserves multiline values, text normalizes predictions and unknown graph counts', async (t) => {
  const { run } = await mock(t, (_, i) => ({
    data: [
      { items: [{ text: 'foo,"bar"\nbaz' }, { extra: 2 }] },
      { predictions: ['alpha', 'beta'] },
      { inGraph: false, links: 0 },
    ][i],
  }));
  assert.equal(
    (await run(['news', 'search', 'x', '--csv'])).out,
    'text,extra\r\n"foo,""bar""\nbaz",\r\n,2\r\n',
  );
  assert.equal((await run(['suggest', 'yahoo', 'x', '--format', 'text'])).out, 'alpha\nbeta\n');
  assert.equal((await run(['strength', 'x', '--format', 'table'])).out, 'Not in Rankfield link graph yet\n');
});
test('credits distinguish legacy calls from billing credits', async (t) => {
  const { run } = await mock(t, () => ({
    data: { keyless: { remaining: 7, resetsIn: 1800, note: '20 calls an hour' } },
  }));
  const r = await run(['credits', '--json']);
  assert.equal(JSON.parse(r.out).callsRemaining, 7);
});
test('tech with DNS/TLS detections succeeds even when homepage is challenged; empty blocked exits 6', async (t) => {
  const { run } = await mock(t, (_, i) => ({
    data:
      i === 0
        ? {
            domain: 'g2.com',
            liveHttpStatus: 'challenged',
            blocked: { vendor: 'cloudflare', challenged: true },
            technologies: [{ id: 'cloudflare', name: 'Cloudflare', categories: ['cdn'], version: null, sure: true, tiers: ['LIVE_DNS'] }],
          }
        : {
            domain: 'blocked.example',
            liveHttpStatus: 'challenged',
            blocked: { vendor: 'cloudflare', challenged: true },
            technologies: [],
          },
  }));
  const ok = await run(['tech', 'g2.com', '--json']);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.err, /DNS\/TLS/);
  assert.equal(JSON.parse(ok.out).technologies.length, 1);
  const fail = await run(['tech', 'blocked.example', '--json']);
  assert.equal(fail.code, 6);
});
test('backlinks pages and history reject unsupported --limit locally; sites-using tools shows --include-unsure', async (t) => {
  const { run, calls } = await mock(t);
  assert.equal((await run(['backlinks', 'pages', 'example.com', '--limit', '5'])).code, 2);
  assert.equal((await run(['backlinks', 'history', 'example.com', '--limit', '5'])).code, 2);
  assert.equal(calls.length, 0);
  const help = await run(['sites-using', 'tools', '--help']);
  assert.equal(help.code, 0);
  assert.match(help.out, /--include-unsure/);
});
test('human table mode renders crisp summaries for backlinks summary, brand, tech, and bot-view', async (t) => {
  const { run } = await mock(t, (_, i) => ({
    data: [
      {
        target: 'tryanalyze.ai',
        site_strength: 43,
        backlinks: 974,
        referring_domains: 330,
        referring_domains_dofollow: 220,
        referring_domains_nofollow: 110,
        anchors: 622,
        history: [{ date: '2026-05-21', referring_domains: 13 }],
        top_referring_domains: [{ domain: 'dageno.ai', backlinks: 59 }],
        top_anchors: [{ anchor: 'Analyze AI', backlinks: 37 }],
      },
      {
        domain: 'stripe.com',
        colors: {},
        fonts: [{ family: 'sohne-var' }],
        profile: {
          name: { value: 'Stripe' },
          description: { value: 'Payments' },
          palette: [{ hex: '#635bff', role: 'primary' }],
          logos: [{ type: 'logo', url: 'data:image/svg+xml,' + 'A'.repeat(400) }],
          social: [{ network: 'x', url: 'https://x.com/stripe' }],
        },
      },
      {
        domain: 'stripe.com',
        liveHttpStatus: 'ok',
        technologies: [{ name: 'Amazon Route 53', categories: ['dns-provider'], version: null, sure: true, tiers: ['LIVE_DNS'], evidence: [{ giant: true }] }],
      },
      {
        url: 'https://example.org/',
        robotsTxt: {},
        summary: { robotsTxt: 'missing', allowed: 2, blocked: 0 },
        companies: [{ company: 'OpenAI', agents: [{ token: 'GPTBot', purpose: 'aiTraining', allowed: true, page: { rule: 'default' } }] }],
      },
    ][i],
  }));
  const bl = await run(['backlinks', 'summary', 'tryanalyze.ai', '--format', 'table']);
  assert.equal(bl.code, 0);
  assert.match(bl.out, /Site Strength 43/);
  assert.match(bl.out, /Backlinks 974/);
  assert.match(bl.out, /dageno\.ai/);

  const br = await run(['brand', 'stripe.com', '--format', 'table']);
  assert.equal(br.code, 0);
  assert.match(br.out, /Stripe/);
  assert.match(br.out, /\[inline SVG\]/);
  assert.ok(!br.out.includes('A'.repeat(50)));

  const te = await run(['tech', 'stripe.com', '--format', 'table']);
  assert.equal(te.code, 0);
  assert.match(te.out, /Amazon Route 53/);
  assert.ok(!te.out.includes('giant'));

  const bv = await run(['bot-view', 'https://example.org', '--format', 'table']);
  assert.equal(bv.code, 0);
  assert.match(bv.out, /GPTBot/);
  assert.match(bv.out, /allowed=2/);
});
