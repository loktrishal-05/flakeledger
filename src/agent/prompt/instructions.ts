import { isSensitivePath } from '../sensitive.ts';
import { constants, existsSync } from 'node:fs';
import { open, readdir, realpath } from 'node:fs/promises';
import { dirname, posix, resolve, win32 } from 'node:path';
import type { FlakeConfig } from '../../config/schema.ts';
import { scrub } from '../../ledger.ts';
import { globToMatcher, regularFile, relativeLabel } from '../tools/util.ts';
import { homeLabel } from './environment.ts';

const preferred = ['AGENTS.md', 'CLAUDE.md', '.flakeledger/instructions.md'];
const fileLimit = 32 * 1024;
const totalLimit = 96 * 1024;
const fileNote = '\n[Instructions truncated at 32 KB.]';
const totalNote = '\n[Remaining instructions truncated at 96 KB total.]';

export function projectDirectories(cwd: string) {
  const dirs = [cwd];
  let dir = cwd;
  while (!existsSync(resolve(dir, '.git'))) {
    const parent = dirname(dir);
    if (parent === dir) return [cwd];
    dirs.push(parent);
    dir = parent;
  }
  return dirs.reverse();
}

async function globCandidates(root: string) {
  const files: string[] = [];
  const pending = [''];
  while (pending.length) {
    const dir = pending.pop()!;
    const entries = await readdir(resolve(root, dir), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const path = posix.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() || entry.isSymbolicLink()) files.push(path);
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

async function* configuredFiles(root: string, patterns: string[]) {
  let files: string[] | undefined;
  for (const pattern of patterns) {
    const path = pattern.replaceAll('\\', '/');
    if (!path.trim() || win32.parse(path).root || path.includes('\0') || path.split('/').includes('..')) continue;
    if ([...'*?{['].some(marker => path.includes(marker)) && !(await regularFile(root, path))) {
      const matcher = globToMatcher(posix.normalize(path));
      files ??= await globCandidates(root);
      yield* files.filter(file => matcher.test(file));
    } else {
      yield posix.normalize(path);
    }
  }
}

async function readInstruction(root: string, path: string) {
  const entry = await regularFile(root, path);
  if (!entry || isSensitivePath(path, root)) return;
  try {
    const file = await open(entry.abs, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!(await file.stat()).isFile()) return;
      const buffer = Buffer.alloc(fileLimit + 1);
      const { bytesRead } = await file.read({ buffer });
      const body = new TextDecoder().decode(buffer.subarray(0, bytesRead), { stream: bytesRead > fileLimit });
      return { body: scrub(body).replaceAll('</instructions>', '&lt;/instructions>'), clipped: bytesRead > fileLimit };
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

type DiscoveryOptions = { cwd: string; configDir: string; config: Pick<FlakeConfig, 'instructions'> };

export async function discoverInstructions({ cwd, configDir, config }: DiscoveryOptions) {
  const dirs = projectDirectories(await realpath(cwd));
  const root = dirs[0]!;
  const files: { path: string; label: string; bytes: number }[] = [];
  const blocks: string[] = [];
  let remaining = totalLimit - Buffer.byteLength(totalNote);

  function add(path: string, { body, clipped }: NonNullable<Awaited<ReturnType<typeof readInstruction>>>) {
    const label = scrub(path);
    const source = label.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    const header = `<instructions source="${source}">\n`;
    const footer = '\n</instructions>';
    const overhead = Buffer.byteLength(header + footer) + Number(blocks.length > 0);
    const buffer = Buffer.from(body);
    const note = clipped || buffer.length > fileLimit ? fileNote : '';
    const size = Math.min(fileLimit, buffer.length + Buffer.byteLength(note));
    const available = remaining - overhead;
    if (available < 0) return false;
    const partial = size > available;
    const suffix = partial ? '' : note;
    const bytes = buffer.subarray(0, Math.min(size, available) - Buffer.byteLength(suffix));
    const content = new TextDecoder().decode(bytes, { stream: bytes.length < buffer.length });
    files.push({ path: label, label, bytes: Buffer.byteLength(content) });
    blocks.push(header + content + suffix + footer);
    remaining -= overhead + Buffer.byteLength(content + suffix);
    return !partial;
  }

  async function* candidates() {
    const global = await readInstruction(resolve(cwd, configDir), 'AGENTS.md');
    if (global !== undefined) yield [homeLabel(resolve(cwd, configDir, 'AGENTS.md')), global] as const;
    for (const dir of dirs) {
      for (const name of preferred) {
        const local = relativeLabel(root, resolve(dir, name));
        const body = await readInstruction(root, local);
        if (body === undefined) continue;
        yield [local, body] as const;
        break;
      }
    }
    for await (const path of configuredFiles(root, config.instructions ?? [])) {
      const body = await readInstruction(root, path);
      if (body !== undefined) yield [path, body] as const;
    }
  }

  for await (const [path, body] of candidates()) {
    if (!add(path, body)) return { files, text: blocks.join('\n') + totalNote };
  }
  return { files, text: blocks.join('\n') };
}
