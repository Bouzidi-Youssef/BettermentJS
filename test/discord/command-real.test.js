import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payloadText } from '../support/payload.js';
import { createCommandHandlers } from '../../src/app/command-handlers.js';

function makeInteraction({ commandName, member, options = {}, channel, guild } = {}) {
  const replies = [];
  return {
    commandName, guildId: 'g1', channelId: 'c1', member, channel, guild,
    options: {
      getString: (n) => options[n] ?? null,
      getInteger: (n) => options[n] ?? null,
      getBoolean: (n) => (Object.prototype.hasOwnProperty.call(options, n) ? options[n] : null),
      getUser: (n) => options[n] ?? null,
      getSubcommand: () => options.__subcommand ?? null,
      get: (n) => (Object.prototype.hasOwnProperty.call(options, n) ? { value: options[n] } : null),
    },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    deferReply: async () => {},
    replies,
  };
}

function makeContainer() {
  const state = { panels: {}, marathon: { active: true }, rosterSaved: [], settings: {}, aiModel: 'Assistant' };
  return {
    state,
    container: {
      env: { runtime: { moderatorRoles: ['Mod'] } },
      limits: { maxTeamSize: 12, maxLeadersPerTeam: 2, maxTeams: 100 },
      logger: null,
      repositories: {
        settings: {
          async getPanel(gid, key) { return state.panels[key] ?? null; },
          async setPanel(gid, key, panel) { state.panels[key] = panel; },
          async clearPanel(gid, key) { delete state.panels[key]; },
          async getMarathon() { return state.marathon; },
          async setMarathon(gid, s) { state.marathon = { ...state.marathon, ...s }; },
          async getAiModel() { return state.aiModel; },
          async setAiModel(gid, m) { state.aiModel = m; },
          async getChannel(gid, key) { return state.settings[key] ?? null; },
          async setChannel(gid, key, id) { state.settings[key] = id; },
          async getCategory() { return null; },
          async setCategory(gid, key, id) { state.settings[key] = id; },
        },
        teams: {
          async find() { return []; },
          async setDiscordRefs() { return { matchedCount: 1 }; },
        },
        roster: {
          async upsertMember(gid, userId, record) { state.rosterSaved.push({ userId, record }); return record; },
        },
      },
    },
  };
}

const mod = { id: 'mod1', roles: [{ name: 'Mod' }] };


test('marathon_status set_active:false ends the marathon', async () => {
  const { container, state } = makeContainer();
  const handlers = createCommandHandlers(container);
  const it = makeInteraction({ commandName: 'marathon_status', member: mod, options: { set_active: false } });
  it.provisioner = {
    async stripMemberRoles() {},
    async deleteChannel() { return null; },
    async deleteRole() { return null; },
  };
  await handlers.marathon_status(it);
  assert.match(it.replies[0].content, /Marathon ended/);
  assert.equal(state.marathon.active, false);
});


test('setup denies non-moderators', async () => {
  const { container } = makeContainer();
  const handlers = createCommandHandlers(container);
  const it = makeInteraction({ commandName: 'setup', member: { roles: [{ name: 'User' }] }, guild: { name: 'Haven' } });
  await handlers.setup(it);
  assert.equal(it.replies[0].content, '❌ You need moderator privileges.');
});

test('setup provisions the layout and summons the three panels', async () => {
  const { container, state } = makeContainer();
  const handlers = createCommandHandlers(container);

  const madeChannels = new Map();
  const adapter = {
    async ensureRole(spec) { return { id: `r-${spec.name}`, name: spec.name, created: true }; },
    async ensureCategory({ name }) { return { id: `cat-${name}`, name, created: true }; },
    async ensureChannel({ name }) {
      const id = `ch-${name}`;
      const channel = {
        id,
        name,
        sent: [],
        messages: { fetch: async (messageId) => ({ id: messageId, edit: async () => {} }) },
        async send(payload) { channel.sent.push(payload); return { id: `${id}-m1` }; },
      };
      madeChannels.set(id, channel);
      return { id, name, created: true };
    },
    async findCategory() { return null; },
    getWarnings() { return []; },
  };

  const guild = { id: 'g1', name: 'Haven', channels: { cache: madeChannels } };
  const it = makeInteraction({ commandName: 'setup', member: mod, guild });
  it.setupProvisioner = adapter;
  await handlers.setup(it);

  assert.equal(state.settings.teamManagement, 'ch-🛠️・team-management');
  assert.equal(state.settings.onlyLeaders, 'ch-🧭・leader-hub');
  assert.equal(state.settings.guildHall, 'ch-📋・team-directory');
  assert.equal(state.settings.embedBuilder, 'ch-🧰・embed-builder');

  assert.equal(madeChannels.get(state.settings.teamManagement).sent.length, 1);
  assert.equal(madeChannels.get(state.settings.onlyLeaders).sent.length, 1);
  assert.equal(madeChannels.get(state.settings.embedBuilder).sent.length, 1);
  // Rules embeds posted to the rules channel (first heralds channel).
  const rulesChannel = madeChannels.get('ch-📜・rules');
  assert.equal(rulesChannel.sent.length, 3);
  assert.match(payloadText(rulesChannel.sent[0]), /CODE OF CONDUCT/);
  assert.match(payloadText(rulesChannel.sent[1]), /SERVER RULES/);
  assert.match(payloadText(rulesChannel.sent[2]), /COMMUNITY PURPOSE/);
  assert.deepEqual(state.panels.teams, { channelId: 'ch-🛠️・team-management', messageId: 'ch-🛠️・team-management-m1' });
  assert.deepEqual(state.panels.teamManager, { channelId: 'ch-🧭・leader-hub', messageId: 'ch-🧭・leader-hub-m1' });
  assert.deepEqual(state.panels.embedBuilder, { channelId: 'ch-🧰・embed-builder', messageId: 'ch-🧰・embed-builder-m1' });
  assert.equal(madeChannels.get(state.settings.marathonRegistration).sent.length, 1);
  assert.deepEqual(state.panels.registration, { channelId: 'ch-🏁・registration', messageId: 'ch-🏁・registration-m1' });
  assert.equal(madeChannels.get(state.settings.guildHall).sent.length, 1);
  assert.deepEqual(state.panels.guildHall, { channelId: 'ch-📋・team-directory', messageId: 'ch-📋・team-directory-m1' });

  const setupText = payloadText(it.replies[0]);
  assert.match(setupText, /## ⚒️ Server Setup Complete/);
  assert.match(setupText, /\*\*Panels\*\*\n[^]*Team management — created/);
});

test('setup provisions the layout and stores created channel ids', async () => {
  const { container, state } = makeContainer();
  const handlers = createCommandHandlers(container);
  let next = 1;
  const created = { roles: [], categories: [], channels: [] };
  const it = makeInteraction({
    commandName: 'setup', member: mod,
    guild: { name: 'Haven' },
  });
  it.setupProvisioner = {
    async ensureRole(spec) { created.roles.push(spec.name); return { id: `r${next++}`, name: spec.name, created: true }; },
    async ensureCategory(spec) { created.categories.push(spec.name); return { id: `cat${next++}`, name: spec.name, created: true }; },
    async ensureChannel(spec) { created.channels.push(spec.name); return { id: `ch${next++}`, name: spec.name, created: true }; },
    async findCategory() { return null; },
    getWarnings() { return []; },
  };

  await handlers.setup(it);

  assert.deepEqual(created.roles, ['Team Leader', 'Team Member', 'Unregistered']);
  assert.equal(created.categories.length, 5);
  assert.equal(created.channels.length, 21);
  assert.equal(Object.keys(state.settings).length, 18);
  assert.ok(created.channels.includes('🤝・discussion'));
  assert.ok(created.channels.includes('⏱️・marathon-control'));
  assert.ok(created.channels.includes('📌・challenges'));
  assert.ok(created.channels.includes('🏛️・clubs'));
  assert.ok(created.channels.includes('✨・interface'));
  assert.ok(created.channels.includes('☕・team-voice'));
  assert.ok(created.channels.includes('➕・create-channel'));
  assert.ok(state.settings.news);
  assert.ok(state.settings.embedBuilder);
  assert.ok(state.settings.leadersChat);
  assert.ok(state.settings.questBoard);
  assert.ok(state.settings.circles);
  assert.ok(state.settings.voiceControls);
  assert.ok(state.settings.teamVoiceLobby);
  assert.ok(state.settings.voiceCreate);
  assert.equal(state.settings.tavern, undefined);
  const setupText = payloadText(it.replies[0]);
  assert.match(setupText, /## ⚒️ Server Setup Complete/);
  assert.match(setupText, /Haven/);
  assert.match(setupText, /\*\*Bot Settings\*\*/);
  assert.match(setupText, /\*\*Guilds Category\*\*\n[^]*Not created/);
});

test('setup outside a guild and provisioning failures reply clearly', async () => {
  const { container } = makeContainer();
  const handlers = createCommandHandlers(container);

  const dm = makeInteraction({ commandName: 'setup', member: mod });
  await handlers.setup(dm);
  assert.match(dm.replies[0].content, /only be used in a server/);

  const failing = makeInteraction({ commandName: 'setup', member: mod, guild: { name: 'Haven' } });
  failing.setupProvisioner = {
    async ensureRole() { throw new Error('Missing Manage Roles'); },
  };
  await handlers.setup(failing);
  assert.match(failing.replies[0].content, /Setup failed: Missing Manage Roles/);
});

test('wipe denies non-moderators and requires confirm:true', async () => {
  const { container } = makeContainer();
  const handlers = createCommandHandlers(container);

  const denied = makeInteraction({ commandName: 'wipe', member: { roles: [{ name: 'User' }] }, guild: { name: 'Haven' } });
  await handlers.wipe(denied);
  assert.equal(denied.replies[0].content, '❌ You need moderator privileges.');

  const unconfirmed = makeInteraction({ commandName: 'wipe', member: mod, options: { confirm: false }, guild: { name: 'Haven' } });
  await handlers.wipe(unconfirmed);
  assert.match(unconfirmed.replies[0].content, /Set `confirm` to `true`/);
});

test('wipe deletes every channel and category, deleting the current channel last', async () => {
  const { container } = makeContainer();
  const handlers = createCommandHandlers(container);

  const deleted = [];
  const adapter = {
    async listChannels() {
      return [
        { id: 'c2', name: 'general', isCategory: false },
        { id: 'cat1', name: 'CATEGORY', isCategory: true },
        { id: 'c1', name: 'current', isCategory: false },
      ];
    },
    async deleteChannel(id) { deleted.push(String(id)); return true; },
  };

  const it = makeInteraction({ commandName: 'wipe', member: mod, options: { confirm: true }, guild: { name: 'Haven' } });
  it.wipeProvisioner = adapter;
  await handlers.wipe(it);

  assert.deepEqual(deleted, ['c2', 'cat1', 'c1']);
  assert.match(it.replies[0].content, /Deleted 1 channel\(s\) and 1 category/);
  assert.match(it.replies[0].content, /This channel is being deleted last/);
});

test('wipe reports a fatal failure without deleting the current channel', async () => {
  const { container } = makeContainer();
  const handlers = createCommandHandlers(container);

  const deleted = [];
  const adapter = {
    async listChannels() { throw new Error('Missing Manage Channels'); },
    async deleteChannel(id) { deleted.push(String(id)); return true; },
  };

  const it = makeInteraction({ commandName: 'wipe', member: mod, options: { confirm: true }, guild: { name: 'Haven' } });
  it.wipeProvisioner = adapter;
  await handlers.wipe(it);

  assert.match(it.replies[0].content, /Wipe failed: Missing Manage Channels/);
  assert.deepEqual(deleted, []);
});

test('wipe keeps mentioned channels and does not delete them', async () => {
  const { container } = makeContainer();
  const handlers = createCommandHandlers(container);

  const deleted = [];
  const adapter = {
    async listChannels() {
      return [
        { id: 'c1', name: 'current', isCategory: false },
        { id: 'c2', name: 'keep-me', isCategory: false },
        { id: 'c3', name: 'drop-me', isCategory: false },
        { id: 'cat1', name: 'CATEGORY', isCategory: true },
      ];
    },
    async deleteChannel(id) { deleted.push(String(id)); return true; },
  };

  const it = makeInteraction({ commandName: 'wipe', member: mod, options: { confirm: true, keep: '<#c2>' }, guild: { name: 'Haven' } });
  it.wipeProvisioner = adapter;
  await handlers.wipe(it);

  assert.deepEqual(deleted, ['c3', 'cat1', 'c1']);
  assert.match(it.replies[0].content, /Kept 1 selected/);
});

