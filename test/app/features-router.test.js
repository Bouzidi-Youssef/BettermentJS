import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFeatures } from '../../src/app/features.js';
import { createInteractionRouter } from '../../src/app/interaction-router.js';

function makeContainer() {
  const state = { panels: {} };
  return {
    env: { runtime: { moderatorRoles: ['Mod'] } },
    limits: { maxTeamSize: 12, maxLeadersPerTeam: 2, maxTeams: 100 },
    logger: null,
    repositories: {
      settings: {
        async getPanel(gid, key) { return state.panels[key] ?? null; },
        async setPanel(gid, key, panel) { state.panels[key] = panel; },
        async clearPanel(gid, key) { delete state.panels[key]; },
        async getMarathon() { return { active: false }; },
        async getCategory() { return null; },
      },
      teams: {
        async find() { return []; },
        async setDiscordRefs() { return { matchedCount: 1 }; },
      },
      roster: { async upsertMember() {} },
      embeds: {
        async list() { return []; },
        async loadButtonIndex() { return new Map(); },
        async findButtonByCustomId() { return null; },
      },
      removals: {},
    },
    services: {},
  };
}

test('features + router integration: a kept slash command reaches its handler (regression)', async () => {
  const features = createFeatures(makeContainer());
  // every registered command must carry a handler for the router
  for (const cmd of features.commands) {
    assert.equal(typeof cmd.handle, 'function', `${cmd.name} missing handle`);
  }
  const router = createInteractionRouter({
    commands: features.commands,
    components: features.components,
    modals: features.modals,
  });
  const replies = [];
  const interaction = {
    isChatInput: () => true,
    commandName: 'wipe',
    guildId: 'g1',
    member: { id: 'mod1', roles: [{ name: 'Mod' }] },
    options: { getBoolean: () => null, getString: () => null },
    reply: async (p) => { replies.push(p); },
  };
  await router.handle(interaction);
  assert.match(replies[0].content, /Set `confirm` to `true`/);
});

test('features + router integration: unknown component falls through to embed fallback', async () => {
  const features = createFeatures(makeContainer());
  const router = createInteractionRouter({
    commands: features.commands,
    components: features.components,
    modals: features.modals,
  });
  const replies = [];
  const interaction = {
    customId: 'nope:123',
    guildId: 'g1',
    member: { id: 'mod1', roles: [{ name: 'Mod' }] },
    reply: async (p) => { replies.push(p); },
  };
  await router.handle(interaction);
  assert.equal(replies[0].content, 'This button is no longer valid.');
});
