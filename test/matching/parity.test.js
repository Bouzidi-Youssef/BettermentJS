import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  parseToUtcOffset,
  timezoneCompatibility,
  createCategoryMatcher,
  createScoringEngine,
  formTeams,
  findBestTeams,
  baseDomainKeywords,
} from '../../src/features/matching/index.js';

const fixturePath = fileURLToPath(new URL('../support/fixtures/parity-oracle.json', import.meta.url));
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));

test('timezone parse matches the Python oracle', () => {
  for (const { input, offset } of fixture.timezone_parse) {
    assert.equal(parseToUtcOffset(input), offset, `input ${JSON.stringify(input)}`);
  }
});

test('timezone compatibility matches the Python oracle', () => {
  for (const { a, b, score } of fixture.timezone_compat) {
    const actual = timezoneCompatibility(a, b);
    assert.ok(Math.abs(actual - score) < 1e-12, `a=${a} b=${b} expected ${score} got ${actual}`);
  }
});

test('category matcher reproduces keyword map, scores and top categories', () => {
  const matcher = createCategoryMatcher(baseDomainKeywords);
  assert.deepEqual(Object.keys(baseDomainKeywords).length, 7);
  // keyword map spot check: 'run' maps to fitness:running etc.
  const scored = matcher.getScoredCategories('run a marathon');
  assert.ok(scored.has('health_and_fitness:physical_health'));
  for (const { text, all } of fixture.category_top) {
    const scores = matcher.getScoredCategories(text);
    // compare sets of categories and values (order of equal scores is not stable in Python)
    assert.deepEqual([...scores.keys()].sort(), [...all.map(([c]) => c)].sort(), `text ${JSON.stringify(text)}`);
    for (const [category, value] of all) {
      assert.ok(Math.abs((scores.get(category) || 0) - value) < 1e-12, `text ${JSON.stringify(text)} category ${category}`);
    }
  }
});

test('categorical score, similarity bonuses and member categories match the oracle', () => {
  const matcher = createCategoryMatcher(baseDomainKeywords);
  const engine = createScoringEngine({ categoryMatcher: matcher });
  for (const { a, b, score } of fixture.categorical_score) {
    const actual = engine.categoricalScore(new Set(a), new Set(b));
    assert.ok(Math.abs(actual - score) < 1e-12, `expected ${score} got ${actual}`);
  }
  for (const { matrix, score } of fixture.similarity_bonuses) {
    const actual = engine.applySimilarityBonuses(matrix);
    assert.ok(Math.abs(actual - score) < 1e-12, `expected ${score} got ${actual}`);
  }
  for (const { profile, categories } of fixture.member_categories) {
    const actual = engine.memberCategories(profile);
    assert.deepEqual([...actual].sort(), [...categories].sort(), `profile ${JSON.stringify(profile)}`);
  }
});

function makeMembers() {
  return [
    { userId: '1', displayName: 'Alice', roleTitle: 'Team Leader', profile: { timezone: 'EST', category: { fitness: ['running'] }, goals: [], habits: [] } },
    { userId: '2', displayName: 'Bob', roleTitle: 'Team Member', profile: { timezone: 'EST', category: { fitness: ['running'] }, goals: [], habits: [] } },
    { userId: '3', displayName: 'Carol', roleTitle: 'Team Member', profile: { timezone: 'EST', category: { work: ['coding'] }, goals: [], habits: [] } },
    { userId: '4', displayName: 'Dave', roleTitle: 'Team Leader', profile: { timezone: 'GMT', category: { work: ['coding'] }, goals: [], habits: [] } },
    { userId: '5', displayName: 'Erin', roleTitle: 'Team Member', profile: { timezone: 'GMT', category: { work: ['coding'] }, goals: [], habits: [] } },
    { userId: '6', displayName: 'Frank', roleTitle: 'Team Member', profile: { timezone: 'PST', category: { fitness: ['running'] }, goals: [], habits: [] } },
    { userId: '7', displayName: 'Grace', roleTitle: 'Team Leader', profile: { timezone: 'PST', category: { music: ['guitar'] }, goals: [], habits: [] } },
  ];
}

test('formation phase 2/4 results match the Python oracle', async () => {
  const members = makeMembers();
  const { teams, unassigned } = await formTeams({
    leaders: members.filter((m) => m.roleTitle === 'Team Leader'),
    members: members.filter((m) => m.roleTitle !== 'Team Leader'),
  });
  assert.deepEqual(
    teams.map((t) => [t.teamRole, t.members.map((m) => m.userId)]),
    [
      ['Team Alice', ['1', '2', '6']],
      ['Team Dave', ['4', '5']],
      ['Team Grace', ['7', '3']],
    ],
    'team groupings',
  );
  assert.deepEqual(unassigned.map((m) => m.userId), []);
});

test('findBestTeams scores the whole team (all members, leaderless included)', async () => {
  const members = makeMembers();
  const { teams } = await formTeams({
    leaders: members.filter((m) => m.roleTitle === 'Team Leader'),
    members: members.filter((m) => m.roleTitle !== 'Team Leader'),
  });
  const recommendations = await findBestTeams({
    memberProfile: { profile: { timezone: 'EST', category: { work: ['coding'] }, goals: [], habits: [] } },
    teams,
  });
  // Deliberately diverges from the legacy leader-only Python oracle:
  // Alice (EST, EST, PST) averages 0.89 timezone; Grace's member Carol adds
  // coding so the team scores 0.50 interests; Dave's two GMT coders match 1.00.
  assert.deepEqual(recommendations, [
    { team_name: 'Team Alice', score: 'TZ: 0.89, Cat: 0.00' },
    { team_name: 'Team Grace', score: 'TZ: 0.83, Cat: 0.50' },
    { team_name: 'Team Dave', score: 'TZ: 0.44, Cat: 1.00' },
  ]);
});
