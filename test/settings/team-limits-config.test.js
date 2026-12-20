import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTeamLimits } from '../../src/shared/settings/team-limits-config.js';
import { buildSettingsHomeV2, buildSettingsTeamLimitsV2 } from '../../src/features/settings/discord/panel.js';

test('team limits fall back to env/defaults and clamp stored values', () => {
  assert.deepEqual(
    resolveTeamLimits({ env: { maxTeamSize: 8, maxLeadersPerTeam: 1 } }),
    { maxTeamSize: 8, maxLeadersPerTeam: 1, maxTeams: 100 },
  );
  assert.deepEqual(
    resolveTeamLimits({ stored: { maxTeamSize: 20, maxLeadersPerTeam: 3 }, env: { maxTeamSize: 8, maxLeadersPerTeam: 1 } }),
    { maxTeamSize: 20, maxLeadersPerTeam: 3, maxTeams: 100 },
  );
  assert.deepEqual(
    resolveTeamLimits({ stored: { maxTeamSize: 999, maxLeadersPerTeam: 0 } }),
    { maxTeamSize: 25, maxLeadersPerTeam: 1, maxTeams: 100 },
  );
});

test('settings home shows team limits and team limits panel renders selects', () => {
  const home = buildSettingsHomeV2({
    entries: [],
    valuesByKey: {},
    teamLimits: { maxTeamSize: 10, maxLeadersPerTeam: 2 },
  });
  const text = JSON.stringify(home);
  assert.match(text, /10 members max · 2 leaders max/);
  const controls = [
    ...home.children.filter((child) => child.type === 'row').flatMap((row) => row.components),
    ...home.children.filter((child) => child.type === 'section').map((section) => section.accessory).filter(Boolean),
  ];
  assert.ok(controls.some((control) => control.customId === 'settings:panel:team_limits'));

  const panel = buildSettingsTeamLimitsV2({ teamLimits: { maxTeamSize: 10, maxLeadersPerTeam: 3 } });
  const selects = panel.children
    .filter((child) => child.type === 'row')
    .flatMap((row) => row.components);
  const size = selects.find((c) => c.customId === 'settings:team_limits:maxTeamSize');
  const leaders = selects.find((c) => c.customId === 'settings:team_limits:maxLeadersPerTeam');
  assert.ok(size);
  assert.ok(leaders);
  assert.equal(size.options.find((o) => o.default)?.value, '10');
  assert.equal(leaders.options.find((o) => o.default)?.value, '3');
});
