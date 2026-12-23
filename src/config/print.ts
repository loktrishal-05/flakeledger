import { scrub } from '../ledger.ts';
import { redact } from '../security/redact.ts';
import { loadConfig, type ConfigFlags } from './load.ts';
import { isRecord, validateConfig } from './schema.ts';

function lines(config: Record<string, unknown>, sources: Map<string, string>, prefix = ''): string[] {
  return Object.entries(config).flatMap(([key, value]): string[] => {
    const path = prefix + key;
    if (isRecord(value)) return lines(value, sources, `${path}.`);
    const shown = displayValue(path, value);
    return [`${path} = ${shown}   (${sources.get(path)})`];
  });
}

export function displayValue(path: string, value: unknown) {
  if (/key|token|secret/i.test(path)) return '***';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function printConfig(cwd: string, json: boolean, flags: ConfigFlags = {}) {
  for (const [name, value] of Object.entries(flags)) {
    const key = name === 'agent' ? 'defaultAgent' : name;
    const [error] = validateConfig({ [key]: value }, `--${name}`).errors;
    if (error) throw new RangeError(error.message);
  }
  const { config: resolved, sources, errors } = loadConfig({ cwd, flags });
  // Header values such as Cookie match no secret pattern; only their names give them away.
  const config = redact(resolved);
  if (json) {
    console.log(JSON.stringify({ config, sources: Object.fromEntries(sources), errors },
      (_, value) => typeof value === 'string' ? scrub(value) : value));
  } else {
    const output = lines(config, sources).sort((a, b) => a.localeCompare(b));
    for (const error of errors) output.push(`${error.path}: ${error.message}`);
    console.log(output.map(line => scrub(line).replace(/[\x00-\x1f]/g, ' ')).join('\n'));
  }
  return errors.length ? 1 : 0;
}
