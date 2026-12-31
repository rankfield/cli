import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { once } from 'node:events';
import { clean, usage } from './errors.js';

export async function atomic(path: string, data: string | Buffer | AsyncIterable<Uint8Array>) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), '.rankfield-' + randomUUID());
  try {
    await pipeline(
      typeof data === 'string' || Buffer.isBuffer(data) ? [data] : data,
      createWriteStream(tmp, { flags: 'wx', mode: 0o600 }),
    );
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
export async function write(path: string | undefined, text: string, secret = false) {
  const data = secret ? text : text.replace(/ls_[A-Za-z0-9_-]{43}/g, clean);
  if (path) await atomic(path, data);
  else if (!process.stdout.write(data)) await once(process.stdout, 'drain');
}
export async function input(path: string) {
  if (path !== '-') return readFile(path, 'utf8');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString();
}
export async function lines(args: string[], max: number) {
  const first = args[0]!;
  let values = args;
  if (args.length === 1 && !/^https?:\/\//i.test(first)) {
    try {
      values = (await input(first.replace(/^@/, '')))
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || first.startsWith('@') || first.startsWith('/'))
        throw e;
    }
  }
  if (!values.length || values.length > max) usage('Expected 1 to ' + max + ' items');
  return values;
}

// Keep the last possible partial key across chunk boundaries. Latin-1 maps one
// character per byte so binary content and split UTF-8 sequences round-trip.
export async function* redactStream(source: AsyncIterable<Buffer>) {
  let tail = '';
  for await (const chunk of source) {
    const data = (tail + chunk.toString('latin1')).replace(/ls_[A-Za-z0-9_-]{43}/g, clean);
    const boundary = Math.max(0, data.length - 45);
    if (boundary) yield Buffer.from(data.slice(0, boundary), 'latin1');
    tail = data.slice(boundary);
  }
  if (tail) yield Buffer.from(tail, 'latin1');
}
