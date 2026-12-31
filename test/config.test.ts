import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { mock } from './helper.js';

test('profiles, auth order, file modes and masking', async (t) => {
  const { dir, calls, run } = await mock(t, () => ({ headers: { 'x-rankfield-credits-remaining': '500' } }));
  const a = 'ls_' + 'A'.repeat(43),
    b = 'ls_' + 'B'.repeat(43),
    c = 'ls_' + 'C'.repeat(43);
  const args = ['strength', 'test.org', '--profile', 'one'];
  const env = { RANKFIELD_API_KEY: b };
  assert.equal((await run(args)).code, 0);
  assert.equal(calls[0]?.headers.authorization, undefined);
  const login = await run(['auth', 'login', '--profile', 'one', '--key-stdin'], {}, 'Bearer ' + a + '\n');
  assert.equal(login.code, 0, login.err);
  assert.match(login.out, /ls_AAAA\.\.\.AAAA/);
  assert.equal(JSON.parse(login.out).creditsRemaining, '500');
  const folder = join(dir, 'rankfield');
  if (process.platform !== 'win32') {
    assert.equal((await stat(folder)).mode & 0o777, 0o700);
    assert.equal((await stat(join(folder, 'credentials.json'))).mode & 0o777, 0o600);
  }
  await run(args);
  await run(args, env);
  await run([...args, '--api-key', c], env);
  assert.deepEqual(
    calls.slice(1).map((x) => x.headers.authorization),
    [a, a, b, c].map((k) => 'Bearer ' + k),
  );
  const profile = { RANKFIELD_PROFILE: 'one' };
  const status = await run(['auth', 'status', '--check'], profile);
  assert.equal(JSON.parse(status.out).source, 'config');
  assert.ok(!status.out.includes(a));
  assert.equal((await run(['auth', 'token'], profile)).out, a + '\n');
  await run(['auth', 'logout'], profile);
  assert.equal(JSON.parse((await run(['auth', 'status'], profile)).out).source, 'keyless');
});
test('malformed keys, insecure origins, and invalid options fail before fetch', async (t) => {
  const { run, calls } = await mock(t);
  for (const args of [
    ['auth', 'set', 'bad'],
    ['strength', 'x', '--api-key', 'bad'],
    ['strength', 'x', '--base-url', 'http://example.org'],
    ['scrape', 'x', '--max-age', '-1'],
    ['map', 'x', '--crawl', '101'],
    ['brand', 'search', 'x', '--limit', '11'],
    ['scrape', 'x', '--render', 'sometimes'],
    ['backlinks', 'gap', 'x'],
  ]) {
    const r = await run(args);
    assert.equal(r.code, 2, args.join(' ') + r.err);
    assert.equal(r.out, '');
  }
  assert.equal(calls.length, 0);
});
test('configuration persists, reset keeps profile keys', async (t) => {
  const { run } = await mock(t);
  await run(['auth', 'set', 'ls_' + 'x'.repeat(43)]);
  await run(['config', 'set', 'maxRetries', '4']);
  assert.equal((await run(['config', 'get', 'maxRetries'])).out, '4\n');
  assert.equal(JSON.parse((await run(['config', 'list'])).out).maxRetries, 4);
  await run(['config', 'reset']);
  assert.equal((await run(['config', 'get', 'maxRetries'])).out, '2\n');
  assert.equal(JSON.parse((await run(['auth', 'status'])).out).source, 'config');
});
