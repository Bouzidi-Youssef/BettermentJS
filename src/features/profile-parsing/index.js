// profile-parsing feature public surface.

export { parseProfile } from './application/parse-profile.js';
export {
  PROVIDER_SPECS,
  resolveModelSpec,
  buildProfilePrompt,
  parseAiResponse,
  callProvider,
  extractProfileData,
  buildProviderCandidates,
} from './infrastructure/ai-client.js';
export { createParseQueue } from './infrastructure/parse-queue.js';
export { getEmbedder, createEmbeddingsAdapter } from './infrastructure/embeddings.js';
export { handleProfileParsing } from './application/handle-reaction.js';
export { createReactionListener } from './discord/reaction-listener.js';
