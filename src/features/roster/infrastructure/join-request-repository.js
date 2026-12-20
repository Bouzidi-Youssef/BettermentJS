// Join request repository: durable petition workflow (pending until a
// team leader or moderator accepts/denies). Mirrors removal requests.

export function createJoinRequestRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'join_requests');

  return {
    async create(request) {
      return collection.insertOne(request);
    },
    async findById(guildId, requestId) {
      return collection.findOne({ guildId: String(guildId), requestId: String(requestId) });
    },
    // DM button clicks carry no guild context; requestIds are unguessable
    // UUIDs, so a global lookup is safe for resolving the acting guild.
    async findByRequestId(requestId) {
      return collection.findOne({ requestId: String(requestId) });
    },
    async findPending(guildId, teamId, seekerUserId) {
      return collection.findOne({
        guildId: String(guildId),
        teamId,
        seekerUserId: String(seekerUserId),
        status: 'pending',
      });
    },
    async resolve(guildId, requestId, { status, resolvedByUserId }) {
      return collection.updateOne(
        { guildId: String(guildId), requestId: String(requestId), status: 'pending' },
        { $set: { status, resolvedAt: new Date(), resolvedByUserId } },
      );
    },
    async setBackupMessage(guildId, requestId, { channelId, messageId }) {
      return collection.updateOne(
        { guildId: String(guildId), requestId: String(requestId) },
        { $set: { backupChannelId: channelId ? String(channelId) : null, backupMessageId: messageId ? String(messageId) : null } },
      );
    },
    async recordVote(guildId, requestId, userId, vote) {
      return collection.updateOne(
        { guildId: String(guildId), requestId: String(requestId), status: 'pending' },
        { $set: { [`votes.${String(userId)}`]: vote } },
      );
    },
  };
}
