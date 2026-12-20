import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmbedBuilderHandlers } from '../../src/features/embed-builder/discord/components.js';
import { createButtonRegistry } from '../../src/features/embed-builder/infrastructure/button-registry.js';
import { validateButton } from '../../src/features/embed-builder/domain/embed-definition.js';
import { ValidationError } from '../../src/shared/errors.js';
import { containerJson, descendantComponents, payloadText } from '../support/payload.js';

function makeRepo() {
  const docs = [
    {
      guildId: 'g1', name: 'Welcome',
      config: { title: 'Welcome', description: 'Hello', color: null, fields: [] },
      buttons: [{ label: 'Join', style: 'primary', customId: 'myjoin', actions: [
        { type: 'roles', operation: 'add', roleIds: ['r1'] },
        { type: 'sendEmbeds', embedNames: ['Welcome'], ephemeral: true },
      ] }],
    },
  ];
  return {
    docs,
    async list(gid) { return docs.filter((d) => d.guildId === gid); },
    async findByName(gid, name) { return docs.find((d) => d.guildId === gid && d.name === name) ?? null; },
    async findButtonByCustomId(gid, customId) {
      for (const doc of docs) {
        if (doc.guildId !== gid) continue;
        for (const button of doc.buttons || []) if (button.customId === customId) return { embed: doc, button };
      }
      return null;
    },
    async loadButtonIndex(gid) {
      const index = new Map();
      for (const doc of docs) {
        if (doc.guildId !== gid) continue;
        for (const button of doc.buttons || []) if (button.customId) index.set(button.customId, { embedName: doc.name, button });
      }
      return index;
    },
    async customIdExists(gid, customId, { exceptEmbedName } = {}) {
      return docs.some((d) => d.guildId === gid && d.name !== exceptEmbedName && (d.buttons || []).some((b) => b.customId === customId));
    },
    async insert(doc) { docs.push(doc); return { insertedCount: 1 }; },
    async updateConfig(gid, name, config) { const d = docs.find((x) => x.guildId === gid && x.name === name); if (d) d.config = config; return { matchedCount: 1 }; },
    async updateButtons(gid, name, buttons) { const d = docs.find((x) => x.guildId === gid && x.name === name); if (d) d.buttons = buttons; return { matchedCount: 1 }; },
    async delete(gid, name) { const i = docs.findIndex((d) => d.guildId === gid && d.name === name); if (i >= 0) docs.splice(i, 1); return { deletedCount: 1 }; },
  };
}

function makeContainer(repo) {
  return {
    env: { runtime: { moderatorRoles: ['Mod'] } },
    repositories: { embeds: repo },
    services: { embedButtonRegistry: createButtonRegistry({ embedRepository: repo }) },
  };
}

test('domain rejects reserved-prefix button customIds', () => {
  assert.throws(() => validateButton({ label: 'X', style: 'primary', customId: 'teams:panel:view' }), ValidationError);
  validateButton({ label: 'X', style: 'primary', customId: 'myjoin' });
});

test('button registry loads index and resolves customIds', async () => {
  const repo = makeRepo();
  const registry = createButtonRegistry({ embedRepository: repo });
  await registry.loadGuild('g1');
  assert.equal(registry.has('g1', 'myjoin'), true);
  const found = await registry.get('g1', 'myjoin');
  assert.equal(found.embedName, 'Welcome');
});

test('fallback handler runs roles action and ephemeral sendEmbeds for user customId', async () => {
  const repo = makeRepo();
  const container = makeContainer(repo);
  const handlers = createEmbedBuilderHandlers(container);
  const addedRoles = [];
  const member = {
    id: 'u1',
    roles: {
      cache: new Map(),
      add: async (role) => { addedRoles.push(role.id); },
      remove: async () => {},
    },
  };
  const replies = [];
  const interaction = {
    customId: 'myjoin', custom_id: 'myjoin', guildId: 'g1',
    user: { id: 'u1' }, member: { id: 'u1', roles: [{ name: 'Mod' }] },
    guild: {
      roles: { cache: new Map([['r1', { id: 'r1', name: 'Joined' }]]) },
      members: { cache: new Map([['u1', member]]) },
    },
    message: { id: 'm1', edit: async () => {} },
    followUp: async (p) => { replies.push(p); },
    reply: async (p) => { replies.push(p); },
  };
  await handlers.handleFallback(interaction, { customId: 'myjoin' });
  assert.deepEqual(addedRoles, ['r1']);
  // sendEmbeds followed up ephemerally with the Welcome embed as a classic embed
  const sendReply = replies.find((r) => Array.isArray(r.embeds) && r.embeds.length);
  assert.ok(sendReply);
  assert.match(payloadText(sendReply), /## Welcome\nHello/);
  assert.equal(sendReply.flags, 64, 'ephemeral classic embed, no IsComponentsV2 flag');
  assert.equal(containerJson(sendReply), null);
  assert.equal(sendReply.ephemeral, undefined);
  // role action is silent when combined with embed action: no extra text reply besides send/result summary
});

test('fallback handler rejects stale buttons', async () => {
  const repo = makeRepo();
  const handlers = createEmbedBuilderHandlers(makeContainer(repo));
  const replies = [];
  const interaction = {
    customId: 'gone', guildId: 'g1', user: { id: 'u1' }, member: { id: 'u1' },
    reply: async (p) => { replies.push(p); },
  };
  await handlers.handleFallback(interaction, { customId: 'gone' });
  assert.equal(replies[0].content, 'This button is no longer valid.');
});

test('manager browse lists embeds; select enables actions in place; attach + send via bot', async () => {
  const repo = makeRepo();
  repo.updateChannels = async (gid, name, channels) => { const d = repo.docs.find((x) => x.name === name); if (d) d.channels = channels; };
  const handlers = createEmbedBuilderHandlers(makeContainer(repo));
  const sent = [];
  const replies = [];
  const base = {
    guildId: 'g1', member: { id: 'mod1', roles: [{ name: 'Mod' }] }, user: { id: 'mod1' },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    deferReply: async () => {},
    channel: { id: 'c1', send: async (payload) => { sent.push(payload); return { id: 'sent1' }; } },
  };

  const browse = { ...base, customId: 'embed-builder:panel:browse_embeds' };
  await handlers.handleComponent(browse, { customId: 'embed-builder:panel:browse_embeds' });
  const browseReply = replies[replies.length - 1];
  assert.equal(browseReply.flags, 64, 'manager view is a classic ephemeral embed');
  assert.equal(browseReply.embeds.length, 1);
  assert.equal(containerJson(browseReply), null);
  const selectComp = descendantComponents(browseReply).find((c) => c.type === 3);
  assert.equal(selectComp.custom_id, 'embed-builder:manager:select:0');
  assert.deepEqual(selectComp.options.map((o) => o.value), ['Welcome']);

  replies.length = 0;
  const pick = { ...base, customId: 'embed-builder:manager:select:0', values: ['Welcome'] };
  await handlers.handleComponent(pick, { customId: 'embed-builder:manager:select:0' });
  const pickReply = replies[replies.length - 1];
  const allButtons = descendantComponents(pickReply).filter((c) => c.type === 2);
  assert.ok(allButtons.some((c) => c.custom_id === 'embed-builder:manager:edit:Welcome:0' && !c.disabled));
  assert.ok(allButtons.some((c) => c.custom_id === 'embed-builder:manager:send_bot:Welcome:0'));

  // attach channels: channel-select values are channel objects
  const attach = { ...base, customId: 'embed-builder:manager:attach_channels:Welcome:0', values: [{ id: 'c1' }] };
  await handlers.handleComponent(attach, { customId: 'embed-builder:manager:attach_channels:Welcome:0' });
  assert.deepEqual(repo.docs[0].channels, ['c1']);

  replies.length = 0;
  const sendTap = { ...base, customId: 'embed-builder:manager:send_bot:Welcome:0' };
  await handlers.handleComponent(sendTap, { customId: 'embed-builder:manager:send_bot:Welcome:0' });
  assert.equal(sent.length, 1);
  assert.match(payloadText(sent[0]), /## Welcome\nHello/);
  assert.equal(sent[0].flags, undefined, 'posted embed stays a classic embed');
  assert.equal(containerJson(sent[0]), null);
  assert.equal(sent[0].embeds.length, 1);
  assert.equal(sent[0].components.length, 1, 'button rows stay below the classic embed');
  assert.match(replies[replies.length - 1].content, /sent to 1 channel/);
});

test('manager send without attached channels falls back to current channel', async () => {
  const repo = makeRepo();
  repo.docs[0].channels = [];
  const handlers = createEmbedBuilderHandlers(makeContainer(repo));
  const sent = [];
  const replies = [];
  const base = {
    guildId: 'g1', member: { id: 'mod1', roles: [{ name: 'Mod' }] }, user: { id: 'mod1' },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    deferReply: async () => {},
    channelId: 'c1',
    channel: { id: 'c1', send: async (payload) => { sent.push(payload); return { id: 'sent1' }; } },
  };
  const sendTap = { ...base, customId: 'embed-builder:manager:send_bot:Welcome:0' };
  await handlers.handleComponent(sendTap, { customId: 'embed-builder:manager:send_bot:Welcome:0' });
  assert.equal(sent.length, 1);
  assert.match(replies[replies.length - 1].content, /sent to 1 channel/);
});

test('create opens editor; title/field modals edit session; save persists; delete removes', async () => {
  const repo = makeRepo();
  const handlers = createEmbedBuilderHandlers(makeContainer(repo));
  const replies = [];
  const edits = [];
  const mk = (customId, fields = {}) => ({
    customId, guildId: 'g1', member: { id: 'mod1', roles: [{ name: 'Mod' }] }, user: { id: 'mod1' },
    fields: { getTextInputValue: (id) => fields[id] },
    reply: async (p) => { replies.push(p); },
    followUp: async (p) => { replies.push(p); },
    deferReply: async () => {},
    update: async (p) => { edits.push(p); },
    // Ephemeral messages reject channel message.edit with 10008 Unknown Message.
    message: { flags: 64, edit: async () => { throw new Error('Unknown Message'); } },
  });

  // create -> editor opens (reply payload carries editor rows)
  await handlers.handleModal(mk('embed-builder:modal:create_embed', { embed_name: 'Rules' }), { customId: 'embed-builder:modal:create_embed' });
  const editorReply = replies[replies.length - 1];
  assert.match(payloadText(editorReply), /## Editing: Rules/);
  const titleBtn = descendantComponents(editorReply).find((c) => c.label === 'Title & Desc');
  const sessionId = /editor:([^:]+):title_desc/.exec(titleBtn.custom_id)[1];

  // no changes yet -> Save reports no changes
  replies.length = 0;
  await handlers.handleComponent(mk(`embed-builder:editor:${sessionId}:save`), { customId: `embed-builder:editor:${sessionId}:save` });
  assert.match(replies[replies.length - 1].content, /No Changes/);

  // title/desc modal -> refresh edits message in place
  await handlers.handleModal(
    mk(`embed-builder:modal:editor:${sessionId}:title_desc`, { title: 'Rules!', description: 'Be kind', url: '' }),
    { customId: `embed-builder:modal:editor:${sessionId}:title_desc` },
  );
  assert.match(payloadText(edits[edits.length - 1]), /## Rules!/);

  // add field modal
  await handlers.handleModal(
    mk(`embed-builder:modal:editor:${sessionId}:add_field`, { field_name: 'Note', field_value: 'hello', field_inline: 'no' }),
    { customId: `embed-builder:modal:editor:${sessionId}:add_field` },
  );

  // invalid color is rejected with the original message
  replies.length = 0;
  await handlers.handleModal(
    mk(`embed-builder:modal:editor:${sessionId}:color`, { color: 'bogus!' }),
    { customId: `embed-builder:modal:editor:${sessionId}:color` },
  );
  assert.match(replies[replies.length - 1].content, /Invalid color format/);

  // save persists
  replies.length = 0;
  await handlers.handleComponent(mk(`embed-builder:editor:${sessionId}:save`), { customId: `embed-builder:editor:${sessionId}:save` });
  assert.match(replies[replies.length - 1].content, /Saved!/);
  const rules = await repo.findByName('g1', 'Rules');
  assert.equal(rules.config.title, 'Rules!');
  assert.deepEqual(rules.config.fields, [{ name: 'Note', value: 'hello', inline: false }]);

  // delete via manager
  const tap = mk('embed-builder:manager:delete:Rules:0');
  await handlers.handleComponent(tap, { customId: 'embed-builder:manager:delete:Rules:0' });
  assert.equal(await repo.findByName('g1', 'Rules'), null);
});
