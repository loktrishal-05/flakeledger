import { isSensitivePath } from '../sensitive.ts';
import { canonicalDir, cleanup, cleanupTemp } from '../../cleanup.ts';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelProvider, ModelRequest } from '@future-agi/omega-core';
import { git, invokeTirion } from '../../fixer.ts';
import { redactedJson, scrub } from '../../ledger.ts';

const providers = new WeakSet<ModelProvider>();

export function isTirion(model: ModelProvider) {
  return providers.has(model);
}

async function build(cwd: string, { messages, signal }: ModelRequest) {
  signal?.throwIfAborted();
  const base = (await git(cwd, 'rev-parse', '--verify', 'HEAD')).trim();
  const root = mkdtempSync(join(tmpdir(), 'flakeledger-build-'));
  const tree = join(root, 'checkout');
  const prompt = join(root, 'prompt.md');
  try {
    writeFileSync(prompt, 'Implement the latest user request in this checkout. Leave changes uncommitted.\n'
      + redactedJson(messages), { mode: 0o600 });
    await git(cwd, 'worktree', 'add', '--detach', tree, base);
    try {
      const result = await invokeTirion({ timeoutSec: 600, signal }, prompt, canonicalDir(tree));
      signal?.throwIfAborted();
      if (result.exitCode !== 0) throw new Error('Tirion exited with code ' + result.exitCode);
      if (result.outcome !== 'completed') throw new Error('Tirion did not complete the build');
      await git(tree, 'add', '-A');
      const args = ['--literal-pathspecs', 'diff', '--cached', '--no-renames', '--no-ext-diff', '--no-textconv'];
      const names = await git(tree, ...args, '--name-only', '-z', base);
      const safe = names.split('\0').filter(path => path && !isSensitivePath(path, tree, false));
      const diff = safe.length ? await git(tree, ...args, base, '--', ...safe) : '';
      const { input_tokens: inputTokens, output_tokens: outputTokens } = result.usage ?? {};
      const usage = inputTokens === undefined && outputTokens === undefined ? undefined : { inputTokens, outputTokens };
      return { usage, content: scrub(diff) || 'Tirion produced no changes.' };
    } finally {
      await cleanup(tree, async () => { await git(cwd, 'worktree', 'remove', '--force', tree); });
    }
  } finally {
    await cleanupTemp(root);
  }
}

export function tirionProvider(id: string, cwd: string): ModelProvider {
  const model: ModelProvider = { id, supports: ['text'], generate: request => build(cwd, request) };
  providers.add(model);
  return model;
}
