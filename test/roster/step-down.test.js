import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepDownTeam } from '../../src/features/roster/application/step-down-team.js';

function setup({ members }) {
  const state = {
    team: { guildId: 'g1', teamId: 't1', teamNumber: 1, channelName: 'team-one', members },
  };
  const calls = [];
  const teamRepository = {
    async findByTeamId(gid, id) { return state.team?.teamId === id ? state.team : null; },
    async updateMembers(gid, id, updated) { state.team.members = updated; return { matchedCount: 1 }; },
    async setOwner(gid, id, ownerUserId) { void gid; void id; state.team.ownerUserId = String(ownerUserId); return { matchedCount: 1 }; },
  };
  const provisioner = {
    async stripMemberRoles(args) { calls.push(['strip', args]); },
    async assignMemberRole(args) { calls.push(['assign', args]); },
  };
  return { state, calls, deps: { teamRepository, provisioner } };
}

const leader = { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' };
const second = { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' };
const member = { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' };

test('stepping down with a second leader keeps the caller in the team as member', async () => {
  const { state, calls, deps } = setup({ members: { u1: leader, u7: second, u2: member } });

  const result = await stepDownTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', deps });

  assert.equal(result.promoted, false);
  assert.equal(result.successor.userId, 'u7');
  assert.equal(state.team.ownerUserId, 'u7', 'the successor becomes the new owner when the owner steps down');
  assert.equal(state.team.members.u1.roleTitle, 'Team Member');
  assert.equal(state.team.members.u7.roleTitle, 'Team Leader');
  assert.deepEqual(calls, [
    ['strip', { userIds: ['u1'], roleNames: ['Team Leader'] }],
    ['assign', { userId: 'u1', roleName: 'Team Member' }],
  ]);
});

test('stepping down with a chosen successor promotes them and demotes the caller', async () => {
  const { state, calls, deps } = setup({ members: { u1: leader, u2: member } });

  const result = await stepDownTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', successorUserId: 'u2', deps });

  assert.equal(result.promoted, true);
  assert.equal(state.team.members.u1.roleTitle, 'Team Member');
  assert.equal(state.team.members.u2.roleTitle, 'Team Leader');
  assert.deepEqual(calls, [
    ['strip', { userIds: ['u1'], roleNames: ['Team Leader'] }],
    ['assign', { userId: 'u1', roleName: 'Team Member' }],
    ['assign', { userId: 'u2', roleName: 'Team Leader' }],
  ]);
});

test('a co-leader stepping down does not transfer ownership', async () => {
  const { state, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  const result = await stepDownTeam({ guildId: 'g1', teamId: 't1', userId: 'u7', successorUserId: 'u2', deps });

  assert.equal(state.team.members.u7.roleTitle, 'Team Member');
  assert.equal(state.team.members.u2.roleTitle, 'Team Leader', 'replacement is promoted');
  assert.equal(state.team.ownerUserId, 'u1', 'ownership stays with the owner');
  assert.equal(result.team.ownerUserId, 'u1');
});

test('a co-leader stepping down with successor none promotes nobody', async () => {
  const { state, calls, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  const result = await stepDownTeam({ guildId: 'g1', teamId: 't1', userId: 'u7', successorUserId: 'none', deps });

  assert.equal(result.successor, null);
  assert.equal(result.promoted, false);
  assert.equal(state.team.members.u7.roleTitle, 'Team Member');
  assert.equal(state.team.members.u2.roleTitle, 'Team Member', 'nobody promoted');
  assert.equal(state.team.ownerUserId, 'u1');
  assert.deepEqual(calls, [
    ['strip', { userIds: ['u7'], roleNames: ['Team Leader'] }],
    ['assign', { userId: 'u7', roleName: 'Team Member' }],
  ]);
});

test('the owner stepping down with successor none still defaults to the second leader', async () => {
  const { state, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  const result = await stepDownTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', successorUserId: 'none', deps });

  assert.equal(result.successor.userId, 'u7', 'owner may not step down without a successor');
  assert.equal(state.team.ownerUserId, 'u7');
});

test('stepping down without any successor available is an error', async () => {
  const { deps } = setup({ members: { u1: leader, u2: member } });
  await assert.rejects(
    () => stepDownTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', deps }),
    /No successor is available/,
  );
});

test('only a leader can step down', async () => {
  const { deps } = setup({ members: { u1: leader, u2: member } });
  await assert.rejects(
    () => stepDownTeam({ guildId: 'g1', teamId: 't1', userId: 'u2', successorUserId: 'u1', deps }),
    /not a leader of this team/,
  );
});
