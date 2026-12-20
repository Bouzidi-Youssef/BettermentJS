import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMemberLeft } from '../../src/features/roster/application/member-left.js';
import { createGuildMemberRemoveHandler } from '../../src/features/roster/discord/member-removed.js';
import { payloadText } from '../support/payload.js';

function makeWorld(teams, rosterMembers = {}) {
  const state = { teams: teams.map((t) => ({ guildId: 'g1', channelId: null, roleId: null, ...t })) };
  const calls = [];
  const teamRepository = {
    async findByMember(gid, userId) { return state.teams.find((t) => t.guildId === gid && t.members && String(userId) in t.members) ?? null; },
    async findByTeamId(gid, id) { return state.teams.find((t) => t.teamId === id) ?? null; },
    async find(gid) { return state.teams.filter((t) => t.guildId === gid); },
    async updateMembers(gid, id, members) { const t = state.teams.find((x) => x.teamId === id); if (t) t.members = members; return { matchedCount: 1 }; },
    async setTeamNumber(gid, id, n) { const t = state.teams.find((x) => x.teamId === id); if (t) t.teamNumber = n; return { matchedCount: 1 }; },
    async delete(gid, id) {
      const index = state.teams.findIndex((t) => t.teamId === id);
      if (index >= 0) state.teams.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0, acknowledged: true };
    },
  };
  const rosterRepository = {
    members: { ...rosterMembers },
    async findMember(gid, id) { void gid; return this.members[String(id)] ?? null; },
    async upsertMember(gid, id, record) {
      void gid;
      this.members[String(id)] = { userId: String(id), ...record };
      return this.members[String(id)];
    },
    async removeMember(gid, id) {
      void gid;
      const had = String(id) in this.members;
      delete this.members[String(id)];
      return had;
    },
  };
  const provisioner = {
    async deleteChannel(args) { calls.push(['deleteChannel', args]); return null; },
    async deleteRole(args) { calls.push(['deleteRole', args]); return null; },
    async renameRole(args) { calls.push(['renameRole', args]); return { name: args.newName }; },
  };
  return { state, calls, deps: { teamRepository, rosterRepository, provisioner } };
}

const departing = (userId, extra = {}) => ({ userId, guildId: 'g1', username: 'x', displayName: 'X', bot: false, ...extra });
const asLeader = (userId) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Leader' });
const asMember = (userId) => ({ userId, username: userId, displayName: userId, roleTitle: 'Team Member' });

test('member leaving removes them from the team and moves their profile to the roster', async () => {
  const u2 = { ...asMember('u2'), profile: { timezone: 'EST', goals: ['ship'] } };
  const { state, deps } = makeWorld([
    { teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u2 } },
  ], { u2: { userId: 'u2', kind: 'member', profile: {} } });

  const result = await handleMemberLeft({ member: departing('u2'), deps, logger: null });

  assert.equal(result.removedFromTeam, 1);
  assert.equal(result.deletedTeam, false);
  assert.equal(result.rosterRemoved, false);
  assert.equal(result.rosterPreserved, true);
  assert.deepEqual(Object.keys(state.teams[0].members), ['u1']);
  assert.deepEqual(deps.rosterRepository.members.u2.profile, { timezone: 'EST', goals: ['ship'] });
  assert.equal(deps.rosterRepository.members.u2.kind, 'member');
});

test('sole member leaving deletes the team and renumbers the rest', async () => {
  const { state, calls, deps } = makeWorld([
    { teamId: 't1', teamNumber: 1, channelName: 'one', roleId: 'r1', members: { u1: asLeader('u1') } },
    { teamId: 't2', teamNumber: 2, channelName: 'two', roleId: 'r2', members: { u5: asLeader('u5') } },
  ]);

  const result = await handleMemberLeft({ member: departing('u1'), deps, logger: null });

  assert.equal(result.deletedTeam, true);
  assert.deepEqual(result.renumbered, [{ teamId: 't2', from: 2, to: 1, roleRenamed: true }]);
  assert.deepEqual(state.teams.map((t) => [t.teamId, t.teamNumber]), [['t2', 1]]);
  assert.ok(calls.some(([kind, args]) => kind === 'deleteRole' && args.roleName === 'Team 1'));
  assert.ok(calls.some(([kind, args]) => kind === 'renameRole' && args.roleId === 'r2' && args.newName === 'Team 1'));
});

test('leader leaving with members remaining keeps the (now leaderless) team', async () => {
  const { state, deps } = makeWorld([
    { teamId: 't1', teamNumber: 1, channelName: 'one', channelId: 'chan-1', members: { u1: asLeader('u1'), u2: asMember('u2') } },
  ]);

  const result = await handleMemberLeft({ member: departing('u1'), deps, logger: null });

  assert.equal(result.wasLeader, true);
  assert.equal(result.deletedTeam, false);
  assert.deepEqual(Object.keys(state.teams[0].members), ['u2']);
  assert.deepEqual(result.leaderlessTeam, {
    teamId: 't1', teamNumber: 1, channelName: 'one', channelId: 'chan-1', memberCount: 1, departedLeaderId: 'u1',
  });
});

test('a second leader remaining means the team is not leaderless', async () => {
  const { state, deps } = makeWorld([
    { teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u7: asLeader('u7'), u2: asMember('u2') } },
  ]);

  const result = await handleMemberLeft({ member: departing('u1'), deps, logger: null });

  assert.equal(result.wasLeader, true);
  assert.equal(result.leaderlessTeam, null);
  assert.deepEqual(Object.keys(state.teams[0].members).sort(), ['u2', 'u7']);
});

test('member not in any team keeps their roster row (profile preserved for a rejoin)', async () => {
  const { deps } = makeWorld([], { u9: { userId: 'u9', kind: 'member', profile: { timezone: 'CET' } } });

  const result = await handleMemberLeft({ member: departing('u9'), deps, logger: null });

  assert.equal(result.removedFromTeam, null);
  assert.equal(result.rosterRemoved, false);
  assert.equal(result.rosterPreserved, false);
  assert.deepEqual(deps.rosterRepository.members.u9.profile, { timezone: 'CET' });
});

test('bot departures are ignored entirely', async () => {
  const { state, deps } = makeWorld([
    { teamId: 't1', teamNumber: 1, channelName: 'one', members: { b1: asMember('b1') } },
  ], { b1: { userId: 'b1' } });

  const result = await handleMemberLeft({ member: departing('b1', { bot: true }), deps, logger: null });

  assert.equal(result.removedFromTeam, null);
  assert.equal(result.rosterRemoved, false);
  assert.equal(state.teams.length, 1);
});

test('adapter normalizes the departing member and delegates', async () => {
  const { state, deps } = makeWorld([
    { teamId: 't1', teamNumber: 1, channelName: 'one', members: { u1: asLeader('u1'), u2: asMember('u2') } },
  ], { u2: { userId: 'u2' } });
  const handler = createGuildMemberRemoveHandler({
    logger: null,
    container: {},
    client: {},
    teamRepository: deps.teamRepository,
    rosterRepository: deps.rosterRepository,
  });

  const result = await handler({
    id: 'u2',
    guild: { id: 'g1', name: 'Haven' },
    user: { username: 'bob', globalName: 'Bob', bot: false },
    displayName: 'Bob',
  });

  assert.equal(result.removedFromTeam, 1);
  assert.equal(result.rosterRemoved, false);
  assert.equal(result.rosterPreserved, true);
  assert.deepEqual(Object.keys(state.teams[0].members), ['u1']);
});

function leaderlessWorld({ marathonActive, teamId = 't1', leaderId = 'u1', memberId = 'u2' }) {
  const { state, deps } = makeWorld([
    { teamId, teamNumber: 1, channelName: 'one', channelId: 'team-chan-1', members: { [leaderId]: asLeader(leaderId), [memberId]: asMember(memberId) } },
  ]);
  const chamberSent = [];
  const teamSent = [];
  const guild = {
    id: 'g1',
    name: 'Haven',
    roles: {
      cache: new Map([
        ['r-mod', { id: 'r-mod', name: 'Moderator' }],
        ['r-admin', { id: 'r-admin', name: 'Admin' }],
        ['r-other', { id: 'r-other', name: 'Team Member' }],
      ]),
    },
    channels: {
      cache: new Map([
        ['room-1', { id: 'room-1', send: async (p) => { chamberSent.push(p); } }],
        ['team-chan-1', { id: 'team-chan-1', send: async (p) => { teamSent.push(p); } }],
      ]),
    },
  };
  const container = {
    env: { runtime: { moderatorRoles: ['Moderator', 'Admin'] } },
    repositories: {
      settings: {
        async getChannel(gid, key) { return key === 'leadersChat' ? 'room-1' : null; },
        async getMarathon() { return { active: marathonActive }; },
        async getPanel() { return null; },
      },
    },
  };
  const handler = createGuildMemberRemoveHandler({
    logger: null,
    container,
    client: {},
    teamRepository: deps.teamRepository,
    rosterRepository: deps.rosterRepository,
  });
  const departingMember = {
    id: leaderId,
    guild,
    user: { username: 'alice', globalName: 'Alice', bot: false },
    displayName: 'Alice',
  };
  return { state, handler, departingMember, chamberSent, teamSent };
}

test('sole leader leaving notifies moderators in the audience chamber', async () => {
  const { handler, departingMember, chamberSent, teamSent } = leaderlessWorld({ marathonActive: false });
  const result = await handler(departingMember);

  assert.ok(result.leaderlessTeam);
  assert.equal(chamberSent.length, 1);
  const chamberText = payloadText(chamberSent[0]);
  assert.match(chamberText, /^<@&r-mod> <@&r-admin>/, 'council notice pings the moderator roles');
  const chamberNorm = chamberText.replace(/\s+/g, ' ');
  assert.match(chamberNorm, /has no leader/);
  assert.match(chamberNorm, /previous leader left/);
  // Marathon inactive: no team-channel message.
  assert.equal(teamSent.length, 0);
});

test('during an active marathon the leaderless team channel is told to elect a leader', async () => {
  const { handler, departingMember, chamberSent, teamSent } = leaderlessWorld({ marathonActive: true, teamId: 't2', leaderId: 'u7', memberId: 'u8' });
  await handler(departingMember);

  assert.equal(chamberSent.length, 1);
  assert.equal(teamSent.length, 1);
  const teamText = payloadText(teamSent[0]).replace(/\s+/g, ' ');
  assert.match(teamText, /choose a new leader/i);
  assert.match(teamText, /notify the moderators/i);
});

test('leaderless embeds render in the mobile-safe wrapped style', async () => {
  const { buildLeaderlessTeamEmbed, buildLeaderlessTeamChannelEmbed } = await import('../../src/features/roster/discord/panel.js');
  const chamber = buildLeaderlessTeamEmbed({ team: { teamNumber: 3, channelName: 'hale-storm' } });
  const chamberText = chamber.description.replace(/\s+/g, ' ');
  assert.match(chamberText, /Team 3 \(#hale-storm\) has no leader/);
  for (const textLine of chamber.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
  }
  const teamMessage = buildLeaderlessTeamChannelEmbed();
  const teamText = teamMessage.description.replace(/\s+/g, ' ');
  assert.match(teamText, /team leader has left/i);
  for (const textLine of teamMessage.description.split('\n')) {
    if (textLine === '```') continue;
    assert.ok(textLine.length <= 36, `line should be mobile-safe: ${JSON.stringify(textLine)}`);
  }
});
