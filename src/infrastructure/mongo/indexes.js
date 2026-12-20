// Index creation for all collections. Idempotent; Mongo no-ops on equal specs.

export const INDEX_SPECS = [
  { collection: 'settings', keys: { guildId: 1 }, unique: true },
  { collection: 'teams', keys: { guildId: 1, teamId: 1 }, unique: true },
  { collection: 'teams', keys: { guildId: 1, teamNumber: 1 }, unique: true },
  { collection: 'teams', keys: { 'members.userId': 1 } },
  { collection: 'unregistered_members', keys: { guildId: 1 }, unique: true },
  { collection: 'embeds', keys: { guildId: 1, name: 1 }, unique: true },
  { collection: 'embeds', keys: { guildId: 1, 'buttons.customId': 1 } },
  { collection: 'removal_requests', keys: { guildId: 1, requestId: 1 }, unique: true },
  { collection: 'removal_requests', keys: { guildId: 1, status: 1 } },
];

export async function ensureIndexes(db, collections) {
  for (const spec of INDEX_SPECS) {
    const name = collections?.[spec.collection] || spec.collection;
    await db.collection(name).createIndex(spec.keys, { unique: spec.unique === true });
  }
}
