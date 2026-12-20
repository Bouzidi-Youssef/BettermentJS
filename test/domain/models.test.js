import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TeamMember, createTeamMember } from '../../src/features/teams/domain/team-member.js';
import { Team, createTeam } from '../../src/features/teams/domain/team.js';
import { formatAndValidateChannelName, validateTeamNumber } from '../../src/features/teams/domain/validation.js';
import { ValidationError } from '../../src/shared/errors.js';

test('TeamMember isLeader/isMember/fromDict', () => {
  const leader = new TeamMember({ userId: '1', username: 'a', displayName: 'A', roleTitle: 'Team Leader', profile: { timezone: 'EST' } });
  const member = new TeamMember({ userId: '2', username: 'b', displayName: 'B', roleTitle: 'Team Member' });
  const unregistered = new TeamMember({ userId: '3', username: 'c', displayName: 'C' });
  assert.equal(leader.isLeader(), true);
  assert.equal(member.isLeader(), false);
  assert.equal(member.isMember(), true);
  assert.equal(unregistered.isMember(), false);
  const parsed = TeamMember.fromDict({ user_id: '4', username: 'd', display_name: 'D', role_title: 'Team Member' }, '4');
  assert.equal(parsed.userId, '4');
  assert.equal(parsed.roleTitle, 'Team Member');
  assert.equal(parsed.isMember(), true);
  assert.equal(createTeamMember({ userId: '5' }).userId, '5');
});

test('Team aggregates leaders, size and validation', () => {
  const team = createTeam({
    teamId: 't1',
    teamNumber: 1,
    channelName: 'team-one',
    members: {
      u1: new TeamMember({ userId: 'u1', username: 'a', displayName: 'A', roleTitle: 'Team Leader' }),
      u2: new TeamMember({ userId: 'u2', username: 'b', displayName: 'B', roleTitle: 'Team Member' }),
    },
  });
  assert.equal(team.size, 2);
  assert.equal(team.hasLeader(), true);
  assert.equal(team.getLeaderCount(), 1);
  const config = { maxTeamSize: 12, maxLeadersPerTeam: 2, maxTeams: 100 };
  assert.equal(team.isValid(config), true);
  const empty = createTeam({ teamId: 't2', teamNumber: 1, channelName: 'x', members: {} });
  assert.equal(empty.isValid(config), true);
  assert.equal(empty.hasLeader(), false);
});

test('formatAndValidateChannelName matches Python behavior', () => {
  assert.equal(formatAndValidateChannelName('Team Phoenix Crew'), 'team-phoenix-crew');
  assert.equal(formatAndValidateChannelName('  Mixed Case  Name  '), '--mixed-case--name--');
  assert.throws(() => formatAndValidateChannelName('ab'), ValidationError);
  assert.throws(() => formatAndValidateChannelName('x'.repeat(51)), ValidationError);
});

test('validateTeamNumber enforces 1..100', () => {
  assert.equal(validateTeamNumber(1), 1);
  assert.equal(validateTeamNumber(100), 100);
  assert.throws(() => validateTeamNumber(0), ValidationError);
  assert.throws(() => validateTeamNumber(101), ValidationError);
  assert.throws(() => validateTeamNumber('x'), ValidationError);
});
