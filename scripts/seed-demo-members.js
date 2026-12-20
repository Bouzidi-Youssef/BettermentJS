// Seed fake members into a team's roster so panel/roster rendering can be
// previewed without real accounts. Demo data only: the fake userIds are not
// real Discord users, so Discord-side actions on them (role assignment etc.)
// simply no-op.
//
// Usage:
//   node scripts/seed-demo-members.js [--guild=<id>] [--team=<number>] [--count=<n>]
//   node scripts/seed-demo-members.js --remove   (delete the seeded members)

import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { TEAM_LIMITS, ROLE_NAMES } from '../src/config/constants.js';
import { createLogger } from '../src/shared/logger.js';
import { connectMongo } from '../src/shared/mongo/connection.js';
import { createContainer } from '../src/app/container.js';

const FAKE_MEMBERS = [
  { userId: '999000000000000001', username: 'aria.stone', displayName: 'Aria Stonesong', profile: { timezone: 'EST', goals: ['marathon'], habits: ['morning runs'] } },
  { userId: '999000000000000002', username: 'bramiron', displayName: 'Bram Ironfield', profile: { timezone: 'CET', goals: ['consistency'], habits: ['evening review'] } },
  { userId: '999000000000000003', username: 'cleo.dusk', displayName: 'Cleo Duskmere', profile: { timezone: 'GMT', goals: ['focus'], habits: ['journaling'] } },
  { userId: '999000000000000004', username: 'dorian.h', displayName: 'Dorian Hale', profile: { timezone: 'PST', goals: ['endurance'], habits: ['cold showers'] } },
  { userId: '999000000000000005', username: 'elowen.hart', displayName: 'Elowen Hart', profile: { timezone: 'EST', goals: ['discipline'], habits: ['early rising'] } },
];

const FAKE_ID_PREFIX = '99900000000000000';

function parseArgs(argv) {
  const args = { remove: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--remove') args.remove = true;
    else if (arg.startsWith('--guild=')) args.guildId = arg.slice('--guild='.length);
    else if (arg === '--guild') { args.guildId = argv[i + 1]; i += 1; }
    else if (arg.startsWith('--team=')) args.teamNumber = Number(arg.slice('--team='.length));
    else if (arg === '--team') { args.teamNumber = Number(argv[i + 1]); i += 1; }
    else if (arg.startsWith('--count=')) args.count = Number(arg.slice('--count='.length));
    else if (arg === '--count') { args.count = Number(argv[i + 1]); i += 1; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  const logger = createLogger('seed-demo', { level: env.runtime.logLevel });
  const mongo = await connectMongo({ uri: env.mongo.uri, dbName: env.mongo.dbName, logger });
  try {
    const container = createContainer({ env, db: mongo.db, logger });
    const { teams: teamRepository, settings: settingsRepository } = container.repositories;
    const maxTeamSize = container.limits.maxTeamSize ?? TEAM_LIMITS.maxTeamSize;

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

    const teams = (await teamRepository.find(guildId)) || [];
    if (!teams.length) {
      console.error(`Guild ${guildId} has no teams yet. Create one first (/create_team or the panel's Create a team button), then rerun this script.`);
      process.exitCode = 1;
      return;
    }

    const team = args.teamNumber
      ? teams.find((t) => t.teamNumber === args.teamNumber)
      : [...teams].sort((a, b) => a.teamNumber - b.teamNumber)[0];
    if (!team) {
      console.error(`Team ${args.teamNumber} not found in guild ${guildId}. Existing teams: ${teams.map((t) => t.teamNumber).join(', ')}.`);
      process.exitCode = 1;
      return;
    }

    const members = { ...(team.members || {}) };

    if (args.remove) {
      const removed = [];
      for (const [userId, member] of Object.entries(members)) {
        if (String(userId).startsWith(FAKE_ID_PREFIX) || String(member.userId || '').startsWith(FAKE_ID_PREFIX)) {
          delete members[userId];
          removed.push(member.displayName || userId);
        }
      }
      if (removed.length) {
        await teamRepository.updateMembers(guildId, team.teamId, members);
      }
      console.log(`Removed ${removed.length} seeded member(s) from Team ${team.teamNumber}: ${removed.join(', ') || '(none present)'}`);
      return;
    }

    const wanted = Math.max(0, Math.min(args.count ?? FAKE_MEMBERS.length, FAKE_MEMBERS.length));
    const added = [];
    for (const fake of FAKE_MEMBERS.slice(0, wanted)) {
      if (Object.keys(members).length >= maxTeamSize) {
        console.log(`Team ${team.teamNumber} is full (${maxTeamSize} members); stopping.`);
        break;
      }
      const alreadyById = members[fake.userId];
      const alreadyByName = Object.values(members).some((m) => m.displayName === fake.displayName);
      if (alreadyById || alreadyByName) continue;
      members[fake.userId] = {
        userId: fake.userId,
        username: fake.username,
        displayName: fake.displayName,
        roleTitle: ROLE_NAMES.teamMember,
        profile: fake.profile,
      };
      added.push(fake.displayName);
    }

    if (added.length) {
      await teamRepository.updateMembers(guildId, team.teamId, members);
    }
    console.log(
      `Team ${team.teamNumber} (#${team.channelName}) in guild ${guildId}: ` +
      `added ${added.length}${added.length ? ` (${added.join(', ')})` : ''}; ` +
      `total members now ${Object.keys(members).length}.`,
    );
    console.log('Click View My Team in the leader-quarters panel to see the roster. Cleanup: node scripts/seed-demo-members.js --remove');
  } finally {
    await mongo.close().catch(() => {});
  }
}

import { pathToFileURL } from 'node:url';

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Seed failed: ${error?.stack || error}`);
    process.exit(1);
  });
}
