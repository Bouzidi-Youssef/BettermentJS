import { test } from 'node:test';
import assert from 'node:assert/strict';

class FakeCollection {
  constructor() { this.docs = []; }
  matches(doc, filter) {
    for (const [key, expected] of Object.entries(filter)) {
      if (key.includes('.')) {
        const [root, rest] = key.split('.');
        if (!(root in doc) || doc[root] === null || doc[root] === undefined || !(rest in doc[root])) return false;
        if (doc[root][rest] !== expected) return false;
      } else if (doc[key] !== expected) return false;
    }
    return true;
  }
  async findOne(filter) { return this.docs.find((d) => this.matches(d, filter)) ?? null; }
  find(filter) {
    return { toArray: async () => this.docs.filter((d) => this.matches(d, filter)) };
  }
  async updateOne(filter, update, options) {
    let doc = await this.findOne(filter);
    if (!doc) {
      if (options && options.upsert) {
        doc = { ...filter };
        this.docs.push(doc);
      } else {
        throw new Error('updateOne on missing doc');
      }
    }
    if (update.$set) {
      for (const [path, value] of Object.entries(update.$set)) {
        if (path.includes('.')) {
          const [root, rest] = path.split('.');
          if (!(root in doc)) doc[root] = {};
          doc[root][rest] = value;
        } else {
          doc[path] = value;
        }
      }
    }
    return { matchedCount: 1, modifiedCount: 1 };
  }
  async insertOne(doc) { this.docs.push(doc); return { acknowledged: true, insertedId: 'id' }; }
  async deleteOne(filter) {
    const idx = this.docs.findIndex((d) => this.matches(d, filter));
    if (idx >= 0) this.docs.splice(idx, 1);
    return { deletedCount: idx >= 0 ? 1 : 0 };
  }
}

class FakeDb {
  constructor() { this.collections = new Map(); }
  collection(name) {
    if (!this.collections.has(name)) this.collections.set(name, new FakeCollection());
    return this.collections.get(name);
  }
}

// Repository factories under test
const { createSettingsRepository } = await import('../../src/shared/settings/settings-repository.js');
const { createRosterRepository } = await import('../../src/shared/roster/roster-repository.js');
const { createTeamRepository } = await import('../../src/features/teams/infrastructure/team-repository.js');
const { createEmbedRepository } = await import('../../src/features/embed-builder/infrastructure/embed-repository.js');
const { createRemovalRepository } = await import('../../src/features/roster/infrastructure/removal-repository.js');
const { createJoinRequestRepository } = await import('../../src/features/roster/infrastructure/join-request-repository.js');

function setup() {
  const db = new FakeDb();
  return {
    db,
    settings: createSettingsRepository({ db, collectionName: 'settings' }),
    roster: createRosterRepository({ db, collectionName: 'unregistered_members' }),
    teams: createTeamRepository({ db, collectionName: 'teams' }),
    embeds: createEmbedRepository({ db, collectionName: 'embeds' }),
    removals: createRemovalRepository({ db, collectionName: 'removal_requests' }),
    joinRequests: createJoinRequestRepository({ db, collectionName: 'join_requests' }),
  };
}

test('settings repository stores channel/category/ai model/panel values', async () => {
  const { settings, db } = setup();
  assert.equal(await settings.getChannel('g1', 'communication'), null);
  await settings.setChannel('g1', 'communication', '123');
  await settings.setChannel('g1', 'communication', null);
  await settings.setCategory('g1', 'marathon', '456');
  await settings.setAiModel('g1', '~recursive/flint-latest:free');
  await settings.setPanel('g1', 'teams', { channelId: '1', messageId: '2' });
  assert.equal(await settings.getChannel('g1', 'communication'), null);
  assert.equal(await settings.getChannel('g1', 'news'), null);
  assert.equal(await settings.getCategory('g1', 'marathon'), '456');
  assert.equal(await settings.getAiModel('g1'), '~recursive/flint-latest:free');
  const panel = await settings.getPanel('g1', 'teams');
  assert.deepEqual(panel, { channelId: '1', messageId: '2' });
  await settings.clearPanel('g1', 'teams');
  assert.equal((await settings.getPanel('g1', 'teams')), null);
  const marathons = await settings.getMarathon('g1');
  assert.equal(marathons.active, false);
  await settings.setMarathon('g1', { active: true, startedAt: new Date('2024-01-01'), endedAt: null });
  assert.equal((await settings.getMarathon('g1')).active, true);
  // underlying doc was written
  const stored = await db.collection('settings').findOne({ guildId: 'g1' });
  assert.ok(stored);
  assert.equal(stored.channels.communication, null);
});

test('settings repository stores archive config and batches, migrating the legacy flat list', async () => {
  const { settings, db } = setup();
  assert.deepEqual(await settings.getArchiveConfig('g1'), { enabled: null, keepMarathons: null });

  await settings.setArchiveConfig('g1', { enabled: false, keepMarathons: 99 });
  assert.deepEqual(await settings.getArchiveConfig('g1'), { enabled: false, keepMarathons: 10 });

  await settings.setArchivedBatches('g1', [{
    id: 'batch-1', archivedAt: '2026-12-01T00:00:00.000Z',
    channels: [{ channelId: 'c1', channelName: 'team-one', teamNumber: 1 }],
  }]);
  assert.deepEqual(await settings.getArchivedBatches('g1'), [{
    id: 'batch-1', archivedAt: '2026-12-01T00:00:00.000Z',
    channels: [{ channelId: 'c1', channelName: 'team-one', teamNumber: 1 }],
  }]);

  // Legacy documents only have archivedChannels: convert them to one batch.
  const doc = await db.collection('settings').findOne({ guildId: 'g1' });
  delete doc.archivedBatches;
  doc.archivedChannels = [
    { channelId: 'legacy-1', channelName: 'old-one', teamNumber: 1, archivedAt: '2026-11-01T00:00:00.000Z' },
    { channelId: 'legacy-2', channelName: 'old-two', teamNumber: 2, archivedAt: '2026-11-01T00:00:00.000Z' },
  ];
  const legacy = await settings.getArchivedBatches('g1');
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].archivedAt, '2026-11-01T00:00:00.000Z');
  assert.deepEqual(legacy[0].channels.map((c) => c.channelId), ['legacy-1', 'legacy-2']);
});

test('roster repository upserts, finds and removes members', async () => {
  const { roster, db } = setup();
  const record = await roster.upsertMember('g1', 'u1', { username: 'a', displayName: 'A', kind: 'leader', roleTitle: 'Unregistered', profile: { timezone: 'EST' } });
  assert.equal(record.userId, 'u1');
  assert.equal(record.kind, 'leader');
  assert.equal(record.roleTitle, 'Unregistered', 'standing is persisted alongside kind');
  assert.equal((await roster.findMember('g1', 'u1')).kind, 'leader');
  assert.equal(await roster.findMember('g1', 'u2'), null);
  assert.equal(await roster.removeMember('g1', 'u1'), true);
  assert.equal(await roster.findMember('g1', 'u1'), null);
  assert.equal(await roster.findMember('g1', 'u2'), null);
});

test('team repository find/insert/update/delete', async () => {
  const { teams, db } = setup();
  const team = { guildId: 'g1', teamId: 't1', teamNumber: 1, channelName: 'c', roleId: null, channelId: null, members: {}, createdAt: new Date(), updatedAt: new Date() };
  await teams.insert(team);
  assert.ok(await teams.findByNumber('g1', 1));
  assert.ok(await teams.findByTeamId('g1', 't1'));
  // findById is the alias resolveRemoval/roster handlers call; regression for
  // the missing-method crash on live removal approvals.
  assert.equal(typeof teams.findById, 'function');
  assert.ok(await teams.findById('g1', 't1'));
  assert.equal(await teams.findById('g2', 't1'), null);
  assert.equal(await teams.findByMember('g1', 'u9'), null);
  await teams.updateMembers('g1', 't1', { u1: { userId: 'u1' } });
  const updated = await teams.findByNumber('g1', 1);
  assert.ok(updated.members.u1);
  await teams.setChannelName('g1', 't1', 'new-name');
  assert.equal((await teams.findByNumber('g1', 1)).channelName, 'new-name');
  await teams.setTeamNumber('g1', 't1', 7);
  assert.ok(await teams.findByNumber('g1', 7));
  assert.equal(await teams.findByNumber('g1', 1), null);
  await teams.setTeamNumber('g1', 't1', 1);
  await teams.setDiscordRefs('g1', 't1', { roleId: 'r1', channelId: 'c1' });
  assert.equal((await teams.findByTeamId('g1', 't1')).roleId, 'r1');
  assert.ok(await teams.findByRoleId('g1', 'r1'));
  assert.ok(await teams.findByChannelId('g1', 'c1'));
  await teams.delete('g1', 't1');
  assert.equal(await teams.findByNumber('g1', 1), null);
});

test('embed repository finds buttons by customId and reports duplicates', async () => {
  const { embeds } = setup();
  const doc = {
    guildId: 'g1', name: 'A',
    config: {}, buttons: [{ buttonId: 'b1', label: 'L', style: 'primary', customId: 'c1', url: null, row: null, actions: [] }],
    channels: [], createdAt: new Date(), updatedAt: new Date(),
  };
  await embeds.insert(doc);
  const found = await embeds.findButtonByCustomId('g1', 'c1');
  assert.ok(found);
  assert.equal(found.button.customId, 'c1');
  assert.equal(await embeds.customIdExists('g1', 'c1'), true);
  assert.equal(await embeds.customIdExists('g1', 'missing'), false);
  const index = await embeds.loadButtonIndex('g1');
  assert.equal(index.size, 1);
});

test('removal repository create/find/conditional resolve', async () => {
  const { removals } = setup();
  const request = {
    guildId: 'g1', requestId: 'r1', teamId: 't1', userId: 'u1',
    requestedByUserId: 'u2', reason: 'no', status: 'pending',
    channelId: null, messageId: null, createdAt: new Date(), resolvedAt: null, resolvedByUserId: null,
  };
  await removals.create(request);
  assert.ok(await removals.findById('g1', 'r1'));
  assert.equal((await removals.listPending('g1')).length, 1);
  const result = await removals.resolve('g1', 'r1', { status: 'approved', resolvedByUserId: 'u2' });
  assert.equal(result.matchedCount, 1);
  const resolved = await removals.findById('g1', 'r1');
  assert.equal(resolved.status, 'approved');
  assert.equal(resolved.resolvedAt instanceof Date, true);
  const pending = await removals.listPending('g1');
  assert.equal(pending.length, 0);
});

test('join request repository create/findPending/conditional resolve', async () => {
  const { joinRequests } = setup();
  await joinRequests.create({
    guildId: 'g1', requestId: 'j1', teamId: 't1', seekerUserId: 'u9', seekerName: 'Seeker',
    status: 'pending', createdAt: new Date(), resolvedAt: null, resolvedByUserId: null,
  });
  assert.ok(await joinRequests.findById('g1', 'j1'));
  assert.ok(await joinRequests.findByRequestId('j1'));
  assert.ok(await joinRequests.findPending('g1', 't1', 'u9'));
  await joinRequests.setBackupMessage('g1', 'j1', { channelId: 'room-1', messageId: 'backup-1' });
  const withBackup = await joinRequests.findById('g1', 'j1');
  assert.equal(withBackup.backupChannelId, 'room-1');
  assert.equal(withBackup.backupMessageId, 'backup-1');
  const result = await joinRequests.resolve('g1', 'j1', { status: 'accepted', resolvedByUserId: 'lead1' });
  assert.equal(result.matchedCount, 1);
  assert.equal((await joinRequests.findById('g1', 'j1')).status, 'accepted');
  assert.equal(await joinRequests.findPending('g1', 't1', 'u9'), null);
});

test('settings repository stores and clamps team limits', async () => {
  const { settings } = setup();
  assert.deepEqual(await settings.getTeamLimits('g1'), { maxTeamSize: null, maxLeadersPerTeam: null });

  await settings.setTeamLimits('g1', { maxTeamSize: 20, maxLeadersPerTeam: 3 });
  assert.deepEqual(await settings.getTeamLimits('g1'), { maxTeamSize: 20, maxLeadersPerTeam: 3 });

  await settings.setTeamLimits('g1', { maxTeamSize: 999, maxLeadersPerTeam: 0 });
  assert.deepEqual(await settings.getTeamLimits('g1'), { maxTeamSize: 25, maxLeadersPerTeam: 1 });
});
