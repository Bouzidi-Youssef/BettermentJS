import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleProfileParsing, mergeParsedProfile } from '../../src/features/profile-parsing/application/handle-reaction.js';
import { createReactionListener } from '../../src/features/profile-parsing/discord/reaction-listener.js';

function makeDeps({ parseImpl, team = null } = {}) {
  const saved = [];
  const removed = [];
  const removedReactions = [];
  const teamUpdates = [];
  const channelMessages = [];
  const parseCalls = [];
  const deps = {
    settingsRepository: {
      async getChannel() { return 'comm-channel'; },
      async getAiModel() { return 'Assistant'; },
    },
    rosterRepository: {
      async findMember() { return null; },
      async upsertMember(guildId, userId, record) { saved.push({ guildId, userId, record }); },
      async removeMember(guildId, userId) { removed.push({ guildId, userId }); return true; },
    },
    teamRepository: {
      async findByMember() { return team; },
      async updateMembers(guildId, teamId, members) {
        teamUpdates.push({ guildId, teamId, members });
        if (team) team.members = members;
        return { modifiedCount: 1 };
      },
    },
    reactionEmoji: '📝',
    addReactionEmoji: '➕',
    fetchImpl: async () => {},
    apiKeyForModel: () => 'test-key',
    parseProfileFn: async (args) => {
      parseCalls.push(args);
      return parseImpl ? parseImpl(args) : { timezone: 'EST', goals: ['ship code'] };
    },
    logger: null,
  };
  const message = {
    author: { id: 'u5', username: 'newbie', bot: false, mention: '<@u5>' },
    content: 'Hello I am in EST and I want to ship code every day',
    channel: { send: async (content) => { channelMessages.push(content); return { delete: async () => {} }; } },
    react: async (emoji) => { message.reacted = emoji; },
    reactions: {
      cache: new Map(['📝', '➕'].map((name) => [name, {
        emoji: { name },
        users: { remove: async (uid) => { removedReactions.push(String(uid)); } },
      }])),
    },
  };
  return { deps, saved, removed, removedReactions, teamUpdates, channelMessages, message, parseCalls };
}

const leaderMember = { id: 'u5', displayName: 'Newbie', roles: [{ name: 'Team Leader' }] };

test('handleProfileParsing saves profile and reacts 💾 when a leader reacts 📝 to their own message', async () => {
  const { deps, saved, message, parseCalls, removedReactions } = makeDeps();
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
    authorMember: leaderMember, reactorId: 'u5', deps,
  });
  assert.equal(result.saved, true);
  assert.equal(result.destination, 'roster');
  assert.equal(parseCalls.length, 1);
  assert.equal(parseCalls[0].text, message.content);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].record.kind, 'leader');
  assert.equal(saved[0].record.profile.timezone, 'EST');
  assert.equal(message.reacted, '💾');
  assert.deepEqual(removedReactions, ['u5'], 'trigger 📝 removed after saving');
});

test('handleProfileParsing saves a member profile when they react 📝 to their own message', async () => {
  const { deps, saved, message, parseCalls, removedReactions } = makeDeps();
  const member = { id: 'u5', displayName: 'Newbie', roles: [{ name: 'Team Member' }] };
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
    authorMember: member, reactorId: 'u5', deps,
  });
  assert.equal(result.saved, true);
  assert.equal(parseCalls.length, 1);
  assert.equal(saved[0].record.kind, 'member');
  assert.deepEqual(removedReactions, ['u5'], 'trigger 📝 removed after saving');
});

test('in-team leader/member profiles save to the team document, not the unregistered roster pool', async () => {
  for (const roleTitle of ['Team Leader', 'Team Member']) {
    const team = {
      teamId: 't4', teamNumber: 4,
      members: {
        u5: { userId: 'u5', username: 'oldname', displayName: 'Old Name', roleTitle, profile: {} },
        m9: { userId: 'm9', username: 'mate', displayName: 'Mate', roleTitle: 'Team Member', profile: { timezone: 'GMT' } },
      },
    };
    const { deps, saved, removed, removedReactions, teamUpdates, message, parseCalls } = makeDeps({ team });
    const authorMember = { id: 'u5', displayName: 'Newbie', roles: [{ name: roleTitle }] };
    const result = await handleProfileParsing({
      guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
      authorMember, reactorId: 'u5', deps,
    });

    assert.equal(result.saved, true, roleTitle);
    assert.equal(result.destination, 'team', roleTitle);
    assert.equal(result.teamId, 't4');
    assert.equal(result.teamNumber, 4);
    assert.equal(parseCalls.length, 1);
    assert.equal(saved.length, 0, `${roleTitle} must not be saved to the roster pool`);
    assert.deepEqual(removed, [{ guildId: 'g1', userId: 'u5' }]);
    assert.equal(teamUpdates.length, 1);
    assert.equal(teamUpdates[0].teamId, 't4');
    const entry = teamUpdates[0].members.u5;
    assert.equal(entry.profile.timezone, 'EST');
    assert.deepEqual(entry.profile.goals, ['ship code']);
    assert.equal(entry.roleTitle, roleTitle, 'team roleTitle preserved');
    assert.equal(entry.username, 'newbie');
    assert.equal(entry.displayName, 'Newbie');
    assert.deepEqual(teamUpdates[0].members.m9, {
      userId: 'm9', username: 'mate', displayName: 'Mate', roleTitle: 'Team Member', profile: { timezone: 'GMT' },
    }, 'teammates untouched');
    assert.equal(message.reacted, '💾');
    assert.deepEqual(removedReactions, ['u5'], 'trigger 📝 removed after saving to team');
  }
});

test('gates: wrong emoji, wrong channel, reacting to someone else’s message, bot author do nothing (no AI call)', async () => {
  for (const [overrides, expectedRemovedReactions] of [
    [{ emoji: '✅' }, []],
    [{ emoji: '❌' }, []],
    [{ channelId: 'other' }, []],
    [{ reactorId: 'someone-else' }, ['someone-else']],
  ]) {
    const { deps, saved, message, parseCalls, removedReactions } = makeDeps();
    const result = await handleProfileParsing({
      guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
      authorMember: leaderMember, reactorId: 'u5',
      deps, ...overrides,
    });
    assert.equal(result.handled, false);
    assert.equal(saved.length, 0);
    assert.equal(parseCalls.length, 0, 'rejected before any AI request');
    assert.deepEqual(removedReactions, expectedRemovedReactions);
  }
  const otherCtx = makeDeps();
  const otherResult = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message: otherCtx.message,
    authorMember: leaderMember, reactorId: 'someone-else', deps: otherCtx.deps,
  });
  assert.equal(otherResult.reason, 'not-author');
  assert.equal(otherCtx.parseCalls.length, 0);
  assert.deepEqual(otherCtx.removedReactions, ['someone-else'], 'stray 📝 stripped instantly');

  const botCtx = makeDeps();
  botCtx.message.author.bot = true;
  const botResult = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message: botCtx.message,
    authorMember: leaderMember, reactorId: 'u5', deps: botCtx.deps,
  });
  assert.equal(botResult.reason, 'bot-author');
  assert.equal(botCtx.parseCalls.length, 0);
});

test('moderator 📝 on someone else’s message parses and saves the author’s profile, then cleans up 📝', async () => {
  const { deps, saved, message, parseCalls, removedReactions } = makeDeps();
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
    authorMember: leaderMember, reactorId: 'mod1', reactorIsModerator: true, deps,
  });
  assert.equal(result.saved, true);
  assert.equal(result.destination, 'roster');
  assert.equal(parseCalls.length, 1);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].userId, 'u5', 'profile saved for the author, not the moderator');
  assert.equal(saved[0].record.kind, 'leader');
  assert.equal(message.reacted, '💾');
  assert.deepEqual(removedReactions, ['mod1', 'u5'], 'trigger 📝 reactions removed after saving');
});

test('mergeParsedProfile: scalars overwrite, lists/categories union, absent fields are kept', () => {
  const existing = {
    timezone: 'EST',
    goals: ['Ship code'],
    habits: ['Run daily'],
    category: { health_and_fitness: ['physical_health'], creative_arts_and_hobbies: ['arts_and_creation'] },
  };
  const merged = mergeParsedProfile(existing, {
    timezone: 'CET',
    goals: ['ship code', 'Learn piano'],
    category: { health_and_fitness: ['mental_wellness'], education_and_learning: ['personal_growth'] },
  });
  assert.deepEqual(merged, {
    timezone: 'CET',
    goals: ['Ship code', 'Learn piano'],
    habits: ['Run daily'],
    category: {
      health_and_fitness: ['physical_health', 'mental_wellness'],
      creative_arts_and_hobbies: ['arts_and_creation'],
      education_and_learning: ['personal_growth'],
    },
  });
  assert.deepEqual(mergeParsedProfile(existing, {}), existing);
  assert.deepEqual(mergeParsedProfile(null, { timezone: 'PST' }), { timezone: 'PST' });
});

test('➕ merges parsed content into the existing team profile instead of overwriting it', async () => {
  const team = {
    teamId: 't1', teamNumber: 1,
    members: {
      u5: {
        userId: 'u5', username: 'newbie', displayName: 'Newbie', roleTitle: 'Team Leader',
        profile: { timezone: 'EST', goals: ['Ship code'], habits: ['Run daily'], category: { health_and_fitness: ['physical_health'] } },
      },
    },
  };
  const { deps, saved, message, parseCalls, removedReactions } = makeDeps({
    team,
    parseImpl: async () => ({ timezone: 'CET', goals: ['Learn piano'] }),
  });
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '➕', message,
    authorMember: leaderMember, reactorId: 'u5', deps,
  });
  assert.equal(result.saved, true);
  assert.equal(result.mode, 'add');
  assert.equal(result.destination, 'team');
  assert.equal(parseCalls.length, 1);
  assert.equal(parseCalls[0].minTextLength, 0, '➕ follow-ups may be short fragments');
  assert.equal(saved.length, 0, 'not saved to the roster pool');
  assert.deepEqual(team.members.u5.profile, {
    timezone: 'CET',
    goals: ['Ship code', 'Learn piano'],
    habits: ['Run daily'],
    category: { health_and_fitness: ['physical_health'] },
  });
  assert.deepEqual(result.profile, team.members.u5.profile);
  assert.deepEqual(removedReactions, ['u5'], 'trigger ➕ removed after saving');
});

test('📝 overwrites the whole profile, dropping everything not in the new message', async () => {
  const team = {
    teamId: 't1', teamNumber: 1,
    members: {
      u5: {
        userId: 'u5', username: 'newbie', displayName: 'Newbie', roleTitle: 'Team Leader',
        profile: { timezone: 'EST', goals: ['Ship code'], habits: ['Run daily'] },
      },
    },
  };
  const { deps, message } = makeDeps({ team, parseImpl: async () => ({ timezone: 'CET' }) });
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
    authorMember: leaderMember, reactorId: 'u5', deps,
  });
  assert.equal(result.mode, 'overwrite');
  assert.deepEqual(team.members.u5.profile, { timezone: 'CET' });
});

test('moderator ➕ on another member merges into their roster profile', async () => {
  const { deps, saved, message, removedReactions } = makeDeps({
    parseImpl: async () => ({ goals: ['Learn piano'] }),
  });
  deps.rosterRepository.findMember = async () => ({
    userId: 'u5', kind: 'member', profile: { timezone: 'EST', habits: ['Run daily'] },
  });
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '➕', message,
    authorMember: leaderMember, reactorId: 'mod1', reactorIsModerator: true, deps,
  });
  assert.equal(result.saved, true);
  assert.equal(result.mode, 'add');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].userId, 'u5');
  assert.deepEqual(saved[0].record.profile, {
    timezone: 'EST',
    habits: ['Run daily'],
    goals: ['Learn piano'],
  });
  assert.deepEqual(removedReactions, ['mod1', 'u5']);
});

test('stray ➕ from a non-moderator on someone else’s message is stripped with no AI call', async () => {
  const { deps, saved, message, parseCalls, removedReactions } = makeDeps();
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '➕', message,
    authorMember: leaderMember, reactorId: 'someone-else', deps,
  });
  assert.equal(result.handled, false);
  assert.equal(result.reason, 'not-author');
  assert.equal(parseCalls.length, 0);
  assert.equal(saved.length, 0);
  assert.deepEqual(removedReactions, ['someone-else']);
});

test('queue-full parse tells the author the AI is busy and saves nothing', async () => {
  const { deps, saved, message, parseCalls, channelMessages } = makeDeps();
  deps.parseQueue = {
    enqueue: async () => {
      const err = new Error('AI parse queue is full');
      err.code = 'QUEUE_FULL';
      throw err;
    },
  };
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
    authorMember: leaderMember, reactorId: 'u5', deps,
  });
  assert.equal(result.saved, false);
  assert.equal(result.reason, 'queue-full');
  assert.equal(parseCalls.length, 0, 'queued task never ran');
  assert.equal(saved.length, 0);
  assert.match(channelMessages[0], /AI is busy/);
});

test('queue-full notice is throttled per channel (one per 30s window)', async () => {
  const { deps, saved, message, channelMessages } = makeDeps();
  let now = 1_000_000;
  deps.nowImpl = () => now;
  deps.parseQueue = {
    stats: () => ({ waiting: 100 }),
    enqueue: async () => {
      const err = new Error('AI parse queue is full');
      err.code = 'QUEUE_FULL';
      throw err;
    },
  };
  const attempt = (channelId = 'comm-channel') => handleProfileParsing({
    guildId: 'g-throttle', channelId, emoji: '📝', message,
    authorMember: leaderMember, reactorId: 'u5', deps,
  });

  await attempt();
  assert.equal(channelMessages.length, 1);
  assert.match(channelMessages[0], /AI is busy right now \(100 queued\)/);

  now += 1000;
  await attempt();
  await attempt();
  assert.equal(channelMessages.length, 1, 'repeat overflows within the window stay silent');

  // A different channel has its own throttle slot.
  const other = makeDeps();
  other.deps.nowImpl = deps.nowImpl;
  other.deps.parseQueue = deps.parseQueue;
  other.deps.settingsRepository.getChannel = async () => 'other-busy-channel';
  await handleProfileParsing({
    guildId: 'g-throttle', channelId: 'other-busy-channel', emoji: '📝', message: other.message,
    authorMember: leaderMember, reactorId: 'u5', deps: other.deps,
  });
  assert.equal(other.channelMessages.length, 1);

  now += 30000;
  await attempt();
  assert.equal(channelMessages.length, 2, 'notice repeats after the window expires');
  assert.equal(saved.length, 0);
});

test('unregistered author gets a needs-role notice', async () => {
  const { deps, saved, channelMessages, message } = makeDeps();
  const result = await handleProfileParsing({
    guildId: 'g1', channelId: 'comm-channel', emoji: '📝', message,
    authorMember: { id: 'u5', roles: [] }, reactorId: 'u5', deps,
  });
  assert.equal(result.reason, 'unregistered');
  assert.equal(saved.length, 0);
  assert.match(channelMessages[0], /needs a team role/);
});

function makeListenerContainer({ saved, removed = [], team = null, teamUpdates = [] }) {
  const roleNames = (member) => (Array.isArray(member?.roles) ? member.roles : []).map((r) => r?.name).filter(Boolean);
  return {
    env: { ai: { poeKey: 'poe-key' }, runtime: { reactionEmoji: '📝', moderatorRoles: ['Mod'] } },
    logger: null,
    services: {
      permissions: {
        isModerator: (member) => roleNames(member).includes('Mod'),
      },
    },
    repositories: {
      settings: {
        async getChannel() { return 'comm-channel'; },
        async getAiModel() { return 'Assistant'; },
      },
      roster: {
        async upsertMember(guildId, userId, record) { saved.push({ userId, record }); },
        async removeMember(guildId, userId) { removed.push({ guildId, userId }); return true; },
      },
      teams: {
        async findByMember() { return team; },
        async updateMembers(guildId, teamId, members) {
          teamUpdates.push({ guildId, teamId, members });
          if (team) team.members = members;
          return { modifiedCount: 1 };
        },
      },
    },
  };
}

const PST_RESPONSE = () => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ timezone: 'PST', goals: ['learn piano'] }) } }] }),
});

function hallMessage({ guild = null } = {}) {
  const message = {
    guildId: 'g1', channelId: 'comm-channel', guild,
    author: { id: 'u7', username: 'pianist', bot: false, mention: '<@u7>' },
    member: { id: 'u7', displayName: 'Pianist', roles: [{ name: 'Team Member' }] },
    content: 'I live in PST timezone and I want to learn piano every day',
    channel: { send: async () => ({ delete: async () => {} }) },
    reacted: [],
    reactions: { cache: new Map() },
    react: async () => {},
  };
  message.react = async (emoji) => { message.reacted.push(emoji); };
  return message;
}

function memoReaction(message, removedReactions) {
  return {
    emoji: { name: '📝' },
    message,
    users: { remove: async (uid) => { removedReactions.push(String(uid)); } },
  };
}

test('reaction listener: member reacts 📝 to own message -> AI parses and saves roster entry', async () => {
  const originalFetch = globalThis.fetch;
  const saved = [];
  const fetchCalls = [];
  const container = makeListenerContainer({ saved, fetchCalls });
  globalThis.fetch = async (...args) => { fetchCalls.push(args); return PST_RESPONSE(); };
  try {
    const listener = createReactionListener({ container, client: null });
    const message = hallMessage();
    const removedReactions = [];
    const reaction = memoReaction(message, removedReactions);
    await listener.handleReactionAdd(reaction, { id: 'u7', bot: false });
    assert.equal(fetchCalls.length, 1);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].userId, 'u7');
    assert.equal(saved[0].record.profile.timezone, 'PST');
    assert.equal(saved[0].record.kind, 'member');
    assert.deepEqual(message.reacted, ['💾']);
    assert.deepEqual(removedReactions, ['u7'], 'trigger 📝 removed after saving');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('reaction listener: in-team member’s 📝 profile saves to their team, not the roster pool', async () => {
  const originalFetch = globalThis.fetch;
  const saved = [];
  const removed = [];
  const teamUpdates = [];
  const fetchCalls = [];
  const team = {
    teamId: 't7', teamNumber: 7,
    members: {
      u7: { userId: 'u7', username: 'pianist', displayName: 'Pianist', roleTitle: 'Team Member', profile: {} },
      lead9: { userId: 'lead9', username: 'boss', displayName: 'Boss', roleTitle: 'Team Leader', profile: {} },
    },
  };
  const container = makeListenerContainer({ saved, removed, team, teamUpdates });
  globalThis.fetch = async (...args) => { fetchCalls.push(args); return PST_RESPONSE(); };
  try {
    const listener = createReactionListener({ container, client: null });
    const message = hallMessage();
    const removedReactions = [];
    const reaction = memoReaction(message, removedReactions);
    await listener.handleReactionAdd(reaction, { id: 'u7', bot: false });
    assert.equal(fetchCalls.length, 1);
    assert.deepEqual(removedReactions, ['u7'], 'trigger 📝 removed after saving to team');
    assert.equal(saved.length, 0, 'must not save to the unregistered roster pool');
    assert.deepEqual(removed, [{ guildId: 'g1', userId: 'u7' }]);
    assert.equal(teamUpdates.length, 1);
    assert.equal(teamUpdates[0].teamId, 't7');
    assert.equal(teamUpdates[0].members.u7.profile.timezone, 'PST');
    assert.equal(teamUpdates[0].members.u7.roleTitle, 'Team Member');
    assert.deepEqual(teamUpdates[0].members.lead9, team.members.lead9);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('reaction listener: ➕ on a short follow-up message by its author parses and merges', async () => {
  const originalFetch = globalThis.fetch;
  const saved = [];
  const fetchCalls = [];
  const container = makeListenerContainer({ saved, fetchCalls });
  globalThis.fetch = async (...args) => { fetchCalls.push(args); return PST_RESPONSE(); };
  try {
    const listener = createReactionListener({ container, client: null });
    const message = hallMessage();
    message.content = 'CEST';
    const removedReactions = [];
    const reaction = { emoji: { name: '➕' }, message, users: { remove: async (uid) => { removedReactions.push(String(uid)); } } };
    await listener.handleReactionAdd(reaction, { id: 'u7', bot: false });
    assert.equal(fetchCalls.length, 1, 'short ➕ fragments still reach the AI');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].record.profile.timezone, 'PST');
    assert.deepEqual(message.reacted, ['💾']);
    assert.deepEqual(removedReactions, ['u7'], 'trigger ➕ removed after saving');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('reaction listener: non-moderator 📝 on someone else’s message is stripped instantly, no AI request', async () => {
  const originalFetch = globalThis.fetch;
  const saved = [];
  const fetchCalls = [];
  const container = makeListenerContainer({ saved, fetchCalls });
  globalThis.fetch = async (...args) => { fetchCalls.push(args); return PST_RESPONSE(); };
  try {
    const listener = createReactionListener({ container, client: null });
    const removedReactions = [];
    const reaction = memoReaction(hallMessage(), removedReactions);
    await listener.handleReactionAdd(reaction, { id: 'rando1', bot: false, roles: [{ name: 'Team Member' }] });
    assert.equal(fetchCalls.length, 0);
    assert.equal(saved.length, 0);
    assert.deepEqual(removedReactions, ['rando1'], 'stray 📝 removed instantly');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('reaction listener: moderator 📝 on someone else’s message parses it, saves the author, and cleans up 📝', async () => {
  const originalFetch = globalThis.fetch;
  const saved = [];
  const fetchCalls = [];
  const container = makeListenerContainer({ saved, fetchCalls });
  globalThis.fetch = async (...args) => { fetchCalls.push(args); return PST_RESPONSE(); };
  try {
    const listener = createReactionListener({ container, client: null });
    const modMember = { id: 'mod1', roles: [{ name: 'Mod' }] };
    const guild = { members: { fetch: async () => modMember } };
    const message = hallMessage({ guild });
    const removedReactions = [];
    const reaction = memoReaction(message, removedReactions);
    await listener.handleReactionAdd(reaction, { id: 'mod1', bot: false });
    assert.equal(fetchCalls.length, 1, 'moderator 📝 triggers the AI parse');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].userId, 'u7', 'profile saved for the author, not the moderator');
    assert.equal(saved[0].record.profile.timezone, 'PST');
    assert.equal(saved[0].record.kind, 'member');
    assert.deepEqual(message.reacted, ['💾']);
    assert.deepEqual(removedReactions, ['mod1', 'u7'], 'trigger 📝 reactions removed after saving');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
