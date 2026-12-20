// Rename an embed definition: insert under the new name, then delete the old.

import { ConflictError, NotFoundError } from '../../../shared/errors.js';

export async function renameEmbed({ guildId, name, newName, deps }) {
  const { embedRepository } = deps;
  const existing = await embedRepository.findByName(guildId, name);
  if (!existing) {
    throw new NotFoundError(`Embed '${name}' not found.`);
  }
  if (typeof newName !== 'string' || newName.trim() === '') {
    throw new NotFoundError('A new embed name is required.');
  }
  if (newName === name) return { embed: existing };
  const clash = await embedRepository.findByName(guildId, newName);
  if (clash) {
    throw new ConflictError(`Embed '${newName}' already exists.`);
  }
  const renamed = { ...existing, name: newName, updatedAt: new Date() };
  await embedRepository.insert(renamed);
  await embedRepository.delete(guildId, name);
  return { embed: renamed };
}
