// Update embed definition: require the embed to exist, validate the resulting
// config/buttons, then persist the provided changes only.

import { ConflictError, NotFoundError } from '../../../shared/errors.js';
import { validateEmbedDefinition } from '../domain/embed-definition.js';

export async function updateEmbed({ guildId, name, config, buttons, deps }) {
  const { embedRepository } = deps;
  if (typeof name !== 'string' || name.trim() === '') {
    throw new NotFoundError(`Embed '${name}' not found.`);
  }
  const existing = await embedRepository.findByName(guildId, name);
  if (!existing) {
    throw new NotFoundError(`Embed '${name}' not found.`);
  }
  const newConfig = config === undefined ? existing.config : config;
  const newButtons = buttons === undefined ? existing.buttons : buttons;
  validateEmbedDefinition({ name, config: newConfig, buttons: newButtons });
  if (buttons !== undefined) {
    for (const button of buttons) {
      if (button && typeof button.customId === 'string' && button.customId !== '') {
        if (await embedRepository.customIdExists(guildId, button.customId, { exceptEmbedName: name })) {
          throw new ConflictError(`Button customId '${button.customId}' is already in use.`);
        }
      }
    }
  }
  if (config !== undefined) {
    await embedRepository.updateConfig(guildId, name, config);
  }
  if (buttons !== undefined) {
    await embedRepository.updateButtons(guildId, name, buttons);
  }
  return { embed: { ...existing, config: newConfig, buttons: newButtons } };
}
