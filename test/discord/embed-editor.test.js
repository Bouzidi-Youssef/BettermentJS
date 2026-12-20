import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmbedBuilderHandlers } from '../../src/features/embed-builder/discord/components.js';
import { createButtonRegistry } from '../../src/features/embed-builder/infrastructure/button-registry.js';
import { childComponents, descendantComponents, payloadText } from '../support/payload.js';

function makeRepo() {
  const docs = [{
    guildId: 'g1', name: 'Welcome',
    config: { title: 'Welcome', description: 'Hello', color: null, fields: [] },
    buttons: [{ label: 'Join', style: 'primary', customId: 'myjoin', actions: [
      { type: 'roles', operation: 'add', roleIds: ['r1'] },
      { type: 'roles', operation: 'remove', roleIds: ['r2'] },
    ] }],
    channels: [],
  }];
  return {
    docs,
    async list(gid) { return docs.filter((d) => d.guildId === gid); },
    async findByName(gid, name) { return docs.find((d) => d.guildId === gid && d.name === name) ?? null; },
    async findButtonByCustomId(gid, customId) {
      for (const doc of docs) for (const b of doc.buttons || []) if (b.customId === customId) return { embed: doc, button: b };
      return null;
    },
    async loadButtonIndex() { return new Map(); },
    async updateConfig(gid, name, config) { const d = docs.find((x) => x.name === name); if (d) d.config = config; },
    async updateButtons(gid, name, buttons) { const d = docs.find((x) => x.name === name); if (d) d.buttons = buttons; },
    async updateChannels(gid, name, channels) { const d = docs.find((x) => x.name === name); if (d) d.channels = channels; },
    async customIdExists(gid, customId, { exceptEmbedName } = {}) {
      return docs.some((d) => d.guildId === gid && d.name !== exceptEmbedName && (d.buttons || []).some((b) => b.customId === customId));
    },
  };
}

function makeHandlers(repo) {
  return createEmbedBuilderHandlers({
    env: { runtime: { moderatorRoles: ['Mod'] } },
    repositories: { embeds: repo },
    services: { embedButtonRegistry: createButtonRegistry({ embedRepository: repo }) },
  });
}

function mk(customId, { values, fields, guild, channel } = {}) {
  const it = {
    customId, guildId: 'g1',
    member: { id: 'mod1', roles: [{ name: 'Mod' }] }, user: { id: 'mod1' },
    values, guild, channel,
    fields: fields ? { getTextInputValue: (id) => fields[id] } : undefined,
    replies: [], edits: [], updates: [], modals: [],
    reply: async (p) => { it.replies.push(p); },
    followUp: async (p) => { it.replies.push(p); },
    deferReply: async () => { it.deferred = true; },
    deferUpdate: async () => { it.deferred = true; },
    update: async (p) => { it.updates.push(p); },
    showModal: async (m) => { it.modals.push(m); },
    // Ephemeral messages reject channel message.edit with 10008 Unknown Message.
    message: { flags: 64, edit: async () => { throw new Error('Unknown Message'); } },
  };
  return it;
}

async function openEditor(handlers) {
  const tap = mk('embed-builder:manager:edit:Welcome:0');
  await handlers.handleComponent(tap, { customId: tap.customId });
  const reply = tap.replies[0];
  const firstButton = descendantComponents(reply).find((c) => c.type === 2);
  const sessionId = /editor:([^:]+):/.exec(firstButton.custom_id)[1];
  return { tap, reply, sessionId };
}

function allComponents(payload) {
  return descendantComponents(payload).filter((c) => [2, 3, 5, 6, 7, 8].includes(c.type));
}

test('editor opens with the original 5-row layout and disabled states', async () => {
  const handlers = makeHandlers(makeRepo());
  const { reply } = await openEditor(handlers);
  // The editor is a classic embed with action rows, not Components V2;
  // only the main Embed Builder panel stays V2.
  assert.equal(reply.flags, 64, 'ephemeral classic embed, no IsComponentsV2 flag');
  assert.equal(reply.embeds.length, 1);
  assert.equal(reply.embeds[0].toJSON().title, 'Welcome');
  const rows = childComponents(reply).filter((c) => c.type === 1);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0].components.map((c) => c.label), ['Title & Desc', 'Color', 'Author', 'Footer', 'Images']);
  assert.deepEqual(rows[2].components.map((c) => c.label), ['Add Field', 'Edit', 'Remove', 'Save']);
  assert.equal(rows[2].components[1].disabled, true); // Edit field, nothing selected
  assert.deepEqual(rows[4].components.map((c) => c.label), ['Add Button', 'Edit', 'Delete', 'Actions']);
  assert.equal(rows[1].components[0].disabled, true); // field select, no fields
  assert.ok(!rows[3].components[0].disabled); // button select, one button
});

test('field add/select/edit/remove round-trips through session refresh', async () => {
  const handlers = makeHandlers(makeRepo());
  const { sessionId } = await openEditor(handlers);

  const add = mk(`embed-builder:modal:editor:${sessionId}:add_field`, { fields: { field_name: 'Note', field_value: 'hi', field_inline: 'yes' } });
  await handlers.handleModal(add, { customId: add.customId });
  assert.equal(add.replies.length, 0);
  assert.match(payloadText(add.updates[0]), /\*\*Note\*\*\nhi/);

  const select = mk(`embed-builder:editor:${sessionId}:field_select`, { values: ['0'] });
  await handlers.handleComponent(select, { customId: select.customId });
  const refreshed = select.updates[0];
  const rows = childComponents(refreshed).filter((c) => c.type === 1);
  const row2 = rows[2].components;
  assert.ok(!row2[1].disabled);

  const editModal = mk(`embed-builder:modal:editor:${sessionId}:edit_field`, { fields: { field_name: 'Note2', field_value: 'bye', field_inline: 'no' } });
  await handlers.handleModal(editModal, { customId: editModal.customId });
  const editText = payloadText(editModal.updates[0]);
  assert.match(editText, /\*\*Note2\*\*\nbye/);
  assert.doesNotMatch(editText, /\*\*Note\*\*\nhi/);

  const remove = mk(`embed-builder:editor:${sessionId}:remove_field`);
  await handlers.handleComponent(remove, { customId: remove.customId });
  assert.doesNotMatch(payloadText(remove.updates[0]), /\*\*Note2\*\*/);
});

test('button add validation messages match the original, valid button saves with parsed emoji', async () => {
  const repo = makeRepo();
  const handlers = makeHandlers(repo);
  const { sessionId } = await openEditor(handlers);
  const submit = async (fields) => {
    const it = mk(`embed-builder:modal:editor:${sessionId}:add_button`, { fields });
    await handlers.handleModal(it, { customId: it.customId });
    return it;
  };
  let it = await submit({ label: 'X', style: 'bogus', custom_id_or_url: 'x1', row: '', emoji: '' });
  assert.match(it.replies[0].content, /Invalid Style/);
  it = await submit({ label: 'X', style: 'link', custom_id_or_url: 'noturl', row: '', emoji: '' });
  assert.match(it.replies[0].content, /Invalid URL/);
  it = await submit({ label: 'X', style: 'primary', custom_id_or_url: 'x1', row: '9', emoji: '' });
  assert.match(it.replies[0].content, /Invalid Row/);

  it = await submit({ label: 'Go', style: 'primary', custom_id_or_url: 'go1', row: '', emoji: 'arrow_right' });
  assert.equal(it.replies.length, 0);
  assert.equal(it.updates.length, 1);

  const save = mk(`embed-builder:editor:${sessionId}:save`);
  await handlers.handleComponent(save, { customId: save.customId });
  assert.match(save.replies[0].content, /Saved!/);
  const doc = await repo.findByName('g1', 'Welcome');
  const added = doc.buttons.find((b) => b.customId === 'go1');
  assert.ok(added);
  assert.equal(added.emoji.name, 'arrow_right');
  assert.ok(added.emoji.id);
});

test('actions: role picker submit filters invalid + conflicting roles (original messages)', async () => {
  const repo = makeRepo();
  const handlers = makeHandlers(repo);
  const { sessionId } = await openEditor(handlers);
  const guild = { roles: { cache: new Map([['r1', { id: 'r1' }], ['r2', { id: 'r2' }]]) } };

  const selectBtn = mk(`embed-builder:editor:${sessionId}:button_select`, { values: ['0'], guild });
  await handlers.handleComponent(selectBtn, { customId: selectBtn.customId });

  const manage = mk(`embed-builder:editor:${sessionId}:manage_actions`, { guild });
  await handlers.handleComponent(manage, { customId: manage.customId });
  const selectorReply = manage.replies[0];
  assert.ok(allComponents(selectorReply).some((c) => c.custom_id?.includes(':type:')));

  const typePick = mk(`embed-builder:actions:type:${sessionId}:0`, { values: ['add_roles'], guild });
  await handlers.handleComponent(typePick, { customId: typePick.customId });
  const nextBtn = allComponents(typePick.updates[0]).find((c) => c.label === 'Next');
  assert.match(nextBtn.custom_id, /:add_roles$/);
  assert.ok(!nextBtn.disabled);

  const next = mk(nextBtn.custom_id, { guild });
  await handlers.handleComponent(next, { customId: next.customId });
  const roleSelect = allComponents(next.updates[0]).find((c) => c.type === 6);
  assert.deepEqual(roleSelect.default_values, [{ id: 'r1', type: 'role' }]);

  // select r2 (conflicts with existing remove action) + a deleted role
  const rolePick = mk(roleSelect.custom_id, { values: [{ id: 'r2' }, { id: 'ghost9' }], guild });
  await handlers.handleComponent(rolePick, { customId: rolePick.customId });

  const submit = mk(`embed-builder:actions:submit:${sessionId}:0:add_roles`, { guild });
  await handlers.handleComponent(submit, { customId: submit.customId });
  const text = submit.replies.map((r) => r.content || '').join('\n');
  assert.match(text, /No roles configured for \*\*addition\*\*/);
  assert.match(text, /were ignored due to conflicts with \*\*remove_roles\*\*/);
  assert.match(text, /were ignored \(deleted or inaccessible\)/);
  const doc = await repo.findByName('g1', 'Welcome');
  const btn = doc.buttons[0];
  assert.equal(btn.actions.some((a) => a.type === 'roles' && a.operation === 'add'), false);
});

test('actions: send-embed picker persists with character usage summary', async () => {
  const repo = makeRepo();
  const handlers = makeHandlers(repo);
  const { sessionId } = await openEditor(handlers);
  const guild = { roles: { cache: new Map() } };

  const selectBtn = mk(`embed-builder:editor:${sessionId}:button_select`, { values: ['0'], guild });
  await handlers.handleComponent(selectBtn, { customId: selectBtn.customId });
  const manage = mk(`embed-builder:editor:${sessionId}:manage_actions`, { guild });
  await handlers.handleComponent(manage, { customId: manage.customId });
  const typePick = mk(`embed-builder:actions:type:${sessionId}:0`, { values: ['send_embed'], guild });
  await handlers.handleComponent(typePick, { customId: typePick.customId });
  const nextBtn = allComponents(typePick.updates[0]).find((c) => c.label === 'Next');
  const next = mk(nextBtn.custom_id, { guild });
  await handlers.handleComponent(next, { customId: next.customId });
  const embedSelect = allComponents(next.updates[0]).find((c) => c.type === 3);
  assert.match(embedSelect.options[0].description, /chars/);

  const pick = mk(embedSelect.custom_id, { values: ['Welcome'], guild });
  await handlers.handleComponent(pick, { customId: pick.customId });
  const submit = mk(`embed-builder:actions:submit:${sessionId}:0:send_embed`, { guild });
  await handlers.handleComponent(submit, { customId: submit.customId });
  assert.match(submit.replies.map((r) => r.content || '').join('\n'), /Total character usage/);
  const doc = await repo.findByName('g1', 'Welcome');
  assert.ok(doc.buttons[0].actions.some((a) => a.type === 'sendEmbeds' && a.embedNames.includes('Welcome') && a.ephemeral === true));
});

test('webhook config modal sends via ephemeral webhook and cleans up', async () => {
  const repo = makeRepo();
  const handlers = makeHandlers(repo);
  let webhookDeleted = false;
  let webhookPayload = null;
  const channel = {
    id: 'c1',
    createWebhook: async () => ({
      send: async (payload) => { webhookPayload = payload; return { id: 'wm1' }; },
      delete: async () => { webhookDeleted = true; },
    }),
  };
  const tap = mk('embed-builder:manager:send_webhook:Welcome:0', { channel });
  await handlers.handleComponent(tap, { customId: tap.customId });
  assert.match(tap.modals[0].data.custom_id, /webhook_config/);

  const submit = mk('embed-builder:modal:webhook_config:Welcome', { channel, fields: { webhook_name: 'Hooky', avatar_url: '' } });
  await handlers.handleModal(submit, { customId: submit.customId });
  assert.equal(webhookPayload.username, 'Hooky');
  assert.equal(webhookDeleted, true);
  assert.match(submit.replies.map((r) => r.content || '').join('\n'), /sent via webhook to 1 channel/);
});

test('webhook config modal with no attached channels falls back to current channel id', async () => {
  const repo = makeRepo();
  repo.docs[0].channels = [];
  const handlers = makeHandlers(repo);
  let webhookPayload = null;
  const channel = {
    id: 'c1',
    createWebhook: async () => ({
      send: async (payload) => { webhookPayload = payload; return { id: 'wm1' }; },
      delete: async () => {},
    }),
  };
  const submit = mk('embed-builder:modal:webhook_config:Welcome', { fields: { webhook_name: 'Hooky', avatar_url: '' } });
  submit.channelId = 'c1';
  submit.guild = { channels: { cache: new Map(), fetch: async (id) => (id === 'c1' ? channel : null) } };
  await handlers.handleModal(submit, { customId: submit.customId });
  assert.ok(webhookPayload);
  assert.match(submit.replies.map((r) => r.content || '').join('\n'), /sent via webhook to 1 channel/);
});
