// Roster repository: single document per guild with one `members` map
// and a `kind: 'leader' | 'member'` per entry.

export function createRosterRepository({ db, collectionName }) {
  const collection = db.collection(collectionName || 'unregistered_members');

  async function findDoc(guildId) {
    return collection.findOne({ guildId: String(guildId) });
  }

  async function get(guildId) {
    const doc = await findDoc(guildId);
    if (!doc) return { guildId: String(guildId), members: {}, updatedAt: null };
    return doc;
  }

  return {
    get,
    async findMember(guildId, userId) {
      const doc = await get(guildId);
      return doc.members?.[String(userId)] ?? null;
    },
    async upsertMember(guildId, userId, member) {
      const doc = await get(guildId);
      const record = {
        userId: String(userId),
        username: member.username,
        displayName: member.displayName,
        kind: member.kind,
        // Standing drives Reflect/assign classification ('Team Leader' |
        // 'Team Member' | 'Unregistered'); kind alone cannot distinguish
        // a fled Unregistered user from an available Team Member.
        ...(member.roleTitle ? { roleTitle: member.roleTitle } : {}),
        profile: member.profile || {},
        updatedAt: new Date(),
      };
      const members = { ...(doc.members || {}) };
      members[String(userId)] = record;
      await collection.updateOne(
        { guildId: String(guildId) },
        { $set: { members: members, updatedAt: new Date() } },
        { upsert: true },
      );
      return record;
    },
    async removeMember(guildId, userId) {
      const doc = await get(guildId);
      if (!doc || !doc.members || !(String(userId) in doc.members)) return false;
      const members = { ...doc.members };
      delete members[String(userId)];
      await collection.updateOne(
        { guildId: String(guildId) },
        { $set: { members, updatedAt: new Date() } },
        { upsert: true },
      );
      return true;
    },
  };
}
