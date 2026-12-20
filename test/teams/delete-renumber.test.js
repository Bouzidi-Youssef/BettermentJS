import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteTeam } from '../../src/features/teams/application/delete-team.js';

function setup(teams, { withProvisioner = true } = {}) {
  const state = {
    teams: teams.map((t) => ({ guildId: 'g1', channelId: null, roleId: null, members: {}, ...t })),
  };
  const calls = [];
  const teamRepository = {
    async findByTeamId(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
    async findByNumber(gid, n) { return state.teams.find((t) => t.teamNumber === n) ?? null; },
    async find(gid) { return state.teams.filter((t) => t.guildId === gid); },
    async delete(gid, id) {
      const index = state.teams.findIndex((t) => t.teamId === id);
      if (index >= 0) state.teams.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0, acknowledged: true };
    },
    async setTeamNumber(gid, id, n) {
      const team = state.teams.find((t) => t.teamId === id);
      if (team) team.teamNumber = n;
      calls.push(['setNumber', id, n]);
      return { matchedCount: 1 };
    },
  };
  const provisioner = withProvisioner ? {
    async deleteChannel(args) { calls.push(['deleteChannel', args]); return null; },
    async deleteRole(args) { calls.push(['deleteRole', args]); return null; },
    async renameRole(args) { calls.push(['renameRole', args]); return { name: args.newName }; },
  } : null;
  return { state, calls, deps: { teamRepository, provisioner } };
}

const team = (teamId, teamNumber, extra = {}) => ({ teamId, teamNumber, channelName: `chan-${teamNumber}`, ...extra });

test('deleting Team 1 renumbers Team 2 -> Team 1 in the DB and renames its Discord role by id', async () => {
  const { state, calls, deps } = setup([
    team('t1', 1, { roleId: 'r1' }),
    team('t2', 2, { roleId: 'r2' }),
    team('t3', 3, { roleId: 'r3' }),
  ]);

  const result = await deleteTeam({ guildId: 'g1', teamId: 't1', deps });

  assert.deepEqual(result.renumbered, [
    { teamId: 't2', from: 2, to: 1, roleRenamed: true },
    { teamId: 't3', from: 3, to: 2, roleRenamed: true },
  ]);
  assert.deepEqual(state.teams.map((t) => t.teamNumber).sort((a, b) => a - b), [1, 2]);
  const renames = calls.filter(([kind]) => kind === 'renameRole').map(([, args]) => args);
  assert.deepEqual(renames, [
    { roleId: 'r2', roleName: 'Team 2', newName: 'Team 1' },
    { roleId: 'r3', roleName: 'Team 3', newName: 'Team 2' },
  ]);
  // Deleted team's own role/channel cleanup still happens first.
  assert.ok(calls.some(([kind, args]) => kind === 'deleteRole' && args.roleName === 'Team 1'));
});

test('pre-existing gaps are healed by compaction (1,3,5 -> delete 1 -> 1,2)', async () => {
  const { state, deps } = setup([team('t1', 1), team('t3', 3), team('t5', 5)]);

  const result = await deleteTeam({ guildId: 'g1', teamId: 't1', deps });

  assert.deepEqual(result.renumbered.map(({ from, to }) => [from, to]), [[3, 1], [5, 2]]);
  assert.deepEqual(state.teams.map((t) => t.teamNumber).sort((a, b) => a - b), [1, 2]);
});

test('deleting the highest team renumbers nothing', async () => {
  const { state, calls, deps } = setup([team('t1', 1), team('t2', 2)]);

  const result = await deleteTeam({ guildId: 'g1', teamId: 't2', deps });

  assert.deepEqual(result.renumbered, []);
  assert.equal(calls.some(([kind]) => kind === 'renameRole'), false);
  assert.equal(state.teams[0].teamNumber, 1);
});

test('without a provisioner the DB still renumbers', async () => {
  const { state, deps } = setup([team('t1', 1), team('t2', 2)], { withProvisioner: false });

  const result = await deleteTeam({ guildId: 'g1', teamId: 't1', deps });

  assert.deepEqual(result.renumbered, [{ teamId: 't2', from: 2, to: 1, roleRenamed: false }]);
  assert.equal(state.teams[0].teamNumber, 1);
});

test('renumbering is skipped gracefully when the repository lacks the new methods', async () => {
  const state = { teams: [team('t1', 1), team('t2', 2)] };
  const deps = {
    teamRepository: {
      async findByTeamId(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
      async delete(gid, id) {
        const index = state.teams.findIndex((t) => t.teamId === id);
        if (index >= 0) state.teams.splice(index, 1);
        return { deletedCount: 1, acknowledged: true };
      },
    },
    provisioner: null,
  };

  const result = await deleteTeam({ guildId: 'g1', teamId: 't1', deps });
  assert.equal(result.deleted, true);
  assert.deepEqual(result.renumbered, []);
});
