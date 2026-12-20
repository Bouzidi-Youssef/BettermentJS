import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reply } from '../../src/app/interaction-helpers.js';

test('reply edits the deferred response instead of sending a follow-up', async () => {
  const calls = { editReply: [], followUp: [], reply: [] };
  const interaction = {
    deferred: true,
    replied: false,
    editReply: async (payload) => { calls.editReply.push(payload); },
    followUp: async (payload) => { calls.followUp.push(payload); },
    reply: async (payload) => { calls.reply.push(payload); },
  };
  await reply(interaction, 'done');
  assert.equal(calls.editReply.length, 1);
  assert.equal(calls.editReply[0].content, 'done');
  assert.equal(calls.editReply[0].flags, undefined);
  assert.equal(calls.followUp.length, 0);
});

test('reply uses follow-up when the interaction was already answered without defer', async () => {
  const calls = { followUp: [], reply: [] };
  const interaction = {
    deferred: false,
    replied: true,
    editReply: async () => { throw new Error('should not edit'); },
    followUp: async (payload) => { calls.followUp.push(payload); },
    reply: async (payload) => { calls.reply.push(payload); },
  };
  await reply(interaction, 'later');
  assert.equal(calls.followUp.length, 1);
  assert.equal(calls.followUp[0].content, 'later');
  assert.equal(calls.reply.length, 0);
});

test('updateInteractionMessage keeps Components V2 when editing a V2 message without action rows', async () => {
  const { updateInteractionMessage } = await import('../../src/app/interaction-helpers.js');
  const { containerJson, payloadText } = await import('../support/payload.js');
  const updates = [];
  const v2Interaction = {
    message: { flags: 32768 },
    update: async (payload) => { updates.push(payload); },
  };
  await updateInteractionMessage(v2Interaction, {
    embed: { title: 'Plain now', description: 'No buttons', color: 0x242429 },
  });
  assert.equal(updates[0].flags, 32768);
  assert.equal(updates[0].embeds, undefined);
  assert.equal(containerJson(updates[0])?.type, 17);
  assert.match(payloadText(updates[0]), /## Plain now\nNo buttons/);

  const legacyUpdates = [];
  const legacyInteraction = {
    message: { flags: 64, embeds: [{ description: 'old' }] },
    update: async (payload) => { legacyUpdates.push(payload); },
  };
  await updateInteractionMessage(legacyInteraction, {
    embed: { title: 'Plain', description: 'stays legacy' },
  });
  assert.equal(legacyUpdates[0].flags, undefined);
  assert.equal(legacyUpdates[0].components, undefined);
  assert.equal(legacyUpdates[0].embeds.length, 1);
});

test('reply after deferUpdate keeps Components V2 when editing the original V2 message', async () => {
  const calls = { editReply: [], followUp: [] };
  const interaction = {
    deferred: true,
    replied: false,
    ephemeral: null,
    message: { flags: 32768 },
    editReply: async (payload) => { calls.editReply.push(payload); },
    followUp: async (payload) => { calls.followUp.push(payload); },
  };
  await reply(interaction, 'cannot do that');
  assert.equal(calls.editReply.length, 1);
  assert.equal(calls.editReply[0].flags, 32768);
  assert.equal(calls.editReply[0].content, undefined);
  const json = calls.editReply[0].components[0].toJSON();
  assert.equal(json.type, 17);
  assert.equal(json.components[0].content, 'cannot do that');

  const ephemeralCalls = { editReply: [] };
  const ephemeralInteraction = {
    deferred: true,
    replied: false,
    ephemeral: true,
    message: { flags: 32768 },
    editReply: async (payload) => { ephemeralCalls.editReply.push(payload); },
  };
  await reply(ephemeralInteraction, 'ephemeral confirmation');
  assert.equal(ephemeralCalls.editReply[0].content, 'ephemeral confirmation');
  assert.equal(ephemeralCalls.editReply[0].flags, undefined);
});
