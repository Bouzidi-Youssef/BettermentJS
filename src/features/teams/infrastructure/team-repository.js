// Team repository: single document per team, target schema.

export function createTeamRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'teams');

  async function find(guildId) {
    return collection.find({ guildId: String(guildId) }).toArray();
  }

  return {
    find,
    async count(guildId) {
      const filter = guildId == null ? {} : { guildId: String(guildId) };
      return collection.countDocuments(filter);
    },
    async countAll() {
      return collection.countDocuments({});
    },
    async findByNumber(guildId, teamNumber) {
      return collection.findOne({ guildId: String(guildId), teamNumber });
    },
    async findByTeamId(guildId, teamId) {
      return collection.findOne({ guildId: String(guildId), teamId });
    },
    async findById(guildId, teamId) {
      return collection.findOne({ guildId: String(guildId), teamId });
    },
    async findByMember(guildId, userId) {
      return collection.findOne({ guildId: String(guildId), [`members.${String(userId)}`]: { $exists: true } });
    },
    async findByChannelId(guildId, channelId) {
      return collection.findOne({ guildId: String(guildId), channelId });
    },
    async findByRoleId(guildId, roleId) {
      return collection.findOne({ guildId: String(guildId), roleId });
    },
    async insert(doc) {
      return collection.insertOne(doc);
    },
    async updateMembers(guildId, teamId, members) {
      return collection.updateOne(
        { guildId: String(guildId), teamId },
        { $set: { members } },
      );
    },
    async setOwner(guildId, teamId, ownerUserId) {
      return collection.updateOne(
        { guildId: String(guildId), teamId },
        { $set: { ownerUserId: ownerUserId != null ? String(ownerUserId) : null } },
      );
    },
    async setChannelName(guildId, teamId, channelName) {
      return collection.updateOne(
        { guildId: String(guildId), teamId },
        { $set: { channelName: channelName } },
      );
    },
    async setTeamNumber(guildId, teamId, teamNumber) {
      return collection.updateOne(
        { guildId: String(guildId), teamId },
        { $set: { teamNumber } },
      );
    },
    async setDiscordRefs(guildId, teamId, refs) {
      return collection.updateOne(
        { guildId: String(guildId), teamId },
        { $set: refs },
      );
    },
    async delete(guildId, teamId) {
      return collection.deleteOne({ guildId: String(guildId), teamId });
    },
  };
}
