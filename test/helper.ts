import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { once } from 'node:events';
import type { TestContext } from 'node:test';

export async function temp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'rankfield-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
export interface Call {
  url: URL;
  method: string;
  headers: IncomingHttpHeaders;
  body: string;
}
export interface Result {
  status?: number;
  headers?: Record<string, string>;
  data?: unknown;
  raw?: string;
  delay?: number;
}
export async function mock(
  t: TestContext,
  handler: (call: Call, i: number) => Result = () => ({ data: { ok: true } }),
) {
  const calls: Call[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const call = {
      method: req.method!,
      url: new URL(req.url!, 'http://localhost'),
      headers: req.headers,
      body,
    };
    calls.push(call);
    const r = handler(call, calls.length - 1);
    if (r.delay) await new Promise((resolve) => setTimeout(resolve, r.delay));
    res.writeHead(r.status ?? 200, {
      'content-type': 'application/json',
      'x-request-id': 'test-id',
      ...r.headers,
    });
    res.end(r.raw ?? JSON.stringify(r.data ?? {}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('No address');
  const base = 'http://127.0.0.1:' + addr.port;
  const dir = await temp(t);
  return {
    calls,
    dir,
    base,
    run: (args: string[], env: NodeJS.ProcessEnv = {}, stdin = '') =>
      run(dir, args, { RANKFIELD_BASE_URL: base, ...env }, stdin),
  };
}
export async function run(dir: string, args: string[], env: NodeJS.ProcessEnv = {}, stdin = '') {
  const child = spawn(process.execPath, [join(process.cwd(), 'dist/cli.js'), ...args], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: dir, APPDATA: dir, XDG_CONFIG_HOME: dir, ...env },
    timeout: 30000,
  });
  let out = '',
    err = '';
  child.stdout.setEncoding('utf8').on('data', (s) => (out += s));
  child.stderr.setEncoding('utf8').on('data', (s) => (err += s));
  child.stdin.end(stdin);
  const [code] = await once(child, 'close');
  return { out, err, code };
}
