import assert from 'node:assert/strict';
import test from 'node:test';
import { ScopeGuard } from '../src/agent/guards.ts';

test('scope stats use net changes, including reversals and accumulated edits', () => {
  const scope = new ScopeGuard();
  scope.record('temp.ts', undefined, 'temporary');
  scope.record('temp.ts', 'temporary', undefined);
  scope.record('src/a.ts', 'old', 'new');
  scope.record('src/a.ts', 'new', 'old');
  assert.equal(scope.assess({ maxNewFiles: 0, maxAdditions: 0 }), undefined);
  scope.record('src/a.ts', 'old', 'old\nnew\nmore\n');
  assert.match(scope.assess({ maxAdditions: 1, maxAdditionRatio: 1 })!, /3 additions vs 1 removals/);
  assert.equal(scope.assess({ maxAdditions: 1, maxAdditionRatio: 4 }), undefined);
});

test('scope reports added dependency names, attached areas and existing guard concerns', () => {
  const scope = new ScopeGuard();
  scope.record('package.json', '{"dependencies":{"old":"1"}}', '{"dependencies":{"old":"2","new":"1"},"devDependencies":{"new":"1"}}');
  scope.record('src/a.ts', undefined, 'x');
  scope.record('src/b.ts', undefined, 'x');
  scope.record('test/a.test.ts', 'test("x", () => assert.ok(true));', '');
  scope.record('.github/config.yml', 'old', 'new');
  const warning = scope.assess({ maxOutsideFiles: 0 }, ['src/a.ts'])!;
  assert.doesNotMatch(scope.assess({ maxNewDependencies: 1, maxOutsideFiles: 0 }, ['src/a.ts'])!, /new dependencies/);
  for (const detail of ['1 new dependencies', '3 files outside attached task areas', '1 protected paths changed', '1 files with test guard findings']) assert.ok(warning.includes(detail));
});

test('shell snapshots record changed files and ignore unchanged or unavailable content', () => {
  const scope = new ScopeGuard();
  const before = new Map([['old.ts', 'old'], ['same.ts', 'same'], ['binary', null]]);
  const after = new Map([['new.ts', 'new'], ['same.ts', 'same'], ['binary', 'text']]);
  const changes = scope.recordSnapshots(before, after);
  assert.deepEqual(changes.map(({ path, kind }) => [path, kind]), [['old.ts', 'deleted'], ['new.ts', 'added']]);
  assert.match(scope.assess({ maxNewFiles: 0 })!, /1 new files/);
});
