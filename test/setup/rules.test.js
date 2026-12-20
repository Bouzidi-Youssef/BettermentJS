import { test } from 'node:test';
import assert from 'node:assert/strict';
import { announceSetupRules } from '../../src/app/panel-service.js';
import { RULES_EMBEDS } from '../../src/features/setup/discord/rules-embeds.js';
import { toEmbedBuilder } from '../../src/shared/discord/render.js';
import { payloadText } from '../support/payload.js';

function fakeGuild({ history = [] } = {}) {
  const sent = [];
  const channel = {
    id: 'rules-1',
    sent,
    messages: {
      async fetch() {
        return new Map(history.map((message, index) => [`m${index}`, message]));
      },
    },
    async send(payload) { sent.push(payload); return { id: `sent-${sent.length}` }; },
  };
  return {
    channel,
    guild: { channels: { cache: new Map([['rules-1', channel]]) } },
  };
}

function botMessageFor(entry) {
  const data = toEmbedBuilder(entry.embed).data;
  return {
    author: { bot: true },
    embeds: [{ title: data.title ?? null, description: data.description, color: data.color }],
  };
}

test('rules embeds transcribe the three reference embeds in order', () => {
  assert.deepEqual(RULES_EMBEDS.map((entry) => entry.name), ['Rules:1', 'Rules:2', 'Rules:3']);
  assert.match(RULES_EMBEDS[0].embed.description, /CODE OF CONDUCT/);
  assert.match(RULES_EMBEDS[1].embed.description, /SERVER RULES/);
  assert.match(RULES_EMBEDS[2].embed.description, /COMMUNITY PURPOSE/);
  for (const entry of RULES_EMBEDS) {
    assert.equal(entry.embed.color, 2368553);
  }
});

test('announceSetupRules posts all three embeds in order to an empty channel', async () => {
  const { guild, channel } = fakeGuild();
  const results = await announceSetupRules({ guild, channelId: 'rules-1' });

  assert.deepEqual(results.map((r) => r.status), ['posted', 'posted', 'posted']);
  assert.equal(channel.sent.length, 3);
  for (const payload of channel.sent) {
    assert.equal(payload.flags, undefined, 'rules embeds stay classic embeds');
    assert.equal(payload.components, undefined);
    assert.equal(payload.embeds.length, 1);
  }
  assert.equal(payloadText(channel.sent[0]), RULES_EMBEDS[0].embed.description);
  assert.equal(payloadText(channel.sent[1]), RULES_EMBEDS[1].embed.description);
  assert.equal(payloadText(channel.sent[2]), RULES_EMBEDS[2].embed.description);
});

test('announceSetupRules skips embeds already present in recent history', async () => {
  const { guild, channel } = fakeGuild({ history: [botMessageFor(RULES_EMBEDS[1])] });
  const results = await announceSetupRules({ guild, channelId: 'rules-1' });

  assert.deepEqual(results.map((r) => [r.name, r.status]), [
    ['Rules:1', 'posted'],
    ['Rules:2', 'already-present'],
    ['Rules:3', 'posted'],
  ]);
  assert.equal(channel.sent.length, 2);
  assert.equal(payloadText(channel.sent[0]), RULES_EMBEDS[0].embed.description);
  assert.equal(payloadText(channel.sent[1]), RULES_EMBEDS[2].embed.description);
});

test('announceSetupRules skips everything when the channel is unavailable', async () => {
  const results = await announceSetupRules({ guild: { channels: { cache: new Map() } }, channelId: 'missing' });
  assert.equal(results.length, 3);
  assert.equal(results.every((r) => r.status === 'skipped'), true);
});
