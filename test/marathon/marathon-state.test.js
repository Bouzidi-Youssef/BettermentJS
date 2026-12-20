import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMarathonState, isValidMarathonState } from '../../src/features/marathon/domain/marathon-state.js';
import { setActiveMarathon } from '../../src/features/marathon/application/set-active.js';
import { CUSTOM_EMOJIS } from '../../src/shared/discord/emojis.js';

test('createMarathonState normalizes fields', () => {
  const state = createMarathonState({ active: true });
  assert.equal(state.active, true);
  assert.equal(state.startedAt, null);
  assert.equal(state.endedAt, null);
  assert.equal(isValidMarathonState(state), true);
  assert.equal(isValidMarathonState(null), false);
});

test('setActiveMarathon rejects when already active', async () => {
  const deps = {
    settingsRepository: {
      async getMarathon() { return { active: true }; },
      async setMarathon() {},
    },
    getTeams: async () => [],
  };
  const report = await setActiveMarathon({ guildId: 'g1', deps });
  assert.equal(report.error, 'Marathon is already active for this server');
});

test('emoji registry has the custom emojis used by the roster view buttons', () => {
  assert.ok(CUSTOM_EMOJIS.remove4);
  assert.ok(CUSTOM_EMOJIS.edit2);
  assert.equal(CUSTOM_EMOJIS.remove4.id, '1426586703069708298');
});
