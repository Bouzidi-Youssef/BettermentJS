// One-time migration CLI: legacy Python bot shapes -> target JS schema.
// Usage: node scripts/migrate.js [--apply] [--guild=<id>] [--only=embeds] [--source-db=<name>] [--resolve-discord]

import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { loadEnv } from '../src/config/env.js';
import * as Transforms from './migrate/transforms.js';
import { ensureIndexes } from '../src/infrastructure/mongo/indexes.js';
import { createClient } from '../src/app/client.js';

const COLLECTIONS = ['settings', 'teams', 'unregistered_members', 'embeds', 'removal_requests'];

function parseArgs(argv) {
  const args = { _: [], apply: false, guild: null, resolveDiscord: false, help: false, only: null, sourceDb: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') args.apply = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--resolve-discord') args.resolveDiscord = true;
    else if (arg.startsWith('--guild=')) args.guild = arg.slice('--guild='.length);
    else if (arg === '--guild') { args.guild = argv[++i]; }
    else if (arg.startsWith('--only=')) args.only = arg.slice('--only='.length).split(',').map((x) => x.trim()).filter(Boolean);
    else if (arg === '--only') { args.only = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean); }
    else if (arg.startsWith('--source-db=')) args.sourceDb = arg.slice('--source-db='.length);
    else if (arg === '--source-db') { args.sourceDb = argv[++i]; }
  }
  return args;
}

function usage() {
  console.log('Usage: node scripts/migrate.js [--apply] [--guild=<id>] [--only=<kinds>] [--source-db=<name>] [--resolve-discord]');
  console.log('  --apply           write migrated documents');
  console.log('  --guild=<id>     limit processing to one guild');
  console.log('  --only=<kinds>   only migrate these kinds (e.g. embeds), comma-separated');
  console.log('  --source-db=<n>  read legacy docs from db <n> (default: env DB_NAME); cross-db is embeds-only');
  console.log('  --resolve-discord resolve legacy role/channel names to IDs (needs DISCORD_TOKEN)');
}

async function readAll(db, name) {
  return db.collection(name).find({}).toArray();
}

function filterGuild(docs, guildId) {
  if (!guildId) return docs;
  return docs.filter((doc) => String(doc.guild_id) === guildId);
}

async function resolveTeamRefs(doc, discord) {
  if (!discord) return;
  if (!doc.role_id && doc.team_role) {
    doc.role_id = await resolveRole(discord, doc.team_role);
  }
  if (!doc.channel_id && typeof doc.channel_name === 'string') {
    doc.channel_id = await resolveChannel(discord, doc.channel_name);
  }
}

async function resolveRole(discord, roleName) {
  for (const client of discord.clients) {
    const guilds = await client.guilds.fetch();
    for (const guild of guilds.values()) {
      const role = guild.roles.cache.get(roleName);
      if (role) return String(role.id);
    }
  }
  return null;
}

async function resolveChannel(discord, channelName) {
  for (const client of discord.clients) {
    const guilds = await client.guilds.fetch();
    for (const guild of guilds.values()) {
      const channel = guild.channels.cache.find((ch) => ch.name.toLowerCase() === channelName.toLowerCase());
      if (channel) return String(channel.id);
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { usage(); return; }

  const env = loadEnv();
  const mongoClient = new MongoClient(env.mongo.uri);
  await mongoClient.connect();
  const db = mongoClient.db(env.mongo.dbName);
  const sourceDbName = args.sourceDb || env.mongo.dbName;
  const sourceDb = mongoClient.db(sourceDbName);
  const crossDb = sourceDbName !== env.mongo.dbName;
  if (crossDb && !(args.only && args.only.length === 1 && args.only[0] === 'embeds')) {
    throw new Error('Cross-database migration (--source-db) supports --only=embeds only.');
  }
  const only = args.only && args.only.length ? new Set(args.only) : null;
  const enabled = (kind) => !only || only.has(kind);

  let discord = null;
  if (args.resolveDiscord) {
    const dclient = createClient();
    await dclient.login(env.discord.token);
    discord = dclient;
  }

  const report = {
    settings: { scanned: 0, migrated: 0, skipped: 0, dropped: 0, collisions: 0, unresolved: 0 },
    teams: { scanned: 0, migrated: 0, skipped: 0, dropped: 0, collisions: 0, unresolved: 0 },
    unregistered_members: { scanned: 0, migrated: 0, skipped: 0, dropped: 0, collisions: 0, unresolved: 0 },
    embeds: { scanned: 0, migrated: 0, skipped: 0, dropped: 0, collisions: 0, unresolved: 0 },
    removal_requests: { scanned: 0, migrated: 0, skipped: 0, dropped: 0, collisions: 0, unresolved: 0 },
  };

  const writes = { settings: [], teams: [], unregistered_members: [], embeds: [], removal_requests: [] };

  // settings
  let docs = enabled('settings') ? await readAll(sourceDb, 'settings') : [];
  docs = filterGuild(docs, args.guild);
  for (const doc of docs) {
    report.settings.scanned += 1;
    if (Transforms.isTargetShape('settings', doc)) { report.settings.skipped += 1; continue; }
    const target = Transforms.migrateSettingsDoc(doc);
    if (!target) { report.settings.dropped += 1; continue; }
    report.settings.migrated += 1;
    writes.settings.push({ sourceId: doc._id, doc: target });
  }

  // teams (duplicate team numbers are collisions)
  docs = enabled('teams') ? await readAll(sourceDb, 'teams') : [];
  docs = filterGuild(docs, args.guild);
  if (discord) {
    for (const doc of docs) {
      await resolveTeamRefs(doc, discord);
    }
  }
  const teamNumbers = new Set();
  for (const doc of docs) {
    report.teams.scanned += 1;
    if (Transforms.isTargetShape('teams', doc)) { report.teams.skipped += 1; continue; }
    const target = Transforms.migrateTeamDoc(doc);
    if (!target) { report.teams.dropped += 1; continue; }
    if (target.teamNumber === null || target.teamNumber === undefined || target.teamNumber < 1 || target.teamNumber > 100) {
      report.teams.dropped += 1;
      report.teams.unresolved += 1;
      continue;
    }
    const key = `${target.guildId}:${target.teamNumber}`;
    if (teamNumbers.has(key)) { report.teams.collisions += 1; continue; }
    teamNumbers.add(key);
    report.teams.migrated += 1;
    writes.teams.push({ sourceId: doc._id, doc: target });
  }

  // roster
  docs = enabled('unregistered_members') ? await readAll(sourceDb, 'unregistered_members') : [];
  docs = filterGuild(docs, args.guild);
  for (const doc of docs) {
    report.unregistered_members.scanned += 1;
    if (Transforms.isTargetShape('roster', doc)) { report.unregistered_members.skipped += 1; continue; }
    const target = Transforms.migrateRosterDoc(doc);
    if (!target) { report.unregistered_members.dropped += 1; continue; }
    report.unregistered_members.migrated += 1;
    writes.unregistered_members.push({ sourceId: doc._id, doc: target });
  }

  // embeds (expand nested map into one doc per embed)
  let embedDocs = enabled('embeds') ? await readAll(sourceDb, 'embeds') : [];
  embedDocs = filterGuild(embedDocs, args.guild);
  for (const doc of embedDocs) {
    report.embeds.scanned += 1;
    if (Transforms.isTargetShape('embeds', doc)) { report.embeds.skipped += 1; continue; }
    const targets = Transforms.migrateEmbedDoc(doc) || [];
    if (targets.length === 0) { report.embeds.dropped += 1; continue; }
    Transforms.dedupeEmbedButtonIds(targets);
    report.embeds.migrated += targets.length;
    for (const target of targets) writes.embeds.push({ sourceId: doc._id, doc: target });
  }

  // removal_requests: target docs only
  docs = enabled('removal_requests') ? await readAll(sourceDb, 'removal_requests') : [];
  docs = filterGuild(docs, args.guild);
  for (const doc of docs) {
    report.removal_requests.scanned += 1;
    if (Transforms.isTargetShape('removal_requests', doc)) { report.removal_requests.skipped += 1; continue; }
    report.removal_requests.dropped += 1;
  }

  console.log('Migration report');
  for (const kind of Object.keys(report)) {
    const r = report[kind];
    console.log(`  ${kind}: scanned=${r.scanned} migrated=${r.migrated} skipped=${r.skipped} dropped=${r.dropped} collisions=${r.collisions} unresolved=${r.unresolved}`);
  }

  if (args.apply) {
    for (const kind of ['settings', 'teams', 'unregistered_members', 'removal_requests']) {
      if (writes[kind].length === 0) continue;
      const ops = writes[kind].map(({ sourceId, doc }) => ({
        replaceOne: { filter: { _id: sourceId }, replacement: doc, upsert: false },
      }));
      await db.collection(kind).bulkWrite(ops);
    }
    if (writes.embeds.length > 0) {
      if (crossDb) {
        // Cross-db: upsert targets by natural key, leave the legacy db untouched.
        const ops = writes.embeds.map(({ doc }) => ({
          replaceOne: {
            filter: { guildId: doc.guildId, name: doc.name },
            replacement: doc,
            upsert: true,
          },
        }));
        await db.collection('embeds').bulkWrite(ops);
      } else {
        const insertOps = writes.embeds.map(({ doc }) => ({ insertOne: { document: doc } }));
        const deleteOps = writes.embeds.map(({ sourceId }) => ({ deleteOne: { filter: { _id: sourceId } } }));
        await db.collection('embeds').bulkWrite([...insertOps, ...deleteOps]);
      }
    }
    await ensureIndexes(db);
  }

  await mongoClient.close();
  if (discord) await discord.destroy();
}

import { pathToFileURL } from 'node:url';

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Migration failed: ${error && error.stack ? error.stack : String(error)}`);
    process.exit(1);
  });
}

