// Set/remove a declared setting (channel or category) through the settings repository.

import { ValidationError } from '../../../shared/errors.js';
import { SETTINGS_SCHEMA } from '../../../shared/settings/settings-schema.js';

const SCHEMA_GROUPS = { channel: 'channels', category: 'categories' };

function groupFor(type) {
  return SCHEMA_GROUPS[type] ?? type;
}

function assertValid(type, name) {
  const group = groupFor(type);
  if (!SETTINGS_SCHEMA[group] || !(name in SETTINGS_SCHEMA[group])) {
    throw new ValidationError(`Invalid setting \`${type}.${name}\`.`);
  }
}

async function currentValue(guildId, type, name, settingsRepository) {
  return type === 'channel'
    ? settingsRepository.getChannel(guildId, name)
    : settingsRepository.getCategory(guildId, name);
}

export async function setSetting({ guildId, type, name, id, settingsRepository, mode }) {
  assertValid(type, name);
  if (id === null || id === undefined || id === '') {
    throw new ValidationError('A setting id is required.');
  }
  const existing = await currentValue(guildId, type, name, settingsRepository);
  if (mode === 'add' && existing !== null && existing !== undefined) {
    throw new ValidationError(`Setting \`${type}.${name}\` already exists. Use \`/setting modify\` to change it.`);
  }
  if (mode === 'modify') {
    if (existing === null || existing === undefined) {
      throw new ValidationError(`Setting \`${type}.${name}\` does not exist. Use \`/setting add\` to create it.`);
    }
    if (String(existing) === String(id)) {
      throw new ValidationError('The new ID is the same as the current one. No changes made.');
    }
  }
  if (type === 'channel') {
    await settingsRepository.setChannel(guildId, name, id);
  } else {
    await settingsRepository.setCategory(guildId, name, id);
  }
  return { previous: existing ?? null };
}

export async function removeSetting({ guildId, type, name, settingsRepository }) {
  assertValid(type, name);
  const previous = await currentValue(guildId, type, name, settingsRepository);
  if (type === 'channel') {
    await settingsRepository.setChannel(guildId, name, null);
  } else {
    await settingsRepository.setCategory(guildId, name, null);
  }
  return { removed: previous !== null && previous !== undefined, previous: previous ?? null };
}
