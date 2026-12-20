import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSettingsListEmbed, buildSettingAddedEmbed, buildSettingModifiedEmbed, buildSettingRemovedEmbed } from '../../src/features/settings/discord/settings-embed.js';

const resolveMention = (type, id) => (id === '222' ? `<#${id}>` : null);

test('list embed groups Categories first with mentions, not-found and not-set states', () => {
  const embed = buildSettingsListEmbed({
    guildName: 'Heavencloude Guild',
    entries: [
      { type: 'channel', name: 'news', value: '222', description: 'The channel for news and challenges messages.' },
      { type: 'channel', name: 'heroes', value: '999', description: 'The channel for heroes posts and messages.' },
      { type: 'category', name: 'marathon', value: null, description: 'The category where new marathon team channels will be created.' },
    ],
    resolveMention,
  });
  assert.equal(embed.title, '⚙️ Settings for Heavencloude Guild');
  assert.equal(embed.description, 'Below are all available settings and their current configuration.');
  assert.equal(embed.color, 0x36393f);
  assert.equal(embed.fields[0].name, '--- Categories ---');
  assert.match(embed.fields[0].value, /\*\*`marathon`\*\*: \*Not Set\*/);
  assert.equal(embed.fields[1].name, '--- Channels ---');
  assert.match(embed.fields[1].value, /\*\*`news`\*\*: <#222> \(`222`\)/);
  assert.match(embed.fields[1].value, /\*\*`heroes`\*\*: \*\*ID:\*\* `999` \(Not Found\)/);
  assert.match(embed.fields[1].value, /\*↳ The channel for news and challenges messages\.\*/);
});

test('list embed with no entries uses the empty-state description', () => {
  const embed = buildSettingsListEmbed({ guildName: 'G', entries: [], resolveMention });
  assert.equal(embed.description, 'There are no settings available to configure yet.');
  assert.deepEqual(embed.fields, []);
});

test('add/modify/remove embeds carry original titles, colors and footers', () => {
  const added = buildSettingAddedEmbed({ type: 'channel', name: 'news', id: '222', mention: '<#222>', userDisplayName: 'Ghost' });
  assert.equal(added.title, '✅ Setting Added');
  assert.equal(added.color, 0x57f287);
  assert.equal(added.footer.text, 'Set by Ghost');

  const modified = buildSettingModifiedEmbed({ type: 'channel', name: 'news', previous: '111', id: '222', mention: '<#222>', userDisplayName: 'Ghost' });
  assert.equal(modified.title, '🔄 Setting Modified');
  assert.ok(modified.fields.some((f) => f.name === 'Previous Value' && f.value === '`111`'));
  assert.equal(modified.footer.text, 'Modified by Ghost');

  const removed = buildSettingRemovedEmbed({ type: 'channel', name: 'news', previous: '222', userDisplayName: 'Ghost' });
  assert.equal(removed.title, '🗑️ Setting Removed');
  assert.equal(removed.description, 'Successfully removed the configuration for `channel.news`.');
  assert.equal(removed.footer.text, 'Removed by Ghost');
});
