import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formTeams } from '../../src/features/matching/index.js';

function member(userId, roleTitle, profile, displayName = userId) {
  return { userId, displayName, roleTitle, profile };
}

function profile(timezone, category) {
  return { timezone, category, goals: [], habits: [] };
}

function byRole(teams) {
  return new Map(teams.map((team) => [team.teamRole, team]));
}

test('capacity overflow tries the next-best leader instead of orphaning the member', async () => {
  const leaders = [
    member('l1', 'Team Leader', profile('EST', { work: ['coding'] }), 'Alpha'),
    member('l2', 'Team Leader', profile('EST', { work: ['design'] }), 'Beta'),
  ];
  const members = [
    member('m1', 'Team Member', profile('EST', { work: ['coding'], music: ['guitar'] })),
    member('m2', 'Team Member', profile('EST', { work: ['coding'], music: ['guitar'] })),
  ];
  const { teams, unassigned } = await formTeams({ leaders, members, config: { maxTeamSize: 2 } });
  const teamsByRole = byRole(teams);
  assert.deepEqual(teamsByRole.get('Team Alpha').members.map((m) => m.userId), ['l1', 'm1']);
  assert.deepEqual(teamsByRole.get('Team Beta').members.map((m) => m.userId), ['l2', 'm2']);
  assert.deepEqual(unassigned, []);
});

test('equal-fit members are balanced across leaders instead of all choosing the first', async () => {
  const leaders = [
    member('l1', 'Team Leader', profile('EST', { work: ['coding'] }), 'Alpha'),
    member('l2', 'Team Leader', profile('EST', { work: ['coding'] }), 'Beta'),
  ];
  const members = [
    member('m1', 'Team Member', profile('EST', { work: ['coding'] })),
    member('m2', 'Team Member', profile('EST', { work: ['coding'] })),
  ];
  const { teams } = await formTeams({ leaders, members });
  const teamsByRole = byRole(teams);
  assert.deepEqual(teamsByRole.get('Team Alpha').members.map((m) => m.userId), ['l1', 'm1']);
  assert.deepEqual(teamsByRole.get('Team Beta').members.map((m) => m.userId), ['l2', 'm2']);
});

test('hardest-to-place orphans are assigned before flexible ones', async () => {
  const leaders = [
    member('l1', 'Team Leader', profile('EST', { health_and_fitness: ['physical_health'] }), 'Alpha'),
    member('l2', 'Team Leader', profile('PST', { creative_arts_and_hobbies: ['arts_and_creation'] }), 'Beta'),
  ];
  const members = [
    // Flexible orphan: fits both leaders by category. Listed first on purpose.
    member('flex', 'Team Member', profile('GMT', {
      health_and_fitness: ['physical_health'],
      creative_arts_and_hobbies: ['arts_and_creation'],
    })),
    // Hard orphan: only fits Alpha.
    member('hard', 'Team Member', profile('GMT', { health_and_fitness: ['physical_health'] })),
  ];
  const { teams, unassigned } = await formTeams({ leaders, members, config: { maxTeamSize: 2 } });
  const teamsByRole = byRole(teams);
  assert.deepEqual(teamsByRole.get('Team Alpha').members.map((m) => m.userId).sort(), ['hard', 'l1']);
  assert.deepEqual(teamsByRole.get('Team Beta').members.map((m) => m.userId).sort(), ['flex', 'l2']);
  assert.deepEqual(unassigned, []);
});

test('unprofiled leaders and members are returned as unassigned', async () => {
  const leaders = [member('l1', 'Team Leader', {}, 'Ghost')];
  const members = [member('m1', 'Team Member', {})];
  const { teams, unassigned } = await formTeams({ leaders, members });
  assert.deepEqual(teams, []);
  assert.deepEqual(unassigned.map((m) => m.userId), ['l1', 'm1']);
});

test('unknown timezone is not treated as a shared timezone but can still match by category', async () => {
  const leaders = [
    member('l1', 'Team Leader', profile('EST', { health_and_fitness: ['physical_health'] }), 'Alpha'),
  ];
  const members = [
    member('mismatch', 'Team Member', {
      timezone: 'Not/AZone',
      category: { business_and_finance: ['career_and_economics'] },
      goals: [],
      habits: [],
    }),
    member('category-match', 'Team Member', {
      timezone: 'Not/AZone',
      category: { health_and_fitness: ['physical_health'] },
      goals: [],
      habits: [],
    }),
  ];
  const { teams, unassigned } = await formTeams({ leaders, members, config: { maxTeamSize: 2 } });
  assert.deepEqual(teams[0].members.map((m) => m.userId), ['l1', 'category-match']);
  assert.deepEqual(unassigned.map((m) => m.userId), ['mismatch']);
});

test('teammates who fit neither timezone nor category are left unassigned', async () => {
  const leaders = [member('l1', 'Team Leader', profile('EST', { health_and_fitness: ['physical_health'] }), 'Alpha')];
  const members = [member('m1', 'Team Member', profile('AEST', { business_and_finance: ['career_and_economics'] }))];
  const { teams, unassigned } = await formTeams({ leaders, members });
  assert.deepEqual(teams[0].members.map((m) => m.userId), ['l1']);
  assert.deepEqual(unassigned.map((m) => m.userId), ['m1']);
});

test('maxTeamSize is validated and respects capacity', async () => {
  const leaders = [member('l1', 'Team Leader', profile('EST', { work: ['coding'] }), 'Alpha')];
  const members = [member('m1', 'Team Member', profile('EST', { work: ['coding'] }))];

  const atCapacity = await formTeams({ leaders, members, config: { maxTeamSize: 1 } });
  assert.deepEqual(atCapacity.teams[0].members.map((m) => m.userId), ['l1']);
  assert.deepEqual(atCapacity.unassigned.map((m) => m.userId), ['m1']);

  const invalidConfig = await formTeams({ leaders, members, config: { maxTeamSize: -5 } });
  assert.deepEqual(invalidConfig.teams[0].members.map((m) => m.userId), ['l1']);
  assert.deepEqual(invalidConfig.unassigned.map((m) => m.userId), ['m1']);
});

test('team and channel names are sanitized and unique', async () => {
  const leaders = [
    member('l1', 'Team Leader', profile('EST', { work: ['coding'] }), 'Alice  Smith!'),
    member('l2', 'Team Leader', profile('GMT', { work: ['coding'] }), 'Alice  Smith!'),
  ];
  const { teams } = await formTeams({ leaders, members: [] });
  assert.deepEqual(teams.map((t) => t.teamRole), ['Team Alice Smith!', 'Team Alice Smith! 2']);
  assert.deepEqual(teams.map((t) => t.channelName), ['alice-smith', 'alice-smith-2']);
  for (const team of teams) assert.match(team.channelName, /^[a-z0-9-]{3,50}$/);
});

test('duplicate userIds are deduplicated, keeping the first occurrence', async () => {
  const leaders = [member('1', 'Team Leader', profile('EST', { work: ['coding'] }), 'Alice')];
  const members = [
    member('1', 'Team Member', profile('EST', { work: ['coding'] }), 'Alice'),
    member('2', 'Team Member', profile('EST', { work: ['coding'] }), 'Bob'),
  ];
  const { teams } = await formTeams({ leaders, members });
  assert.deepEqual(teams[0].members.map((m) => m.userId), ['1', '2']);
  assert.equal(teams[0].members[0].isLeader(), true);
});
