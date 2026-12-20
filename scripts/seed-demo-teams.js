// Seed demo teams so team deletion / renumbering can be previewed without
// real accounts. Demo data only: fake userIds are not real Discord users, so
// Discord-side actions on them (role assignment etc.) simply no-op.
//
// Usage:
//   node scripts/seed-demo-teams.js [--count=<n>] [--guild=<id>]
//   node scripts/seed-demo-teams.js --remove   (delete the seeded teams)

import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { ROLE_NAMES } from '../src/config/constants.js';
import { createLogger } from '../src/shared/logger.js';
import { connectMongo } from '../src/shared/mongo/connection.js';
import { createContainer } from '../src/app/container.js';
import { pathToFileURL } from 'node:url';

const TIMEZONES = ['EST', 'CET', 'GMT', 'PST', 'CEST', 'AEST'];

const DEMO_ROSTERS = [
  { channelName: 'night-owls', leader: 'Aria Stonesong', members: ['Bram Ironfield', 'Cleo Duskmere', 'Dorian Hale'] },
  { channelName: 'iron-wolves', leader: 'Elowen Hart', members: ['Finn Rookwood', 'Gaia Thorn', 'Hugo Vale'] },
  { channelName: 'duskmere-crew', leader: 'Iris Fenwick', members: ['Jace Marlowe', 'Kira Solenne', 'Leon Brask'] },
  { channelName: 'hale-storm', leader: 'Mara Quill', members: ['Nils Ember', 'Ola Rune', 'Petar Voss'] },
  { channelName: 'ember-fall', leader: 'Quinn Aldous', members: ['Rhea Calloway', 'Silas Durn', 'Tessa Wren'] },
  { channelName: 'frost-archive', leader: 'Uma Castellan', members: ['Viktor Sorin', 'Wren Halloway', 'Yara Fen'] },
];

const TEAM_ID_PREFIX = 'demo-team-';

function fakeUsername(displayName) {
  return displayName.toLowerCase().replace(/\s+/g, '.');
}

function makeIdFactory() {
  let counter = 0;
  return () => {
    counter += 1;
    return `998${String(counter).padStart(15, '0')}`;
  };
}

function parseArgs(argv) {
  const args = { remove: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--remove') args.remove = true;
    else if (arg.startsWith('--guild=')) args.guildId = arg.slice('--guild='.length);
    else if (arg === '--guild') { args.guildId = argv[i + 1]; i += 1; }
    else if (arg.startsWith('--count=')) args.count = Number(arg.slice('--count='.length));
    else if (arg === '--count') { args.count = Number(argv[i + 1]); i += 1; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  const logger = createLogger('seed-teams', { level: env.runtime.logLevel });
  const mongo = await connectMongo({ uri: env.mongo.uri, dbName: env.mongo.dbName, logger });
  try {
    const container = createContainer({ env, db: mongo.db, logger });
    const { teams: teamRepository, settings: settingsRepository } = container.repositories;

    let guildId = args.guildId ? String(args.guildId) : null;
    if (!guildId) {
      const settingsCollection = mongo.db.collection(container.collections.settings);
      const doc = await settingsCollection.findOne({}, { projection: { guildId: 1 } });
      guildId = doc?.guildId ? String(doc.guildId) : null;
    }
    if (!guildId) {
      console.error('No guild found. Run the bot once (or /setup) so a settings document exists, or pass --guild=<id>.');
      process.exitCode = 1;
      return;
    }

    const existing = (await teamRepository.find(guildId)) || [];

    if (args.remove) {
      const seeded = existing.filter((team) => String(team.teamId).startsWith(TEAM_ID_PREFIX));
      for (const team of seeded) {
        await teamRepository.delete(guildId, team.teamId);
      }
      console.log(`Removed ${seeded.length} seeded team(s) from guild ${guildId}.`);
      return;
    }

    const requested = Number.isFinite(args.count) && args.count > 0 ? Math.floor(args.count) : 4;
    const count = Math.min(requested, DEMO_ROSTERS.length);
    if (requested > count) {
      console.log(`Only ${DEMO_ROSTERS.length} demo rosters defined; seeding ${count}.`);
    }

    const startNumber = existing.reduce((max, team) => Math.max(max, team.teamNumber || 0), 0) + 1;
    const nextId = makeIdFactory();
    const now = new Date();
    const created = [];

    for (let i = 0; i < count; i += 1) {
      const roster = DEMO_ROSTERS[i];
      const teamNumber = startNumber + i;
      const people = [
        { displayName: roster.leader, roleTitle: ROLE_NAMES.teamLeader },
        ...roster.members.map((displayName) => ({ displayName, roleTitle: ROLE_NAMES.teamMember })),
      ];
      const members = {};
      people.forEach((person, personIndex) => {
        const userId = nextId();
        members[userId] = {
          userId,
          username: fakeUsername(person.displayName),
          displayName: person.displayName,
          roleTitle: person.roleTitle,
          profile: {
            timezone: TIMEZONES[(i + personIndex) % TIMEZONES.length],
            goals: ['marathon'],
            habits: ['daily check-ins'],
          },
        };
      });
      const doc = {
        guildId: String(guildId),
        teamId: `${TEAM_ID_PREFIX}${teamNumber}`,
        teamNumber,
        channelName: roster.channelName,
        roleId: null,
        channelId: null,
        members,
        createdAt: now,
        updatedAt: now,
      };
      await teamRepository.insert(doc);
      created.push(doc);
    }

    for (const doc of created) {
      const leaderName = Object.values(doc.members).find((m) => m.roleTitle === ROLE_NAMES.teamLeader)?.displayName;
      console.log(`Created Team ${doc.teamNumber} (#${doc.channelName}) — leader: ${leaderName}, ${Object.keys(doc.members).length} members`);
    }
    console.log('Test: open the admin teams panel, Delete Team, remove one in the middle, and watch the higher numbers shift down. Cleanup: node scripts/seed-demo-teams.js --remove');
  } finally {
    await mongo.close().catch(() => {});
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Seed failed: ${error?.stack || error}`);
    process.exit(1);
  });
}
