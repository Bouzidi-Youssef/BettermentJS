// Team validation helpers (parity with TeamValidator.format_and_validate_channel_name).

import { ValidationError } from '../../../shared/errors.js';

export function formatAndValidateChannelName(channelName, { min = 3, max = 50 } = {}) {
  const formatted = String(channelName)
    .toLowerCase()
    .replace(/ /g, '-')
    .replace(/[^a-z0-9-]/g, '');
  if (!(formatted.length >= min && formatted.length <= max)) {
    throw new ValidationError(`Channel name must be ${min}-${max} alphanumeric characters or hyphens.`);
  }
  return formatted;
}

export function validateTeamNumber(number, max = 100) {
  if (!Number.isInteger(number) || number < 1 || number > max) {
    throw new ValidationError(`Team number must be between 1 and ${max}.`);
  }
  return number;
}
