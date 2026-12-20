// Embed definition validation (domain).

import { ValidationError } from '../../../shared/errors.js';
import { MAX_EMBED_FIELDS, MAX_BUTTONS_PER_MESSAGE, RESERVED_ID_PREFIXES } from '../../../config/constants.js';

export const BUTTON_STYLES = ['primary', 'secondary', 'success', 'danger', 'link'];
export const ACTION_TYPES = ['roles', 'sendEmbeds', 'editEmbed'];

export function validateAction(action) {
  if (!action || typeof action !== 'object') {
    throw new ValidationError('Action must be an object.');
  }
  if (!ACTION_TYPES.includes(action.type)) {
    throw new ValidationError(`Unknown action type '${action.type}'.`);
  }
  if (action.type === 'roles' && (!['add', 'remove'].includes(action.operation) || !Array.isArray(action.roleIds))) {
    throw new ValidationError('roles action requires operation add|remove and roleIds array.');
  }
  if (action.type === 'sendEmbeds' && (!Array.isArray(action.embedNames) || typeof action.ephemeral !== 'boolean')) {
    throw new ValidationError('sendEmbeds action requires embedNames array and ephemeral boolean.');
  }
  if (action.type === 'editEmbed' && (typeof action.embedName !== 'string' || action.embedName === '')) {
    throw new ValidationError('editEmbed action requires embedName string.');
  }
}

export function validateButton(button, { existingCustomIds = new Set() } = {}) {
  if (!button || typeof button !== 'object') {
    throw new ValidationError('Button must be an object.');
  }
  if (!BUTTON_STYLES.includes(button.style)) {
    throw new ValidationError(`Invalid button style '${button.style}'.`);
  }
  if (button.style === 'link') {
    if (typeof button.url !== 'string' || button.url === '') {
      throw new ValidationError('Link buttons require a url.');
    }
  } else {
    if (typeof button.customId !== 'string' || button.customId === '') {
      throw new ValidationError('Non-link buttons require a customId.');
    }
    if (existingCustomIds.has(button.customId)) {
      throw new ValidationError(`Duplicate customId '${button.customId}'.`);
    }
    if (RESERVED_ID_PREFIXES.some((prefix) => button.customId.startsWith(prefix))) {
      throw new ValidationError(`Button customId '${button.customId}' must not start with a reserved prefix.`);
    }
  }
  if (Array.isArray(button.actions)) {
    for (const action of button.actions) validateAction(action);
  }
}

export function validateEmbedDefinition({ name, config, buttons }) {
  if (typeof name !== 'string' || name.trim() === '') {
    throw new ValidationError('Embed name is required.');
  }
  if (!config || typeof config !== 'object') {
    throw new ValidationError('Embed config must be an object.');
  }
  if (typeof config.title !== 'string') {
    throw new ValidationError('Embed title must be a string.');
  }
  if (typeof config.description !== 'string') {
    throw new ValidationError('Embed description must be a string.');
  }
  if (config.color !== null && !Number.isInteger(config.color)) {
    throw new ValidationError('Embed color must be an integer or null.');
  }
  if (!Array.isArray(config.fields)) {
    throw new ValidationError('Embed fields must be an array.');
  }
  if (config.fields.length > MAX_EMBED_FIELDS) {
    throw new ValidationError(`Embeds support at most ${MAX_EMBED_FIELDS} fields.`);
  }
  if (!Array.isArray(buttons)) {
    throw new ValidationError('Embed buttons must be an array.');
  }
  if (buttons.length > MAX_BUTTONS_PER_MESSAGE) {
    throw new ValidationError(`A message supports at most ${MAX_BUTTONS_PER_MESSAGE} buttons.`);
  }
  const seen = new Set();
  for (const button of buttons) {
    validateButton(button, { existingCustomIds: seen });
    if (button.customId) seen.add(button.customId);
  }
}
