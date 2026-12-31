import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFile, mkdir, writeFile, lstat } from 'node:fs/promises';
import type { Command } from 'commander';
import { choice } from '../catalog.js';
import { usage } from '../errors.js';
import { write } from '../io.js';
import type { Global } from '../config.js';

const skillPath = new URL('../../skills/rankfield/SKILL.md', import.meta.url);
export function skill(root: Command) {
  const group = root.command('skill').description('Read or install the bundled agent skill');
  const print = group.command('print').description('Print SKILL.md');
  print.action(async () => write(print.optsWithGlobals().output, await readFile(skillPath, 'utf8')));
  const targets = ['claude', 'codex', 'cursor', 'agents'];
  const cmd = choice(group.command('install'), 'target', [...targets, 'all'], 'Default agents')
    .option('--project', 'Install in the current project (default)')
    .option('--global', 'Install in the home directory')
    .option('--dry-run', 'Preview destination paths');
  cmd.action(async () => {
    const g = cmd.optsWithGlobals<
      Global & { target?: string; project?: boolean; global?: boolean; dryRun?: boolean }
    >();
    if (g.global && g.project) usage('Choose --project or --global');
    const selected = g.target === 'all' ? targets : [g.target ?? 'agents'];
    const body = await readFile(skillPath, 'utf8');
    const results = [];
    for (const target of selected) {
      const rootDir = g.global ? homedir() : process.cwd();
      let dir = rootDir;
      for (const component of ['.' + target, 'skills', 'rankfield']) {
        dir = join(dir, component);
        const info = await lstat(dir).catch((e) => {
          if (e.code !== 'ENOENT') throw e;
        });
        if (info && !info.isDirectory()) usage('Refusing non-directory or symlink ' + dir);
        if (!info && !g.dryRun) await mkdir(dir);
      }
      const path = join(dir, 'SKILL.md');
      let status = 'preview';
      if (!g.dryRun) {
        try {
          await writeFile(path, body, { flag: 'wx' });
          status = 'installed';
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
          if (!(await lstat(path)).isFile() || (await readFile(path, 'utf8')) !== body)
            usage('Refusing to overwrite ' + path);
          status = 'unchanged';
        }
      }
      results.push({ path, status });
    }
    await write(
      g.output,
      (g.json || g.format === 'json'
        ? JSON.stringify(results)
        : results.map((r) => r.status + ' ' + r.path).join('\n')) + '\n',
    );
  });
}
