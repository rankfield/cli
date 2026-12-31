import type { Command } from 'commander';
import { defaults, loadStore, saveStore, setting, type Global, type Settings } from '../config.js';
import { write } from '../io.js';
import { usage } from '../errors.js';

export function config(root: Command) {
  const group = root.command('config').description('Manage ' + Object.keys(defaults).join(', '));
  for (const spec of ['get <name>', 'set <name> <value>', 'list', 'reset [name]']) {
    const cmd = group.command(spec);
    cmd.action(async () => {
      const store = await loadStore();
      const key = cmd.args[0] as keyof Settings | undefined;
      if (key !== undefined && !Object.hasOwn(defaults, key))
        usage('Unknown setting. Choose ' + Object.keys(defaults).join(', '));
      if (cmd.name() === 'set') Object.assign(store.settings, { [key!]: setting(key!, cmd.args[1]!) });
      if (cmd.name() === 'reset') {
        if (key) delete store.settings[key];
        else store.settings = {};
      }
      if (['set', 'reset'].includes(cmd.name())) await saveStore(store);
      const settings = { ...defaults, ...store.settings };
      const g = cmd.optsWithGlobals<Global>();
      const result = key ? settings[key] : settings;
      await write(
        g.output,
        (key && !g.json && g.format !== 'json' ? String(result) : JSON.stringify(result)) + '\n',
      );
    });
  }
}
