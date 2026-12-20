// Temp voice channel repository: one document per active temporary
// voice channel. Records are created lazily the first time a user enters
// the "➕・create-channel" lobby (never pre-created at setup) and removed
// when the channel is deleted after becoming empty.

export function createTempVoiceRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'temp_voice_channels');

  return {
    async create(doc) {
      await collection.insertOne(doc);
      return doc;
    },
    async findByChannelId(guildId, channelId) {
      return collection.findOne({ guildId: String(guildId), channelId: String(channelId) });
    },
    async findByOwner(guildId, ownerUserId) {
      return collection.findOne({ guildId: String(guildId), ownerUserId: String(ownerUserId) });
    },
    async findByGuild(guildId) {
      return collection.find({ guildId: String(guildId) }).toArray();
    },
    async update(guildId, channelId, patch) {
      await collection.updateOne(
        { guildId: String(guildId), channelId: String(channelId) },
        { $set: { ...patch, updatedAt: new Date() } },
      );
      return collection.findOne({ guildId: String(guildId), channelId: String(channelId) });
    },
    async updateByOwner(guildId, ownerUserId, patch) {
      await collection.updateOne(
        { guildId: String(guildId), ownerUserId: String(ownerUserId) },
        { $set: { ...patch, updatedAt: new Date() } },
      );
      return collection.findOne({ guildId: String(guildId), ownerUserId: String(ownerUserId) });
    },
    async remove(guildId, channelId) {
      const result = await collection.deleteOne({ guildId: String(guildId), channelId: String(channelId) });
      return Boolean(result?.deletedCount);
    },
  };
}
