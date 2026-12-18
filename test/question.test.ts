import assert from 'node:assert/strict';
import test from 'node:test';
import { question } from '../src/agent/tools/question.ts';
import { allTools } from '../src/agent/tools/registry.ts';
import { TuiApp } from '../src/tui/app/app.ts';
import { SessionView } from '../src/tui/app/session-view.ts';

const q = { question: 'Pick a color', options: ['red', 'green', 'blue'] };

test('question validates choices and passes answers through', async () => {
  assert.ok(allTools().includes(question));
  for (const options of [['a'], Array(7).fill('a'), ['', 'b'], [1, 2]]) {
    assert.equal(question.validate({ ...q, options }).ok, false);
  }
  const ctx = { cwd: '.', readFiles: new Map<string, string>(), signal: new AbortController().signal, sessionId: 'test' };
  for (const answer of ['red', 'other color', ['red', 'blue'], undefined]) {
    const input = { ...q, multiple: Array.isArray(answer) };
    const result = await question.execute(input, { ...ctx, ask: async value => {
      assert.deepEqual(value, input);
      return answer;
    } });
    assert.equal(result.output, Array.isArray(answer) ? 'red, blue' : answer ?? 'The user did not answer');
  }
  assert.equal((await question.execute(q, ctx)).output, 'The user did not answer');
});

test('question panel accepts numbers, toggles, text and escape without interrupting', async t => {
  const view = new SessionView({ runTurn() {}, interrupt() { assert.fail('unexpected interrupt'); } });
  const app = TuiApp.headless(100, 24, view);
  app.start();
  app.advance();
  t.after(() => { app.stop(); });
  for (const [keys, expected] of [['2\r', 'green'], ['1223\r', ['red', 'blue']], ['teax\x7fl\r', 'teal'],
    ['\x1b', undefined]] as const) {
    const answer = view.ask({ ...q, multiple: Array.isArray(expected) });
    app.advance();
    assert.match(app.terminal.toLines().join('\n'), /Pick a color/);
    app.input(keys);
    assert.deepEqual(await answer, expected);
    assert.equal(view.editor.text, '');
  }
});
