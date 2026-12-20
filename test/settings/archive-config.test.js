import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArchiveConfig, clampKeepMarathons } from '../../src/shared/settings/archive-config.js';
import { buildSettingsHomeV2, buildSettingsArchiveV2 } from '../../src/features/settings/discord/panel.js';

test('archive config falls back to env, then defaults, and clamps retention', () => {
  assert.deepEqual(
    resolveArchiveConfig({ env: { enabled: false } }),
    { enabled: false, keepMarathons: 1 },
  );
  const stored = resolveArchiveConfig({
    stored: { enabled: true, keepMarathons: 2 },
    env: { enabled: false },
  });
  assert.equal(stored.enabled, true);
  assert.equal(stored.keepMarathons, 2);
  assert.equal(clampKeepMarathons(0), 1);
  assert.equal(clampKeepMarathons(99), 10);
  assert.equal(clampKeepMarathons('3'), 3);
});

test('settings home shows archive state and opens the archive panel', () => {
  const home = buildSettingsHomeV2({
    entries: [],
    valuesByKey: {},
    archive: { enabled: true, keepMarathons: 2 },
  });
  const text = JSON.stringify(home);
  assert.match(text, /Enabled · keep 2 marathons in Discord/);
  const controls = [
    ...home.children.filter((child) => child.type === 'row').flatMap((row) => row.components),
    ...home.children.filter((child) => child.type === 'section').map((section) => section.accessory).filter(Boolean),
  ];
  assert.ok(controls.some((control) => control.customId === 'settings:panel:archive'));

  const panel = buildSettingsArchiveV2({ archive: { enabled: false, keepMarathons: 3 } });
  const panelText = JSON.stringify(panel);
  assert.match(panelText, /Archive team channels in Discord/);
  assert.doesNotMatch(panelText, /Transcript images/);
  assert.match(panelText, /▸ Marathons kept in Discord/);
  const footer = panel.children.find((child) => child.type === 'text' && /When a marathon ends/.test(child.content || ''));
  assert.ok(footer);
  for (const line of footer.content.split('\n')) {
    assert.ok(line.replace(/^-# /, '').length <= 75, `line too long: ${line}`);
  }
  const sections = panel.children.filter((child) => child.type === 'section');
  const enabledToggle = sections.find((section) => section.texts[0] === '⇢ Archive team channels in Discord')?.accessory;
  assert.deepEqual(enabledToggle, { type: 'button', customId: 'settings:archive:toggle:enabled', label: 'Off', style: 'secondary' });
  const components = panel.children
    .filter((child) => child.type === 'row')
    .flatMap((row) => row.components);
  const select = components.find((component) => component.customId === 'settings:archive:keep');
  assert.ok(select);
  assert.equal(select.options.length, 10);
  assert.equal(select.options.find((option) => option.default)?.value, '3');
});
