import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createScoringEngine,
  createCategoryMatcher,
  baseDomainKeywords,
  findBestTeams,
} from '../../src/features/matching/index.js';

const scoring = createScoringEngine({
  categoryMatcher: createCategoryMatcher(baseDomainKeywords),
  embedder: null,
});

const profile = (timezone, category) => ({ timezone, category, goals: [], habits: [] });
const member = (userId, roleTitle, memberProfile) => ({
  userId,
  displayName: userId,
  roleTitle,
  isLeader: () => roleTitle === 'Team Leader',
  profile: memberProfile,
});

test('teamFit averages timezone and category fit over every profiled member', () => {
  const seeker = scoring.prepareMemberProfile(profile('EST', { work: ['coding'] }));
  const summary = scoring.summarizeTeam([
    profile('EST', { work: ['coding'] }),
    profile('PST', { work: ['coding'] }),
    {}, // unparsed member is omitted, not counted as zero
  ]);
  assert.equal(summary.profileCount, 2);
  const fit = scoring.teamFit(seeker, summary);
  assert.ok(Math.abs(fit.tzScore - (1 + 2 / 3) / 2) < 1e-12);
  assert.ok(Math.abs(fit.catScore - 1) < 1e-12);
});

test('teamFit reflects partial team coverage instead of leader-only match', () => {
  const seeker = scoring.prepareMemberProfile(profile('EST', { work: ['coding'] }));
  const summary = scoring.summarizeTeam([
    profile('EST', { work: ['coding'] }),
    profile('EST', { business_and_finance: ['career_and_economics'] }),
  ]);
  const fit = scoring.teamFit(seeker, summary);
  assert.equal(fit.tzScore, 1);
  // One of two members covers coding in both sub-category and domain: 0.5.
  assert.ok(Math.abs(fit.catScore - 0.5) < 1e-12);
});

test('findBestTeams includes leaderless teams', async () => {
  const team = {
    teamRole: 'Team 4',
    members: [
      member('m1', 'Team Member', profile('EST', { work: ['coding'] })),
      member('m2', 'Team Member', profile('EST', { work: ['coding'] })),
    ],
  };
  const recommendations = await findBestTeams({
    memberProfile: { profile: profile('EST', { work: ['coding'] }) },
    teams: [team],
  });
  assert.deepEqual(recommendations, [{ team_name: 'Team 4', score: 'TZ: 1.00, Cat: 1.00' }]);
});

test('findBestTeams skips teams with no profiled members', async () => {
  const teams = [
    { teamRole: 'Team 1', members: [member('m1', 'Team Member', {})] },
    { teamRole: 'Team 2', members: [] },
  ];
  const recommendations = await findBestTeams({
    memberProfile: { profile: profile('EST', { work: ['coding'] }) },
    teams,
  });
  assert.deepEqual(recommendations, []);
});
