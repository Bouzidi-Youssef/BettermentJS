// In-memory customId -> button cache per guild. Loaded from the repository
// at startup and refreshed on writes; already-sent embed buttons keep
// working without any sent-message logging.

export function createButtonRegistry({ embedRepository }) {
  const guilds = new Map();

  async function loadGuild(guildId) {
    const index = await embedRepository.loadButtonIndex(guildId);
    guilds.set(String(guildId), index);
    return index;
  }

  return {
    loadGuild,
    async ensureGuild(guildId) {
      const key = String(guildId);
      if (!guilds.has(key)) return loadGuild(key);
      return guilds.get(key);
    },
    async get(guildId, customId) {
      const key = String(guildId);
      let index = guilds.get(key);
      if (!index) index = await loadGuild(key);
      if (index.has(customId)) return index.get(customId);
      const found = await embedRepository.findButtonByCustomId(guildId, customId);
      if (found) {
        index.set(customId, { embedName: found.embed.name, button: found.button });
        return index.get(customId);
      }
      return null;
    },
    invalidateGuild(guildId) {
      guilds.delete(String(guildId));
    },
    async refreshGuild(guildId) {
      return loadGuild(guildId);
    },
    has(guildId, customId) {
      return Boolean(guilds.get(String(guildId))?.has(customId));
    },
  };
}
