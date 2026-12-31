import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mock } from './helper.js';
import { retryMs, urlFor } from '../src/client.js';

const args = ['strength', 'x.org', '--json'];
test('HTTP failures have deterministic exits, no stdout or retries, and request IDs', async (t) => {
  const cases: [number, string, number][] = [
    [400, 'invalid_input', 2],
    [401, 'unauthorized', 3],
    [402, 'payment_required', 4],
    [403, 'robots_disallowed', 6],
    [404, 'not_found', 2],
    [409, 'conflict', 2],
    [413, 'large', 2],
    [415, 'unsupported_content_type', 6],
    [422, 'fetch_failed', 6],
    [429, 'keyless_daily_limit', 4],
    [429, 'busy', 5],
    [500, 'internal', 1],
    [503, 'unavailable', 5],
  ];
  const { run, calls } = await mock(t, (_, i) => ({
    status: cases[i]![0],
    data: { error: { code: cases[i]![1], message: 'diagnostic' } },
    headers: { 'retry-after': '120' },
  }));
  for (const [status, , exit] of cases) {
    const r = await run([...args, '--no-retry', '--quiet']);
    assert.equal(r.code, exit, String(status) + r.err);
    assert.equal(r.out, '');
    assert.match(r.err, /test-id/);
  }
  assert.equal(calls.length, cases.length);
});
test('Retry-After controls idempotent retries only', async (t) => {
  const { run, calls } = await mock(t, (_, i) =>
    [1, 4].includes(i)
      ? { data: { ok: true } }
      : {
          status: 429,
          headers: { 'retry-after': i === 5 ? '120' : i === 3 ? '0' : '1' },
          data: { code: 'busy' },
        },
  );
  const start = Date.now();
  const r = await run(args);
  assert.equal(r.code, 0, r.err);
  assert.ok(Date.now() - start >= 1000);
  assert.match(r.err, /retrying/);
  const post = ['api', 'POST', '/v1/test', '-d', '{}'];
  assert.equal((await run(post)).code, 5);
  assert.equal(calls.length, 3);
  assert.equal((await run([...post, '--idempotency-key', 'foo'])).code, 0);
  assert.equal(calls[4]?.headers['idempotency-key'], 'foo');
  const long = await run(args);
  assert.equal(long.code, 5);
  assert.match(long.err, /120 seconds/);
  assert.equal(calls.length, 6);
  assert.ok(retryMs(new Date(Date.now() + 5000).toUTCString())! > 3000);
});
test('timeout after retries', async (t) => {
  const { run } = await mock(t, () => ({ delay: 1200 }));
  const r = await run([...args, '--timeout', '1', '--no-retry']);
  assert.equal(r.code, 5, r.err);
});
test('URLs cannot forward credentials or follow untrusted redirects', async (t) => {
  for (const path of [
    '//evil.test',
    'https://evil.test/v1',
    '/v1?api_key=x',
    '/v1?token=a',
    '/v1?other=ls_' + 'x'.repeat(43),
  ])
    assert.throws(() => urlFor('https://api.rankfield.dev', path));
  const { run, calls } = await mock(t, () => ({
    status: 302,
    headers: { location: 'https://example.org/' },
  }));
  assert.equal((await run(args)).code, 1);
  assert.equal(calls.length, 1);
});
test('headers and notice stay on stderr, raw JSON stays byte-exact', async (t) => {
  const raw = '{"number": 1234567890123456789,"unknown":true}';
  const { run } = await mock(t, () => ({
    raw,
    headers: {
      'x-rankfield-credits-remaining': '4',
      'x-rankfield-charged': '0',
      'x-rankfield-facts': 'found=1',
      'x-rankfield-cache': 'hit',
      'x-rankfield-notice': 'notice text',
    },
  }));
  const r = await run([...args, '-v']);
  assert.equal(r.out, raw + '\n');
  for (const term of [
    '4 credits remaining',
    '0 credits charged',
    '[0 credits]',
    'found=1',
    'hit',
    'notice text',
    'test-id',
    'GET http',
    '200',
  ])
    assert.ok(r.err.includes(term), term);
  assert.equal((await run([...args, '-q'])).err, '');
});
test('empty x-rankfield-credits-remaining header does not trigger false low-balance warning', async (t) => {
  const { run } = await mock(t, () => ({
    data: { domain: 'example.com', siteStrength: 90 },
    headers: { 'x-rankfield-credits-remaining': '' },
  }));
  const r = await run(args);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.err, '');
  const c = await run(['credits', '--json']);
  assert.equal(c.code, 1);
});
test('blocked and origin statuses preserve the answer', async (t) => {
  const { run } = await mock(t, (_, i) => ({
    data: i === 0 ? { blocked: { reason: 'bot' } } : { status: 404, content: { markdown: 'Missing' } },
  }));
  const cmd = ['scrape', 'https://example.org'];
  const blocked = await run([...cmd, '--json']);
  assert.equal(blocked.code, 6);
  assert.equal(JSON.parse(blocked.out).blocked.reason, 'bot');
  assert.equal((await run(cmd)).code, 0);
  assert.equal((await run([...cmd, '--fail-on-http-error'])).code, 6);
});

test('keys split across streaming chunks stay private without changing UTF-8', async () => {
  const { redactStream } = await import('../src/io.js');
  const key = 'ls_' + 'z'.repeat(43);
  async function* stream() {
    for (const byte of Buffer.from('café ' + key + ' / 例')) yield Buffer.from([byte]);
  }
  const parts = [];
  for await (const part of redactStream(stream())) parts.push(part);
  assert.equal(Buffer.concat(parts).toString(), 'café ls_zzzz...zzzz / 例');
});
test('server diagnostics and notices redact keys', async (t) => {
  const key = 'ls_' + 'x'.repeat(43);
  const { run } = await mock(t, () => ({
    status: 401,
    data: { message: key },
    headers: { 'x-rankfield-notice': key },
  }));
  const r = await run([...args, '--api-key', key, '--verbose']);
  assert.equal(r.code, 3);
  assert.ok(!(r.out + r.err).includes(key));
  assert.match(r.err, /rankfield auth login/);
});
