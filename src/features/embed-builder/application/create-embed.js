// Create embed definition: validate, check uniqueness (name + button customIds), insert.

import { ConflictError, ValidationError } from '../../../shared/errors.js';
import { validateEmbedDefinition } from '../domain/embed-definition.js';

export async function createEmbed({ guildId, name, config, buttons, deps }) {
  const { embedRepository } = deps;
  if (typeof name !== 'string' || name.trim() === '') {
    throw new ValidationError('Embed name is required.');
  }
  const existing = await embedRepository.findByName(guildId, name);
  if (existing) {
    throw new ConflictError(`Embed '${name}' already exists.`);
  }
  const finalButtons = Array.isArray(buttons) ? buttons : [];
  validateEmbedDefinition({ name, config, buttons: finalButtons });
  for (const button of finalButtons) {
    if (button && typeof button.customId === 'string' && button.customId !== '') {
      if (await embedRepository.customIdExists(guildId, button.customId)) {
        throw new ConflictError(`Button customId '${button.customId}' is already in use.`);
      }
    }
  }
  const now = new Date();
  const doc = {
    guildId: String(guildId),
    name,
    config,
    buttons: finalButtons,
    createdAt: now,
    updatedAt: now,
  };
  await embedRepository.insert(doc);
  return { embed: doc };
}
