// List declared settings with their current values.

import { SETTINGS_SCHEMA, SETTINGS_DESCRIPTIONS } from '../../../shared/settings/settings-schema.js';

export async function listSettings({ guildId, settingsRepository }) {
  const entries = [];
  for (const [groupKey, fields] of Object.entries(SETTINGS_SCHEMA)) {
    const type = groupKey === 'channels' ? 'channel' : 'category';
    for (const name of Object.keys(fields)) {
      let value = null;
      if (type === 'channel') {
        value = await settingsRepository.getChannel(guildId, name);
      } else {
        value = await settingsRepository.getCategory(guildId, name);
      }
      entries.push({ type, name, value, description: SETTINGS_DESCRIPTIONS[groupKey]?.[name] ?? '' });
    }
  }
  return entries;
}
