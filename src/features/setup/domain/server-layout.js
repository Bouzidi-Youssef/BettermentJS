// Declarative server layout for /setup.
//
// Categories and channels are created in the order declared here. The
// `guilds` category is intentionally NOT created: team channels (and their
// category) belong to the teams/marathon feature, so /setup only links it if
// it already exists.
//
// Permission rules use semantic keys so the domain stays free of discord.js:
//   everyone, staff, teamLeader, teamMember, unregistered, bot
// and semantic flags:
//   view, read, send, embed, attach, connect, speak

import { GUILD_CATEGORY_NAME, MARATHON_CATEGORY_NAME, ROLE_NAMES } from '../../../config/constants.js';

export { GUILD_CATEGORY_NAME };

export const CATEGORY_NAMES = {
  heralds: '⪻ ······ info ······ ⪼',
  marathon: MARATHON_CATEGORY_NAME,
  guilds: GUILD_CATEGORY_NAME,
  voice: '⪻ ······ voice channels ······ ⪼',
  hearth: '⪻ ······ community ······ ⪼',
  council: '⪻ ······ staff ······ ⪼',
};

export const SETUP_ROLES = [
  { name: ROLE_NAMES.teamLeader, color: 0xf1c40f, hoist: true, mentionable: false },
  { name: ROLE_NAMES.teamMember, color: 0x3498db, hoist: false, mentionable: false },
  { name: ROLE_NAMES.unregistered, color: 0x95a5a6, hoist: false, mentionable: false },
];

// Explicit per-role denies (not just @everyone) so Discord's advanced
// permissions UI shows ❌ for Send Messages on the team roles themselves.
const READ_ONLY = [
  { role: 'everyone', allow: ['view', 'read'], deny: ['send'] },
  { role: 'teamLeader', allow: [], deny: ['send', 'embed', 'attach'] },
  { role: 'teamMember', allow: [], deny: ['send', 'embed', 'attach'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach'] },
];

// Public forums: everyone can read and participate in existing posts, but only
// moderators/staff (+ bot) can create new posts.
const PUBLIC_FORUM_MOD_POSTS_ONLY = [
  { role: 'everyone', allow: ['view', 'read', 'send', 'sendInThreads', 'polls'], deny: ['createThreads'] },
  { role: 'teamLeader', allow: ['send', 'sendInThreads', 'polls'], deny: ['createThreads'] },
  { role: 'teamMember', allow: ['send', 'sendInThreads', 'polls'], deny: ['createThreads'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'sendInThreads', 'createThreads', 'polls', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'sendInThreads', 'createThreads', 'polls', 'embed', 'attach'] },
];

// Only recruitment, parley and guild-hall are member-exclusive: @everyone
// is denied view there, so anyone without a Team Leader / Team Member role
// (including Unregistered members) does not see them. Everything else
// stays public.
const MEMBERS_READ_ONLY = [
  { role: 'everyone', allow: [], deny: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'teamLeader', allow: ['view', 'read'], deny: ['send', 'embed', 'attach'] },
  { role: 'teamMember', allow: ['view', 'read'], deny: ['send', 'embed', 'attach'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach'] },
];

const MEMBERS_OPEN = [
  { role: 'everyone', allow: [], deny: ['view', 'read'] },
  { role: 'teamLeader', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'teamMember', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach'] },
];

const LEADER_ONLY = [
  { role: 'everyone', allow: [], deny: ['view', 'send'] },
  { role: 'teamLeader', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach'] },
];

// Leader-quarters is a read-only hall for leaders (the bot panel lives
// there); only staff and the bot may write.
const LEADER_READ_ONLY = [
  { role: 'everyone', allow: [], deny: ['view', 'send'] },
  { role: 'teamLeader', allow: ['view', 'read'], deny: ['send', 'embed', 'attach'] },
  { role: 'teamMember', allow: [], deny: ['view', 'send'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach'] },
];

// Temp-voice interface panel channel: everyone can see and use the
// buttons (component interactions do not need Send Messages), nobody can
// chat in it; staff and the bot may also post.
const VOICE_CONTROLS_POLICY = [
  { role: 'everyone', allow: ['view', 'read'], deny: ['send', 'embed', 'attach'] },
  { role: 'teamLeader', allow: ['view', 'read'], deny: ['send', 'embed', 'attach'] },
  { role: 'teamMember', allow: ['view', 'read'], deny: ['send', 'embed', 'attach'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach'] },
];

// "☕・team-voice" lobby: registered team members only.
const TEAM_VOICE_LOBBY_POLICY = [
  { role: 'everyone', allow: [], deny: ['view', 'read'] },
  { role: 'teamLeader', allow: ['view', 'read', 'connect', 'speak'], deny: ['send', 'embed', 'attach'] },
  { role: 'teamMember', allow: ['view', 'read', 'connect', 'speak'], deny: ['send', 'embed', 'attach'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach', 'connect', 'speak'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach', 'connect', 'speak'] },
];

// "➕・create-channel" lobby: public (anyone can join; joining moves them
// into their own temp voice channel). No text posting.
const TEMP_VOICE_LOBBY_POLICY = [
  { role: 'everyone', allow: ['view', 'read', 'connect', 'speak'], deny: ['send', 'embed', 'attach'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach', 'connect', 'speak'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach', 'connect', 'speak'] },
];

const STAFF_ONLY = [
  { role: 'everyone', allow: [], deny: ['view'] },
  { role: 'staff', allow: ['view', 'read', 'send', 'embed', 'attach'] },
  { role: 'bot', allow: ['view', 'read', 'send', 'embed', 'attach'] },
];

export const SERVER_LAYOUT = [
  {
    key: 'heralds',
    name: CATEGORY_NAMES.heralds,
    policy: READ_ONLY,
    channels: [
      { key: 'rules', name: '📜・rules', type: 'text', setting: null, policy: READ_ONLY, position: 0 },
      { key: 'announcements', name: '📣・announcements', type: 'text', setting: 'news', policy: READ_ONLY, position: 1 },
      { key: 'heroes', name: '🏆・heroes', type: 'text', setting: 'heroes', policy: READ_ONLY, position: 2 },
    ],
  },
  {
    key: 'marathon',
    name: CATEGORY_NAMES.marathon,
    policy: [],
    channels: [
      { key: 'registration', name: '🏁・registration', type: 'text', setting: 'marathonRegistration', policy: READ_ONLY, position: 0 },
      { key: 'recruitment', name: '📝・recruitment', type: 'text', setting: 'communication', policy: MEMBERS_OPEN, position: 1 },
      { key: 'guild-hall', name: '📋・team-directory', type: 'text', setting: 'guildHall', policy: MEMBERS_READ_ONLY, position: 2 },
      { key: 'leader-quarters', name: '🧭・leader-hub', type: 'text', setting: 'onlyLeaders', policy: LEADER_READ_ONLY, position: 3 },
      { key: 'audience-chamber', name: '📢・leader-chat', type: 'text', setting: 'leadersChat', policy: LEADER_ONLY, position: 4 },
      { key: 'quest-board', name: '📌・challenges', type: 'forum', setting: 'questBoard', policy: PUBLIC_FORUM_MOD_POSTS_ONLY, position: 'last' },
    ],
  },
  {
    // Voice: interface panel + team-voice lobby + personal temp-voice lobby.
    key: 'voice',
    name: CATEGORY_NAMES.voice,
    policy: [],
    channels: [
      { key: 'voice-controls', name: '✨・interface', type: 'text', setting: 'voiceControls', policy: VOICE_CONTROLS_POLICY, position: 0 },
      { key: 'team-voice', name: '☕・team-voice', type: 'voice', setting: 'teamVoiceLobby', policy: TEAM_VOICE_LOBBY_POLICY, position: 1 },
      { key: 'create-channel', name: '➕・create-channel', type: 'voice', setting: 'voiceCreate', policy: TEMP_VOICE_LOBBY_POLICY, position: 2 },
    ],
  },
  {
    key: 'hearth',
    name: CATEGORY_NAMES.hearth,
    policy: [],
    channels: [
      { key: 'tavern', name: '💬・general', type: 'text', setting: null, policy: [], position: 0 },
      { key: 'parley', name: '🤝・discussion', type: 'text', setting: 'parley', policy: MEMBERS_OPEN, position: 1 },
      { key: 'circles', name: '🏛️・clubs', type: 'forum', setting: 'circles', policy: PUBLIC_FORUM_MOD_POSTS_ONLY, position: 2 },
      { key: 'study-hall', name: '🎙️・study-room', type: 'voice', setting: null, policy: [], position: 3 },
    ],
  },
  {
    key: 'council',
    name: CATEGORY_NAMES.council,
    policy: STAFF_ONLY,
    channels: [
      { key: 'marathon-control', name: '⏱️・marathon-control', type: 'text', setting: 'marathonControl', policy: STAFF_ONLY, position: 0 },
      { key: 'team-management', name: '🛠️・team-management', type: 'text', setting: 'teamManagement', policy: [], position: 1 },
      { key: 'embed-forge', name: '🧰・embed-builder', type: 'text', setting: 'embedBuilder', policy: [], position: 2 },
      { key: 'removal-requests', name: '📨・removal-requests', type: 'text', setting: 'memberRemovalRequests', policy: [], position: 3 },
      { key: 'settings', name: '⚙️・settings', type: 'text', setting: 'settingsPanel', policy: [], position: 'last' },
    ],
  },
];
