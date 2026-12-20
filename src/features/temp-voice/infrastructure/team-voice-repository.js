// Team voice channel repository: one shared voice channel per team.
// Created lazily when a team member joins the team-voice lobby; reused after.

export function createTeamVoiceRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'team_voice_channels');

  return {
    async create(doc) {
      await collection.insertOne(doc);
      return doc;
    },
    async findByChannelId(guildId, channelId) {
      return collection.findOne({ guildId: String(guildId), channelId: String(channelId) });
    },
    async findByTeamId(guildId, teamId) {
      return collection.findOne({ guildId: String(guildId), teamId: String(teamId) });
    },
    async update(guildId, channelId, patch) {
      await collection.updateOne(
        { guildId: String(guildId), channelId: String(channelId) },
        { $set: { ...patch, updatedAt: new Date() } },
      );
      return collection.findOne({ guildId: String(guildId), channelId: String(channelId) });
    },
    async updateByTeamId(guildId, teamId, patch) {
      await collection.updateOne(
        { guildId: String(guildId), teamId: String(teamId) },
        { $set: { ...patch, updatedAt: new Date() } },
      );
      return collection.findOne({ guildId: String(guildId), teamId: String(teamId) });
    },
    async remove(guildId, channelId) {
      const result = await collection.deleteOne({ guildId: String(guildId), channelId: String(channelId) });
      return Boolean(result?.deletedCount);
    },
  };
}
