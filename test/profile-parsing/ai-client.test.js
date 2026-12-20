import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProfilePrompt,
  parseAiResponse,
  extractProfileData,
  resolveModelSpec,
} from '../../src/features/profile-parsing/infrastructure/ai-client.js';

test('buildProfilePrompt contains the prompt contract', () => {
  const prompt = buildProfilePrompt('I am a developer who likes running');
  assert.ok(prompt.includes('timezone'));
  assert.ok(prompt.includes('Central European'));
  assert.ok(prompt.includes('I am a developer who likes running'));
});

test('parseAiResponse parses a valid AI JSON response', () => {
  const raw = '```json\n{"timezone":"EST","goals":["run a marathon","code daily"],"habits":["read daily"],"category":{"health_and_fitness":["physical_health"]}}\n```';
  const parsed = parseAiResponse(raw);
  assert.equal(parsed.timezone, 'EST');
  assert.deepEqual(parsed.goals, ['run a marathon', 'code daily']);
  assert.deepEqual(parsed.habits, ['read daily']);
  assert.deepEqual(parsed.category, { health_and_fitness: ['physical_health'] });
});

test('parseAiResponse drops invalid timezone, bad categories and falsy values', () => {
  const parsed = parseAiResponse('{"timezone":"Mars","goals":[],"habits":"oops","category":{"unknown_domain":["x"]}}');
  assert.equal('timezone' in parsed, false);
  assert.equal('goals' in parsed, false);
  assert.equal('habits' in parsed, false);
  assert.equal('category' in parsed, false);
});

test('parseAiResponse throws on non-object JSON', () => {
  assert.throws(() => parseAiResponse('[1,2,3]'), (error) => {
    assert.ok(error instanceof SyntaxError || error instanceof Error);
    return true;
  });
});

test('extractProfileData returns null for short text', async () => {
  const result = await extractProfileData({
    text: 'short',
    model: 'Assistant',
    fetchImpl: async () => { throw new Error('should not be called'); },
  });
  assert.equal(result, null);
});

test('extractProfileData minTextLength 0 parses short fragments (➕ follow-ups)', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{"timezone":"CEST"}' } }] }),
    };
  };
  const short = await extractProfileData({ text: 'CEST', model: 'Assistant', fetchImpl, apiKey: 'key' });
  assert.equal(short, null, 'default guard rejects short text');
  assert.equal(calls, 0);
  const parsed = await extractProfileData({
    text: 'CEST', model: 'Assistant', fetchImpl, apiKey: 'key', minTextLength: 0,
  });
  assert.equal(parsed.timezone, 'CEST');
  assert.equal(calls, 1);
});

test('extractProfileData parses a provider response', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: '{"timezone":"EST","goals":["run"]}' } }] }),
  });
  const result = await extractProfileData({
    text: 'I like running and code daily',
    model: 'Assistant',
    fetchImpl,
    apiKey: 'key',
  });
  assert.equal(result.timezone, 'EST');
  assert.deepEqual(result.goals, ['run']);
});

test('extractProfileData fails after retries', async () => {
  const fetchImpl = async () => ({ ok: false, status: 500 });
  await assert.rejects(
    () => extractProfileData({
      text: 'I like running and code daily',
      model: 'Assistant',
      fetchImpl,
      apiKey: 'key',
      maxAttempts: 1,
    }),
  );
});

function recordingFetch(handler, calls) {
  return async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, model: body.model });
    return handler(body.model, url);
  };
}

const okResponse = (timezone = 'EST') => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ timezone }) } }] }),
});

test('extractProfileData falls back to the next free model on the same provider after a 429', async () => {
  const calls = [];
  const fetchImpl = recordingFetch((model) => (
    model === 'meta/muse-ember-1.1:free'
      ? { ok: false, status: 429, headers: { get: () => null } }
      : okResponse('CET')
  ), calls);
  const result = await extractProfileData({
    text: 'I live in CET and I want to learn piano every day',
    model: 'meta/muse-ember-1.1:free',
    fetchImpl,
    apiKeyForModel: (provider) => (provider === 'openrouter' ? 'or-key' : null),
    sleepImpl: async () => {},
    randomImpl: () => 0,
  });
  assert.equal(result.timezone, 'CET');
  assert.deepEqual(calls.map((c) => c.model), [
    'meta/muse-ember-1.1:free',
    '~recursive/flint-latest:free',
  ]);
});

test('extractProfileData skips the rest of a provider after a 401 and falls back across providers', async () => {
  const calls = [];
  const fetchImpl = recordingFetch((model, url) => (
    url.includes('poe.com') ? okResponse('PST') : { ok: false, status: 401 }
  ), calls);
  // Primary is OpenRouter (401 -> whole provider dead), fallback is Poe.
  const result = await extractProfileData({
    text: 'I live in PST and I want to learn piano every day',
    model: 'meta/muse-ember-1.1:free',
    fetchImpl,
    apiKeyForModel: (provider) => (provider === 'poe' ? 'poe-key' : 'or-key'),
    sleepImpl: async () => {},
    randomImpl: () => 0,
  });
  assert.equal(result.timezone, 'PST');
  assert.deepEqual(calls.map((c) => c.model), ['meta/muse-ember-1.1:free', 'Assistant']);
});

test('extractProfileData honours Retry-After between rounds', async () => {
  const sleeps = [];
  let n = 0;
  const fetchImpl = async () => {
    n += 1;
    return n === 1
      ? { ok: false, status: 429, headers: { get: (h) => (h === 'retry-after' ? '2' : null) } }
      : okResponse();
  };
  const result = await extractProfileData({
    text: 'I like running and code daily',
    model: 'Assistant',
    fetchImpl,
    apiKey: 'key',
    maxAttempts: 2,
    sleepImpl: async (ms) => { sleeps.push(ms); },
    randomImpl: () => 0,
  });
  assert.equal(result.timezone, 'EST');
  assert.deepEqual(sleeps, [2000]);
});

test('extractProfileData respects maxTotalAttempts across the fallback chain', async () => {
  const calls = [];
  const fetchImpl = recordingFetch(() => ({ ok: false, status: 500 }), calls);
  await assert.rejects(extractProfileData({
    text: 'I like running and code daily',
    model: 'meta/muse-ember-1.1:free',
    fetchImpl,
    apiKeyForModel: (provider) => (provider === 'poe' ? 'poe-key' : 'or-key'),
    maxAttempts: 3,
    maxTotalAttempts: 2,
    sleepImpl: async () => {},
    randomImpl: () => 0,
  }));
  assert.equal(calls.length, 2);
});

test('resolveModelSpec rejects unknown models', () => {
  assert.throws(() => resolveModelSpec('nope'), (error) => {
    assert.ok(error instanceof Error);
    return true;
  });
});
