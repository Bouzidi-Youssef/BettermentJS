import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCommandHandlers } from '../../src/app/command-handlers.js';

function makeInteraction({ commandName, member, guildId = 'g1', options = {} }) {
  const replies = [];
  return {
    commandName,
    guildId,
    member,
    options: {
      getString: (name) => options[name] ?? null,
      getInteger: (name) => options[name] ?? null,
      getBoolean: (name) => Object.prototype.hasOwnProperty.call(options, name) ? options[name] : null,
      getUser: (name) => options[name] ?? null,
      get: (name) => Object.prototype.hasOwnProperty.call(options, name) ? { value: options[name] } : null,
    },
    response: { sendMessage: async (payload) => { replies.push(payload); } },
    replies,
  };
}

function makeContainer() {
  const teams = [{ teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1', roleTitle: 'Team Leader' } } }];
  return {
    env: { discord: { moderatorRoleNames: ['Mod'] } },
    limits: { maxTeamSize: 12, maxLeadersPerTeam: 2, maxTeams: 100 },
    repositories: {
      settings: {
        marathon: { active: false },
        async getMarathon() { return this.marathon; },
        async setMarathon(g, state) { this.marathon = { ...this.marathon, ...state }; },
        async getAiModel() { return 'Assistant'; },
        async get() { return { channels: {}, categories: {} }; },
      },
      teams: {
        async find() { return teams; },
        async findByNumber(g, n) { return teams.find((t) => t.teamNumber === n) ?? null; },
        async findById(g, id) { return teams.find((t) => t.teamId === id) ?? null; },
        async updateMembers() { return { matchedCount: 1 }; },
        async setDiscordRefs() { return { matchedCount: 1 }; },
      },
      roster: { async upsertMember() { return {}; } },
    },
  };
}

test('command handlers deny non-moderators', async () => {
  const handlers = createCommandHandlers(makeContainer());
  const interaction = makeInteraction({ commandName: 'sync', member: { roles: [{ name: 'User' }] } });
  await handlers.sync(interaction);
  assert.equal(interaction.replies[0].content, '❌ You need moderator privileges.');
});

test('marathon_status reports status and starts via set_active (same use case)', async () => {
  const container = makeContainer();
  const handlers = createCommandHandlers(container);
  const mod = { roles: [{ name: 'Mod' }] };

  const statusInteraction = makeInteraction({ commandName: 'marathon_status', member: mod, options: {} });
  await handlers.marathon_status(statusInteraction);
  assert.match(statusInteraction.replies[0].content, /inactive/);

  const startInteraction = makeInteraction({ commandName: 'marathon_status', member: mod, options: { set_active: true } });
  startInteraction.provisioner = {
    async ensureTeamRole({ name }) { return { id: 'r1', name }; },
    async ensurePrivateTeamChannel({ channelName }) { return { id: 'c1', name: channelName }; },
    async assignMemberRole() {},
  };
  await handlers.marathon_status(startInteraction);
  assert.match(startInteraction.replies[0].content, /Marathon started/);
  assert.equal(container.repositories.settings.marathon.active, true);

  // second start rejected
  const again = makeInteraction({ commandName: 'marathon_status', member: mod, options: { set_active: true } });
  again.provisioner = startInteraction.provisioner;
  await handlers.marathon_status(again);
  assert.match(again.replies[0].content, /already active/);
});
