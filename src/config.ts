import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { chmod, mkdir, readFile, lstat } from 'node:fs/promises';
import { atomic } from './io.js';
import { usage, record } from './errors.js';

export const DEFAULT_BASE_URL = 'https://api.rankfield.dev';
export const formats = ['auto', 'json', 'md', 'csv', 'jsonl', 'table', 'text'];
export const defaults = {
  baseUrl: DEFAULT_BASE_URL,
  defaultFormat: 'auto',
  timeout: 0,
  maxRetries: 2,
  quiet: false,
  noColor: false,
};
export type Settings = typeof defaults;
interface Store {
  profiles: Record<string, string>;
  settings: Partial<Settings>;
}
export interface Global {
  profile?: string;
  apiKey?: string;
  baseUrl?: string;
  format?: string;
  json?: boolean;
  verbose?: boolean;
  quiet?: boolean;
  color?: boolean;
  retry?: boolean;
  maxRetries?: string;
  timeout?: string;
  output?: string;
  csv?: boolean;
  jsonl?: boolean;
}
export type Context = ReturnType<typeof resolveConfig>;

export function integer(value: unknown, name: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(n) || n < min || n > max)
    usage(`${name} must be an integer from ${min} to ${max}`);
  return n;
}
export function apiKey(value: string) {
  const key = value.trim().replace(/^Bearer\s+/i, '');
  if (!/^ls_[A-Za-z0-9_-]{43}$/.test(key))
    usage('Invalid API key. Expected ls_ followed by 43 letters, digits, underscores or hyphens.');
  return key;
}
export function base(value: string) {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    usage('Invalid base URL');
  }
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)))
  )
    usage(
      'Use an HTTPS base URL without credentials or query parameters. HTTP is allowed only on localhost or 127.0.0.1.',
    );
  return u.href.replace(/\/+$/, '');
}
export function setting(name: string, value: string) {
  switch (name) {
    case 'baseUrl':
      return base(value);
    case 'defaultFormat':
      return formats.includes(value) ? value : usage('Expected ' + formats.join('|'));
    case 'maxRetries':
      return integer(value, name, 0, 100);
    case 'timeout':
      return integer(value, name, 1, 2147483);
    case 'quiet':
    case 'noColor':
      return ['true', 'false'].includes(value) ? value === 'true' : usage('Expected true or false');
    default:
      usage('Unknown setting. Choose ' + Object.keys(defaults).join(', '));
  }
}
export function configPath() {
  const root =
    (process.platform === 'win32' ? process.env.APPDATA : process.env.XDG_CONFIG_HOME) ||
    join(homedir(), '.config');
  return join(root, 'rankfield', 'credentials.json');
}
export async function loadStore(): Promise<Store> {
  const path = configPath();
  try {
    const contents = await readFile(path, 'utf8');
    const data = JSON.parse(contents);
    if (!data || typeof data !== 'object' || Array.isArray(data)) usage('Invalid credential store');
    const settings: Partial<Settings> = {};
    for (const [key, value] of Object.entries(record(data.settings)))
      Object.assign(settings, { [key]: setting(key, String(value)) });
    return { profiles: { ...record(data.profiles) } as Record<string, string>, settings };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { profiles: {}, settings: {} };
    usage('Cannot read ' + path + '. Check permissions and JSON syntax.');
  }
}
export async function saveStore(store: Store) {
  const path = configPath(),
    dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await lstat(dir)).isDirectory()) usage('Expected a real configuration directory');
  await chmod(dir, 0o700);
  await atomic(path, JSON.stringify(store, null, 2) + '\n');
}
export function resolveConfig(g: Global, store: Store) {
  const settings = { ...defaults, ...store.settings };
  const profile = g.profile ?? process.env.RANKFIELD_PROFILE ?? 'default';
  if (!/^[\w.-]+$/.test(profile) || Object.hasOwn(Object.prototype, profile)) usage('Invalid profile name');
  const env = process.env.RANKFIELD_API_KEY;
  const stored = store.profiles[profile];
  const source = g.apiKey !== undefined ? 'flag' : env ? 'env' : stored ? 'config' : 'keyless';
  const key = source === 'keyless' ? undefined : apiKey(g.apiKey ?? (env || stored!));
  const format = g.json ? 'json' : (g.format ?? (g.csv ? 'csv' : g.jsonl ? 'jsonl' : settings.defaultFormat));
  if (!formats.includes(format)) usage('Invalid format');
  const timeout = g.timeout !== undefined ? integer(g.timeout, '--timeout', 1, 2147483) : settings.timeout;
  return {
    store,
    source,
    profile,
    key,
    format,
    timeout,
    output: g.output,
    verbose: g.verbose,
    quiet: g.quiet ?? settings.quiet,
    color: g.color !== false && !settings.noColor,
    baseUrl: base(g.baseUrl ?? process.env.RANKFIELD_BASE_URL ?? settings.baseUrl),
    retries:
      g.retry === false
        ? 0
        : g.maxRetries !== undefined
          ? integer(g.maxRetries, '--max-retries', 0, 100)
          : settings.maxRetries,
  };
}
