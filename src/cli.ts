#!/usr/bin/env node
import { Command, CommanderError, Option } from 'commander';
import { readFileSync } from 'node:fs';
import { catalog } from './catalog.js';
import { Client } from './client.js';
import { formats, resolveConfig, type Global } from './config.js';
import { clean, RankfieldError } from './errors.js';
import { emit, local } from './format.js';
import { web } from './commands/web.js';
import { graph } from './commands/graph.js';
import { media } from './commands/media.js';
import { audit } from './commands/audit.js';
import { api } from './commands/api.js';
import { auth } from './commands/auth.js';
import { config } from './commands/config.js';
import { skill } from './commands/skill.js';

const root = new Command('rankfield')
  .description('Rankfield • web data, SEO and media intelligence')
  .version(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  .exitOverride()
  .showHelpAfterError()
  .configureOutput({ writeErr: (s) => process.stderr.write(clean(s)) })
  .configureHelp({ showGlobalOptions: true })
  .option('--json', 'Preserve the raw JSON response')
  .addOption(new Option('--format <fmt>', 'Select output').choices(formats))
  .option('--csv', 'CSV output')
  .option('--jsonl', 'JSON Lines output')
  .option('-o, --output <path>', 'Write to a file atomically')
  .option('--api-key <key>', 'Prefer RANKFIELD_API_KEY to avoid shell history')
  .option('--profile <name>', 'Credential profile')
  .option('--base-url <url>', 'API origin')
  .option('--timeout <seconds>', 'Client deadline or web fetch budget (1–60 plus 15s buffer)')
  .option('--max-retries <n>', 'Transient retries (default 2)')
  .option('--no-retry', 'Disable retries')
  .option('-q, --quiet', 'Suppress operational messages')
  .option('-v, --verbose', 'Show request and billing details')
  .option('--no-color', 'Disable styling')
  .addHelpText(
    'after',
    '\nTry: rankfield scrape https://example.org > page.md\n     rankfield endpoints backlinks\n\nExit codes: 0 success, 1 network/server, 2 usage/not found, 3 auth,\n            4 credits, 5 capacity/timeout, 6 target blocked or failed.',
  );
for (const setup of [web, audit, graph, media, api, auth, config, skill]) setup(root);
const endpoints = root.command('endpoints [filter]').description('List API routes and credit costs offline');
endpoints.action(async () => {
  const opts = endpoints.optsWithGlobals<Global>();
  const filter = endpoints.args[0]?.toLowerCase() ?? '';
  const entries = catalog.filter((entry) => Object.values(entry).join(' ').toLowerCase().includes(filter));
  const ctx = resolveConfig(opts, { settings: {}, profiles: {} });
  if (ctx.format === 'auto') ctx.format = 'table';
  await emit(new Client(ctx), [local(entries)]);
});

process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') process.exit(0);
  process.stderr.write(clean(e.message) + '\n');
  process.exit(1);
});
try {
  const args = process.argv.slice(2);
  // Commander parses global options before child options. Reserve -q for query after api.
  const values = new Set([
    '--profile',
    '--api-key',
    '--base-url',
    '--format',
    '--timeout',
    '--max-retries',
    '--output',
    '-o',
  ]);
  let index = 0;
  while (args[index]?.startsWith('-')) index += values.has(args[index]!) ? 2 : 1;
  if (args[index] === 'api')
    for (let i = index + 1; i < args.length && args[i] !== '--'; i++)
      if (args[i] === '-q') args[i] = '--query';
  await root.parseAsync(args, { from: 'user' });
} catch (e) {
  if (e instanceof CommanderError) process.exitCode = e.exitCode === 0 ? 0 : 2;
  else {
    process.stderr.write('rankfield: ' + clean(e instanceof Error ? e.message : String(e)) + '\n');
    process.exitCode = e instanceof RankfieldError ? e.exit : 1;
  }
}
