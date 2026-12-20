// Replace a button's actions on the stored embed (parity with Python
// update_button_actions: empty list removes the actions key in storage).

import { NotFoundError } from '../../../shared/errors.js';
import { validateAction } from '../domain/embed-definition.js';

function buttonCustomId(button) {
  return button.customId ?? button.custom_id ?? null;
}

export async function updateButtonActions({ guildId, name, customId, actions, deps }) {
  const { embedRepository } = deps;
  const doc = await embedRepository.findByName(guildId, name);
  if (!doc) throw new NotFoundError(`Embed '${name}' not found.`);
  const buttons = (doc.buttons || []).map((b) => ({ ...b }));
  const button = buttons.find((b) => buttonCustomId(b) === customId);
  if (!button) throw new NotFoundError(`Button '${customId}' not found in embed '${name}'.`);
  for (const action of actions || []) validateAction(action);
  if (actions && actions.length > 0) button.actions = actions;
  else delete button.actions;
  await embedRepository.updateButtons(guildId, name, buttons);
  return { embed: { ...doc, buttons } };
}

export function listButtonActions(doc, customId) {
  const button = (doc?.buttons || []).find((b) => buttonCustomId(b) === customId);
  return button?.actions || [];
}
