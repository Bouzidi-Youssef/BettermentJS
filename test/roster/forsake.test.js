import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forsakeTeam } from '../../src/features/roster/application/forsake-team.js';

function setup({ members }) {
  const state = {
    team: { guildId: 'g1', teamId: 't1', teamNumber: 1, channelName: 'team-one', members },
  };
  const calls = [];
  const teamRepository = {
    async findByTeamId() { return state.team; },
    async updateMembers(gid, id, updated) { state.team.members = updated; return { matchedCount: 1 }; },
    async setOwner(gid, id, ownerUserId) { void gid; void id; state.team.ownerUserId = String(ownerUserId); return { matchedCount: 1 }; },
    async delete(gid, id) { void gid; void id; state.team = null; return { deletedCount: 1, acknowledged: true }; },
  };
  const provisioner = {
    async stripMemberRoles(args) { calls.push(['strip', args]); },
    async assignMemberRole(args) { calls.push(['assign', args]); },
    async deleteChannel() { calls.push(['deleteChannel']); return null; },
    async deleteRole() { calls.push(['deleteRole']); return null; },
  };
  const rosterMembers = {};
  const rosterRepository = {
    members: rosterMembers,
    async findMember(gid, id) { void gid; return rosterMembers[String(id)] ?? null; },
    async upsertMember(gid, id, record) { void gid; rosterMembers[String(id)] = { userId: String(id), ...record }; return rosterMembers[String(id)]; },
    async removeMember(gid, id) { void gid; const had = String(id) in rosterMembers; delete rosterMembers[String(id)]; return had; },
  };
  return { state, calls, rosterMembers, deps: { teamRepository, provisioner, rosterRepository } };
}

const leader = { userId: 'u1', username: 'alice', displayName: 'Alice', roleTitle: 'Team Leader' };
const member = { userId: 'u2', username: 'bob', displayName: 'Bob', roleTitle: 'Team Member' };

test('forsakeTeam: second leader succeeds automatically without promotion', async () => {
  const second = { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' };
  const { state, calls, rosterMembers, deps } = setup({ members: { u1: leader, u7: second, u2: member } });

  const result = await forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', deps });

  assert.equal(result.disassembled, false);
  assert.equal(result.promoted, false);
  assert.equal(result.successor.userId, 'u7');
  assert.equal(state.team.members.u1, undefined);
  assert.equal(state.team.members.u7.roleTitle, 'Team Leader');
  assert.equal(state.team.ownerUserId, 'u7', 'the successor becomes the new owner');
  assert.equal(result.team.ownerUserId, 'u7');
  // The only assignment is the forsaking leader stepping down to Unregistered;
  // the successor (already a leader) is not re-granted anything.
  assert.deepEqual(calls.filter(([kind]) => kind === 'assign').map(([, args]) => args), [
    { userId: 'u1', roleName: 'Unregistered' },
  ]);
  assert.ok(calls.some(([kind, args]) => kind === 'strip' && args.roleNames.includes('Team 1')));
  assert.equal(rosterMembers.u1.roleTitle, 'Unregistered', 'roster standing matches the Discord step-down');
  assert.equal(rosterMembers.u1.kind, 'member');
});

test('forsakeTeam: chosen regular member is promoted to leader', async () => {
  const { state, calls, deps } = setup({ members: { u1: leader, u2: member } });

  const result = await forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', successorUserId: 'u2', deps });

  assert.equal(result.promoted, true);
  assert.equal(state.team.members.u2.roleTitle, 'Team Leader');
  assert.ok(calls.some(([kind, args]) => kind === 'assign' && args.userId === 'u2' && args.roleName === 'Team Leader'));
});

test('forsakeTeam: no successor available is an error', async () => {
  const { deps } = setup({ members: { u1: leader, u2: member } });
  await assert.rejects(
    () => forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', deps }),
    /No successor is available/,
  );
});

test('forsakeTeam: unknown successor is an error', async () => {
  const { deps } = setup({ members: { u1: leader, u2: member } });
  await assert.rejects(
    () => forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', successorUserId: 'uX', deps }),
    /not a member of this team/,
  );
});

test('forsakeTeam: non-leader callers are rejected', async () => {
  const { deps } = setup({ members: { u1: leader, u2: member } });
  await assert.rejects(
    () => forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u2', successorUserId: 'u1', deps }),
    /not a leader of this team/,
  );
});

test('forsakeTeam: owner passing ownership to a chosen regular member, a co-leader remains co-leader', async () => {
  const second = { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' };
  const { state, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  const result = await forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', successorUserId: 'u2', deps });

  assert.equal(result.promoted, true);
  assert.equal(state.team.ownerUserId, 'u2', 'chosen successor owns the team, not the earlier co-leader');
  assert.equal(state.team.members.u7.roleTitle, 'Team Leader', 'co-leader keeps their standing');
  assert.equal(state.team.members.u2.roleTitle, 'Team Leader');
});

test('forsakeTeam: a co-leader leaving does not transfer ownership', async () => {
  const second = { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' };
  const { state, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  const result = await forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u7', successorUserId: 'u2', deps });

  assert.equal(state.team.members.u7, undefined);
  assert.equal(state.team.members.u2.roleTitle, 'Team Leader', 'replacement is promoted');
  assert.equal(state.team.ownerUserId, 'u1', 'ownership stays with the owner');
  assert.equal(result.team.ownerUserId, 'u1');
});

test('forsakeTeam: a co-leader cannot disassemble the team', async () => {
  const second = { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' };
  const { state, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  await assert.rejects(
    () => forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u7', disassemble: true, deps }),
    /Only the team owner can disband/,
  );
  assert.ok(state.team, 'team still exists');
  assert.deepEqual(Object.keys(state.team.members).sort(), ['u1', 'u2', 'u7']);
});

test('forsakeTeam: a co-leader with successor none leaves without any successor', async () => {
  const second = { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' };
  const { state, calls, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  const result = await forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u7', successorUserId: 'none', deps });

  assert.equal(result.successor, null);
  assert.equal(result.promoted, false);
  assert.equal(result.callerWasOwner, false);
  assert.equal(state.team.members.u7, undefined);
  assert.equal(state.team.members.u2.roleTitle, 'Team Member', 'nobody promoted');
  assert.equal(state.team.ownerUserId, 'u1');
  assert.deepEqual(calls.filter(([kind]) => kind === 'assign').map(([, args]) => args), [
    { userId: 'u7', roleName: 'Unregistered' },
  ]);
});

test('forsakeTeam: the owner with successor none still defaults to the second leader', async () => {
  const second = { userId: 'u7', username: 'dave', displayName: 'Dave', roleTitle: 'Team Leader' };
  const { state, deps } = setup({ members: { u1: leader, u7: second, u2: member } });
  state.team.ownerUserId = 'u1';

  const result = await forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', successorUserId: 'none', deps });

  assert.equal(result.successor.userId, 'u7', 'owner may not leave without a successor');
  assert.equal(state.team.ownerUserId, 'u7');
});

test('forsakeTeam: disassemble deletes the team through the teams delete flow', async () => {
  const { state, calls, rosterMembers, deps } = setup({ members: { u1: leader, u2: member } });
  const result = await forsakeTeam({ guildId: 'g1', teamId: 't1', userId: 'u1', disassemble: true, deps });
  assert.equal(result.disassembled, true);
  assert.equal(state.team, null);
  assert.ok(calls.some(([kind, args]) => kind === 'assign' && args.userId === 'u1' && args.roleName === 'Unregistered'),
    'disassembling leader also steps down to Unregistered');
  assert.equal(rosterMembers.u1.roleTitle, 'Unregistered');
});
