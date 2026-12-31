import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mock } from './helper.js';

test('audit shortcut waits for nested job and displays only its summary', async (t) => {
  const { run, calls } = await mock(
    t,
    (_, i) =>
      [
        { status: 202, data: { audit: { id: 'job', status: 'queued' } } },
        {
          headers: { 'retry-after': '0' },
          data: {
            audit: {
              status: 'running',
              progress: { fetched: 2, queued: 1, etaSeconds: 5, pagesPerSecond: 3 },
            },
          },
        },
        { data: { audit: { status: 'done', counts: { health: { score: 84 } } } } },
        { data: { report: true } },
      ][i]!,
  );
  const r = await run(['audit', 'example.org', '--max-pages', '12', '--json']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out), { report: true });
  assert.match(r.err, /fetched 2 queued 1 pages\/s 3 ETA \(s\) 5/);
  assert.match(r.err, /health 84/);
  assert.equal(calls[3]?.url.pathname, '/v1/site-audit/job/summary');
});
test('links retries a running 200 after 202, honors no-wait', async (t) => {
  const { run, calls } = await mock(t, (_, i) =>
    i === 1
      ? { data: { status: 'running', pages: [], retryAfterMs: 1 } }
      : i === 2
        ? { data: { status: 'completed', pages: [1] } }
        : { status: 202, data: { resultsUrl: '/v1/read', status: 'running' } },
  );
  const r = await run(['links', 'x']);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).status, 'completed');
  assert.equal(calls[2]?.url.pathname, '/v1/read');
  assert.equal(JSON.parse((await run(['links', 'x', '--no-wait'])).out).status, 'running');
  assert.equal(calls.length, 4);
});
test('nested batch job, all results, safe output filenames', async (t) => {
  const { run, calls, dir } = await mock(t, (_, i) =>
    i === 0
      ? { status: 202, data: { job: { id: 'one', status: 'queued' } } }
      : i === 1
        ? { data: { job: { status: 'done' } } }
        : {
            data: {
              items: [{ index: i, result: { content: { markdown: 'page ' + i } } }],
              hasMore: i === 2,
              cursor: String(i),
            },
          },
  );
  const r = await run([
    'scrape',
    'batch',
    'https://a.org',
    'https://b.org',
    '--wait',
    '--out-dir',
    'pages',
    '--jsonl',
  ]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim().split('\n').length, 2);
  assert.equal(await readFile(join(dir, 'pages/00003.md'), 'utf8'), 'page 3');
  assert.equal(calls[3]?.url.searchParams.get('cursor'), '2');
});
test('timeout, canceled job, cross-origin rejection', async (t) => {
  const { run, calls } = await mock(t, (_, i) =>
    i === 0
      ? { status: 202, headers: { 'retry-after': '5' }, data: { id: 'one' } }
      : i === 1
        ? { status: 202, data: { id: 'one', status: 'canceled' } }
        : { status: 202, data: { resultsUrl: 'https://bad.example/path' } },
  );
  const args = ['audit', 'start', 'x', '--wait', '--timeout', '1'];
  assert.equal((await run(args)).code, 5);
  assert.equal((await run(args)).code, 1);
  assert.equal((await run(['links', 'x'])).code, 2);
  assert.equal(calls.length, 3);
});
test('streaming domain export follows status and writes the download', async (t) => {
  const { run, calls, dir } = await mock(t, (_, i) =>
    i === 0
      ? { status: 202, data: { id: 'x', statusUrl: '/v1/jobs/x' } }
      : i === 1
        ? { data: { status: 'completed' } }
        : { headers: { 'content-type': 'text/csv' }, raw: 'domain\na\n' },
  );
  const r = await run(['domains', 'referrers', 'example.org', '--csv', '--wait', '-o', 'rows/list.csv']);
  assert.equal(r.code, 0, r.err);
  assert.equal(calls[2]?.url.pathname, '/v1/jobs/x/download');
  assert.equal(await readFile(join(dir, 'rows/list.csv'), 'utf8'), 'domain\na\n');
  assert.equal(r.out, '');
});
