// embed-builder feature public surface.

export * from './domain/embed-definition.js';
export { createEmbed } from './application/create-embed.js';
export { updateEmbed } from './application/update-embed.js';
export { deleteEmbed } from './application/delete-embed.js';
export { listEmbeds } from './application/list-embeds.js';
export { sendEmbed } from './application/send-embed.js';
export { runButtonAction } from './application/run-button-action.js';
export { renameEmbed } from './application/rename-embed.js';
export { createButtonRegistry } from './infrastructure/button-registry.js';
export { createDiscordEmbedSender, buttonsToComponents, cleanEmbedConfig } from './infrastructure/discord-sender.js';
export { createEmbedBuilderHandlers } from './discord/components.js';
export { updateButtonActions, listButtonActions } from './application/update-button-actions.js';
export { calculateEmbedCharCount, getCompatibleEmbeds, MAX_MESSAGE_CHARS } from './domain/embed-compatibility.js';
export { createEditorSession, buildEditorComponents, buildEditorPayload, buildEditorModal, parseEmbedColor, parseEmbedTimestamp, validateButtonSubmission, parseEmojiInput } from './discord/editor.js';
