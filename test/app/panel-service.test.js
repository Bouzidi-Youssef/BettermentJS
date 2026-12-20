import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summonPanel, summonSetupPanels } from '../../src/app/panel-service.js';
import { containerJson, payloadText } from '../support/payload.js';

function makeSettings({ channels = {}, categories = {}, panels = {} } = {}) {
  return {
    channels,
    categories,
    panels,
    async getChannel(guildId, key) { void guildId; return this.channels[key] ?? null; },
    async getCategory(guildId, key) { void guildId; return this.categories[key] ?? null; },
    async setChannel(guildId, key, id) { void guildId; this.channels[key] = String(id); },
    async getPanel(guildId, key) { void guildId; return this.panels[key] ?? null; },
    async setPanel(guildId, key, panel) {
      void guildId;
      this.panels[key] = { channelId: String(panel.channelId), messageId: String(panel.messageId) };
    },
    async clearPanel(guildId, key) { void guildId; delete this.panels[key]; },
    async getMarathon() { return { active: false }; },
    async getAiModel() { return 'gemini-2.5-flash'; },
  };
}

function makeChannel(id) {
  const channel = {
    id,
    sent: [],
    edited: [],
    messages: {
      async fetch(messageId) {
        return {
          id: messageId,
          async edit(payload) { channel.edited.push({ messageId, payload }); },
        };
      },
    },
    async send(payload) {
      channel.sent.push(payload);
      return { id: `m${channel.sent.length}` };
    },
  };
  return channel;
}

function makeGuild(channels) {
  return { channels: { cache: new Map(channels.map((channel) => [channel.id, channel])) } };
}

test('summonPanel creates a panel once, then refreshes the stored message', async () => {
  const settings = makeSettings({ channels: { onlyLeaders: 'hall' } });
  const hall = makeChannel('hall');
  const guild = makeGuild([hall]);
  const container = { repositories: { settings } };

  const first = await summonPanel({ panelKey: 'teamManager', guild, guildId: 'g1', container });
  assert.equal(first.status, 'created');
  assert.equal(first.channelId, 'hall');
  assert.equal(hall.sent.length, 1);
  assert.match(payloadText(hall.sent[0]), /TEAM COMMAND CENTER/);
  assert.equal(hall.sent[0].flags, 32768);
  assert.deepEqual(settings.panels.teamManager, { channelId: 'hall', messageId: 'm1' });

  const second = await summonPanel({ panelKey: 'teamManager', guild, guildId: 'g1', container });
  assert.equal(second.status, 'refreshed');
  assert.equal(second.messageId, 'm1');
  assert.equal(hall.sent.length, 1);
  assert.equal(hall.edited.length, 1);
  assert.equal(hall.edited[0].messageId, 'm1');
});

test('embed builder main panel stays Components V2', async () => {
  const settings = makeSettings({ channels: { embedBuilder: 'ef' } });
  const forge = makeChannel('ef');
  const guild = makeGuild([forge]);
  const container = { repositories: { settings } };

  const result = await summonPanel({ panelKey: 'embedBuilder', guild, guildId: 'g1', container });
  assert.equal(result.status, 'created');
  assert.equal(forge.sent[0].flags, 32768);
  assert.equal(forge.sent[0].embeds, undefined);
  assert.equal(forge.sent[0].content, undefined);
  assert.equal(containerJson(forge.sent[0])?.type, 17);
  assert.match(payloadText(forge.sent[0]), /EMBED BUILDER/);
});

test('summonPanel skips the edit when the stored message already matches the payload', async () => {
  const settings = makeSettings({ channels: { onlyLeaders: 'hall' } });
  const hall = makeChannel('hall');
  const guild = makeGuild([hall]);
  const container = { repositories: { settings } };

  const first = await summonPanel({ panelKey: 'teamManager', guild, guildId: 'g1', container });
  assert.equal(first.status, 'created');
  const sentPayload = hall.sent[0];
  hall.messages.fetch = async () => ({
    id: 'm1',
    embeds: [],
    components: sentPayload.components,
    async edit(payload) { hall.edited.push({ messageId: 'm1', payload }); },
  });

  const second = await summonPanel({ panelKey: 'teamManager', guild, guildId: 'g1', container });
  assert.equal(second.status, 'refreshed');
  assert.equal(hall.sent.length, 1);
  assert.equal(hall.edited.length, 0, 'identical panel payload is not re-edited');
});

test('summonPanel skips a panel whose channel is not configured', async () => {
  const settings = makeSettings();
  const container = { repositories: { settings } };
  const result = await summonPanel({ panelKey: 'embedBuilder', guild: makeGuild([]), guildId: 'g1', container });
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'channel not configured');
});

test('summonSetupPanels posts every panel in its configured channel', async () => {
  const teamsChannel = makeChannel('tm');
  const hallChannel = makeChannel('gh');
  const forgeChannel = makeChannel('ef');
  const registrationChannel = makeChannel('reg');
  const guildHallChannel = makeChannel('hall');
  const marathonChannel = makeChannel('mc');
  const settingsChannel = makeChannel('set');
  const voiceControlsChannel = { id: 'vc', name: '✨・interface', sent: [], send: async (payload) => { voiceControlsChannel.sent.push(payload); return { id: 'm8' }; } };
  const settings = makeSettings({ channels: { teamManagement: 'tm', onlyLeaders: 'gh', embedBuilder: 'ef', marathonRegistration: 'reg', guildHall: 'hall', marathonControl: 'mc', settingsPanel: 'set', voiceControls: 'vc' } });
  const guild = makeGuild([teamsChannel, hallChannel, forgeChannel, registrationChannel, guildHallChannel, marathonChannel, settingsChannel, voiceControlsChannel]);
  const container = {
    repositories: {
      settings,
      teams: { async find() { return []; } },
    },
  };

  const results = await summonSetupPanels({ guild, guildId: 'g1', container });
  assert.deepEqual(results.map((result) => result.panelKey), ['teams', 'teamManager', 'embedBuilder', 'registration', 'guildHall', 'marathon', 'settings', 'voiceControls']);
  assert.equal(results.every((result) => result.status === 'created'), true);

  assert.equal(teamsChannel.sent.length, 1);
  assert.equal(hallChannel.sent.length, 1);
  assert.equal(forgeChannel.sent.length, 1);
  assert.equal(registrationChannel.sent.length, 1);
  assert.equal(guildHallChannel.sent.length, 1);
  assert.equal(marathonChannel.sent.length, 1);
  assert.equal(settingsChannel.sent.length, 1);
  assert.equal(voiceControlsChannel.sent.length, 1);
  assert.deepEqual(settings.panels.teams, { channelId: 'tm', messageId: 'm1' });
  assert.deepEqual(settings.panels.teamManager, { channelId: 'gh', messageId: 'm1' });
  assert.deepEqual(settings.panels.embedBuilder, { channelId: 'ef', messageId: 'm1' });
  assert.deepEqual(settings.panels.registration, { channelId: 'reg', messageId: 'm1' });
  assert.deepEqual(settings.panels.guildHall, { channelId: 'hall', messageId: 'm1' });
  assert.deepEqual(settings.panels.marathon, { channelId: 'mc', messageId: 'm1' });
  assert.deepEqual(settings.panels.settings, { channelId: 'set', messageId: 'm1' });
});

test('summonSetupPanels records a failure without aborting the remaining panels', async () => {
  const settings = makeSettings({ channels: { teamManagement: 'tm', onlyLeaders: 'gh', embedBuilder: 'ef' } });
  const teamsChannel = makeChannel('tm');
  teamsChannel.send = async () => { throw new Error('missing permissions'); };
  const hallChannel = makeChannel('gh');
  const forgeChannel = makeChannel('ef');
  const guild = makeGuild([teamsChannel, hallChannel, forgeChannel]);
  const container = { repositories: { settings, teams: { async find() { return []; } } } };

  const results = await summonSetupPanels({ guild, guildId: 'g1', container });
  assert.equal(results[0].status, 'error');
  assert.match(results[0].error, /missing permissions/);
  assert.equal(results[1].status, 'created');
  assert.equal(results[2].status, 'created');
});
