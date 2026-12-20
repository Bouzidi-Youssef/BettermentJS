import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInteractionRouter } from '../../src/app/interaction-router.js';

function makeResponse() {
  const calls = [];
  const response = {
    isDone: () => false,
    sendMessage: async (payload) => { calls.push(payload); },
  };
  return { calls, response };
}

function commandInteraction({ commandName, response }) {
  return {
    isChatInput: () => true,
    commandName,
    response,
  };
}

function componentInteraction({ customId, response }) {
  return { custom_id: customId, response };
}

function modalInteraction({ data, response }) {
  return {
    isModalSubmit: () => true,
    getModalSubmitData: () => data,
    response,
  };
}

test('routes a command by name', async () => {
  const seen = [];
  const router = createInteractionRouter({
    commands: [{
      name: 'ping',
      handle: async (interaction, args) => {
        seen.push(args.command.name);
        await interaction.response.sendMessage({ content: 'pong' });
      },
    }],
  });
  const { calls, response } = makeResponse();
  await router.handle(commandInteraction({ commandName: 'ping', response }));
  assert.deepEqual(seen, ['ping']);
  assert.equal(calls[0].content, 'pong');
});

test('unknown command gets the unavailable message', async () => {
  const router = createInteractionRouter({ commands: [] });
  const { calls, response } = makeResponse();
  await router.handle(commandInteraction({ commandName: 'nope', response }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].content, 'This interaction is no longer available.');
  assert.equal(calls[0].flags, 64); // MessageFlags.Ephemeral (ephemeral option deprecated)
  assert.equal(calls[0].ephemeral, undefined);
});

test('routes a component by customId prefix', async () => {
  const seen = [];
  const router = createInteractionRouter({
    components: [{
      prefix: 'teams:',
      handle: async (interaction, args) => {
        seen.push(args.customId);
      },
    }],
  });
  const { calls, response } = makeResponse();
  await router.handle(componentInteraction({ customId: 'teams:team:1:view', response }));
  assert.deepEqual(seen, ['teams:team:1:view']);
  assert.equal(calls.length, 0);
});

test('longest prefix wins', async () => {
  const seen = [];
  const router = createInteractionRouter({
    components: [
      { prefix: 'teams:', handle: async () => { seen.push('generic'); } },
      { prefix: 'teams:team:', handle: async (interaction, args) => { seen.push(args.customId); } },
    ],
  });
  const { response } = makeResponse();
  await router.handle(componentInteraction({ customId: 'teams:team:1:view', response }));
  assert.deepEqual(seen, ['teams:team:1:view']);
});

test('unknown component gets the unavailable message', async () => {
  const router = createInteractionRouter({ components: [] });
  const { calls, response } = makeResponse();
  await router.handle(componentInteraction({ customId: 'mystery:1', response }));
  assert.equal(calls[0].content, 'This interaction is no longer available.');
});

test('routes a modal by data customId prefix', async () => {
  const seen = [];
  const router = createInteractionRouter({
    modals: [{
      prefix: 'settings:',
      handle: async (interaction, args) => {
        seen.push(args.data.custom_id);
      },
    }],
  });
  const { response } = makeResponse();
  const interaction = modalInteraction({
    data: { custom_id: 'settings:modal', values: {} },
    response,
  });
  await router.handle(interaction);
  assert.deepEqual(seen, ['settings:modal']);
});

test('handler throw is contained and reported ephemerally', async () => {
  const router = createInteractionRouter({
    commands: [{
      name: 'boom',
      handle: async () => { throw new Error('kaboom'); },
    }],
  });
  const { calls, response } = makeResponse();
  await router.handle(commandInteraction({ commandName: 'boom', response }));
  assert.equal(calls[0].content, '❌ An error occurred. The incident has been logged.');
  assert.equal(calls[0].flags, 64); // MessageFlags.Ephemeral (ephemeral option deprecated)
  assert.equal(calls[0].ephemeral, undefined);
});

test('routes commands with discord.js 14.28 shape (isChatInputCommand / numeric type)', async () => {
  const seen = [];
  const router = createInteractionRouter({
    commands: [{
      name: 'ping',
      handle: async (interaction) => {
        seen.push(interaction.commandName);
        await interaction.reply({ content: 'pong' });
      },
    }],
  });
  const replies = [];
  await router.handle({
    isChatInputCommand: () => true,
    type: 1, commandType: 1,
    commandName: 'ping',
    reply: async (p) => { replies.push(p); },
  });
  assert.deepEqual(seen, ['ping']);
  assert.equal(replies[0].content, 'pong');

  seen.length = 0;
  replies.length = 0;
  await router.handle({
    type: 1, commandType: 1,
    commandName: 'ping',
    reply: async (p) => { replies.push(p); },
  });
  assert.deepEqual(seen, ['ping']);
});
