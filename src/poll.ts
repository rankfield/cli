import { setTimeout as sleep } from 'node:timers/promises';
import { type Client, type Reply, retryMs, urlFor } from './client.js';
import { RankfieldError, record } from './errors.js';

export type JobKind = 'audit' | 'batch' | 'links' | 'export';
function job(data: unknown) {
  const d = record(data);
  return record(d.audit ?? d.job ?? d);
}
export function follow(first: Reply, kind: JobKind, base: string) {
  const j = job(first.data);
  const id = j.id ?? j.jobId ?? j.auditId;
  const path = kind === 'links' ? j.resultsUrl : j.statusUrl;
  if (!path && (!id || id === '.' || id === '..')) throw new RankfieldError('Missing job ID or poll URL');
  return String(path ?? base + '/' + encodeURIComponent(String(id)));
}
export async function poll(client: Client, first: Reply, kind: JobKind, path: string, seconds: number) {
  urlFor(client.ctx.baseUrl, path);
  const deadline = Date.now() + seconds * 1000;
  let reply = first;
  for (;;) {
    const j = job(reply.data),
      p = record(j.progress);
    const status = String(j.status ?? j.state ?? '').toLowerCase();
    const id = reply.headers.get('x-request-id');
    const detail = id ? ' (request ' + id + ')' : '';
    if (['canceled', 'cancelled', 'failed', 'expired', 'error'].includes(status))
      throw new RankfieldError('Job ' + status + detail + ' ' + reply.raw);
    if (kind === 'links' && reply.status !== 202 && !['queued', 'running', 'pending'].includes(status))
      return reply;
    const progress = [
      ['fetched', p.fetched],
      ['queued', p.queued],
      ['pages/s', p.pagesPerSecond],
      ['ETA (s)', p.etaSeconds],
      ['health', record(record(j.counts).health).score],
      ['finished', j.finished ?? j.completed ?? j.done],
      ['total', j.total],
    ];
    client.log(
      [path, status, ...progress.filter(([, v]) => v != null).map(([k, v]) => k + ' ' + v)].join(' '),
    );
    if (
      ['completed', 'done', 'complete', 'succeeded', 'ready', 'finished'].includes(status) ||
      j.done === true
    )
      return reply;
    const delay =
      retryMs(reply.headers.get('retry-after')) ?? Number(j.retryAfterMs ?? (reply === first ? 0 : 2000));
    if (!Number.isFinite(delay) || delay < 0 || Date.now() + delay >= deadline)
      throw new RankfieldError('Polling timeout. Check ' + path + detail, 5);
    await sleep(delay);
    reply = await client.send({
      path,
      seconds: Math.max(0.001, Math.min(client.ctx.timeout || 90, (deadline - Date.now()) / 1000)),
    });
  }
}
