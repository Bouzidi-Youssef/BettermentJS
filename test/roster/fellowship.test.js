import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFellowshipEmbed, buildFellowshipButtons, buildFellowshipView } from '../../src/features/roster/application/fellowship.js';

const team = {
  teamRole: 'Team 1',
  channelName: 'team-one',
  members: {
    u1: { userId: 'u1', displayName: 'Alice', roleTitle: 'Team Leader' },
    u2: { userId: 'u2', displayName: 'Bob', roleTitle: 'Team Leader' },
    u3: { userId: 'u3', displayName: 'Carol', roleTitle: 'Team Member' },
  },
};

test('buildFellowshipEmbed uses neutral copy', () => {
  const embed = buildFellowshipEmbed({ team, marathonActive: false });
  assert.equal(embed.title, '');
  assert.equal(embed.color, 0x242429);
  const expected = [
    '```',
    '✦ TEAM ROSTER ✦',
    '',
    'Team 1 (team-one)',
    'Marathon Inactive',
    '',
    '☥ Leadership:',
    '  ▸ Alice - Leader',
    '  ▸ Bob - Second-Commander',
    '',
    '☥ Members:',
    '  • Carol',
    '',
    'Use the tools below to guide your team',
    '```',
  ].join('\n');
  assert.equal(embed.description, expected);
});

test('buildFellowshipEmbed reflects marathon status and empty sections', () => {
  const empty = { teamRole: 'Team 2', channelName: 'team-two', members: {} };
  const embed = buildFellowshipEmbed({ team: empty, marathonActive: true });
  assert.ok(embed.description.includes('Team 2 (team-two)'));
  assert.ok(embed.description.includes('Active in Marathon'));
  assert.ok(embed.description.includes('  ▸ No leaders assigned'));
  assert.ok(embed.description.includes('  • No members in the team'));
});

test('buildFellowshipButtons keeps only Remove Member and Rename Channel', () => {
  const buttons = buildFellowshipButtons();
  assert.deepEqual(buttons.map((b) => b.label), ['Remove Member', 'Rename Channel']);
  assert.equal(buttons[0].style, 'danger');
  assert.equal(buttons[1].style, 'secondary');
  assert.equal(buttons[0].emoji.name, 'remove4');
  assert.equal(buttons[1].emoji.name, 'edit2');
});

test('buildFellowshipView exposes only regular members', () => {
  const view = buildFellowshipView({ team });
  assert.deepEqual(view.regularMembers.map((m) => m.userId), ['u3']);
  assert.equal(view.buttons.length, 2);
});
