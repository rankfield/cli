import { test } from 'node:test';
import assert from 'node:assert/strict';
import { temp, run } from './helper.js';

const checks = [
  ['strength', 'github.com', '--json'],
  ['scrape', 'https://example.org'],
  ['tech', 'stripe.com', '--json'],
  ['suggest', 'bing', 'seo tools', '--json'],
  ['bot-view', 'https://example.org', '--agents', 'GPTBot,ClaudeBot', '--json'],
  ['endpoints', 'backlinks'],
  ['skill', 'print'],
];
if (process.env.RANKFIELD_LIVE_TEST === '1')
  for (const args of checks) {
    test('live ' + args.join(' '), async (t) => {
      const { code, out, err } = await run(await temp(t), args, {
        RANKFIELD_BASE_URL: 'https://api.rankfield.dev',
      });
      assert.equal(code, 0, err);
      if (args.includes('--json')) {
        const data = JSON.parse(out);
        assert.ok(data && !data.error);
        if (args[0] === 'strength') assert.equal(typeof data.siteStrength, 'number');
        if (args[0] === 'tech') assert.equal(data.domain, 'stripe.com');
        if (args[0] === 'suggest') assert.ok(Array.isArray(data.suggestions));
        t.diagnostic(Object.keys(data).join(', ') + ' ' + JSON.stringify(data.keyless));
      } else {
        assert.match(
          out,
          args[0] === 'scrape'
            ? /^(?:# Example Domain\s+)?This domain is for use in documentation examples/
            : args[0] === 'endpoints'
              ? /backlinks\/summary/
              : /^---\nname: rankfield/,
        );
      }
      t.diagnostic(Buffer.byteLength(out) + ' bytes');
    });
  }
