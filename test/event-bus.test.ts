import assert from 'node:assert/strict';
import test from 'node:test';
import { EventBus } from '../src/agent/event-bus.ts';
import { makeEvent } from '../src/agent/events.ts';
import type { AgentEvent } from '../src/agent/events.ts';

const event = (turn: number) => makeEvent('turn.start', {
  sessionId: 'session-1', at: '2026-12-17T00:00:00Z', turn,
}, { prompt: 'Review' });

test('listeners see events in order and can unsubscribe independently', () => {
  const bus = new EventBus();
  const seen: number[] = [];
  const listener = (value: AgentEvent) => { seen.push(value.turn); };
  const unsubscribeFirst = bus.on(listener);
  bus.on(() => { throw new Error('listener failed'); });
  const unsubscribeSecond = bus.on(listener);

  bus.emit(event(1));
  unsubscribeFirst();
  bus.emit(event(2));
  unsubscribeSecond();
  bus.emit(event(3));
  bus.close();
  bus.on(listener);
  bus.emit(event(4));

  assert.deepEqual(seen, [1, 1, 2]);
  assert.equal(bus.listenerErrors, 3);
});

test('streams broadcast in order, drain on close and end an idle read', async () => {
  const bus = new EventBus();
  const first = bus.stream();
  const second = bus.stream();
  const firstRead = first.next();
  const secondRead = second.next();
  bus.emit(event(1));
  assert.deepEqual(await firstRead, { value: event(1), done: false });
  assert.deepEqual(await secondRead, { value: event(1), done: false });
  bus.emit(event(2));
  assert.deepEqual(await first.next(), { value: event(2), done: false });
  const idleRead = first.next();

  bus.close();
  assert.equal((await idleRead).done, true);
  assert.deepEqual(await second.next(), { value: event(2), done: false });
  assert.equal((await second.next()).done, true);
  assert.equal((await bus.stream().next()).done, true);
});

test('abort ends a waiting stream and discards queued events without closing the bus', async () => {
  const bus = new EventBus();
  const controller = new AbortController();
  const queued = bus.stream(controller.signal);
  const firstRead = queued.next();
  bus.emit(event(1));
  assert.equal((await firstRead).done, false);
  bus.emit(event(2));

  const idle = bus.stream(controller.signal).next();
  controller.abort();
  assert.equal((await idle).done, true);
  assert.equal((await queued.next()).done, true);
  assert.equal((await bus.stream(controller.signal).next()).done, true);

  const active = bus.stream();
  const read = active.next();
  bus.emit(event(3));
  assert.deepEqual(await read, { value: event(3), done: false });
  await active.return(undefined);
  bus.close();
});

test('a slow stream drops the oldest events at capacity without affecting a fast stream', async () => {
  const bus = new EventBus();
  const slow = bus.stream();
  const fast = bus.stream();
  const firstSlow = slow.next();
  const firstFast = fast.next();
  bus.emit(event(0));
  await firstSlow;
  await firstFast;

  for (let turn = 1; turn <= 10_002; turn++) {
    bus.emit(event(turn));
    assert.equal((await fast.next()).value?.turn, turn);
  }
  bus.close();
  assert.equal(bus.droppedEvents, 2);
  let nextTurn = 3;
  for await (const value of slow) assert.equal(value.turn, nextTurn++);
  assert.equal(nextTurn, 10_003);
  assert.equal((await fast.next()).done, true);
});
