// List embed definitions for a guild.

export async function listEmbeds({ guildId, deps }) {
  const { embedRepository } = deps;
  const embeds = await embedRepository.list(guildId);
  return { embeds };
}
