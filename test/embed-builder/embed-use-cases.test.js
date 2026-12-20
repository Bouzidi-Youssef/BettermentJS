import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmbed, updateEmbed, deleteEmbed, listEmbeds, sendEmbed, runButtonAction } from '../../src/features/embed-builder/index.js';
import { ConflictError, NotFoundError, ValidationError } from '../../src/shared/errors.js';

function makeRepo() {
  const docs = [];
  return {
    docs,
    async list(guildId) { return docs.filter((d) => d.guildId === guildId); },
    async findByName(guildId, name) { return docs.find((d) => d.guildId === guildId && d.name === name) ?? null; },
    async findButtonByCustomId(guildId, customId) {
      for (const doc of docs) {
        if (doc.guildId !== guildId) continue;
        for (const button of doc.buttons || []) {
          if (button.customId === customId) return { embed: doc, button };
        }
      }
      return null;
    },
    async customIdExists(guildId, customId, { exceptEmbedName = null } = {}) {
      for (const doc of docs) {
        if (doc.guildId !== guildId || doc.name === exceptEmbedName) continue;
        for (const button of doc.buttons || []) {
          if (button.customId === customId) return true;
        }
      }
      return false;
    },
    async insert(doc) { docs.push(doc); return { insertedCount: 1 }; },
    async updateConfig(guildId, name, config) {
      const doc = docs.find((d) => d.guildId === guildId && d.name === name);
      if (doc) doc.config = config;
      return { matchedCount: doc ? 1 : 0 };
    },
    async updateButtons(guildId, name, buttons) {
      const doc = docs.find((d) => d.guildId === guildId && d.name === name);
      if (doc) doc.buttons = buttons;
      return { matchedCount: doc ? 1 : 0 };
    },
    async delete(guildId, name) {
      const i = docs.findIndex((d) => d.guildId === guildId && d.name === name);
      if (i >= 0) docs.splice(i, 1);
      return { deletedCount: i >= 0 ? 1 : 0 };
    },
  };
}

const validConfig = { title: 'T', description: 'D', color: null, fields: [] };
const validButtons = [{ label: 'B', style: 'primary', customId: 'cb1' }];

function makeDeps() {
  const embedRepository = makeRepo();
  const deps = { embedRepository, sender: null, roleOps: null, guildRoleLookup: null, messagePort: null };
  return { embedRepository, deps };
}

test('createEmbed inserts a validated embed', async () => {
  const { deps } = makeDeps();
  const result = await createEmbed({
    guildId: 'g1', name: 'embed1', config: validConfig, buttons: validButtons, deps,
  });
  assert.equal(result.embed.name, 'embed1');
  assert.equal(result.embed.buttons.length, 1);
  assert.equal(result.embed.guildId, 'g1');
});

test('createEmbed rejects duplicate name', async () => {
  const { deps } = makeDeps();
  await createEmbed({ guildId: 'g1', name: 'e', config: validConfig, buttons: validButtons, deps });
  await assert.rejects(
    () => createEmbed({ guildId: 'g1', name: 'e', config: validConfig, buttons: validButtons, deps }),
    ConflictError,
  );
});

test('createEmbed rejects duplicate button customId', async () => {
  const { deps } = makeDeps();
  await createEmbed({ guildId: 'g1', name: 'e1', config: validConfig, buttons: validButtons, deps });
  await createEmbed({ guildId: 'g1', name: 'e2', config: validConfig, buttons: validButtons, deps }).catch((e) => {
    assert.ok(e);
  });
  // customId cb1 already used
  await assert.rejects(
    () => createEmbed({ guildId: 'g1', name: 'e2', config: validConfig, buttons: validButtons, deps }),
    ConflictError,
  );
});

test('createEmbed validates config and buttons', async () => {
  const { deps } = makeDeps();
  await assert.rejects(
    () => createEmbed({ guildId: 'g1', name: 'e', config: { title: 'T' }, buttons: validButtons, deps }),
    ValidationError,
  );
  await assert.rejects(
    () => createEmbed({ guildId: 'g1', name: 'e', config: validConfig, buttons: [{ label: 'B', style: 'primary' }], deps }),
    ValidationError,
  );
  await assert.rejects(
    () => createEmbed({ guildId: 'g1', name: 'e', config: validConfig, buttons: [{ label: 'B', style: 'primary', customId: 'x', actions: [{ type: 'bogus' }] }], deps }),
    ValidationError,
  );
});

test('updateEmbed replaces buttons and rejects cross-embed customId reuse', async () => {
  const { deps } = makeDeps();
  await createEmbed({ guildId: 'g1', name: 'e1', config: validConfig, buttons: validButtons, deps });
  const result = await updateEmbed({
    guildId: 'g1', name: 'e1', buttons: [{ label: 'B2', style: 'link', url: 'https://x' }], deps,
  });
  assert.equal(result.embed.buttons[0].style, 'link');
  // cross-embed customId reuse: e2 owns cb2
  await createEmbed({
    guildId: 'g1', name: 'e2', config: validConfig,
    buttons: [{ label: 'B2', style: 'primary', customId: 'cb2' }], deps,
  });
  await assert.rejects(
    () => updateEmbed({ guildId: 'g1', name: 'e1', buttons: [{ label: 'B', style: 'primary', customId: 'cb2' }], deps }),
    ConflictError,
  );
  await assert.rejects(() => updateEmbed({ guildId: 'g1', name: 'missing', buttons: [], deps }), NotFoundError);
});

test('deleteEmbed removes the embed and its customIds', async () => {
  const { deps } = makeDeps();
  await createEmbed({ guildId: 'g1', name: 'e1', config: validConfig, buttons: validButtons, deps });
  await createEmbed({ guildId: 'g1', name: 'e2', config: validConfig, buttons: validButtons, deps }).catch(() => {});
  const del = await deleteEmbed({ guildId: 'g1', name: 'e1', deps });
  assert.equal(del.deleted, 'e1');
  assert.equal((await listEmbeds({ guildId: 'g1', deps })).embeds.length, 0);
  await assert.rejects(() => deleteEmbed({ guildId: 'g1', name: 'nope', deps }), NotFoundError);
});

test('sendEmbed sends via the sender port', async () => {
  const { deps } = makeDeps();
  await createEmbed({ guildId: 'g1', name: 'e1', config: validConfig, buttons: [], deps });
  const sent = [];
  deps.sender = { async send(payload) { sent.push(payload); return { messageId: 'm1' }; } };
  const result = await sendEmbed({ guildId: 'g1', name: 'e1', channelId: 'c1', deps });
  assert.equal(result.sent[0].channelId, 'c1');
  assert.equal(sent[0].embedName, 'e1');
  assert.equal(sent[0].channelId, 'c1');
  await assert.rejects(() => sendEmbed({ guildId: 'g1', name: 'nope', channelId: 'c1', deps }), NotFoundError);
});

test('runButtonAction handles unknown customId and role/send actions', async () => {
  const { deps } = makeDeps();
  await createEmbed({
    guildId: 'g1', name: 'e1', config: validConfig,
    buttons: [{
      label: 'Go', style: 'primary', customId: 'cb1',
      actions: [
        { type: 'roles', operation: 'add', roleIds: ['r1'] },
        { type: 'sendEmbeds', embedNames: ['e1'], ephemeral: true },
      ],
    }],
    deps,
  });
  const missing = await runButtonAction({ guildId: 'g1', customId: 'nope', deps });
  assert.equal(missing.error, 'This button is no longer valid.');

  const calls = { roleAdds: [], roleRemoves: [], sent: [] };
  deps.guildRoleLookup = async (guildId, roleId) => (roleId === 'r1' ? { id: 'r1' } : null);
  deps.roleOps = {
    async add(userId, roleIds) { calls.roleAdds.push({ userId, roleIds }); },
    async remove(userId, roleIds) { calls.roleRemoves.push({ userId, roleIds }); },
  };
  deps.sender = { async send(payload) { calls.sent.push(payload); } };
  const result = await runButtonAction({
    guildId: 'g1', customId: 'cb1', interaction: { user: { id: 'u1' } }, deps,
  });
  assert.deepEqual(calls.roleAdds, [{ userId: 'u1', roleIds: ['r1'] }]);
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.sent[0].ephemeral, true);
  assert.ok(result.results[0].includes('embed(s)'));

});
