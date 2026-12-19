import { createInterface } from 'node:readline/promises';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { dataDir } from '../config/paths.ts';
import { redactedJson, scrub } from '../ledger.ts';
import { LearningStore, type StoredFailureRecord } from './store.ts';

const commandOptions: Record<string, ParseArgsOptionsConfig> = {
  list: { json: { type: 'boolean' }, all: { type: 'boolean' } },
  show: { json: { type: 'boolean' } },
  disable: {},
  clear: {},
};

export type LearningCliOptions = {
  env?: NodeJS.ProcessEnv;
  confirm?: (question: string) => Promise<boolean>;
};

async function askConfirm(question: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(question);
    return /^y(?:es)?$/i.test(answer.trim());
  } catch {
    return false;
  } finally {
    prompt.close();
  }
}

function formatRecord(record: StoredFailureRecord) {
  const command = record.command === null ? '-' : JSON.stringify(record.command);
  const exit = record.exitCode === null ? '-' : String(record.exitCode);
  return [
    record.id, record.failureClass, record.tool, `exit=${exit}`, `command=${command}`,
    record.timestamp, record.lesson, record.excerpt ? `evidence=${JSON.stringify(record.excerpt)}` : '',
  ].filter(Boolean).join('  ');
}

export async function learningCommand(args: string[], cli: LearningCliOptions = {}): Promise<number> {
  const [command, ...rest] = args;
  if (!command || !Object.hasOwn(commandOptions, command)) {
    throw new RangeError('Usage: flakeledger learn list|show|disable|clear');
  }
  const { positionals, values } = parseArgs({
    args: rest, options: commandOptions[command]!, allowPositionals: true,
  });
  const store = new LearningStore(dataDir(cli.env));
  if (command === 'list') {
    if (positionals.length) throw new RangeError('Invalid learn list arguments');
    const records = store.list({ includeDisabled: values.all === true });
    if (values.json) console.log(redactedJson(records));
    else if (!records.length) console.log('No learning records');
    else for (const record of records) console.log(scrub(formatRecord(record)));
    return 0;
  }
  if (command === 'show') {
    if (positionals.length !== 1) throw new RangeError('Expected learn show <id>');
    const record = store.show(positionals[0]!);
    if (!record) throw new RangeError('Unknown learning record');
    if (values.json) console.log(redactedJson(record));
    else console.log(redactedJson(record, 2));
    return 0;
  }
  if (command === 'disable') {
    if (positionals.length !== 1) throw new RangeError('Expected learn disable <id>');
    await store.disable(positionals[0]!);
    console.log(`Disabled learning record ${positionals[0]!}`);
    return 0;
  }
  if (positionals.length) throw new RangeError('Invalid learn clear arguments');
  const confirmed = await (cli.confirm ?? askConfirm)('Confirm clearing all learning records? [y/N] ');
  if (!confirmed) {
    console.log('Cancelled');
    return 0;
  }
  await store.clear();
  console.log('Cleared all learning records');
  return 0;
}
