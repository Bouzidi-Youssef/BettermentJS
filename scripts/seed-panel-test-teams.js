// Seed 4 demo teams for exercising the Team Management panel (transfer,
// promote/demote, edit profile, remove) without real accounts. Demo
// userIds are fake (997...) so Discord-side actions on them simply no-op;
// DB-side panel flows behave exactly as with real members. Seeded teams
// carry roleId=null, so /sync and the panel Refresh button never drop
// their members (sync only reconciles teams bound to a Discord role).
//
// Team 4 is deliberately leaderless so promotion can be tested.
//
// Usage:
//   node scripts/seed-panel-test-teams.js [--guild=<id>]
//   node scripts/seed-panel-test-teams.js --remove

import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { ROLE_NAMES } from '../src/config/constants.js';
import { createLogger } from '../src/shared/logger.js';
import { connectMongo } from '../src/shared/mongo/connection.js';
import { createContainer } from '../src/app/container.js';
import { pathToFileURL } from 'node:url';

const TEAM_ID_PREFIX = 'demo-team-';

const TECH = {
  software: { technology_and_computing: ['software_and_web_dev', 'emerging_tech_and_ai'] },
  infra: { technology_and_computing: ['software_and_web_dev', 'infrastructure_and_security'] },
  ai: { technology_and_computing: ['emerging_tech_and_ai', 'software_and_web_dev'] },
};
const HEALTH = {
  fit: { health_and_fitness: ['physical_health', 'nutrition_and_sleep'] },
  active: { health_and_fitness: ['physical_health', 'mental_wellness'] },
  fuel: { health_and_fitness: ['nutrition_and_sleep', 'physical_health'] },
};
const STUDY = {
  youcef: {
    health_and_fitness: ['physical_health', 'mental_wellness'],
    education_and_learning: ['academic_and_exam_prep', 'personal_growth'],
    business_and_finance: ['career_and_economics'],
  },
  study: {
    education_and_learning: ['academic_and_exam_prep', 'personal_growth'],
    business_and_finance: ['career_and_economics'],
  },
  growth: {
    education_and_learning: ['personal_growth', 'academic_and_exam_prep'],
    business_and_finance: ['career_and_economics'],
  },
};
const BUSINESS = {
  invest: { business_and_finance: ['personal_finance_and_investing', 'business_strategy'] },
  strategy: { business_and_finance: ['business_strategy', 'personal_finance_and_investing'] },
  financeCareer: { business_and_finance: ['personal_finance_and_investing', 'career_and_economics'] },
};

function profile(timezone, category, goals, habits) {
  return { timezone, category, goals, habits };
}
function leader(name, username, p) {
  return { displayName: name, username, roleTitle: ROLE_NAMES.teamLeader, profile: p };
}
function member(name, username, p) {
  return { displayName: name, username, roleTitle: ROLE_NAMES.teamMember, profile: p };
}

const DEMO_TEAMS = [
  {
    channelName: 'code-forge',
    members: [
      leader('Aiden Cortex', 'aiden.cortex', profile('EST', TECH.software, ['ship a SaaS MVP', 'contribute to open source'], ['daily LeetCode', 'commit every day'])),
      member('Bea Stackhouse', 'bea.stackhouse', profile('EST', TECH.software, ['learn Rust', 'build a compiler'], ['write tests daily', 'tech reading'])),
      member('Cy Deploy', 'cy.deploy', profile('CST', TECH.infra, ['master Kubernetes', 'deploy side projects'], ['homelab tinkering', 'daily coding'])),
      member('Dax Runtime', 'dax.runtime', profile('PST', TECH.ai, ['train a small language model', 'publish an AI demo'], ['read papers', 'notebook experiments'])),
      member('Eve Kernel', 'eve.kernel', profile('EST', TECH.software, ['land a backend role', 'build portfolio'], ['coding streak', 'code review'])),
      member('Fin Byte', 'fin.byte', profile('PST', TECH.infra, ['get cloud certification', 'harden my homelab'], ['docker practice', 'automate chores'])),
    ],
  },
  {
    channelName: 'dawn-runners',
    members: [
      leader('Gale Stride', 'gale.stride', profile('EST', HEALTH.fit, ['run a sub-4 marathon', 'build endurance'], ['morning runs', 'track macros'])),
      member('Hope Pace', 'hope.pace', profile('EST', HEALTH.fit, ['run 5k without stopping', 'improve stamina'], ['walk 10k steps', 'meal prep'])),
      member('Ivor Sprint', 'ivor.sprint', profile('CST', HEALTH.fit, ['lose 10kg', 'strength train'], ['gym 4x week', 'drink water'])),
      member('Juno Trail', 'juno.trail', profile('EST', HEALTH.active, ['finish first marathon', 'stay consistent'], ['daily run habit', 'meditation'])),
      member('Kai Stretch', 'kai.stretch', profile('CST', HEALTH.fuel, ['sleep better', 'eat clean'], ['sleep routine', 'stretch routine'])),
    ],
  },
  {
    channelName: 'scholar-scribes',
    members: [
      leader('Lia Parchment', 'lia.parchment', profile('CEST', STUDY.youcef, ['finish thesis', 'land internship'], ['study blocks', '10 minutes reading'])),
      member('Milo Study', 'milo.study', profile('CET', STUDY.study, ['pass finals', 'build portfolio'], ['flashcards', 'morning review'])),
      member('Nia Mentor', 'nia.mentor', profile('CEST', STUDY.growth, ['complete online course', 'find internship'], ['journaling', 'apply to internships'])),
      member('Oren Focus', 'oren.focus', profile('GMT', STUDY.study, ['build portfolio', 'finish final project'], ['limit screen time', 'study tracker'])),
      member('Pia Career', 'pia.career', profile('CEST', STUDY.youcef, ['get internship', 'build resume'], ['working on project', 'exercise'])),
      member('Quinn Spark', 'quinn.spark', profile('PST', TECH.software, ['learn game dev', 'ship a game'], ['coding streak', 'daily sketch'])),
    ],
  },
  {
    channelName: 'finance-frontier',
    // Leaderless on purpose: promote a member here to test leader assignment.
    members: [
      member('Mara Yield', 'mara.yield', profile('EST', BUSINESS.invest, ['build emergency fund', 'start investing'], ['budget tracking', 'read market news'])),
      member('Niko Ledger', 'niko.ledger', profile('GMT', BUSINESS.financeCareer, ['get first job', 'save money'], ['expense tracking', 'networking'])),
      member('Orla Venture', 'orla.venture', profile('EST', BUSINESS.strategy, ['launch startup', 'find investors'], ['pitch practice', 'customer interviews'])),
      member('Pim Capital', 'pim.capital', profile('GMT', BUSINESS.invest, ['invest monthly', 'learn valuation'], ['portfolio review', 'read annual reports'])),
    ],
  },
];

function parseArgs(argv) {
  const args = { remove: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--remove') args.remove = true;
    else if (arg.startsWith('--guild=')) args.guildId = arg.slice('--guild='.length);
    else if (arg === '--guild') { args.guildId = argv[i + 1]; i += 1; }
  }
  return args;
}

function makeIdFactory() {
  let counter = 0;
  return () => {
    counter += 1;
    return `997${String(counter).padStart(15, '0')}`;
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  const logger = createLogger('seed-panel-teams', { level: env.runtime.logLevel });
  const mongo = await connectMongo({ uri: env.mongo.uri, dbName: env.mongo.dbName, logger });
  try {
    const container = createContainer({ env, db: mongo.db, logger });
    const { teams: teamRepository } = container.repositories;

    let guildId = args.guildId ? String(args.guildId) : null;
    if (!guildId) {
      const settingsCollection = mongo.db.collection(container.collections.settings);
      const doc = await settingsCollection.findOne({}, { projection: { guildId: 1 } });
      guildId = doc?.guildId ? String(doc.guildId) : null;
    }
    if (!guildId) {
      console.error('No guild found. Run /setup once, or pass --guild=<id>.');
      process.exitCode = 1;
      return;
    }

    const existing = (await teamRepository.find(guildId)) || [];
    const seeded = existing.filter((team) => String(team.teamId).startsWith(TEAM_ID_PREFIX));
    for (const team of seeded) await teamRepository.delete(guildId, team.teamId);
    if (args.remove) {
      console.log(`Removed ${seeded.length} seeded panel-test team(s) from guild ${guildId}.`);
      return;
    }

    const remaining = existing.filter((team) => !String(team.teamId).startsWith(TEAM_ID_PREFIX));
    const occupied = new Set(remaining.map((team) => team.teamNumber));
    const nextNumbers = [];
    for (let n = 1; nextNumbers.length < DEMO_TEAMS.length && n <= 100; n += 1) {
      if (!occupied.has(n)) nextNumbers.push(n);
    }
    if (nextNumbers.length < DEMO_TEAMS.length) throw new Error(`Not enough free team numbers in guild ${guildId}`);

    const nextId = makeIdFactory();
    const now = new Date();
    for (let i = 0; i < DEMO_TEAMS.length; i += 1) {
      const recipe = DEMO_TEAMS[i];
      const teamNumber = nextNumbers[i];
      const members = {};
      for (const person of recipe.members) {
        const userId = nextId();
        members[userId] = {
          userId,
          username: person.username,
          displayName: person.displayName,
          roleTitle: person.roleTitle,
          profile: person.profile,
        };
      }
      const doc = {
        guildId: String(guildId),
        teamId: `${TEAM_ID_PREFIX}${teamNumber}`,
        teamNumber,
        channelName: recipe.channelName,
        roleId: null,
        channelId: null,
        members,
        createdAt: now,
        updatedAt: now,
      };
      await teamRepository.insert(doc);
      const leaders = Object.values(doc.members).filter((m) => m.roleTitle === ROLE_NAMES.teamLeader).length;
      console.log(`Team ${doc.teamNumber} (#${doc.channelName}) — ${Object.keys(doc.members).length} members, ${leaders} leader(s)`);
    }
    console.log(`Seeded ${DEMO_TEAMS.length} panel-test team(s) into guild ${guildId}.`);
    console.log('Cleanup: node scripts/seed-panel-test-teams.js --remove');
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
