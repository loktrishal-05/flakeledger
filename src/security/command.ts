import { basename } from 'node:path';
import { resolveExecutable } from '../exec-path.ts';
import { isSensitivePath } from '../agent/sensitive.ts';
import { resolveInside } from '../agent/tools/util.ts';

export const policyVersion = 'S03.1';
type Classification = 'read' | 'build' | 'restricted' | 'unknown';

export function classifyCommand(command: string, cwd: string) {
  const segments: string[][] = [];
  let argv: string[] = [], word = '', quote = '', started = false;
  const flush = () => {
    if (started) argv.push(word);
    word = '';
    started = false;
  };
  const finish = () => {
    flush();
    if (argv.length) segments.push(argv);
    argv = [];
  };
  const result = (classification: Classification, reason: string) => ({
    classification, reason: policyVersion + ' ' + classification + ': ' + reason,
    segments, cwd, executables: segments.map(([name]) => {
      try { return resolveExecutable(name!); } catch { return '(unresolved)'; }
    }),
    paths: segments.flatMap(args => args.slice(1).filter(arg => !arg.startsWith('-'))),
  });
  if (command.length > 16000) return result('unknown', 'command exceeds parsing limit');
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if ('$%`^!~*?[]{}\r\n\0'.includes(c) || c === '\\' && process.platform !== 'win32') return result('unknown', 'shell expansion or escape');
    if (quote) {
      if (c === quote) quote = '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      started = true;
    } else if ('<>()#'.includes(c)) return result('unknown', 'redirection or nested shell');
    else if ('&|;'.includes(c)) {
      if (c === '&' && command[i + 1] !== '&') return result('unknown', 'background execution');
      if (command[i + 1] === c) i++;
      finish();
    } else if (/\s/.test(c)) flush();
    else { word += c; started = true; }
  }
  finish();
  if (quote || !segments.length) return result('unknown', 'incomplete command');
  let classification: Classification = 'read';
  for (const [raw, ...args] of segments) {
    const name = basename(raw!.replaceAll('\\', '/')).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
    const lower = args.map(arg => arg.toLowerCase());
    const sub = lower[0];
    if (raw?.toLowerCase() !== name && raw?.toLowerCase() !== name + '.exe' && raw?.toLowerCase() !== name + '.cmd') {
      return result('unknown', 'explicit executable path or unsupported command spelling');
    }
    if (['rm','del','rmdir','remove-item','curl','wget','invoke-webrequest','irm','iwr','nc','ssh','scp','rsync','sudo','runas','chmod','chown','dd','mkfs','format','shutdown','kill','taskkill'].includes(name)
      || name === 'git' && lower.some(arg => ['push','reset','clean','checkout','restore','-d','--force','-f'].includes(arg))
      || ['npm','pnpm','yarn','pip','pip3','gem','cargo','go'].includes(name) && lower.some(arg => ['install','add','update','remove','uninstall','get','publish','i','ci','upgrade'].includes(arg))) {
      return result('restricted', 'destructive or external operation');
    }
    for (const arg of args) {
      if (isSensitivePath(arg, cwd)) return result('restricted', 'protected path');
      if (arg.includes('/') || arg.includes('\\') || arg === '..') {
        try { resolveInside(cwd, arg); } catch { return result('restricted', 'path outside workspace'); }
      }
    }
    const read = ['echo','ls','dir','cat','rg','grep','find','tsc'].includes(name)
      && !lower.some(arg => ['-exec','-execdir','-ok','-okdir','-delete','-fprint','-fprintf','-fls','--pre','--pre-glob','--output','--outdir','--require','--import'].includes(arg.split('=')[0]!))
      || name === 'git' && ['status','log','diff','show'].includes(sub ?? '') && lower.every(arg => !arg.startsWith('--ext') && !arg.startsWith('--textconv'))
      || name === 'node' && sub === '--test' && lower.slice(1).every(arg => !arg.startsWith('-')) || name === 'npm' && sub === 'test' && args.length === 1;
    if (!read) classification = ['npm','pnpm','yarn'].includes(name) && sub === 'run' ? 'build' : 'unknown';
  }
  return result(classification, classification === 'read' ? 'read or test recipe' : 'execution requires review');
}
