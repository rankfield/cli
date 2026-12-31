import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import type { Command } from 'commander';
import { Client } from '../client.js';
import { apiKey, configPath, loadStore, resolveConfig, saveStore, type Global } from '../config.js';
import { clean, record, usage, RankfieldError } from '../errors.js';
import { emit, local } from '../format.js';
import { input, write } from '../io.js';

const dashboard = 'https://dashboard.rankfield.dev';
async function promptKey() {
  process.stderr.write('Get your API key at ' + dashboard + '\n');
  if (!process.stdin.isTTY || !process.stderr.isTTY) usage('Use --key-stdin for non-interactive login.');
  if (
    !process.env.SSH_CONNECTION &&
    !process.env.SSH_TTY &&
    (process.platform !== 'linux' || process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
  ) {
    const app =
      process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
    const child = spawn(app, [dashboard], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  }
  const hidden = new Writable({
    write(_chunk, _encoding, cb) {
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output: hidden, terminal: true, historySize: 0 });
  process.stderr.write('API key (hidden) > ');
  const controller = new AbortController();
  rl.once('SIGINT', () => controller.abort());
  try {
    return await rl.question('', { signal: controller.signal });
  } finally {
    rl.close();
    process.stderr.write('\n');
  }
}
async function verify(client: Client) {
  const response = await client.send({ path: '/v1/domains/example.com/site-strength' });
  const keyless = record(record(response.data).keyless);
  if (client.ctx.key && (keyless.remaining != null || !response.data || typeof response.data !== 'object'))
    throw new RankfieldError('The server did not confirm authenticated access.', 3);
  const rawLeft = response.headers.get('x-rankfield-credits-remaining')?.trim();
  const left = rawLeft ? rawLeft : null;
  if (left == null && keyless.remaining != null && /calls an hour/.test(String(keyless.note)))
    return { callsRemaining: keyless.remaining, resetsIn: keyless.resetsIn, note: keyless.note };
  return left == null && keyless.remaining == null ? {} : { creditsRemaining: left ?? keyless.remaining };
}
export function auth(root: Command) {
  const group = root.command('auth').description('Manage API keys and profiles');
  for (const op of ['login', 'set', 'status', 'logout', 'token', 'credits']) {
    const cmd =
      op === 'credits'
        ? root.command('credits').description('Check balance via a Site Strength request (1 credit)')
        : group
            .command(op + (op === 'set' ? ' [key]' : ''))
            .description(
              (
                {
                  login: 'Verify and store a key',
                  set: 'Store a key locally',
                  status: 'Show the active source and masked key',
                  logout: 'Forget this profile',
                  token: 'Print the raw key (sensitive)',
                } as Record<string, string>
              )[op]!,
            );
    if (['login', 'set'].includes(op)) cmd.option('--key-stdin', 'Read the key from stdin');
    if (op === 'status') cmd.option('--check', 'Verify online (1 credit)');
    cmd.action(async () => {
      const g = cmd.optsWithGlobals<Global & { keyStdin?: boolean; check?: boolean }>();
      const store = await loadStore();
      if (op === 'set' || op === 'login') {
        const supplied = g.keyStdin ? await input('-') : (cmd.args[0] ?? g.apiKey ?? (await promptKey()));
        g.apiKey = apiKey(supplied);
      }
      const ctx = resolveConfig(g, store);
      const client = new Client(ctx);
      if (op === 'token') {
        if (!ctx.key) throw new RankfieldError('No key. Run rankfield auth login.', 3);
        return write(ctx.output, ctx.key + '\n', true);
      }
      const balance = op === 'login' || op === 'credits' || g.check ? await verify(client) : {};
      let data: object = {
        source: ctx.source,
        profile: ctx.profile,
        key: ctx.key ? clean(ctx.key) : null,
        baseUrl: ctx.baseUrl,
        config: configPath(),
        ...balance,
      };
      if (op === 'credits') {
        if (!Object.keys(balance).length)
          throw new RankfieldError('No credits balance returned by the gateway.');
        data = balance;
      }
      if (op === 'logout' || op === 'set' || op === 'login') {
        if (op === 'logout') delete store.profiles[ctx.profile];
        else store.profiles[ctx.profile] = ctx.key!;
        await saveStore(store);
        data = {
          profile: ctx.profile,
          stored: op !== 'logout',
          ...(op === 'logout' ? {} : { key: clean(ctx.key!) }),
          ...balance,
        };
      }
      await emit(client, [local(data)]);
    });
  }
}
