// Fellowship roster embed + view model (parity copy from
// Betterment/cogs/TeamManager/ui/fellowship_roster.py).

import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';

const LEADER_RANKS = ['Leader', 'Second-Commander'];

export function buildFellowshipEmbed({ team, marathonActive }) {
  const members = Object.values(team.members || {});
  const leaders = members.filter((m) => m.roleTitle === 'Team Leader');
  const fellows = members.filter((m) => m.roleTitle !== 'Team Leader');

  const leadershipLines = leaders.length > 0
    ? leaders.map((leader, i) => `  \u25b8 ${leader.displayName} - ${LEADER_RANKS[i] || LEADER_RANKS[1]}\n`)
    : ['  \u25b8 No leaders assigned\n'];
  const membersLines = fellows.length > 0
    ? fellows.map((member) => `  \u2022 ${member.displayName}\n`)
    : ['  \u2022 No members in the team\n'];

  const marathonStatus = marathonActive ? 'Active in Marathon' : 'Marathon Inactive';
  const description =
    '```\n' +
    '✦ TEAM ROSTER ✦\n\n' +
    `${team.teamRole} (${team.channelName})\n` +
    `${marathonStatus}\n\n` +
    '☥ Leadership:\n' +
    leadershipLines.join('') +
    '\n' +
    '☥ Members:\n' +
    membersLines.join('') +
    '\n' +
    'Use the tools below to guide your team\n' +
    '```';

  return { title: '', description, color: 0x242429 };
}

export function buildFellowshipButtons() {
  return [
    { label: 'Remove Member', style: 'danger', emoji: CUSTOM_EMOJIS.remove4 },
    { label: 'Rename Channel', style: 'secondary', emoji: CUSTOM_EMOJIS.edit2 },
  ];
}

export function buildFellowshipView({ team }) {
  const members = Object.values(team.members || {});
  const regularMembers = members.filter((m) => m.roleTitle !== 'Team Leader');
  return { buttons: buildFellowshipButtons(), regularMembers };
}
