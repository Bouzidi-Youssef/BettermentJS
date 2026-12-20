// Reset teams/roster and seed an unassigned pool for testing team formation.
// Destructive: clears teams, unregistered_members, join_requests and
// removal_requests. Settings and embeds are preserved.
//
// Usage:
//   node scripts/seed-formation-roster.js

import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { loadEnv } from '../src/config/env.js';
import { createLogger } from '../src/shared/logger.js';
import { connectMongo } from '../src/shared/mongo/connection.js';
import { createContainer } from '../src/app/container.js';

const TECH_SOFT = {
  technology_and_computing: ['software_and_web_dev', 'emerging_tech_and_ai'],
};
const TECH_INFRA = {
  technology_and_computing: ['software_and_web_dev', 'infrastructure_and_security'],
};
const HEALTH_FIT = {
  health_and_fitness: ['physical_health', 'nutrition_and_sleep'],
};
const HEALTH_CALM = {
  health_and_fitness: ['mental_wellness', 'nutrition_and_sleep'],
};
const STUDY = {
  education_and_learning: ['academic_and_exam_prep', 'personal_growth'],
  business_and_finance: ['career_and_economics'],
};
const CAREER = {
  business_and_finance: ['career_and_economics'],
  education_and_learning: ['academic_and_exam_prep', 'language_and_communication'],
};
const CREATIVE = {
  creative_arts_and_hobbies: ['arts_and_creation', 'performance_and_play'],
};
const SOCIAL_CREATIVE = {
  creative_arts_and_hobbies: ['arts_and_creation'],
  lifestyle_community_and_adventure: ['social_and_community'],
};
const SCIENCE = {
  science_and_research: ['scientific_fields', 'research_process_and_tools'],
};

const PROFILE_ENTRIES = [
  // Leaders
  {
    userId: '589425101833895936',
    kind: 'leader',
    displayName: 'Youcef',
    username: 'youcef',
    profile: {
      timezone: 'PST',
      goals: ['finish a novel', 'make new friends'],
      habits: ['daily sketching', 'weekly catch-up'],
      category: SOCIAL_CREATIVE,
    },
  },
  {
    kind: 'leader',
    displayName: 'Aiden Cortex',
    username: 'aiden.cortex',
    profile: {
      timezone: 'EST',
      goals: ['ship a SaaS MVP', 'contribute to open source'],
      habits: ['daily LeetCode', 'commit every day'],
      category: TECH_SOFT,
    },
  },
  {
    kind: 'leader',
    displayName: 'Bea Stackhouse',
    username: 'bea.stackhouse',
    profile: {
      timezone: 'EST',
      goals: ['master Kubernetes', 'deploy side projects'],
      habits: ['homelab tinkering', 'daily coding'],
      category: TECH_INFRA,
    },
  },
  {
    kind: 'leader',
    displayName: 'Cleo Calm',
    username: 'cleo.calm',
    profile: {
      timezone: 'CET',
      goals: ['reduce anxiety', 'sleep better'],
      habits: ['meditation', 'journaling'],
      category: HEALTH_CALM,
    },
  },
  {
    kind: 'leader',
    displayName: 'Dara Scholar',
    username: 'dara.scholar',
    profile: {
      timezone: 'CEST',
      goals: ['finish thesis', 'land internship'],
      habits: ['study blocks', '10 minutes reading'],
      category: STUDY,
    },
  },

  // EST tech members: all fit Aiden best; the overflow (12th) must fall
  // through to Bea instead of becoming an orphan.
  ...Array.from({ length: 12 }, (_, index) => ({
    kind: 'member',
    displayName: `Tech Member ${String(index + 1).padStart(2, '0')}`,
    username: `tech.member.${String(index + 1).padStart(2, '0')}`,
    profile: {
      timezone: 'EST',
      goals: index % 2 === 0 ? ['ship a side project', 'learn Rust'] : ['build a portfolio', 'learn AI'],
      habits: index % 2 === 0 ? ['coding streak', 'tech reading'] : ['daily coding', 'notebook experiments'],
      category: TECH_SOFT,
    },
  })),
  // EST health members: no EST health leader, so they should be placed later
  // by interest fit.
  {
    kind: 'member',
    displayName: 'Esther Fit',
    username: 'esther.fit',
    profile: {
      timezone: 'EST',
      goals: ['run a marathon', 'build endurance'],
      habits: ['morning runs', 'meal prep'],
      category: HEALTH_FIT,
    },
  },
  {
    kind: 'member',
    displayName: 'Evan Stretch',
    username: 'evan.stretch',
    profile: {
      timezone: 'EST',
      goals: ['sleep better', 'train consistently'],
      habits: ['sleep routine', 'gym 4x week'],
      category: HEALTH_FIT,
    },
  },

  // CET members
  ...Array.from({ length: 3 }, (_, index) => ({
    kind: 'member',
    displayName: `Calm Member ${index + 1}`,
    username: `calm.member.${index + 1}`,
    profile: {
      timezone: 'CET',
      goals: ['reduce stress', 'build mindfulness'],
      habits: ['yoga', 'gratitude journal'],
      category: HEALTH_CALM,
    },
  })),
  {
    kind: 'member',
    displayName: 'Clara Canvas',
    username: 'clara.canvas',
    profile: {
      timezone: 'CET',
      goals: ['finish novel', 'perform stand-up'],
      habits: ['write 200 words', 'open mic'],
      category: CREATIVE,
    },
  },
  {
    kind: 'member',
    displayName: 'Casper Chord',
    username: 'casper.chord',
    profile: {
      timezone: 'CET',
      goals: ['release an EP', 'practice guitar'],
      habits: ['daily guitar practice', 'record vocals'],
      category: CREATIVE,
    },
  },

  // CEST members under Dara
  ...Array.from({ length: 4 }, (_, index) => ({
    kind: 'member',
    displayName: `Study Member ${index + 1}`,
    username: `study.member.${index + 1}`,
    profile: {
      timezone: 'CEST',
      goals: index % 2 === 0 ? ['pass finals', 'build portfolio'] : ['get an internship', 'finish a course'],
      habits: index % 2 === 0 ? ['flashcards', 'study tracker'] : ['apply to internships', 'journaling'],
      category: index % 2 === 0 ? STUDY : CAREER,
    },
  })),

  // PST members under Youcef
  ...Array.from({ length: 3 }, (_, index) => ({
    kind: 'member',
    displayName: `Creative Member ${index + 1}`,
    username: `creative.member.${index + 1}`,
    profile: {
      timezone: 'PST',
      goals: ['make new friends', 'finish a creative project'],
      habits: ['weekly catch-up', 'daily sketching'],
      category: SOCIAL_CREATIVE,
    },
  })),
  {
    kind: 'member',
    displayName: 'Parker Protocol',
    username: 'parker.protocol',
    profile: {
      timezone: 'PST',
      goals: ['ship an app', 'land a backend role'],
      habits: ['coding streak', 'code review'],
      category: TECH_SOFT,
    },
  },

  // GMT has no leader: these should be reassigned by timezone/interest fit.
  {
    kind: 'member',
    displayName: 'Gwen Coder',
    username: 'gwen.coder',
    profile: {
      timezone: 'GMT',
      goals: ['build a compiler', 'learn Rust'],
      habits: ['write tests daily', 'commit every day'],
      category: TECH_SOFT,
    },
  },
  {
    kind: 'member',
    displayName: 'Gabe Wellness',
    username: 'gabe.wellness',
    profile: {
      timezone: 'GMT',
      goals: ['eat clean', 'sleep better'],
      habits: ['meal prep', 'meditation'],
      category: HEALTH_FIT,
    },
  },
  {
    kind: 'member',
    displayName: 'Gina Scholar',
    username: 'gina.scholar',
    profile: {
      timezone: 'GMT',
      goals: ['finish thesis', 'learn a language'],
      habits: ['study blocks', 'flashcards'],
      category: STUDY,
    },
  },

  // Unknown timezone + keyword-only profile + total mismatch for fallback tests.
  {
    kind: 'member',
    displayName: 'Uma Unknown',
    username: 'uma.unknown',
    profile: {
      timezone: 'Mars/Olympus',
      goals: ['sleep better', 'build mindfulness'],
      habits: ['meditation', 'journaling'],
      category: HEALTH_CALM,
    },
  },
  {
    kind: 'member',
    displayName: 'Kai Keywords',
    username: 'kai.keywords',
    profile: {
      timezone: 'EST',
      goals: ['run a marathon'],
      habits: ['morning runs', 'track macros'],
      category: {},
    },
  },
  {
    kind: 'member',
    displayName: 'Sam Science',
    username: 'sam.science',
    profile: {
      timezone: 'AEST',
      goals: ['publish a paper', 'study astrophysics'],
      habits: ['read papers', 'lab notes'],
      category: SCIENCE,
    },
  },
];

function fakeIdFactory() {
  let counter = 0;
  return () => {
    counter += 1;
    return `996${String(counter).padStart(15, '0')}`;
  };
}

async function main() {
  const env = loadEnv();
  const logger = createLogger('seed-formation-roster', { level: env.runtime.logLevel });
  const mongo = await connectMongo({ uri: env.mongo.uri, dbName: env.mongo.dbName, logger });
  try {
    const container = createContainer({ env, db: mongo.db, logger });
    const collections = container.collections;
    const settings = await mongo.db.collection(collections.settings).find({}, { projection: { guildId: 1 } }).toArray();
    const guildId = settings[0]?.guildId ? String(settings[0].guildId) : null;
    if (!guildId) {
      console.error('No guild found in settings. Run the bot once so a settings document exists.');
      process.exitCode = 1;
      return;
    }

    const teamsResult = await mongo.db.collection(collections.teams).deleteMany({});
    const rosterResult = await mongo.db.collection(collections.unregistered_members).deleteMany({});
    const joinResult = await mongo.db.collection(collections.join_requests).deleteMany({});
    const removalResult = await mongo.db.collection(collections.removal_requests).deleteMany({});

    const nextId = fakeIdFactory();
    const now = new Date();
    const members = {};
    for (const entry of PROFILE_ENTRIES) {
      const userId = entry.userId || nextId();
      members[userId] = {
        userId,
        username: entry.username,
        displayName: entry.displayName,
        kind: entry.kind,
        roleTitle: entry.kind === 'leader' ? 'Team Leader' : 'Team Member',
        profile: entry.profile,
        updatedAt: now,
      };
    }
    await mongo.db.collection(collections.unregistered_members).insertOne({
      guildId,
      members,
      updatedAt: now,
    });

    const entries = Object.values(members);
    const leaders = entries.filter((m) => m.kind === 'leader');
    const normalMembers = entries.filter((m) => m.kind === 'member');
    const tzCounts = new Map();
    for (const entry of entries) {
      const tz = entry.profile.timezone || '(unknown)';
      tzCounts.set(tz, (tzCounts.get(tz) || 0) + 1);
    }
    console.log(`Cleared ${teamsResult.deletedCount} team(s), ${rosterResult.deletedCount} roster doc(s), ${joinResult.deletedCount} join request(s), ${removalResult.deletedCount} removal request(s).`);
    console.log(`Seeded ${entries.length} unassigned profile(s) into guild ${guildId}: ${leaders.length} leader(s), ${normalMembers.length} member(s).`);
    console.log('Timezones:', [...tzCounts.entries()].map(([tz, count]) => `${tz}=${count}`).join(', '));
    console.log('All seeded members are in the unassigned roster and no teams exist.');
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
