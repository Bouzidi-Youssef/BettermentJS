import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTeam } from '../../src/features/teams/application/create-team.js';
import { addMembersToTeam } from '../../src/features/teams/application/add-members.js';
import { removeMembersFromTeam } from '../../src/features/teams/application/remove-members.js';
import { createRecordingProvisioner } from '../../src/features/teams/infrastructure/discord-team-provisioner.js';
import { ConflictError, ValidationError, NotFoundError } from '../../src/shared/errors.js';

function makeDeps({ members = {}, teams = [], marathon = { active: false } } = {}) {
  const memberLookup = async (userId) => members[userId] ?? null;
  const teamRepository = {
    async findByNumber(guildId, teamNumber) {
      return teams.find((t) => t.teamNumber === teamNumber) ?? null;
    },
    async findByMember(guildId, userId) {
      return teams.find((t) => Object.prototype.hasOwnProperty.call(t.members, userId)) ?? null;
    },
    async insert(doc) { teams.push(doc); return { insertedCount: 1 }; },
    async updateMembers(guildId, teamId, members) {
      const team = teams.find((t) => t.teamId === teamId);
      if (team) Object.assign(team.members, members);
      return { matchedCount: 1 };
    },
    async setDiscordRefs() { return { matchedCount: 1 }; },
  };
  const settingsRepository = {
    async getMarathon(guildId) { return marathon; },
  };
  return { teamRepository, settingsRepository, memberLookup, deps: {} };
}

const memberInfo = (userId, roleTitle = 'Team Member') => ({
  username: `user-${userId}`,
  displayName: userId,
  bot: false,
  roleTitle,
});

test('createTeam creates a team with valid members', async () => {
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({
    members: { u1: memberInfo('u1', 'Team Leader'), u2: memberInfo('u2') },
  });
  const result = await createTeam({
    guildId: 'g1',
    teamNumber: 1,
    channelName: 'Team Phoenix Crew',
    memberIds: ['u1', 'u2'],
    deps: { teamRepository, settingsRepository, memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
  });
  assert.equal(result.team.teamNumber, 1);
  assert.equal(result.team.channelName, 'team-phoenix-crew');
  assert.equal(result.team.members.u1.roleTitle, 'Team Leader');
  assert.equal(result.team.ownerUserId, 'u1', 'the creator/first leader owns the team');
  assert.equal(result.skipped.length, 0);
});

test('createTeam skips invalid and already-taken members', async () => {
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({
    members: { u1: memberInfo('u1') },
  });
  const result = await createTeam({
    guildId: 'g1',
    teamNumber: 1,
    channelName: 'team-one',
    memberIds: ['u1', 'ghost', 'u1'],
    deps: { teamRepository, settingsRepository, memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
  });
  assert.equal(result.skipped.length, 1); // ghost
  assert.equal(result.team.members.u1.roleTitle, 'Team Member');
});

test('createTeam rejects duplicate team number', async () => {
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({
    members: { u1: memberInfo('u1') },
    teams: [{ teamId: 't0', teamNumber: 1, channelName: 'c', members: {} }],
  });
  await assert.rejects(
    () => createTeam({
      guildId: 'g1', teamNumber: 1, channelName: 'team-one', memberIds: ['u1'],
      deps: { teamRepository, settingsRepository, memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
    }),
    ConflictError,
  );
});

test('createTeam rejects too many leaders', async () => {
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({
    members: { u1: memberInfo('u1', 'Team Leader'), u2: memberInfo('u2', 'Team Leader'), u3: memberInfo('u3', 'Team Leader') },
  });
  await assert.rejects(
    () => createTeam({
      guildId: 'g1', teamNumber: 1, channelName: 'team-one', memberIds: ['u1', 'u2', 'u3'],
      deps: { teamRepository, settingsRepository, memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
    }),
    ValidationError,
  );
});

test('createTeam validates channel name', async () => {
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({
    members: { u1: memberInfo('u1') },
  });
  await assert.rejects(
    () => createTeam({
      guildId: 'g1', teamNumber: 1, channelName: 'ab', memberIds: ['u1'],
      deps: { teamRepository, settingsRepository, memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
    }),
    ValidationError,
  );
});

test('addMembersToTeam reports already-in-team, invalid, and adds new members', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1', roleTitle: 'Team Member' } } };
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({
    members: { u2: memberInfo('u2'), u3: memberInfo('u3') },
    teams: [team],
  });
  const result = await addMembersToTeam({
    guildId: 'g1', teamNumber: 1, memberIds: ['u1', 'u2', 'ghost'],
    deps: { teamRepository, settingsRepository, memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
  });
  assert.deepEqual(result.alreadyInTeam, ['u1']);
  assert.deepEqual(result.invalid, ['ghost']);
  assert.deepEqual(result.added, ['u2']);
  assert.equal(team.members.u2.roleTitle, 'Team Member');
  assert.equal(team.members.u2.username, 'user-u2');
});

test('addMembersToTeam throws when the team does not exist', async () => {
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({});
  await assert.rejects(
    () => addMembersToTeam({
      guildId: 'g1', teamNumber: 9, memberIds: ['u1'],
      deps: { teamRepository, settingsRepository, memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
    }),
    NotFoundError,
  );
});

test('removeMembersFromTeam removes only members present in the team', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1' }, u2: { userId: 'u2' } } };
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({ teams: [team] });
  const result = await removeMembersFromTeam({
    guildId: 'g1', teamNumber: 1, userIds: ['u1', 'ghost'],
    deps: { teamRepository, settingsRepository, memberLookup },
  });
  assert.deepEqual(result.removed, ['u1']);
  assert.deepEqual(result.invalid, ['ghost']);
  assert.equal('u1' in team.members, false);
  assert.ok('u2' in team.members);
});

test('removeMembersFromTeam throws when the team does not exist', async () => {
  const { teamRepository, settingsRepository, memberLookup, deps } = makeDeps({});
  await assert.rejects(
    () => removeMembersFromTeam({
      guildId: 'g1', teamNumber: 5, userIds: ['u1'],
      deps: { teamRepository, settingsRepository, memberLookup },
    }),
    NotFoundError,
  );
});

test('createTeam fails when the insert is rejected', async () => {
  const ctx = makeDeps({ members: { u1: memberInfo('u1') } });
  ctx.teamRepository.insert = async () => ({ insertedCount: 0 });
  await assert.rejects(
    () => createTeam({
      guildId: 'g1', teamNumber: 1, channelName: 'team-one', memberIds: ['u1'],
      deps: { teamRepository: ctx.teamRepository, settingsRepository: ctx.settingsRepository, memberLookup: ctx.memberLookup, maxTeamSize: 12, maxLeadersPerTeam: 2 },
    }),
    ConflictError,
  );
});
