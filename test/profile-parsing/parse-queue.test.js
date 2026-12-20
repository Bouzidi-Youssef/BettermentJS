import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createParseQueue } from '../../src/features/profile-parsing/infrastructure/parse-queue.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setImmediate(r));

test('parse queue caps concurrency and serializes per author, skipping blocked authors fairly', async () => {
  const queue = createParseQueue({ concurrency: 2, maxQueue: 10 });
  const started = [];
  const gates = { a1: deferred(), a2: deferred(), b1: deferred() };
  const job = (name, gate) => async () => { started.push(name); return gate.promise; };

  const pA1 = queue.enqueue('a1', 'author-a', job('a1', gates.a1));
  const pA2 = queue.enqueue('a2', 'author-a', job('a2', gates.a2));
  const pB1 = queue.enqueue('b1', 'author-b', job('b1', gates.b1));
  await tick();

  assert.deepEqual(started, ['a1', 'b1'], 'second job for the active author waits; other authors proceed');
  assert.deepEqual(queue.stats(), { active: 2, waiting: 1, cached: 0 });

  gates.b1.resolve('b');
  assert.equal(await pB1, 'b');
  await tick();
  assert.deepEqual(started, ['a1', 'b1'], 'a2 still blocked by its own author');

  gates.a1.resolve('a1v');
  assert.equal(await pA1, 'a1v');
  await tick();
  assert.deepEqual(started, ['a1', 'b1', 'a2']);

  gates.a2.resolve('a2v');
  assert.equal(await pA2, 'a2v');
  assert.deepEqual(queue.stats(), { active: 0, waiting: 0, cached: 3 });
});

test('parse queue coalesces duplicate keys in flight and caches successes for the TTL', async () => {
  let now = 1000;
  const queue = createParseQueue({ concurrency: 1, cacheTtlMs: 5000, now: () => now });
  let calls = 0;
  const gate = deferred();
  const task = async () => { calls += 1; return gate.promise; };

  const p1 = queue.enqueue('same-text', 'author-a', task);
  const p2 = queue.enqueue('same-text', 'author-b', async () => { calls += 100; return 'other'; });
  gate.resolve({ timezone: 'EST' });
  assert.deepEqual(await p1, { timezone: 'EST' });
  assert.deepEqual(await p2, { timezone: 'EST' });
  assert.equal(calls, 1, 'duplicate in-flight work coalesced into one AI call');

  const cached = await queue.enqueue('same-text', 'author-c', async () => { calls += 100; return 'nope'; });
  assert.deepEqual(cached, { timezone: 'EST' });
  assert.equal(calls, 1, 'recent identical text served from cache');

  now += 5001;
  const reran = await queue.enqueue('same-text', 'author-c', async () => { calls += 1; return { timezone: 'CET' }; });
  assert.deepEqual(reran, { timezone: 'CET' });
  assert.equal(calls, 2, 'expired cache entry re-runs the task');
});

test('parse queue rejects overflow with QUEUE_FULL and does not cache failures', async () => {
  const queue = createParseQueue({ concurrency: 1, maxQueue: 1 });
  const gate = deferred();
  const p1 = queue.enqueue('k1', 'a', async () => gate.promise);
  const p2 = queue.enqueue('k2', 'b', async () => 'second');

  await assert.rejects(
    queue.enqueue('k3', 'c', async () => 'third'),
    (err) => err.code === 'QUEUE_FULL',
  );

  gate.resolve('first');
  assert.equal(await p1, 'first');
  assert.equal(await p2, 'second');

  let attempts = 0;
  await assert.rejects(queue.enqueue('flaky', 'a', async () => { attempts += 1; throw new Error('boom'); }));
  const recovered = await queue.enqueue('flaky', 'a', async () => { attempts += 1; return 'ok'; });
  assert.equal(recovered, 'ok');
  assert.equal(attempts, 2, 'failures are not cached');
});
