// Change the active AI model (validates against provider specs).

import { ValidationError } from '../../../shared/errors.js';
import { resolveModelSpec } from '../../profile-parsing/infrastructure/ai-client.js';

export async function changeAiModel({ guildId, model, settingsRepository }) {
  const spec = resolveModelSpec(model); // throws ValidationError for unknown models
  await settingsRepository.setAiModel(guildId, model);
  return spec;
}
