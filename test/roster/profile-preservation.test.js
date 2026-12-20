import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteTeam } from '../../src/features/teams/application/delete-team.js';
import { removeMembersFromTeam } from '../../src/features/teams/application/remove-members.js';
import { syncTeams } from '../../src/features/teams/application/sync-teams.js';
import { resolveRemoval } from '../../src/features/roster/application/resolve-removal.js';
import { forsakeTeam } from '../../src/features/roster/application/forsake-team.js';
import { leaveTeam } from '../../src/features/roster/application/leave-team.js';

// Every way a member can leave/switch a team must MOVE their profile
// (team entry -> roster pool, or old team -> new team), never erase it.

function makeWorld({ teams = [], rosterSeed = {} } = {}) {
  const state = { teams: teams.map((t) => ({ guildId: 'g1', channelId: null, roleId: null, ...t })) };
  const teamRepository = {
    async findByMember(gid, userId) { return state.teams.find((t) => t.guildId === gid && t.members && String(userId) in t.members) ?? null; },
    async findByTeamId(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
    async findById(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
    async findByNumber(gid, n) { return state.teams.find((t) => t.teamNumber === n) ?? null; },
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
    async delete(gid, id) {
      const index = state.teams.findIndex((t) => t.teamId === id);
      if (index >= 0) state.teams.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0, acknowledged: true };
    },
    async insert(doc) { state.teams.push(doc); return { insertedCount: 1, acknowledged: true }; },
  };
  const rosterRepository = {
    members: { ...rosterSeed },
    async get() { return { members: this.members }; },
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
  const settingsRepository = { async getMarathon() { return { active: false }; } };
  return { state, teamRepository, rosterRepository, settingsRepository };
}

const leader = (userId, profile = {}) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Leader', profile });
const member = (userId, profile = {}) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Member', profile });

test('deleteTeam moves every member profile to the roster pool', async () => {
  const w = makeWorld({
    teams: [{
      teamId: 't1', teamNumber: 1, channelName: 'one',
      members: { u1: leader('u1', { timezone: 'EST' }), u2: member('u2', { timezone: 'PST', goals: ['x'] }) },
    }],
  });
  await deleteTeam({ guildId: 'g1', teamId: 't1', deps: { teamRepository: w.teamRepository, rosterRepository: w.rosterRepository } });
  assert.equal(w.state.teams.length, 0);
  assert.deepEqual(w.rosterRepository.members.u1.profile, { timezone: 'EST' });
  assert.equal(w.rosterRepository.members.u1.kind, 'leader');
  assert.deepEqual(w.rosterRepository.members.u2.profile, { timezone: 'PST', goals: ['x'] });
  assert.equal(w.rosterRepository.members.u2.kind, 'member');
});

test('moderator removeMembersFromTeam moves the profile to the roster pool', async () => {
  const w = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: leader('u1'), u2: member('u2', { timezone: 'CET' }) } }],
  });
  const result = await removeMembersFromTeam({
    guildId: 'g1', teamNumber: 1, userIds: ['u2'],
    deps: { teamRepository: w.teamRepository, rosterRepository: w.rosterRepository },
  });
  assert.deepEqual(result.removed, ['u2']);
  assert.deepEqual(Object.keys(w.state.teams[0].members), ['u1']);
  assert.deepEqual(w.rosterRepository.members.u2.profile, { timezone: 'CET' });
});

test('approving a removal request moves the profile to the roster (deny leaves everything)', async () => {
  const removalRepository = {
    async findById() { return { requestId: 'r1', guildId: 'g1', teamId: 't1', userId: 'u2', status: 'pending' }; },
    async resolve(gid, id, { status }) { this.status = status; return { matchedCount: 1, modifiedCount: 1 }; },
  };
  const w = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: leader('u1'), u2: member('u2', { goals: ['stay'] }) } }],
  });
  const deps = { removalRepository, teamRepository: w.teamRepository, rosterRepository: w.rosterRepository };
  await resolveRemoval({ guildId: 'g1', requestId: 'r1', action: 'approve', resolvedByUserId: 'mod1', deps });
  assert.deepEqual(Object.keys(w.state.teams[0].members), ['u1']);
  assert.deepEqual(w.rosterRepository.members.u2.profile, { goals: ['stay'] }, 'not deleted from the roster');
});

test('forsaking moves the leader profile to the roster; disassembling preserves everyone', async () => {
  const w = makeWorld({
    teams: [{
      teamId: 't1', teamNumber: 1, channelName: 'one',
      members: { u1: leader('u1', { timezone: 'EST' }), u2: member('u2', { timezone: 'PST' }) },
    }],
  });
  const result = await forsakeTeam({
    guildId: 'g1', teamId: 't1', userId: 'u1', successorUserId: 'u2',
    deps: { teamRepository: w.teamRepository, rosterRepository: w.rosterRepository, provisioner: null },
  });
  assert.equal(result.profilePreserved, true);
  assert.deepEqual(Object.keys(w.state.teams[0].members), ['u2']);
  assert.equal(w.state.teams[0].members.u2.roleTitle, 'Team Leader');
  assert.deepEqual(w.rosterRepository.members.u1.profile, { timezone: 'EST' });
  assert.equal(w.rosterRepository.members.u1.kind, 'member');
  assert.equal(w.rosterRepository.members.u1.roleTitle, 'Unregistered');

  const w2 = makeWorld({
    teams: [{
      teamId: 't1', teamNumber: 1, channelName: 'one',
      members: { u1: leader('u1', { timezone: 'EST' }), u2: member('u2', { goals: ['g'] }) },
    }],
  });
  await forsakeTeam({
    guildId: 'g1', teamId: 't1', userId: 'u1', disassemble: true,
    deps: { teamRepository: w2.teamRepository, rosterRepository: w2.rosterRepository, provisioner: null },
  });
  assert.equal(w2.state.teams.length, 0);
  assert.deepEqual(w2.rosterRepository.members.u1.profile, { timezone: 'EST' });
  assert.equal(w2.rosterRepository.members.u1.roleTitle, 'Unregistered', 'disassembling leader steps down too');
  assert.deepEqual(w2.rosterRepository.members.u2.profile, { goals: ['g'] });
});

test('quitting a team (leaveTeam) moves the profile to the roster pool', async () => {
  const w = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: leader('u1'), u2: member('u2', { habits: ['run'] }) } }],
  });
  const result = await leaveTeam({
    guildId: 'g1', userId: 'u2',
    deps: { teamRepository: w.teamRepository, settingsRepository: w.settingsRepository, rosterRepository: w.rosterRepository },
  });
  assert.equal(result.error, undefined);
  assert.equal(result.profilePreserved, true);
  assert.deepEqual(Object.keys(w.state.teams[0].members), ['u1']);
  assert.deepEqual(w.rosterRepository.members.u2.profile, { habits: ['run'] });
});

test('syncTeams preserves dropped role members to the roster and carries roster profiles into added members', async () => {
  const w = makeWorld({
    teams: [{
      teamId: 't1', teamNumber: 1, channelName: 'one', roleId: 'r1',
      members: { u1: leader('u1'), u2: member('u2', { timezone: 'PST' }) },
    }],
    rosterSeed: { u3: { userId: 'u3', username: 'u3', displayName: 'u3', kind: 'member', profile: { timezone: 'CET' } } },
  });
  const guildPort = {
    async listRoleMembers() {
      return [
        { userId: 'u1', username: 'u1', displayName: 'u1', roleTitle: 'Team Leader', bot: false },
        { userId: 'u3', username: 'u3', displayName: 'u3', roleTitle: 'Team Member', bot: false },
      ];
    },
  };
  await syncTeams({ guildId: 'g1', deps: { teamRepository: w.teamRepository, guildPort, rosterRepository: w.rosterRepository } });
  const members = w.state.teams[0].members;
  assert.deepEqual(Object.keys(members).sort(), ['u1', 'u3']);
  assert.deepEqual(members.u3.profile, { timezone: 'CET' }, 'roster profile carried into the team entry');
  assert.equal(w.rosterRepository.members.u3, undefined, 'roster copy consumed by the move');
  assert.deepEqual(w.rosterRepository.members.u2.profile, { timezone: 'PST' }, 'dropped member preserved in the roster');
});
