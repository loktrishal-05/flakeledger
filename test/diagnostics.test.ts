import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { diagnostics, parseDiagnostics } from '../src/agent/tools/diagnostics.ts';
import { reviewVerdict } from '../src/agent/review.ts';

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'flake-diagnostics-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const ctx = { cwd, sessionId: 'test', readFiles: new Map<string, string>(), signal: new AbortController().signal };
  writeFileSync(join(cwd, 'tsconfig.json'), '{"files":["sample.ts"]}\n');
  writeFileSync(join(cwd, 'sample.ts'), 'const count: number = "wrong";\n');
  return ctx;
}

test('diagnostics parses bounded locations and ignores non-location lines', () => {
  const lines = Array.from({ length: 60 }, (_, i) => `src/a.ts(${i + 1},2): error TS1234: broken`);
  assert.equal(parseDiagnostics(['noise', 'x(a,2): error TS1: invalid', ...lines].join('\n')).length, 50);
  assert.equal(parseDiagnostics(lines[0]!)[0], 'src/a.ts:1:error TS1234: broken');
});

test('diagnostics compiles the project without using its compiler shim', async t => {
  const ctx = fixture(t);
  const bin = join(ctx.cwd, 'node_modules', '.bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, process.platform === 'win32' ? 'tsc.cmd' : 'tsc'), 'invalid compiler shim\n');
  const result = await diagnostics.execute({}, ctx);
  assert.match(result.output, /exit code [1-9]/);
  assert.match(result.output, /sample\.ts:1:error TS2322/);
  assert.match((await diagnostics.execute({}, { ...ctx, inspectionOnly: true })).output, /inspection-only/);
});

test('diagnostics times out without hanging', async t => {
  assert.match((await diagnostics.execute({ timeoutMs: 1 }, fixture(t))).output, /timed out/);
});

test('only well-formed reviewer verdicts may request correction', () => {
  for (const text of ['blocking', '{}', '{"verdict":"blocking","findings":""}']) {
    assert.equal(reviewVerdict(text).verdict, 'unavailable');
  }
  assert.deepEqual(reviewVerdict('{"verdict":"clear","findings":"OK"}'), { verdict: 'clear', findings: 'OK' });
});
