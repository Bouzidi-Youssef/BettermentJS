import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL_INFO_EMBEDS } from '../../src/features/setup/discord/channel-embeds.js';
import { announceSetupChannelEmbeds } from '../../src/app/panel-service.js';
import { toEmbedBuilder } from '../../src/shared/discord/render.js';
import { payloadText } from '../support/payload.js';

test('channel info embeds cover the six channels with short mobile-safe banners', () => {
  assert.deepEqual(CHANNEL_INFO_EMBEDS.map((e) => e.channelKey), [
    'announcements', 'heroes', 'recruitment', 'parley', 'removal-requests', 'audience-chamber',
  ]);
  assert.deepEqual(CHANNEL_INFO_EMBEDS.map((e) => e.setting), [
    'news', 'heroes', 'communication', 'parley', 'memberRemovalRequests', 'leadersChat',
  ]);
  for (const entry of CHANNEL_INFO_EMBEDS) {
    assert.equal(entry.embed.color, 2368553);
    const lines = entry.embed.description.split('\n');
    assert.match(lines[1], /^✦ .+ ✦$/);
    for (const line of lines) {
      if (line === '```') continue;
      assert.ok([...line].length <= 40, `${entry.name} line too wide: ${JSON.stringify(line)}`);
    }
    assert.ok(entry.embed.description.length < 700, `${entry.name} embed stays short`);
  }
  const byKey = Object.fromEntries(CHANNEL_INFO_EMBEDS.map((e) => [e.channelKey, e.embed.description]));
  assert.match(byKey.announcements, /OFFICIAL ANNOUNCEMENTS/);
  assert.match(byKey.announcements, /Official updates/);
  assert.match(byKey.heroes, /HEROES/);
  assert.match(byKey.recruitment, /RECRUITMENT/);
  assert.match(byKey.recruitment, /match you with teams/);
  assert.match(byKey.recruitment, /📝 parse the whole message/);
  assert.match(byKey.recruitment, /➕ add this message to profile/);
  assert.match(byKey.recruitment, /Missed a detail\? Post it,/);
  assert.match(byKey.recruitment, /then react ➕/);
  assert.match(byKey.recruitment, /discussion/);
  assert.match(byKey.parley, /DISCUSSION/);
  assert.match(byKey.parley, /Use This Channel For/);
  assert.match(byKey['removal-requests'], /REMOVAL REQUESTS/);
  assert.match(byKey['removal-requests'], /Mods review/);
  assert.match(byKey['audience-chamber'], /LEADER CHAT/);
  assert.match(byKey['audience-chamber'], /Members cannot access/);
});

function fakeWorld({ historyByChannel = {} } = {}) {
  const channels = new Map();
  const byId = {};
  for (const [id, name] of [
    ['news-1', 'announcements'],
    ['heroes-1', 'heroes'],
    ['comm-1', 'recruitment'],
    ['parley-1', 'parley'],
    ['removals-1', 'removal-requests'],
    ['chamber-1', 'audience-chamber'],
  ]) {
    const channel = {
      id,
      name,
      sent: [],
      messages: {
        async fetch() {
          const history = historyByChannel[id] || [];
          return new Map(history.map((m, i) => [`h${i}`, m]));
        },
      },
      async send(payload) { this.sent.push(payload); return { id: `sent-${this.sent.length}` }; },
    };
    channels.set(id, channel);
    byId[name] = channel;
  }
  const guild = { channels: { cache: channels } };
  const container = {
    repositories: {
      settings: {
        async getChannel(gid, key) {
          return {
            news: 'news-1', heroes: 'heroes-1', communication: 'comm-1', parley: 'parley-1',
            memberRemovalRequests: 'removals-1', leadersChat: 'chamber-1',
          }[key] ?? null;
        },
      },
    },
  };
  return { guild, container, byId };
}

function botMessageFor(entry) {
  const data = toEmbedBuilder(entry.embed).data;
  return { author: { bot: true }, embeds: [{ title: data.title ?? null, description: data.description, color: data.color }] };
}

test('announceSetupChannelEmbeds posts each embed to its own channel (report channels win)', async () => {
  const { guild, container, byId } = fakeWorld();
  const results = await announceSetupChannelEmbeds({
    guild,
    guildId: 'g1',
    container,
    channels: [
      { key: 'announcements', id: 'news-1' },
      { key: 'heroes', id: 'heroes-1' },
      { key: 'recruitment', id: 'comm-1' },
      { key: 'parley', id: 'parley-1' },
      { key: 'removal-requests', id: 'removals-1' },
      { key: 'audience-chamber', id: 'chamber-1' },
    ],
  });
  assert.deepEqual(results.map((r) => r.status), ['posted', 'posted', 'posted', 'posted', 'posted', 'posted']);
  for (const channel of Object.values(byId)) {
    assert.equal(channel.sent[0].flags, undefined, `${channel.name} info embed stays a classic embed`);
    assert.equal(channel.sent[0].components, undefined);
    assert.equal(channel.sent[0].embeds.length, 1);
  }
  const embedFor = (keyName) => CHANNEL_INFO_EMBEDS.find((e) => e.channelKey === keyName).embed.description;
  assert.equal(payloadText(byId.announcements.sent[0]), embedFor('announcements'));
  assert.equal(payloadText(byId.recruitment.sent[0]), embedFor('recruitment'));
  assert.equal(payloadText(byId.parley.sent[0]), embedFor('parley'));
  assert.equal(payloadText(byId['audience-chamber'].sent[0]), embedFor('audience-chamber'));
});

test('announceSetupChannelEmbeds can be limited to specific channel keys', async () => {
  const { guild, container, byId } = fakeWorld();
  const results = await announceSetupChannelEmbeds({
    guild, guildId: 'g1', container,
    channels: [{ key: 'recruitment', id: 'comm-1' }],
    channelKeys: ['recruitment'],
  });
  assert.deepEqual(results.map((r) => [r.channelKey, r.status]), [['recruitment', 'posted']]);
  assert.equal(byId.recruitment.sent.length, 1);
  assert.equal(byId.announcements.sent.length, 0);
});

test('announceSetupChannelEmbeds skips already-present embeds and unavailable channels', async () => {
  const recruitmentEntry = CHANNEL_INFO_EMBEDS.find((e) => e.channelKey === 'recruitment');
  const { guild, container, byId } = fakeWorld({ historyByChannel: { 'comm-1': [botMessageFor(recruitmentEntry)] } });
  const results = await announceSetupChannelEmbeds({ guild, guildId: 'g1', container, channels: [] });
  const byKey = Object.fromEntries(results.map((r) => [r.channelKey, r]));
  assert.equal(byKey.recruitment.status, 'already-present');
  assert.equal(byId.recruitment.sent.length, 0);
  assert.equal(byKey.announcements.status, 'posted', 'settings fallback resolves the channel');

  const missing = await announceSetupChannelEmbeds({ guild: { channels: { cache: new Map() } }, guildId: 'g1', container, channels: [] });
  assert.equal(missing.length, 6);
  assert.ok(missing.every((r) => r.status === 'skipped'));
});
