// Parse-profile use case: extract structured data from a profile text via the
// AI provider (with fallback models); short texts yield no profile.

import { extractProfileData } from '../infrastructure/ai-client.js';

export async function parseProfile({
  text,
  model,
  provider,
  fetchImpl,
  apiKey,
  apiKeyForModel,
  timeoutMs,
  minTextLength,
  maxAttempts,
  maxTotalAttempts,
  logger,
  sleepImpl,
  randomImpl,
}) {
  return extractProfileData({
    text,
    model,
    provider,
    fetchImpl,
    apiKey,
    apiKeyForModel,
    timeoutMs,
    minTextLength,
    maxAttempts,
    maxTotalAttempts,
    logger,
    sleepImpl,
    randomImpl,
  });
}
