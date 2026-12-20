import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getRoster } from '../../src/features/roster/application/get-roster.js';
import { renameTeamChannel } from '../../src/features/roster/application/rename-team.js';
import { submitRemoval } from '../../src/features/roster/application/submit-removal.js';
import { resolveRemoval } from '../../src/features/roster/application/resolve-removal.js';
import { ConflictError, ValidationError } from '../../src/shared/errors.js';

function makeContext({ team, requests = [], channelId = null } = {}) {
  const teamRepo = {
    async findByNumber(guildId, teamNumber) {
      return team && team.teamNumber === teamNumber ? team : null;
    },
    async findById(guildId, teamId) {
      return team && team.teamId === teamId ? team : null;
    },
    async setChannelName(guildId, teamId, channelName) {
      const t = team;
      if (t && t.teamId === teamId) t.channelName = channelName;
      return { matchedCount: 1 };
    },
    async updateMembers(guildId, teamId, members) {
      const t = team;
      if (t && t.teamId === teamId) t.members = members;
      return { matchedCount: 1 };
    },
  };
  const settingsRepo = {
    async getMarathon() { return { active: false }; },
    async getChannel() { return channelId; },
  };
  const removalRepo = {
    async create(request) { requests.push(request); return { insertedCount: 1 }; },
    async findById(guildId, requestId) {
      return requests.find((r) => r.requestId === requestId) ?? null;
    },
    async resolve(guildId, requestId, update) {
      const r = requests.find((x) => x.requestId === requestId);
      if (!r || r.status !== 'pending') return { matchedCount: 0 };
      Object.assign(r, update);
      return { matchedCount: 1 };
    },
  };
  const rosterRepo = { async removeMember() { return true; } };
  const deps = { teamRepository: teamRepo, settingsRepository: settingsRepo, removalRepository: removalRepo, rosterRepository: rosterRepo };
  return { deps, requests };
}

test('getRoster returns the team members', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1' }, u2: { userId: 'u2' } } };
  const { deps } = makeContext({ team });
  const roster = await getRoster({ guildId: 'g1', teamNumber: 1, teamRepository: deps.teamRepository });
  assert.equal(roster.members.length, 2);
});

test('renameTeamChannel updates the channel name', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: {} };
  const { deps } = makeContext({ team });
  const result = await renameTeamChannel({ guildId: 'g1', teamNumber: 1, newChannelName: 'Team Phoenix Crew', deps });
  assert.equal(result.team.channelName, 'team-phoenix-crew');
});

test('renameTeamChannel rejects the same name', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: {} };
  const { deps } = makeContext({ team });
  await assert.rejects(
    () => renameTeamChannel({ guildId: 'g1', teamNumber: 1, newChannelName: 'team-one', deps }),
    ValidationError,
  );
});

test('submitRemoval rejects leaders and missing reasons', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1', roleTitle: 'Team Leader' } } };
  const { deps } = makeContext({ team });
  await assert.rejects(
    () => submitRemoval({ guildId: 'g1', teamNumber: 1, userId: 'u1', reason: 'no', requestedByUserId: 'u2', deps }),
    ValidationError,
  );
  await assert.rejects(
    () => submitRemoval({ guildId: 'g1', teamNumber: 1, userId: 'u1', reason: '', requestedByUserId: 'u2', deps }),
    ValidationError,
  );
});

test('submitRemoval creates a pending request and stores the configured channel', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1', roleTitle: 'Team Member' } } };
  const { deps, requests } = makeContext({ team, channelId: '123' });
  const request = await submitRemoval({ guildId: 'g1', teamNumber: 1, userId: 'u1', reason: 'gone', requestedByUserId: 'u2', deps });
  assert.equal(request.status, 'pending');
  assert.equal(request.channelId, '123');
  assert.equal(request.teamId, 't1');
  assert.equal(request.userId, 'u1');
  assert.equal(request.reason, 'gone');
  assert.equal(request.resolvedAt, null);
});

test('resolveRemoval approve removes the member from the team', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1' } } };
  const { deps, requests } = makeContext({ team });
  const request = await submitRemoval({ guildId: 'g1', teamNumber: 1, userId: 'u1', reason: 'gone', requestedByUserId: 'u2', deps });
  const result = await resolveRemoval({ guildId: 'g1', requestId: request.requestId, action: 'approve', resolvedByUserId: 'u2', deps });
  assert.equal(result.request.status, 'approved');
  assert.equal('u1' in team.members, false);
  assert.equal(request.status, 'approved');
  await assert.rejects(
    () => resolveRemoval({ guildId: 'g1', requestId: request.requestId, action: 'deny', resolvedByUserId: 'u2', deps }),
    ConflictError,
  );
});

test('resolveRemoval fails when the resolve write matches nothing', async () => {
  const team = { teamId: 't1', teamNumber: 1, channelName: 'team-one', members: { u1: { userId: 'u1' } } };
  const { deps, requests } = makeContext({ team });
  const request = await submitRemoval({ guildId: 'g1', teamNumber: 1, userId: 'u1', reason: 'gone', requestedByUserId: 'u2', deps });
  deps.removalRepository.resolve = async () => ({ matchedCount: 0 });
  await assert.rejects(
    () => resolveRemoval({ guildId: 'g1', requestId: request.requestId, action: 'approve', resolvedByUserId: 'u2', deps }),
    ConflictError,
  );
});
