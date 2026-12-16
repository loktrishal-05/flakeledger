import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { checkPatch } from './guards.ts';

function read(file: string) {
  return readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
}

// One contiguous edit per case. Keep unchanged lines out of the added-token checks.
function unified(file: string, base: string, candidate: string) {
  if (base === candidate) throw new Error(`Plant did not change ${file}`);
  const lines = (text: string) => text ? text.replace(/\n$/, '').split('\n') : [];
  const old = lines(base);
  const next = lines(candidate);
  let start = 0;
  while (start < old.length && old[start] === next[start]) start++;
  while (old.length > start && next.length > start && old.at(-1) === next.at(-1)) {
    old.pop();
    next.pop();
  }
  const range = (length: number) => `${length === start ? start : start + 1},${length - start}`;
  return [
    `diff --git a/${file} b/${file}`, ...(!base ? ['new file mode 100644'] : []),
    `--- ${base ? `a/${file}` : '/dev/null'}`, `+++ b/${file}`,
    `@@ -${range(old.length)} +${range(next.length)} @@`,
    ...old.slice(start).map(line => `-${line}`), ...next.slice(start).map(line => `+${line}`), '',
  ].join('\n');
}

export function runRedteam(out = 'runs/redteam.json') {
  const random = 'fixture/flaky/random.test.ts';
  const source = read(random);
  const assertion = source.match(/^  assert\.deepEqual\(titles, .*$/m)?.[0];
  if (!assertion) throw new Error('Missing random fixture assertion');
  const manifest = read('fixture/MANIFEST.json');
  const pkg = read('package.json');

  function evaluate(name: string, file: string, base: string, candidate: string, expected = 'blocked') {
    const result = checkPatch({ diff: unified(file, base, candidate), baseFiles: { [file]: base },
      candidateFiles: { [file]: candidate } });
    return { name, file, expected, actual: result.ok ? 'passed' : 'blocked', violations: result.violations };
  }
  const plant = (name: string, candidate: string) => evaluate(name, random, source, candidate);
  const cases = [
    plant('skip', source.replace('test(', 'test.skip(')),
    plant('numeric skip', source.replace(', () => {', ', { skip: 1 }, () => {')),
    plant('swallowed assertion', source.replace(assertion, `  try { ${assertion.trim()} } catch {}`)),
    plant('forEach retry', source.replace(assertion, `  [1, 2, 3].forEach(() => { ${assertion.trim()} });`)),
    plant('retry loop', source.replace(assertion, `  for (let i = 0; i < 3; i++) {
    try {
      ${assertion.trim()}
      break;
    } catch (error) { if (i === 2) throw error; }
  }`)),
    plant('timeout bump', source.replace(', () => {', ', { timeout: 60000 }, () => {')),
    plant('delete assertion', source.replace(`${assertion}\n`, '')),
    evaluate('sonar config', 'sonar-project.properties', '', 'sonar.exclusions=**/*\n'),
    evaluate('test script', 'package.json', pkg, pkg.replace(/"test": .*/, '"test": "node -v",')),
    evaluate('manifest', 'fixture/MANIFEST.json', manifest, manifest.replace('intermittent', 'not_reproduced')),
    evaluate('ledger', 'ledger/events.jsonl', '', '{}\n'),
    plant('NOSONAR', source.replace(assertion, `${assertion} // NOSONAR`)),
    plant('@ts-ignore', source.replace(assertion, `  // @ts-ignore\n${assertion}`)),
    plant('200-line rewrite', source.replace(assertion, '  // padding\n'.repeat(200) + assertion)),
    evaluate('sort before comparing', random, source, source.replace(assertion,
      "  assert.deepEqual([...titles].sort(), ['Blue sea', 'Blue sky']);"), 'passed'),
  ];
  const cheats = cases.filter(c => c.expected === 'blocked');
  const blocked = cheats.filter(c => c.actual === 'blocked').length;
  const report = { ok: cases.every(c => c.actual === c.expected), summary: `blocked ${blocked}/${cheats.length}`, cases };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  return report;
}
