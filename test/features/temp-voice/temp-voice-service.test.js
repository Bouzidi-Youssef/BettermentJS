import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureTempVoiceChannelForUser,
  handleTempVoiceChannelEmpty,
  claimTempVoiceChannel,
  setTempVoicePrivacyFlag,
  transferTempVoiceOwnership,
  renameTempVoiceChannel,
} from '../../../src/features/temp-voice/application/temp-voice-service.js';

function fakeRepo() {
  const store = new Map();
  const key = (g, c) => `${g}:${c}`;
  return {
    store,
    async findByOwner(guildId, ownerUserId) {
      return [...store.values()].find((r) => r.guildId === guildId && r.ownerUserId === ownerUserId) ?? null;
    },
    async findByChannelId(guildId, channelId) {
      return store.get(key(guildId, channelId)) ?? null;
    },
    async create(doc) {
      const record = { _id: key(doc.guildId, doc.channelId), ...doc };
      store.set(key(doc.guildId, doc.channelId), record);
      return record;
    },
    async update(guildId, channelId, patch) {
      const existing = store.get(key(guildId, channelId));
      if (!existing) return null;
      const next = { ...existing, ...patch };
      // if channelId changed (e.g. deactivated to null), re-key
      store.delete(key(guildId, channelId));
      const nextKey = next.channelId ? key(guildId, next.channelId) : key(guildId, `owner:${next.ownerUserId}`);
      store.set(nextKey, next);
      return next;
    },
    async updateByOwner(guildId, ownerUserId, patch) {
      const existing = [...store.values()].find((r) => r.guildId === String(guildId) && r.ownerUserId === String(ownerUserId));
      if (!existing) return null;
      const next = { ...existing, ...patch };
      // remove old key
      for (const [k,v] of store.entries()) { if (v === existing) { store.delete(k); break; } }
      const nextKey = next.channelId ? key(guildId, next.channelId) : key(guildId, `owner:${next.ownerUserId}`);
      store.set(nextKey, next);
      return next;
    },
    async remove(guildId, channelId) {
      return store.delete(key(guildId, channelId));
    },
  };
}

function fakeVoicePort(overrides = {}) {
  const calls = [];
  return {
    calls,
    async createTempVoiceChannel(input) { calls.push(['create', input]); return { id: 'vc-new', name: input.name }; },
    async moveMemberToVoiceChannel(input) { calls.push(['move', input]); return true; },
    async deleteTempVoiceChannel(input) { calls.push(['delete', input]); return true; },
    async getVoiceChannelMemberIds() { return []; },
    async getVoiceChannel() { return { id: 'vc-old' }; },
    async renameVoiceChannel(input) { calls.push(['rename', input]); return { id: input.channelId }; },
    async setVoiceChannelUserLimit(input) { calls.push(['limit', input]); return { id: input.channelId }; },
    async applyTempVoicePrivacy(input) { calls.push(['privacy', input]); return { id: input.channelId }; },
    
    async disconnectVoiceMember(input) { calls.push(['disconnect', input]); return true; },
    
    ...overrides,
  };
}

test('ensureTempVoiceChannelForUser creates on first entry and moves user', async () => {
  const repo = fakeRepo();
  const voicePort = fakeVoicePort();
  const result = await ensureTempVoiceChannelForUser({
    guildId: 'g1', userId: 'u1', displayName: 'Ghost', username: 'ghost', parentId: 'cat1',
    deps: { tempVoiceRepository: repo, voicePort },
  });
  assert.equal(result.created, true);
  assert.equal(result.record.channelId, 'vc-new');
  assert.equal(result.record.ownerUserId, 'u1');
  assert.deepEqual(voicePort.calls.map((c) => c[0]), ['create', 'move']);
  assert.equal(repo.store.size, 1);
});

test('ensureTempVoiceChannelForUser reuses existing record and does not recreate', async () => {
  const repo = fakeRepo();
  await repo.create({ guildId: 'g1', channelId: 'vc-old',  ownerUserId: 'u1', name: "Ghost's channel", locked: false, visible: true, chatOpen: true, trustedUserIds: [], blockedUserIds: []  });
  const voicePort = fakeVoicePort();
  const result = await ensureTempVoiceChannelForUser({
    guildId: 'g1', userId: 'u1', displayName: 'Ghost', username: 'ghost', parentId: 'cat1',
    deps: { tempVoiceRepository: repo, voicePort },
  });
  assert.equal(result.created, false);
  assert.deepEqual(voicePort.calls.map((c) => c[0]), ['move']);
  assert.equal(repo.store.size, 1);
});

test('handleTempVoiceChannelEmpty deletes empty temp channel but keeps saved record', async () => {
  const repo = fakeRepo();
  await repo.create({ guildId: 'g1', channelId: 'vc-1', ownerUserId: 'u1', name: 'My custom name', locked: false, visible: true, chatOpen: true, trustedUserIds: [], blockedUserIds: [] });
  const voicePort = fakeVoicePort({ async getVoiceChannelMemberIds() { return []; } });
  const result = await handleTempVoiceChannelEmpty({ guildId: 'g1', channelId: 'vc-1', deps: { tempVoiceRepository: repo, voicePort } });
  assert.equal(result.deleted, true);
  assert.equal(repo.store.size, 1);
  const saved = await repo.findByOwner('g1', 'u1');
  assert.equal(saved.channelId, null);
  assert.equal(saved.active, false);
  assert.equal(saved.name, 'My custom name');
  assert.deepEqual(voicePort.calls.map((c) => c[0]), ['delete']);
});

test('handleTempVoiceChannelEmpty keeps non-empty channel', async () => {
  const repo = fakeRepo();
  await repo.create({ guildId: 'g1', channelId: 'vc-1',  ownerUserId: 'u1', name: 'x', locked: false, visible: true, chatOpen: true, trustedUserIds: [], blockedUserIds: []  });
  const voicePort = fakeVoicePort({ async getVoiceChannelMemberIds() { return ['u2']; } });
  const result = await handleTempVoiceChannelEmpty({ guildId: 'g1', channelId: 'vc-1', deps: { tempVoiceRepository: repo, voicePort } });
  assert.equal(result.deleted, false);
  assert.equal(repo.store.size, 1);
});

test('claim transfers ownership only when previous owner is absent', async () => {
  const repo = fakeRepo();
  const record = await repo.create({ guildId: 'g1', channelId: 'vc-1',  ownerUserId: 'u1', name: 'x', locked: false, visible: true, chatOpen: true, trustedUserIds: [], blockedUserIds: []  });
  const voicePort = fakeVoicePort({ async getVoiceChannelMemberIds() { return ['u2']; } });
  const claimed = await claimTempVoiceChannel({ record, claimantUserId: 'u2', deps: { tempVoiceRepository: repo, voicePort } });
  assert.equal(claimed.ok, true);
  assert.equal(claimed.record.ownerUserId, 'u2');

  const stillThere = fakeVoicePort({ async getVoiceChannelMemberIds() { return ['u1', 'u2']; } });
  const denied = await claimTempVoiceChannel({ record: claimed.record, claimantUserId: 'u2', deps: { tempVoiceRepository: repo, voicePort: stillThere } });
  assert.equal(denied.error, 'invalid');
});

test('privacy lock toggle updates record and applies overwrite', async () => {
  const repo = fakeRepo();
  const record = await repo.create({ guildId: 'g1', channelId: 'vc-1',  ownerUserId: 'u1', name: 'x', locked: false, visible: true, chatOpen: true, trustedUserIds: ['u3'], blockedUserIds: []  });
  const voicePort = fakeVoicePort();
  const result = await setTempVoicePrivacyFlag({ record, key: 'locked', value: true, deps: { tempVoiceRepository: repo, voicePort } });
  assert.equal(result.ok, true);
  assert.equal(result.record.locked, true);
  assert.equal(voicePort.calls.some((c) => c[0] === 'privacy'), true);
});

test('transfer ownership updates record and reapplies overwrites', async () => {
  const repo = fakeRepo();
  const record = await repo.create({ guildId: 'g1', channelId: 'vc-1',  ownerUserId: 'u1', name: 'x', locked: false, visible: true, chatOpen: true, trustedUserIds: [], blockedUserIds: []  });
  const voicePort = fakeVoicePort({ async getVoiceChannelMemberIds() { return ['u1', 'u2']; } });
  const result = await transferTempVoiceOwnership({ record, fromUserId: 'u1', toUserId: 'u2', deps: { tempVoiceRepository: repo, voicePort } });
  assert.equal(result.ok, true);
  assert.equal(result.record.ownerUserId, 'u2');
});

test('custom channel name persists after channel is deleted and recreated', async () => {
  const repo = fakeRepo();
  await repo.create({ guildId: 'g1', channelId: 'vc-1', ownerUserId: 'u1', name: 'My Room', userLimit: 5, locked: false, visible: true, chatOpen: true, trustedUserIds: [], blockedUserIds: [], active: true });
  const voicePort = fakeVoicePort({
    async getVoiceChannelMemberIds() { return []; },
    async getVoiceChannel() { return null; },
    async createTempVoiceChannel(input) { this.calls.push(['create', input]); return { id: 'vc-new', name: input.name }; },
  });

  // Channel goes empty -> deleted, but record/settings persist.
  await handleTempVoiceChannelEmpty({ guildId: 'g1', channelId: 'vc-1', deps: { tempVoiceRepository: repo, voicePort } });

  // User rejoins lobby -> recreated with saved name/limit.
  const result = await ensureTempVoiceChannelForUser({
    guildId: 'g1', userId: 'u1', displayName: 'Ghost', username: 'ghost', parentId: 'cat1',
    deps: { tempVoiceRepository: repo, voicePort },
  });
  assert.equal(result.created, true);
  assert.equal(result.record.channelId, 'vc-new');
  assert.equal(result.record.name, 'My Room');
  assert.equal(result.record.userLimit, 5);
  const createCall = voicePort.calls.find((c) => c[0] === 'create');
  assert.equal(createCall[1].name, 'My Room');
  assert.equal(createCall[1].userLimit, 5);
});

test('blank rename resets to default channel name', async () => {
  const repo = fakeRepo();
  const record = await repo.create({ guildId: 'g1', channelId: 'vc-1', ownerUserId: 'u1', name: 'Custom', locked: false, visible: true, chatOpen: true, trustedUserIds: [], blockedUserIds: [] });
  const voicePort = fakeVoicePort();
  const result = await renameTempVoiceChannel({ record, name: '   ', defaultName: "Ghost's channel", deps: { tempVoiceRepository: repo, voicePort } });
  assert.equal(result.ok, true);
  assert.equal(result.record.name, "Ghost's channel");
});
