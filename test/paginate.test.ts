import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mock } from './helper.js';

test('cap and exact resume cursor, raw pages, repeated filters', async (t) => {
  const { run, calls } = await mock(t, (_, i) => ({ data: { items: [{ i }], nextCursor: 'a+' + i } }));
  const r = await run([
    'backlinks',
    'list',
    'x',
    '--param',
    'a=1',
    '--param',
    'a=2',
    '--all',
    '--max-pages',
    '2',
    '--json',
  ]);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).length, 2);
  assert.match(r.err, /--cursor "a\+1"/);
  assert.equal(calls[1]?.url.searchParams.get('cursor'), 'a+0');
  assert.deepEqual(calls[1]?.url.searchParams.getAll('a'), ['1', '2']);
  assert.equal(calls.length, 2);
});
test('guard duplicate and empty cursors even when unlimited', async (t) => {
  const { run, calls } = await mock(t, (_, i) => ({ data: { items: [i], cursor: i < 2 ? 'same' : '' } }));
  const args = ['api', '/v1/list', '--paginate', '--max-pages', '0', '--jsonl'];
  const r = await run(args);
  assert.equal(r.out, '0\n1\n');
  assert.match(r.err, /repeated/);
  assert.equal((await run(args)).out, '2\n');
  assert.equal(calls.length, 3);
});

test('snake-case cursor with empty intermediate page and atomic JSONL file', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const { run, calls, dir } = await mock(t, (_, i) => ({
    data: { items: i ? [{ i }] : [], next_cursor: i < 2 ? String(i + 1) : null },
  }));
  const r = await run(['backlinks', 'list', 'x', '--all', '--jsonl', '-o', 'list.jsonl']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, '');
  assert.equal(calls.length, 3);
  assert.equal(await readFile(dir + '/list.jsonl', 'utf8'), '{"i":1}\n{"i":2}\n');
});
test('default 10-page cap', async (t) => {
  const { run, calls } = await mock(t, (_, i) => ({ data: { items: [{ i }], nextCursor: String(i + 1) } }));
  const result = await run(['sites-using', 'x', '--all']);
  assert.equal(result.code, 0, result.err);
  assert.equal(calls.length, 10);
  assert.equal(JSON.parse(result.out).length, 10);
  assert.match(result.err, /--cursor "10"/);
});
