// Delete embed definition.

import { ConflictError, NotFoundError } from '../../../shared/errors.js';

export async function deleteEmbed({ guildId, name, deps }) {
  const { embedRepository } = deps;
  if (typeof name !== 'string' || name.trim() === '') {
    throw new NotFoundError(`Embed '${name}' not found.`);
  }
  const existing = await embedRepository.findByName(guildId, name);
  if (!existing) {
    throw new NotFoundError(`Embed '${name}' not found.`);
  }
  for (const button of existing.buttons || []) {
    if (button && typeof button.customId === 'string' && button.customId !== '') {
      if (await embedRepository.customIdExists(guildId, button.customId, { exceptEmbedName: name })) {
        throw new ConflictError(`Button customId '${button.customId}' is used by another embed.`);
      }
    }
  }
  await embedRepository.delete(guildId, name);
  return { deleted: name };
}
