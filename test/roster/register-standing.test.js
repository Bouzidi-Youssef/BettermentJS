import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerStanding } from '../../src/features/roster/application/register-standing.js';

function makeWorld({ teams = [], rosterSeed = {} } = {}) {
  const state = { teams: teams.map((t) => ({ guildId: 'g1', channelId: null, roleId: null, ...t })) };
  const roleCalls = [];
  const teamRepository = {
    async findByMember(gid, userId) { return state.teams.find((t) => t.guildId === gid && t.members && String(userId) in t.members) ?? null; },
    async findByTeamId(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
    async find(gid) { return state.teams.filter((t) => t.guildId === gid); },
    async updateMembers(gid, id, members) {
      const team = state.teams.find((x) => x.teamId === id);
      if (team) team.members = members;
      return { matchedCount: 1 };
    },
    async setTeamNumber(gid, id, n) {
      const team = state.teams.find((x) => x.teamId === id);
      if (team) team.teamNumber = n;
      return { matchedCount: 1 };
    },
    async setOwner(gid, id, ownerUserId) {
      const team = state.teams.find((x) => x.teamId === id);
      if (team) team.ownerUserId = String(ownerUserId);
      return { matchedCount: 1 };
    },
    async delete(gid, id) {
      const index = state.teams.findIndex((t) => t.teamId === id);
      if (index >= 0) state.teams.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0, acknowledged: true };
    },
  };
  const rosterRepository = {
    members: { ...rosterSeed },
    async findMember(gid, userId) { void gid; return this.members[String(userId)] ?? null; },
    async upsertMember(gid, userId, record) {
      void gid;
      this.members[String(userId)] = { userId: String(userId), ...record };
      return this.members[String(userId)];
    },
    async removeMember(gid, userId) {
      void gid;
      const had = String(userId) in this.members;
      delete this.members[String(userId)];
      return had;
    },
  };
  const rolePort = {
    async grant(userId, roleName) { roleCalls.push(['grant', userId, roleName]); return true; },
    async revoke(userId, roleNames) { roleCalls.push(['revoke', userId, roleNames]); return true; },
  };
  const provisioner = {
    async deleteChannel(args) { roleCalls.push(['deleteChannel', args]); return null; },
    async deleteRole(args) { roleCalls.push(['deleteRole', args]); return null; },
    async renameRole(args) { roleCalls.push(['renameRole', args]); return { name: args.newName }; },
  };
  return { state, roleCalls, deps: { teamRepository, rosterRepository, rolePort, provisioner, maxLeadersPerTeam: 2 } };
}

const asLeader = (userId) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Leader' });
const asMember = (userId) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Member' });

test('becoming a leader grants Team Leader, revokes the rest, and records kind=leader', async () => {
  const { deps, roleCalls } = makeWorld({
    rosterSeed: { u1: { userId: 'u1', username: 'alice', displayName: 'Alice', kind: 'member', profile: { timezone: 'EST' } } },
  });

  const result = await registerStanding({
    guildId: 'g1', userId: 'u1', standing: 'leader', username: 'alice', displayName: 'Alice', deps,
  });

  assert.equal(result.error, undefined);
  assert.equal(result.inTeam, null);
  assert.deepEqual(roleCalls, [
    ['grant', 'u1', 'Team Leader'],
    ['revoke', 'u1', ['Team Member', 'Unregistered']],
  ]);
  assert.equal(deps.rosterRepository.members.u1.kind, 'leader');
  assert.deepEqual(deps.rosterRepository.members.u1.profile, { timezone: 'EST' });
});

test('becoming a member grants Team Member and revokes Team Leader + Unregistered', async () => {
  const { deps, roleCalls } = makeWorld();

  const result = await registerStanding({ guildId: 'g1', userId: 'u1', standing: 'member', deps });

  assert.equal(result.error, undefined);
  assert.deepEqual(roleCalls, [
    ['grant', 'u1', 'Team Member'],
    ['revoke', 'u1', ['Team Leader', 'Unregistered']],
  ]);
  assert.equal(deps.rosterRepository.members.u1.kind, 'member');
});

test('member of a team switching to leader updates the team roleTitle', async () => {
  const { state, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u2: asMember('u2') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u2', standing: 'leader', deps });

  assert.equal(result.inTeam, 1);
  assert.equal(result.leaderlessTeam, null);
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Leader');
});

test('sole leader/owner switching to member is redirected to forsake (no changes)', async () => {
  const { state, roleCalls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', channelId: 'chan-1', members: { u1: asLeader('u1'), u2: asMember('u2') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u1', standing: 'member', deps });

  assert.equal(result.error, 'leader-must-forsake-redirect');
  assert.equal(result.leaderlessTeam, null);
  assert.equal(state.teams[0].members.u1.roleTitle, 'Team Leader');
  assert.deepEqual(roleCalls, []);
});

test('owner switching to member is redirected even with a co-leader remaining', async () => {
  const { state, roleCalls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u7: asLeader('u7'), u2: asMember('u2') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u1', standing: 'member', deps });

  assert.equal(result.error, 'leader-must-forsake-redirect');
  assert.equal(state.teams[0].members.u1.roleTitle, 'Team Leader');
  assert.deepEqual(roleCalls, []);
});

test('a co-leader switching to member downgrades in place (owner keeps the team)', async () => {
  const { state, roleCalls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', ownerUserId: 'u1', members: { u1: asLeader('u1'), u7: asLeader('u7'), u2: asMember('u2') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u7', standing: 'member', deps });

  assert.equal(result.error, undefined);
  assert.equal(state.teams[0].members.u7.roleTitle, 'Team Member');
  assert.equal(state.teams[0].members.u1.roleTitle, 'Team Leader');
  assert.equal(state.teams[0].ownerUserId, 'u1', 'ownership unchanged');
  assert.deepEqual(roleCalls, [
    ['grant', 'u7', 'Team Member'],
    ['revoke', 'u7', ['Team Leader', 'Unregistered']],
  ]);
});

test('a co-leader fleeing to Unregistered only quits the marathon; team entry unchanged', async () => {
  const { state, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', channelId: 'chan-1', ownerUserId: 'u1', members: { u1: asLeader('u1'), u7: asLeader('u7'), u2: asMember('u2') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u7', standing: 'unregistered', deps });

  assert.equal(result.error, undefined);
  assert.equal(result.leaderlessTeam, null);
  assert.deepEqual(Object.keys(state.teams[0].members).sort(), ['u1', 'u2', 'u7'], 'not removed from the team');
  assert.equal(state.teams[0].members.u7.roleTitle, 'Team Leader', 'team entry fully unchanged');
  assert.equal(state.teams[0].ownerUserId, 'u1', 'ownership unchanged');
  assert.equal(deps.rosterRepository.members.u7.roleTitle, 'Unregistered', 'marathon standing quit');
});

test('the first leader of a leaderless team becomes its owner on promotion', async () => {
  const { state, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u2: asMember('u2'), u3: asMember('u3') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u2', standing: 'leader', deps });

  assert.equal(result.error, undefined);
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Leader');
  assert.equal(state.teams[0].ownerUserId, 'u2');
});

test('a teamless guild-master switching to member before any team is free and normal', async () => {
  const { deps, roleCalls } = makeWorld({
    rosterSeed: { u1: { userId: 'u1', username: 'alice', displayName: 'Alice', kind: 'leader', profile: {} } },
  });

  const result = await registerStanding({
    guildId: 'g1', userId: 'u1', standing: 'member', username: 'alice', displayName: 'Alice', deps,
  });

  assert.equal(result.error, undefined);
  assert.deepEqual(roleCalls, [
    ['grant', 'u1', 'Team Member'],
    ['revoke', 'u1', ['Team Leader', 'Unregistered']],
  ]);
  assert.equal(deps.rosterRepository.members.u1.kind, 'member');
});

test('promotion to leader is blocked at the leaders-per-team cap', async () => {
  const { state, roleCalls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u7: asLeader('u7'), u2: asMember('u2') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u2', standing: 'leader', deps });

  assert.equal(result.error, 'team-leader-cap');
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Member');
  assert.deepEqual(roleCalls, []);
});

test('fleeing not in a team strips roles back to Unregistered and keeps the roster profile', async () => {
  const { deps, roleCalls } = makeWorld({
    rosterSeed: { u1: { userId: 'u1', username: 'alice', displayName: 'Alice', kind: 'leader', profile: { timezone: 'EST' } } },
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u1', standing: 'unregistered', deps });

  assert.equal(result.error, undefined);
  assert.deepEqual(roleCalls, [
    ['grant', 'u1', 'Unregistered'],
    ['revoke', 'u1', ['Team Leader', 'Team Member']],
  ]);
  assert.equal(result.profilePreserved, true);
  assert.equal(deps.rosterRepository.members.u1.kind, 'member');
  assert.equal(deps.rosterRepository.members.u1.roleTitle, 'Unregistered', 'fled standing is recorded, not Team Member');
  assert.deepEqual(deps.rosterRepository.members.u1.profile, { timezone: 'EST' });
});

test('fleeing as a team member only unregisters the marathon; team entry unchanged, profile mirrored to roster', async () => {
  const u2 = { ...asMember('u2'), profile: { timezone: 'PST', goals: ['piano'] } };
  const { state, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u2 } }],
    rosterSeed: { u2: { userId: 'u2', kind: 'member', profile: {} } },
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u2', standing: 'unregistered', deps });

  assert.equal(result.inTeam, 1);
  assert.equal(result.deletedTeam, false);
  assert.deepEqual(Object.keys(state.teams[0].members), ['u1', 'u2'], 'still in the team');
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Member', 'team entry fully unchanged');
  assert.deepEqual(state.teams[0].members.u2.profile, { timezone: 'PST', goals: ['piano'] }, 'team profile kept on the entry');
  assert.equal(result.profilePreserved, true);
  assert.deepEqual(deps.rosterRepository.members.u2.profile, { timezone: 'PST', goals: ['piano'] }, 'profile mirrored to roster');
  assert.equal(deps.rosterRepository.members.u2.kind, 'member');
  assert.equal(deps.rosterRepository.members.u2.roleTitle, 'Unregistered');
});

test('fleeing as a team member does not strip the Team N Discord role', async () => {
  const { state, deps, roleCalls } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 3, channelName: 'three', members: { u1: asLeader('u1'), u2: asMember('u2') } }],
  });
  deps.provisioner.stripMemberRoles = async (args) => { roleCalls.push(['stripMemberRoles', args]); return true; };

  const result = await registerStanding({ guildId: 'g1', userId: 'u2', standing: 'unregistered', deps });

  assert.equal(result.error, undefined);
  assert.deepEqual(Object.keys(state.teams[0].members), ['u1', 'u2'], 'still in the team');
  assert.deepEqual(
    roleCalls.filter((c) => c[0] === 'stripMemberRoles'),
    [],
    'Team N role kept along with the unchanged team entry',
  );
});

test('fleeing as sole team member keeps the team and entry (no deletion, no strip)', async () => {
  const { state, deps, roleCalls } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 2, channelName: 'two', members: { u2: asMember('u2') } }],
  });
  deps.provisioner.stripMemberRoles = async (args) => { roleCalls.push(['stripMemberRoles', args]); return true; };

  const result = await registerStanding({ guildId: 'g1', userId: 'u2', standing: 'unregistered', deps });

  assert.equal(result.deletedTeam, false);
  assert.deepEqual(state.teams.map((t) => [t.teamId, t.teamNumber]), [['t1', 2]], 'team not deleted');
  assert.equal(state.teams[0].members.u2.roleTitle, 'Team Member', 'entry unchanged');
  assert.deepEqual(roleCalls.filter((c) => c[0] === 'stripMemberRoles'), []);
  assert.equal(roleCalls.some((c) => c[0] === 'deleteRole'), false, 'team role not deleted');
});

test('fleeing as the team owner is redirected to forsake (no changes, like stepping down)', async () => {
  const { state, roleCalls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', channelId: 'chan-1', members: { u1: asLeader('u1'), u2: asMember('u2') } }],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u1', standing: 'unregistered', deps });

  assert.equal(result.error, 'leader-must-forsake-redirect');
  assert.equal(result.inTeam, 1);
  assert.equal(result.leaderlessTeam, null);
  assert.deepEqual(Object.keys(state.teams[0].members).sort(), ['u1', 'u2'], 'team untouched');
  assert.equal(state.teams[0].members.u1.roleTitle, 'Team Leader');
  assert.deepEqual(roleCalls, [], 'no role changes');
  assert.equal(deps.rosterRepository.members.u1, undefined, 'no roster write');
});

test('fleeing as sole leader/owner is redirected too (team is not deleted)', async () => {
  const { state, roleCalls, deps } = makeWorld({
    teams: [
      { teamId: 't1', teamNumber: 1, channelName: 'one', roleId: 'r1', members: { u1: asLeader('u1') } },
      { teamId: 't2', teamNumber: 2, channelName: 'two', roleId: 'r2', members: { u5: asLeader('u5') } },
    ],
  });

  const result = await registerStanding({ guildId: 'g1', userId: 'u1', standing: 'unregistered', deps });

  assert.equal(result.error, 'leader-must-forsake-redirect');
  assert.equal(result.deletedTeam, false);
  assert.deepEqual(state.teams.map((t) => [t.teamId, t.teamNumber]), [['t1', 1], ['t2', 2]]);
  assert.deepEqual(roleCalls, []);
});

test('fleeing while already unregistered reports nothing to flee and changes nothing', async () => {
  const { deps, roleCalls } = makeWorld({
    rosterSeed: { u1: { userId: 'u1', username: 'alice', displayName: 'Alice', kind: 'member', profile: {} } },
  });

  const result = await registerStanding({
    guildId: 'g1', userId: 'u1', standing: 'unregistered',
    deps: { ...deps, currentRoleNames: ['Unregistered'] },
  });

  assert.equal(result.error, 'already-unregistered');
  assert.deepEqual(roleCalls, []);
  assert.ok(deps.rosterRepository.members.u1);
});
