import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_DEFINITIONS, moderatorOnlyCommandNames } from '../../src/app/commands.js';
import { isModerator, isTeamLeader } from '../../src/shared/permissions/permission-service.js';

test('command definitions include only the kept slash commands and moderator guards', () => {
  const names = COMMAND_DEFINITIONS.map((c) => c.name);
  assert.deepEqual(names, ['setup', 'wipe', 'sync', 'marathon_status']);
  const modOnly = moderatorOnlyCommandNames();
  for (const name of names) assert.equal(modOnly.has(name), true, `${name} should be moderator-only`);

  const wipe = COMMAND_DEFINITIONS.find((c) => c.name === 'wipe');
  assert.equal(wipe.options.find((o) => o.name === 'confirm').required, true);
  assert.equal(wipe.options.find((o) => o.name === 'keep').required, false);
  const marathon = COMMAND_DEFINITIONS.find((c) => c.name === 'marathon_status');
  assert.ok(marathon.options.some((o) => o.name === 'set_active'));
});

test('permission service recognizes owner/admin/moderator role', () => {
  assert.equal(isModerator({ isOwner: true }), true);
  assert.equal(isModerator({ permissions: { administrator: true } }), true);
  assert.equal(isModerator({ roles: [{ name: 'Mod' }] }, { moderatorRoleNames: ['Mod'] }), true);
  assert.equal(isModerator({ roles: [{ name: 'User' }] }, { moderatorRoleNames: ['Mod'] }), false);
  assert.equal(isModerator(null), false);
});

test('isTeamLeader checks the team member role', () => {
  const team = { members: { 'u1': { roleTitle: 'Team Leader' }, 'u2': { roleTitle: 'Team Member' } } };
  assert.equal(isTeamLeader({ id: 'u1' }, team), true);
  assert.equal(isTeamLeader({ id: 'u2' }, team), false);
  assert.equal(isTeamLeader({ id: 'u3' }, team), false);
});
