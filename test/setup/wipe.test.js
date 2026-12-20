import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planWipe, wipeServer } from '../../src/features/setup/application/wipe-server.js';

function fakeAdapter(channels) {
  const deleted = [];
  return {
    deleted,
    async listChannels() { return channels; },
    async deleteChannel(id) { deleted.push(String(id)); return true; },
  };
}

test('planWipe deletes channels before categories and defers the active channel', () => {
  const plan = planWipe([
    { id: 'cat', name: 'Category', isCategory: true },
    { id: 'text', name: 'text', isCategory: false },
    { id: 'voice', name: 'voice', isCategory: false },
    { id: 'current', name: 'current', isCategory: false },
  ], { deferredChannelId: 'current' });

  assert.deepEqual(plan.channels.map((channel) => channel.id), ['text', 'voice']);
  assert.deepEqual(plan.categories.map((channel) => channel.id), ['cat']);
  assert.equal(plan.deferredChannel.id, 'current');
});

test('wipeServer deletes every listed channel and category except the deferred one', async () => {
  const adapter = fakeAdapter([
    { id: 'cat', name: 'Category', isCategory: true },
    { id: 'text', name: 'text', isCategory: false },
    { id: 'current', name: 'current', isCategory: false },
  ]);

  const report = await wipeServer({ guildId: 'g1', adapter, deferredChannelId: 'current' });

  assert.deepEqual(adapter.deleted, ['text', 'cat']);
  assert.equal(report.deleted.channels, 1);
  assert.equal(report.deleted.categories, 1);
  assert.equal(report.failed.length, 0);
  assert.equal(report.deferredChannel.id, 'current');
});

test('wipeServer records per-channel failures and keeps deleting', async () => {
  const adapter = {
    deleted: [],
    async listChannels() {
      return [
        { id: 'locked', name: 'locked', isCategory: false },
        { id: 'open', name: 'open', isCategory: false },
      ];
    },
    async deleteChannel(id) {
      if (id === 'locked') throw new Error('Missing Manage Channels');
      this.deleted.push(id);
      return true;
    },
  };

  const report = await wipeServer({ guildId: 'g1', adapter, concurrency: 1 });

  assert.deepEqual(adapter.deleted, ['open']);
  assert.equal(report.deleted.channels, 1);
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0].id, 'locked');
  assert.match(report.failed[0].error, /Missing Manage Channels/);
});

test('wipeServer validates the adapter contract', async () => {
  await assert.rejects(() => wipeServer({ guildId: 'g1', adapter: null }), /adapter is required/);
  await assert.rejects(() => wipeServer({ guildId: 'g1', adapter: {} }), /must implement listChannels/);
});
