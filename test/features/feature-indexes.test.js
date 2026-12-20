import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as teams from '../../src/features/teams/index.js';
import * as roster from '../../src/features/roster/index.js';
import * as marathon from '../../src/features/marathon/index.js';
import * as settings from '../../src/features/settings/index.js';
import * as embedBuilder from '../../src/features/embed-builder/index.js';
import * as matching from '../../src/features/matching/index.js';
import * as profileParsing from '../../src/features/profile-parsing/index.js';

test('feature surfaces expose their use cases and domain', () => {
  assert.equal(typeof teams.createTeam, 'function');
  assert.equal(typeof teams.addMembersToTeam, 'function');
  assert.equal(typeof teams.removeMembersFromTeam, 'function');
  assert.equal(typeof roster.getRoster, 'function');
  assert.equal(typeof roster.submitRemoval, 'function');
  assert.equal(typeof roster.resolveRemoval, 'function');
  assert.equal(typeof roster.buildFellowshipEmbed, 'function');
  assert.equal(typeof marathon.startMarathon, 'function');
  assert.equal(typeof marathon.endMarathon, 'function');
  assert.equal(typeof settings.setSetting, 'function');
  assert.equal(typeof settings.removeSetting, 'function');
  assert.equal(typeof settings.changeAiModel, 'function');
  assert.equal(typeof embedBuilder.createEmbed, 'function');
  assert.equal(typeof embedBuilder.sendEmbed, 'function');
  assert.equal(typeof matching.formTeams, 'function');
  assert.equal(typeof profileParsing.parseProfile, 'function');
  assert.ok(profileParsing.PROVIDER_SPECS.length > 0);
});
