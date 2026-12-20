// Embed repository: one document per embed, target schema.
// Buttons keep their user-defined customIds; a per-guild customId index is
// advisory and uniqueness is enforced by the embed use cases.

export function createEmbedRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'embeds');

  return {
    async list(guildId) {
      return collection.find({ guildId: String(guildId) }).toArray();
    },
    async findByName(guildId, name) {
      return collection.findOne({ guildId: String(guildId), name });
    },
    async findButtonByCustomId(guildId, customId) {
      const docs = await this.list(guildId);
      for (const doc of docs) {
        for (const button of doc.buttons || []) {
          if (button.customId === customId) return { embed: doc, button };
        }
      }
      return null;
    },
    async customIdExists(guildId, customId, { exceptEmbedName = null } = {}) {
      const docs = await this.list(guildId);
      for (const doc of docs) {
        if (doc.name === exceptEmbedName) continue;
        for (const button of doc.buttons || []) {
          if (button.customId === customId) return true;
        }
      }
      return false;
    },
    async loadButtonIndex(guildId) {
      const index = new Map();
      const docs = await this.list(guildId);
      for (const doc of docs) {
        for (const button of doc.buttons || []) {
          if (button.customId) index.set(button.customId, { embedName: doc.name, button });
        }
      }
      return index;
    },
    async insert(doc) {
      return collection.insertOne(doc);
    },
    async updateConfig(guildId, name, config) {
      return collection.updateOne(
        { guildId: String(guildId), name },
        { $set: { config } },
      );
    },
    async updateButtons(guildId, name, buttons) {
      return collection.updateOne(
        { guildId: String(guildId), name },
        { $set: { buttons } },
      );
    },
    async updateChannels(guildId, name, channels) {
      return collection.updateOne(
        { guildId: String(guildId), name },
        { $set: { channels: (channels || []).map(String), updatedAt: new Date() } },
      );
    },
    async delete(guildId, name) {
      return collection.deleteOne({ guildId: String(guildId), name });
    },
  };
}
