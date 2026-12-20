// Seed varied demo teams for previewing whole-team Hall of Guilds search.
// Replaces only previously seeded `demo-team-*` teams; real teams and the
// unregistered roster pool are left untouched. Demo userIds are fake (997...)
// so no real Discord account is affected.
//
// Usage:
//   node scripts/seed-varied-teams.js [--guild=<id>]
//   node scripts/seed-varied-teams.js --remove

import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { ROLE_NAMES } from '../src/config/constants.js';
import { createLogger } from '../src/shared/logger.js';
import { connectMongo } from '../src/shared/mongo/connection.js';
import { createContainer } from '../src/app/container.js';

const TEAM_ID_PREFIX = 'demo-team-';

// Profile categories use the real scoring taxonomy so search produces
// meaningful, varied scores (shared, 80/20, mixed, and completely different).
const TECH = {
  software: { technology_and_computing: ['software_and_web_dev', 'emerging_tech_and_ai'] },
  infra: { technology_and_computing: ['software_and_web_dev', 'infrastructure_and_security'] },
  ai: { technology_and_computing: ['emerging_tech_and_ai', 'software_and_web_dev'] },
};
const HEALTH = {
  fit: { health_and_fitness: ['physical_health', 'nutrition_and_sleep'] },
  active: { health_and_fitness: ['physical_health', 'mental_wellness'] },
  fuel: { health_and_fitness: ['nutrition_and_sleep', 'physical_health'] },
  calm: { health_and_fitness: ['mental_wellness', 'nutrition_and_sleep'] },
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
  career: {
    business_and_finance: ['career_and_economics'],
    education_and_learning: ['academic_and_exam_prep', 'language_and_communication'],
  },
};
const BUSINESS = {
  invest: { business_and_finance: ['personal_finance_and_investing', 'business_strategy'] },
  strategy: { business_and_finance: ['business_strategy', 'personal_finance_and_investing'] },
  financeCareer: { business_and_finance: ['personal_finance_and_investing', 'career_and_economics'] },
};
const CREATIVE = {
  arts: { creative_arts_and_hobbies: ['arts_and_creation'] },
  artTech: { creative_arts_and_hobbies: ['arts_and_creation'], technology_and_computing: ['emerging_tech_and_ai'] },
  stage: { creative_arts_and_hobbies: ['performance_and_play', 'arts_and_creation'] },
};
const SCIENCE = {
  lab: { science_and_research: ['scientific_fields', 'research_process_and_tools'] },
  quantum: {
    science_and_research: ['scientific_fields'],
    technology_and_computing: ['emerging_tech_and_ai'],
  },
  field: {
    science_and_research: ['research_process_and_tools'],
    technology_and_computing: ['infrastructure_and_security'],
  },
};
const LIFESTYLE = {
  social: {
    lifestyle_community_and_adventure: ['social_and_community', 'home_and_personal_life'],
  },
  travel: {
    lifestyle_community_and_adventure: ['travel_and_adventure'],
    creative_arts_and_hobbies: ['arts_and_creation'],
  },
  home: { lifestyle_community_and_adventure: ['home_and_personal_life'] },
};

function mergeCategories(...categories) {
  const merged = {};
  for (const category of categories) {
    for (const [domain, subs] of Object.entries(category)) {
      const existing = merged[domain] || [];
      for (const sub of subs) if (!existing.includes(sub)) existing.push(sub);
      merged[domain] = existing;
    }
  }
  return merged;
}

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
    teamType: 'fully shared tech interests, far timezones',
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
    teamType: 'fully shared fitness interests, nearby timezones',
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
    teamType: '80/20 mix (five study/career, one tech outlier), close timezones',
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
    channelName: 'balanced-builders',
    teamType: '80/20 mix (four balanced health/study/business, one creative-tech outlier)',
    members: [
      leader('Rhea Balance', 'rhea.balance', profile('CEST', mergeCategories(HEALTH.active, STUDY.growth, BUSINESS.strategy), ['build healthy routine', 'start a small business'], ['exercise', 'planning'])),
      member('Sol Mix', 'sol.mix', profile('CET', mergeCategories(HEALTH.active, STUDY.growth, BUSINESS.strategy), ['stay disciplined', 'learn new skills'], ['habit tracking', 'morning walk'])),
      member('Taro Craft', 'taro.craft', profile('CEST', mergeCategories(HEALTH.active, STUDY.growth, BUSINESS.strategy), ['finish first project', 'improve focus'], ['workout', 'journaling'])),
      member('Una Growth', 'una.growth', profile('GMT', mergeCategories(HEALTH.active, STUDY.growth, BUSINESS.strategy), ['build portfolio', 'eat healthy'], ['10 minutes reading', 'meal prep'])),
      member('Vex Outlier', 'vex.outlier', profile('AEST', mergeCategories(TECH.software, CREATIVE.arts), ['learn web dev', 'draw daily'], ['coding', 'sketching'])),
    ],
  },
  {
    channelName: 'half-moon',
    teamType: '50/50 split (three study/career, three pure tech)',
    members: [
      leader('Wren Half', 'wren.half', profile('CEST', STUDY.youcef, ['get internship', 'complete final project'], ['reading', 'exercise'])),
      member('Xan Half', 'xan.half', profile('CET', STUDY.youcef, ['build portfolio', 'find internship'], ['study block', 'limit screen time'])),
      member('Yuki Half', 'yuki.half', profile('CEST', STUDY.youcef, ['pass exams', 'daily exercise'], ['journaling', 'morning walk'])),
      member('Zane Coder', 'zane.coder', profile('EST', TECH.software, ['ship an app', 'learn AI'], ['coding streak', 'read papers'])),
      member('Abel Coder', 'abel.coder', profile('PST', TECH.infra, ['deploy MVP', 'get cloud cert'], ['docker practice', 'commit daily'])),
      member('Bora Coder', 'bora.coder', profile('EST', TECH.ai, ['build an AI tool', 'open source'], ['LeetCode', 'notebook experiments'])),
    ],
  },
  {
    channelName: 'mindful-mosaic',
    teamType: 'mixed wellness, social, travel, growth across many timezones',
    members: [
      leader('Cleo Calm', 'cleo.calm', profile('CET', HEALTH.calm, ['reduce anxiety', 'sleep better'], ['meditation', 'journaling'])),
      member('Dara Breath', 'dara.breath', profile('PST', HEALTH.calm, ['build mindfulness', 'healthy eating'], ['breathing exercises', 'meal prep'])),
      member('Esha Social', 'esha.social', profile('AEST', LIFESTYLE.social, ['make new friends', 'tidy home'], ['weekly catch-up', 'declutter'])),
      member('Faye Travel', 'faye.travel', profile('CEST', LIFESTYLE.travel, ['plan road trip', 'photography'], ['hiking', 'photo walk'])),
      member('Gio Calm', 'gio.calm', profile('CET', mergeCategories(HEALTH.calm, STUDY.growth), ['stress less', 'stay consistent'], ['yoga', 'gratitude journal'])),
    ],
  },
  {
    channelName: 'wandering-creatives',
    teamType: 'shared creative domain but different sub-interests and timezones',
    members: [
      leader('Hana Ink', 'hana.ink', profile('CET', CREATIVE.arts, ['finish novel', 'perform stand-up'], ['write 200 words', 'open mic'])),
      member('Ilya Brush', 'ilya.brush', profile('GMT', CREATIVE.arts, ['daily drawing', 'build portfolio'], ['sketch practice', 'art streak'])),
      member('Juno Chord', 'juno.chord', profile('AEST', CREATIVE.arts, ['release an EP', 'practice guitar'], ['daily guitar practice', 'record vocals'])),
      member('Kora Stage', 'kora.stage', profile('CET', CREATIVE.stage, ['learn improv', 'direct a play'], ['acting practice', 'journal'])),
      member('Lumi Film', 'lumi.film', profile('GMT', CREATIVE.artTech, ['make short film', 'learn VFX'], ['video editing', 'storyboarding'])),
    ],
  },
  {
    channelName: 'finance-frontier',
    teamType: 'leaderless finance guild, mixed investing/career, EST/GMT',
    members: [
      member('Mara Yield', 'mara.yield', profile('EST', BUSINESS.invest, ['build emergency fund', 'start investing'], ['budget tracking', 'read market news'])),
      member('Niko Ledger', 'niko.ledger', profile('GMT', BUSINESS.financeCareer, ['get first job', 'save money'], ['expense tracking', 'networking'])),
      member('Orla Venture', 'orla.venture', profile('EST', BUSINESS.strategy, ['launch startup', 'find investors'], ['pitch practice', 'customer interviews'])),
      member('Pim Capital', 'pim.capital', profile('GMT', BUSINESS.invest, ['invest monthly', 'learn valuation'], ['portfolio review', 'read annual reports'])),
    ],
  },
  {
    channelName: 'science-lab',
    teamType: 'two leaders, shared science interest with quantum/field outliers',
    members: [
      leader('Quill Proton', 'quill.proton', profile('CET', SCIENCE.lab, ['publish paper', 'learn astrophysics'], ['read papers', 'lab notes'])),
      leader('Ravi Quantum', 'ravi.quantum', profile('CET', SCIENCE.quantum, ['build quantum demo', 'study physics'], ['problem sets', 'coding simulations'])),
      member('Sena Cell', 'sena.cell', profile('PST', SCIENCE.lab, ['grad school', 'lab research'], ['literature review', 'data collection'])),
      member('Tao Field', 'tao.field', profile('AEST', SCIENCE.field, ['field research', 'learn sensors'], ['field notes', 'arduino tinkering'])),
      member('Uma Star', 'uma.star', profile('GMT', SCIENCE.lab, ['learn astronomy', 'stargazing'], ['telescope observation', 'read science news'])),
    ],
  },
  {
    channelName: 'quiet-mixed-bag',
    teamType: 'leaderless low-overlap mix of creative, tech, fitness, home',
    members: [
      member('Vera Craft', 'vera.craft', profile('CEST', CREATIVE.arts, ['paint weekly', 'sell art'], ['sketching', 'gallery visits'])),
      member('Walt Code', 'walt.code', profile('EST', TECH.software, ['learn coding', 'build website'], ['coding', 'tech reading'])),
      member('Xena Move', 'xena.move', profile('PST', HEALTH.fit, ['get fit', 'run 5k'], ['gym', 'morning run'])),
      member('Yara Home', 'yara.home', profile('AEST', LIFESTYLE.home, ['declutter', 'cook more'], ['cleaning', 'meal prep'])),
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

function fakeUsername(displayName) {
  return displayName.toLowerCase().replace(/\s+/g, '.');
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
  const logger = createLogger('seed-varied-teams', { level: env.runtime.logLevel });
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
      console.error('No guild found. Run the bot once (or /setup) so a settings document exists, or pass --guild=<id>.');
      process.exitCode = 1;
      return;
    }

    const existing = (await teamRepository.find(guildId)) || [];
    const seeded = existing.filter((team) => String(team.teamId).startsWith(TEAM_ID_PREFIX));
    for (const team of seeded) {
      await teamRepository.delete(guildId, team.teamId);
    }
    if (args.remove) {
      console.log(`Removed ${seeded.length} seeded team(s) from guild ${guildId}.`);
      return;
    }

    const remaining = existing.filter((team) => !String(team.teamId).startsWith(TEAM_ID_PREFIX));
    const occupiedNumbers = new Set(remaining.map((team) => team.teamNumber));
    const nextNumbers = [];
    for (let n = 1; nextNumbers.length < DEMO_TEAMS.length && n <= 100; n += 1) {
      if (!occupiedNumbers.has(n)) nextNumbers.push(n);
    }
    if (nextNumbers.length < DEMO_TEAMS.length) {
      throw new Error(`Not enough free team numbers in guild ${guildId}`);
    }

    const nextId = makeIdFactory();
    const now = new Date();
    const created = [];

    for (let i = 0; i < DEMO_TEAMS.length; i += 1) {
      const recipe = DEMO_TEAMS[i];
      const teamNumber = nextNumbers[i];
      const members = {};
      for (const person of recipe.members) {
        const userId = nextId();
        members[userId] = {
          userId,
          username: person.username || fakeUsername(person.displayName),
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
      created.push({ doc, teamType: recipe.teamType });
    }

    for (const { doc, teamType } of created) {
      const memberList = Object.values(doc.members);
      const leaders = memberList.filter((m) => m.roleTitle === ROLE_NAMES.teamLeader).length;
      const timezones = [...new Set(memberList.map((m) => m.profile.timezone))].join('/');
      console.log(`Team ${doc.teamNumber} (#${doc.channelName}) — ${memberList.length} members, ${leaders} leader(s), ${timezones} — ${teamType}`);
    }
    console.log(`Seeded ${created.length} varied demo team(s) into guild ${guildId}. Test in Hall of Guilds -> Search Teams.`);
    console.log('Cleanup: node scripts/seed-varied-teams.js --remove');
  } finally {
    await mongo.close().catch(() => {});
  }
}

const { pathToFileURL } = await import('node:url');
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Seed failed: ${error?.stack || error}`);
    process.exit(1);
  });
}
