import { record } from './errors.js';
import type { Client, Reply, RequestSpec } from './client.js';

export async function* paginate(client: Client, spec: RequestSpec, first: Reply, max: number) {
  let page = first,
    count = 0;
  const query = new URLSearchParams(spec.query);
  const seen = new Set(query.getAll('cursor'));
  while (true) {
    yield page;
    count++;
    const last = record(page.data);
    const next =
      'nextCursor' in last ? last.nextCursor : 'next_cursor' in last ? last.next_cursor : last.cursor;
    if (last.hasMore === false || last.has_more === false || next == null || next === '') break;
    const cursor = String(next);
    if (seen.has(cursor)) {
      client.log('Stopped at repeated cursor ' + cursor);
      break;
    }
    if (max && count >= max) {
      client.log('Reached --max-pages ' + max + '. Resume with --cursor ' + JSON.stringify(cursor));
      break;
    }
    seen.add(cursor);
    query.set('cursor', cursor);
    page = await client.send({ ...spec, query });
  }
}
