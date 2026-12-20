// Removal request repository: durable approve/deny workflow.

export function createRemovalRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'removal_requests');

  async function find(guildId, requestId) {
    return collection.findOne({ guildId: String(guildId), requestId: String(requestId) });
  }

  return {
    findById: find,
    async create(request) {
      return collection.insertOne(request);
    },
    async listPending(guildId) {
      return collection.find({ guildId: String(guildId), status: 'pending' }).toArray();
    },
    async resolve(guildId, requestId, { status, resolvedByUserId }) {
      return collection.updateOne(
        { guildId: String(guildId), requestId: String(requestId), status: 'pending' },
        { $set: { status, resolvedAt: new Date(), resolvedByUserId } },
      );
    },
  };
}
