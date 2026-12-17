import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { dataDir } from '../config/paths.ts';
import { safePath } from '../safe-path.ts';
import { historyFromEvents, SessionStore } from './store.ts';

export async function sessionsCommand(args: string[], cwd: string) {
  const [command, ...rest] = args;
  const options: ParseArgsOptionsConfig = command === 'export' ? { out: { type: 'string' } }
    : ['list', 'show', 'verify'].includes(command ?? '') ? { json: { type: 'boolean' } } : {};
  const { positionals, values } = parseArgs({ args: rest, options, allowPositionals: true });
  if (positionals.length !== (command === 'list' ? 0 : 1)) throw new RangeError('Invalid sessions arguments');
  const input = positionals[0]!;
  const store = new SessionStore(dataDir());
  switch (command) {
    case 'list': {
      const sessions = await store.list();
      if (values.json) console.log(JSON.stringify(sessions));
      else for (const { id, title } of sessions) console.log(`${id}  ${JSON.stringify(title)}`);
      return 0;
    }
    case 'show': {
      const session = await store.load(input);
      if (values.json) console.log(JSON.stringify(session));
      else {
        console.log(`${input}  ${JSON.stringify(session.meta?.title ?? '')}`);
        for (const { turn, prompt, assistantText, tools } of historyFromEvents(session.events)) {
          console.log(`${turn}. ${JSON.stringify(prompt)}\n   ${JSON.stringify(assistantText)}`);
          for (const tool of tools) console.log(`   ${JSON.stringify(tool)}`);
        }
      }
      return session.integrity.ok ? 0 : 1;
    }
    case 'verify': {
      const result = await store.verify(input);
      if (values.json) console.log(JSON.stringify(result));
      else if (result.ok) console.log(`PASS ${result.events} events, ${result.turns} turns`);
      else console.log(`FAIL first bad seq ${result.firstBadSeq}`);
      return result.ok ? 0 : 1;
    }
    case 'export': {
      const path = typeof values.out === 'string' ? safePath(cwd, values.out) : undefined;
      const json = JSON.stringify(await store.export(input), null, 2);
      if (path) writeFileSync(path, `${json}\n`, { flag: 'wx' });
      else console.log(json);
      return 0;
    }
    case 'import': {
      const bundle: unknown = JSON.parse(readFileSync(safePath(cwd, input), 'utf8'));
      const { id } = await store.import(bundle);
      console.log(id);
      return 0;
    }
    case 'delete':
      console.log(await store.delete(input));
      return 0;
    default:
      throw new RangeError('Unknown sessions command. See --help.');
  }
}
