import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaveTeam } from '../../src/features/roster/application/leave-team.js';

function makeWorld({ teams = [], marathonActive = false } = {}) {
  const state = { teams: teams.map((t) => ({ guildId: 'g1', channelId: null, roleId: null, ...t })) };
  const calls = [];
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
    async delete(gid, id) {
      const index = state.teams.findIndex((t) => t.teamId === id);
      if (index >= 0) state.teams.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0, acknowledged: true };
    },
  };
  const settingsRepository = { async getMarathon() { return { active: marathonActive }; } };
  const provisioner = {
    async deleteChannel(args) { calls.push(['deleteChannel', args]); return null; },
    async deleteRole(args) { calls.push(['deleteRole', args]); return null; },
    async renameRole(args) { calls.push(['renameRole', args]); return { name: args.newName }; },
    async stripMemberRoles(args) { calls.push(['strip', args]); },
  };
  return { state, calls, deps: { teamRepository, settingsRepository, provisioner } };
}

const asLeader = (userId) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Leader' });
const asMember = (userId) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Member' });

test('member quits their guild (roster untouched, no strip while marathon is off)', async () => {
  const { state, calls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u2: asMember('u2') } }],
  });

  const result = await leaveTeam({ guildId: 'g1', userId: 'u2', deps });

  assert.equal(result.error, undefined);
  assert.equal(result.inTeam, 1);
  assert.equal(result.deletedTeam, false);
  assert.deepEqual(Object.keys(state.teams[0].members), ['u1']);
  assert.deepEqual(calls, []);
});

test('during a marathon the Team role is stripped when quitting', async () => {
  const { state, calls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u2: asMember('u2') } }],
    marathonActive: true,
  });

  const result = await leaveTeam({ guildId: 'g1', userId: 'u2', deps });

  assert.equal(result.error, undefined);
  assert.deepEqual(Object.keys(state.teams[0].members), ['u1']);
  assert.deepEqual(calls, [['strip', { userIds: ['u2'], roleNames: ['Team 1'] }]]);
});

test('sole member quitting deletes the team and renumbers', async () => {
  const { state, deps } = makeWorld({
    teams: [
      { teamId: 't1', teamNumber: 1, channelName: 'one', roleId: 'r1', members: { u2: asMember('u2') } },
      { teamId: 't2', teamNumber: 2, channelName: 'two', roleId: 'r2', members: { u5: asLeader('u5') } },
    ],
    marathonActive: true,
  });

  const result = await leaveTeam({ guildId: 'g1', userId: 'u2', deps });

  assert.equal(result.deletedTeam, true);
  assert.deepEqual(result.renumbered, [{ teamId: 't2', from: 2, to: 1, roleRenamed: true }]);
  assert.deepEqual(state.teams.map((t) => [t.teamId, t.teamNumber]), [['t2', 1]]);
});

test('the team owner is refused: they must forsake properly', async () => {
  const { state, calls, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u2: asMember('u2') } }],
  });

  const result = await leaveTeam({ guildId: 'g1', userId: 'u1', deps });

  assert.equal(result.error, 'leader-must-forsake');
  assert.equal(result.wasLeader, true);
  assert.deepEqual(Object.keys(state.teams[0].members).sort(), ['u1', 'u2']);
  assert.deepEqual(calls, []);
});

test('a co-leader quits their team like a member (owner keeps the team)', async () => {
  const { state, deps } = makeWorld({
    teams: [{ teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u7: asLeader('u7'), u2: asMember('u2') } }],
  });

  const result = await leaveTeam({ guildId: 'g1', userId: 'u7', deps });

  assert.equal(result.error, undefined);
  assert.equal(result.wasLeader, true);
  assert.equal(result.wasOwner, false);
  assert.deepEqual(Object.keys(state.teams[0].members).sort(), ['u1', 'u2']);
  assert.equal(state.teams[0].members.u1.roleTitle, 'Team Leader');
});

test('quitting while in no team reports not-in-team', async () => {
  const { deps } = makeWorld({ teams: [] });
  const result = await leaveTeam({ guildId: 'g1', userId: 'u9', deps });
  assert.equal(result.error, 'not-in-team');
});
