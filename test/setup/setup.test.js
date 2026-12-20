import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVER_LAYOUT, CATEGORY_NAMES } from '../../src/features/setup/index.js';

test('layout contains the five setup categories and twenty-one channels, excluding guilds', () => {
  assert.equal(SERVER_LAYOUT.length, 5);
  assert.deepEqual(SERVER_LAYOUT.map((c) => c.key), ['heralds', 'marathon', 'voice', 'hearth', 'council']);
  assert.equal(SERVER_LAYOUT.some((c) => c.key === 'guilds'), false);
  assert.equal(SERVER_LAYOUT.flatMap((c) => c.channels).length, 21);

  const voice = SERVER_LAYOUT.find((c) => c.key === 'voice');
  assert.deepEqual(voice.channels.map((c) => c.key), ['voice-controls', 'team-voice', 'create-channel']);
  assert.equal(voice.channels[0].setting, 'voiceControls');
  assert.equal(voice.channels[1].name, '☕・team-voice');
  assert.equal(voice.channels[1].position, 1);
  assert.equal(voice.channels[1].setting, 'teamVoiceLobby');
  assert.equal(voice.channels[2].name, '➕・create-channel');
  assert.equal(voice.channels[2].position, 2);
  assert.equal(voice.channels[2].setting, 'voiceCreate');
});

test('create-channel lobby is public and team-voice lobby is team-only', () => {
  const voice = SERVER_LAYOUT.find((c) => c.key === 'voice');
  const teamVoice = voice.channels.find((c) => c.key === 'team-voice');
  const create = voice.channels.find((c) => c.key === 'create-channel');

  assert.deepEqual(teamVoice.policy.map((r) => r.role), ['everyone', 'teamLeader', 'teamMember', 'staff', 'bot']);
  assert.deepEqual(teamVoice.policy.find((r) => r.role === 'everyone').deny, ['view', 'read']);

  assert.deepEqual(create.policy.map((r) => r.role), ['everyone', 'staff', 'bot']);
  assert.deepEqual(create.policy.find((r) => r.role === 'everyone').allow, ['view', 'read', 'connect', 'speak']);
});
