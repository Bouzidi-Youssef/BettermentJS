import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchServerTeams } from '../../src/features/teams/application/fetch-server-teams.js';
import { syncTeams } from '../../src/features/teams/application/sync-teams.js';
import { reflectTeams } from '../../src/features/teams/application/reflect.js';

function makeTeamRepo(teams = []) {
  return {
    async find(guildId) { return teams.filter((t) => t.guildId === guildId); },
    async findByNumber(guildId, n) { return teams.find((t) => t.guildId === guildId && t.teamNumber === n) ?? null; },
    async findByMember(guildId, userId) { return teams.find((t) => t.guildId === guildId && t.members && t.members[userId]) ?? null; },
    async insert(doc) { teams.push(doc); return { insertedCount: 1 }; },
    async updateMembers(guildId, teamId, members) {
      const t = teams.find((x) => x.teamId === teamId);
      if (t) t.members = members;
      return { matchedCount: 1 };
    },
  };
}

test('fetchServerTeams imports Team N roles with private channel and valid members', async () => {
  const teams = [];
  const teamRepository = makeTeamRepo(teams);
  const guildPort = {
    async listTeamRoles() {
      return [
        { id: 'r1', name: 'Team 1' },
        { id: 'r2', name: 'Team 2' },
        { id: 'r3', name: 'NotATeam' },
      ];
    },
    async findPrivateTeamChannel({ roleId }) {
      if (roleId === 'r1') return { id: 'c1', name: 'team-one', isPrivateForRoleId: true };
      return null; // r2 has no private channel
    },
    async listRoleMembers({ roleId }) {
      if (roleId === 'r1') return [
        { userId: 'u1', username: 'a', displayName: 'A', bot: false, roleTitle: 'Team Leader' },
        { userId: 'u2', username: 'b', displayName: 'B', bot: false, roleTitle: 'Team Member' },
      ];
      return [];
    },
  };
  const report = await fetchServerTeams({ guildId: 'g1', deps: { teamRepository, guildPort } });
  assert.equal(report.registered, 1);
  assert.equal(report.skipped, 2); // r2 no private channel, r3 invalid name format
  assert.equal(teams.length, 1);
  assert.equal(teams[0].teamNumber, 1);
  assert.equal(teams[0].roleId, 'r1');
  assert.equal(teams[0].channelId, 'c1');
  assert.equal(Object.keys(teams[0].members).length, 2);
});

test('fetchServerTeams skips already-registered team numbers', async () => {
  const teams = [{ guildId: 'g1', teamId: 't1', teamNumber: 1, members: {} }];
  const teamRepository = makeTeamRepo(teams);
  const guildPort = {
    async listTeamRoles() { return [{ id: 'r1', name: 'Team 1' }]; },
    async findPrivateTeamChannel() { return { id: 'c1', name: 'team-one' }; },
    async listRoleMembers() { return [{ userId: 'u1', username: 'a', displayName: 'A', bot: false, roleTitle: 'Team Leader' }]; },
  };
  const report = await fetchServerTeams({ guildId: 'g1', deps: { teamRepository, guildPort } });
  assert.equal(report.registered, 0);
  assert.equal(report.skipped, 1);
});

test('syncTeams reports empty/leaderless teams and unassigned members', async () => {
  const teams = [
    { guildId: 'g1', teamId: 't1', teamNumber: 1, roleId: 'r1', members: { u1: { userId: 'u1', roleTitle: 'Team Member' } } },
    { guildId: 'g1', teamId: 't2', teamNumber: 2, roleId: 'r2', members: {} },
  ];
  const teamRepository = makeTeamRepo(teams);
  const guildPort = {
    async listTeamRoles() { return [{ id: 'r1', name: 'Team 1' }, { id: 'r2', name: 'Team 2' }, { id: 'r3', name: 'Team 3' }]; },
    async listRoleMembers({ roleId }) {
      if (roleId === 'r1') return [{ userId: 'u1', username: 'a', displayName: 'A', bot: false, roleTitle: 'Team Member' }];
      if (roleId === 'r3') return [{ userId: 'u9', username: 'z', displayName: 'Z', bot: false, roleTitle: 'Team Member' }];
      return [];
    },
  };
  const report = await syncTeams({ guildId: 'g1', deps: { teamRepository, guildPort } });
  assert.deepEqual(report.leaderlessTeams, ['Team 1']);
  assert.deepEqual(report.emptyTeams, ['Team 2']);
  assert.equal(report.unassignedMembers.length, 1);
  assert.equal(report.unassignedMembers[0].userId, 'u9');
});

test('syncTeams refreshes stored displayName/username from Discord nicknames', async () => {
  const teams = [
    { guildId: 'g1', teamId: 't1', teamNumber: 1, roleId: 'r1', members: { u1: { userId: 'u1', username: 'youcef', displayName: 'Youcef', roleTitle: 'Team Leader' } } },
  ];
  const teamRepository = makeTeamRepo(teams);
  const guildPort = {
    async listTeamRoles() { return [{ id: 'r1', name: 'Team 1' }]; },
    async listRoleMembers() { return [{ userId: 'u1', username: 'ghost4404', displayName: 'Ghost', bot: false, roleTitle: 'Team Leader' }]; },
  };
  const report = await syncTeams({ guildId: 'g1', deps: { teamRepository, guildPort } });
  assert.equal(teams[0].members.u1.displayName, 'Ghost', 'stored nickname updated');
  assert.equal(teams[0].members.u1.username, 'ghost4404');
  assert.equal(teams[0].members.u1.roleTitle, 'Team Leader', 'standing untouched by name sync');
  assert.equal(report.updatedTeams, 1);
});

test('syncTeams refreshes stored nicknames even for DB-only teams without a roleId', async () => {
  const teams = [
    { guildId: 'g1', teamId: 'demo-team-3', teamNumber: 3, roleId: null, members: { u1: { userId: 'u1', username: 'youcef', displayName: 'Youcef', roleTitle: 'Team Leader' } } },
  ];
  const teamRepository = makeTeamRepo(teams);
  const guildPort = {
    async listMembersWithRoleNames() { return [{ userId: 'u1', username: 'ghost4404', displayName: 'Ghost', bot: false, roleTitle: 'Team Leader' }]; },
    async listTeamRoles() { return []; },
    async listRoleMembers() { return []; },
  };
  const report = await syncTeams({ guildId: 'g1', deps: { teamRepository, guildPort } });
  assert.equal(teams[0].members.u1.displayName, 'Ghost', 'DB-only team nickname updated from cache');
  assert.equal(report.updatedTeams, 1);
});

test('reflectTeams formats unassigned lines with normalized names in aligned columns', async () => {
  const teamRepository = makeTeamRepo([]);
  const rosterRepository = {
    async get() {
      return {
        members: {
          u1: { userId: 'u1', username: 'knight', displayName: '⚔️ Knight 🔥', kind: 'member', profile: {} },
        },
      };
    },
  };
  const report = await reflectTeams({ guildId: 'g1', deps: { teamRepository, rosterRepository } });
  assert.deepEqual(report.unassignedMembers, [`1  • ${'Knight'.padEnd(15)} • Team Member`]);
});

test('reflectTeams avoids API member fetches for teammates, role holders, and cached members', async () => {
  const teamRepository = makeTeamRepo([
    { guildId: 'g1', teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { mate: { userId: 'mate', displayName: 'Mate', roleTitle: 'Team Member' } } },
  ]);
  const members = {
    mate: { userId: 'mate', username: 'mate', displayName: 'Mate', kind: 'member', profile: {} },
    holder: { userId: 'holder', username: 'h', displayName: 'Holder', kind: 'leader', roleTitle: 'Team Leader', profile: {} },
    cached: { userId: 'cached', username: 'c', displayName: 'Cached', kind: 'member', roleTitle: 'Unregistered', profile: {} },
    gone: { userId: 'gone', username: 'g', displayName: 'Gone', kind: 'member', profile: {} },
  };
  const rosterRepository = {
    async get() { return { members }; },
    async findMember() { throw new Error('findMember must not be called per role member'); },
    async upsertMember() { throw new Error('no upserts expected'); },
  };
  let resolveCalls = 0;
  const guildPort = {
    async listMembersWithRoleNames() {
      return [{ userId: 'holder', username: 'h', displayName: 'Holder', bot: false, roleTitle: 'Team Leader' }];
    },
    getCachedMember(userId) {
      if (String(userId) === 'cached') return { id: 'cached', roles: [{ name: 'Unregistered' }] };
      return null;
    },
    async resolveMember(userId) {
      resolveCalls += 1;
      assert.equal(String(userId), 'gone', 'only true cache misses hit the API');
      return null;
    },
  };

  const report = await reflectTeams({ guildId: 'g1', deps: { teamRepository, rosterRepository, guildPort } });
  assert.equal(resolveCalls, 1, 'one API fetch (the departed cache miss), not one per pool member');
  assert.equal(report.unassignedLeaderCount, 1, 'cached role holder still reported unassigned');
  assert.equal(report.unassignedMemberCount, 0, 'cached Unregistered and departed excluded');
});

test('reflectTeams excludes Unregistered and departed users from unassigned but preserves their records', async () => {
  const teamRepository = makeTeamRepo([]);
  const members = {
    // Fled back to Unregistered: profile preserved, not marathon-registered.
    u1: { userId: 'u1', username: 'knight', displayName: '⚔️ Knight 🔥', kind: 'member', roleTitle: 'Unregistered', profile: { timezone: 'EST' } },
    // Left the server entirely.
    u2: { userId: 'u2', username: 'ghost', displayName: 'Ghost', kind: 'member', profile: { timezone: 'GMT' } },
    // Genuinely registered (Team Member role) and teamless: truly unassigned.
    u3: { userId: 'u3', username: 'real', displayName: 'Real Member', kind: 'member', profile: { timezone: 'CET' } },
  };
  const removed = [];
  const rosterRepository = {
    async get() { return { members }; },
    async findMember(gid, id) { return members[String(id)] ?? null; },
    async removeMember(gid, id) { removed.push(String(id)); delete members[String(id)]; return true; },
    async upsertMember() {},
  };
  const guildPort = {
    async resolveMember(userId) {
      if (String(userId) === 'u1') return { userId: 'u1', bot: false, roleTitle: 'Unregistered' };
      if (String(userId) === 'u3') return { id: 'u3', roles: [{ name: 'Team Member' }] };
      return null;
    },
    async listMembersWithRoleNames() { return []; },
  };

  const report = await reflectTeams({ guildId: 'g1', deps: { teamRepository, rosterRepository, guildPort } });

  assert.deepEqual(removed, [], 'departed users are NOT purged from the roster');
  assert.deepEqual(members.u2.profile, { timezone: 'GMT' }, 'departed profile preserved');
  assert.deepEqual(members.u1.profile, { timezone: 'EST' }, 'fled user profile preserved');
  assert.equal(report.unassignedMembers.length, 1, 'only the registered Team Member is unassigned');
  assert.match(report.unassignedMembers[0], /Real Member.*Team Member/);
  assert.equal(report.unassignedLeaderCount, 0);
  assert.equal(report.unassignedMemberCount, 1);
});
