// Guild hall panel builders (pure data). The stored hall panel is STATIC
// general information (like the leader-hub panel) — the live team list
// is only ever shown ephemerally via View Teams, built fresh on click, so
// no panel updates are needed when teams change.

import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';
import { TEAM_MANAGER_COLOR, boxedGuildMessage } from './panel.js';
import { normalizedMemberName } from '../../../shared/discord/display-name.js';
import { scoreTo100 } from '../../../shared/discord/scores.js';
import { ROSTER_COPY } from './copy.js';

export function guildHallSpots(team, maxTeamSize = 12) {
  return Math.max(0, maxTeamSize - Object.keys(team?.members || {}).length);
}

function leaderNames(team) {
  return Object.values(team?.members || {})
    .filter((m) => m.roleTitle === 'Team Leader')
    .map((m) => normalizedMemberName(m, ''))
    .filter(Boolean)
    .join(', ');
}

export function buildGuildHallPanelEmbed() {
  return {
    description: '```\n' + ROSTER_COPY.guildHall.panelLines.join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildGuildHallPanelComponents() {
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'guildhall:panel:view_teams', label: ROSTER_COPY.guildHall.viewTeamsLabel, style: 'primary', emoji: CUSTOM_EMOJIS.view },
      { type: 'button', customId: 'guildhall:panel:search_teams', label: ROSTER_COPY.guildHall.searchTeamsLabel, style: 'success', emoji: CUSTOM_EMOJIS.search },
      { type: 'button', customId: 'guildhall:panel:leave_team', label: ROSTER_COPY.guildHall.leaveLabel, style: 'danger', emoji: CUSTOM_EMOJIS.personrunning },
    ] },
  ];
}

export const GUILD_TEAMS_PAGE_SIZE = 4;

// Paginate the sorted team list for the View Teams embed/select. The
// viewer's own team is marked in the list and, when there are enough
// teams to paginate, the list opens on the page containing their team.
export function paginateGuildTeams(teams = [], page = 0) {
  const sorted = [...teams].sort((a, b) => a.teamNumber - b.teamNumber);
  const pageCount = Math.max(1, Math.ceil(sorted.length / GUILD_TEAMS_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, Math.floor(page) || 0), pageCount - 1);
  return {
    sorted,
    pageTeams: sorted.slice(safePage * GUILD_TEAMS_PAGE_SIZE, (safePage + 1) * GUILD_TEAMS_PAGE_SIZE),
    page: safePage,
    pageCount,
  };
}

export function guildTeamsPageForTeam(teams = [], teamId = null) {
  if (teamId == null) return 0;
  const sorted = [...teams].sort((a, b) => a.teamNumber - b.teamNumber);
  const index = sorted.findIndex((t) => String(t.teamId) === String(teamId));
  return index >= 0 ? Math.floor(index / GUILD_TEAMS_PAGE_SIZE) : 0;
}

export function buildGuildTeamsEmbed({ teams = [], maxTeamSize = 12, currentTeamId = null, page = 0 } = {}) {
  const { pageTeams, page: safePage, pageCount } = paginateGuildTeams(teams, page);
  const lines = [...ROSTER_COPY.guildHall.teamsLines];
  if (!pageTeams.length) {
    lines.push(...ROSTER_COPY.guildHall.noGuilds);
  } else {
    lines.push(ROSTER_COPY.guildHall.guildsHeader);
    for (const team of pageTeams) {
      const spots = guildHallSpots(team, maxTeamSize);
      const spotsText = spots === 0 ? 'FULL' : `${spots} spot${spots === 1 ? '' : 's'} open`;
      const marker = currentTeamId != null && String(team.teamId) === String(currentTeamId) ? ' ◀ YOU' : '';
      lines.push(`   ◦ Team ${team.teamNumber} (#${team.channelName})${marker}`);
      lines.push(`     ▸ ${spotsText}`);
      lines.push(`     ▸ Led by ${leaderNames(team) || 'no leader yet'}`);
    }
    if (pageCount > 1) {
      lines.push('', ROSTER_COPY.guildHall.teamsPage(safePage, pageCount));
    }
    if (pageTeams.some((team) => guildHallSpots(team, maxTeamSize) > 0)) {
      lines.push(...ROSTER_COPY.guildHall.pickOpenGuild);
    }
  }
  return {
    description: '```\n' + lines.join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildGuildTeamsPaginationComponents({ page = 0, pageCount = 1 } = {}) {
  if (!pageCount || pageCount <= 1) return [];
  return [{
    type: 'row',
    components: [
      {
        type: 'button',
        customId: `guildhall:teams_page:${Math.max(0, page - 1)}`,
        label: 'Previous',
        style: 'secondary',
        emoji: CUSTOM_EMOJIS.chevron_left,
        disabled: page <= 0,
      },
      {
        type: 'button',
        customId: `guildhall:teams_page:${Math.min(pageCount - 1, page + 1)}`,
        label: 'Next',
        style: 'secondary',
        emoji: CUSTOM_EMOJIS.chevron_right,
        disabled: page >= pageCount - 1,
      },
    ],
  }];
}

export function buildGuildHallTeamSelect({ teams = [], maxTeamSize = 12, selectedTeamId = null, preserveOrder = false, optionDescriptions = null, customId = 'guildhall:join_select' } = {}) {
  const all = preserveOrder ? [...teams] : [...teams].sort((a, b) => a.teamNumber - b.teamNumber);
  return {
    type: 'select',
    customId,
    placeholder: 'Choose a team...',
    minValues: 1,
    maxValues: 1,
    options: all.slice(0, 25).map((team) => {
      const spots = guildHallSpots(team, maxTeamSize);
      const spotsText = spots > 0 ? `${spots} spot${spots === 1 ? '' : 's'} open` : 'FULL';
      const override = optionDescriptions && typeof optionDescriptions.get === 'function'
        ? optionDescriptions.get(String(team.teamId))
        : optionDescriptions?.[String(team.teamId)];
      return {
        label: `Team ${team.teamNumber} (#${team.channelName})`,
        description: override || spotsText,
        value: String(team.teamId),
        default: selectedTeamId !== null && String(team.teamId) === String(selectedTeamId),
      };
    }),
  };
}

// Search results deliberately do NOT use the boxed banner style: long
// team lines overflow the monospace box. Like the removal-request embed,
// this is a structured embed: a title plus labelled fields whose values
// are ```markdown / ``` code blocks (the # and * lines render
// highlighted). Per guild: an inline Guild field with the Fit field
// beside it, plus an invisible spacer field completing the 3-column row
// (same trick as the reflection embed) so the next guild starts fresh
// instead of staggering diagonally. The handler pages results at
// GUILD_SEARCH_PAGE_SIZE guilds per embed (the slice below is a safety
// cap well under Discord's 25-field limit); the picker on each page
// offers that page's guilds in ranked order.
export const GUILD_SEARCH_PAGE_SIZE = 4;

// Relative omission: a guild is shown only if its combined score
// ((TimeZone + Interests) / 2, backend 0..1) reaches this fraction of
// the best available guild's combined score. In a weak field (10/15/20)
// the 20 still leads and shows; in a strong field (100/90/80) the 10s
// and 20s are comparatively poor and are omitted. All-zero fields show
// nothing.
export const GUILD_SEARCH_MIN_RELATIVE_FRACTION = 0.5;

export function filterGuildSearchResults(results = []) {
  if (!results.length) return [];
  const combined = (r) => ((Number(r.tzScore) || 0) + (Number(r.catScore) || 0)) / 2;
  const best = Math.max(...results.map(combined));
  if (!(best > 0)) return [];
  const threshold = best * GUILD_SEARCH_MIN_RELATIVE_FRACTION;
  return results.filter((r) => combined(r) >= threshold);
}

export function buildGuildSearchPaginationComponents({ page = 0, pageCount = 1 } = {}) {
  if (!pageCount || pageCount <= 1) return [];
  return [{
    type: 'row',
    components: [
      {
        type: 'button',
        customId: `guildhall:search_page:${Math.max(0, page - 1)}`,
        label: 'Previous',
        style: 'secondary',
        emoji: CUSTOM_EMOJIS.chevron_left,
        disabled: page <= 0,
      },
      {
        type: 'button',
        customId: `guildhall:search_page:${Math.min(pageCount - 1, page + 1)}`,
        label: 'Next',
        style: 'secondary',
        emoji: CUSTOM_EMOJIS.chevron_right,
        disabled: page >= pageCount - 1,
      },
    ],
  }];
}

export function buildGuildSearchEmbed({ results = [], maxTeamSize = 12, hasProfile = true, page = 0, pageCount = 1 } = {}) {
  const base = { title: ROSTER_COPY.guildHall.searchTitle, color: TEAM_MANAGER_COLOR };

  if (!hasProfile) {
    return { ...base, description: ROSTER_COPY.guildHall.noProfile };
  }
  if (!results.length) {
    return { ...base, description: ROSTER_COPY.guildHall.noMatches };
  }

  return {
    ...base,
    description: ROSTER_COPY.guildHall.searchDescription
      + (pageCount > 1 ? ROSTER_COPY.guildHall.searchPage(page, pageCount) : ''),
    fields: results.slice(0, 8).flatMap((result) => {
      const { team } = result;
      const memberCount = Object.keys(team.members || {}).length;
      return [
        {
          name: '⟡ Team',
          value: '```markdown\n# Team ' + team.teamNumber + ' (#' + team.channelName + ')\n* ' + memberCount + '/' + maxTeamSize + ' members\n```',
          inline: true,
        },
        {
          name: '▸ Fit',
          value: '```\nTimeZone: ' + scoreTo100(result.tzScore) + '\nInterests: ' + scoreTo100(result.catScore) + '\n```',
          inline: true,
        },
        { name: '\u200b', value: '\u200b', inline: true },
      ];
    }),
  };
}

export function buildGuildHallBackButton(customId = 'guildhall:back_to_teams') {
  return {
    type: 'button',
    customId,
    label: ROSTER_COPY.guildHall.backLabel,
    style: 'secondary',
    emoji: CUSTOM_EMOJIS.go_back,
  };
}

export function buildGuildHallInviteButton({ teamId }) {
  return {
    type: 'button',
    customId: `guildhall:invite:${teamId}`,
    label: ROSTER_COPY.guildHall.sendPetitionLabel,
    style: 'success',
    emoji: CUSTOM_EMOJIS.mailing,
  };
}

export function buildGuildJoinDecisionComponents({ requestId }) {
  return [
    { type: 'row', components: [
      { type: 'button', customId: `guildhall:decision:${requestId}:accept`, label: ROSTER_COPY.guildHall.acceptLabel, style: 'success', emoji: CUSTOM_EMOJIS.checkmark4 },
      { type: 'button', customId: `guildhall:decision:${requestId}:deny`, label: ROSTER_COPY.guildHall.denyLabel, style: 'danger', emoji: CUSTOM_EMOJIS.cancel },
    ] },
  ];
}

export function buildGuildInviteEmbed({ seekerName, memberName, team, spotsRemaining, mode = 'direct', betrayalFromTeam = null }) {
  const spotsText = spotsRemaining === 1 ? '1 spot left' : `${spotsRemaining} spots left`;
  const tail = mode === 'direct' ? 'to your team' : 'open';
  const name = seekerName ?? memberName;
  if (betrayalFromTeam) {
    return boxedGuildMessage(ROSTER_COPY.guildHall.inviteBetrayal({ seekerName: name, fromTeam: betrayalFromTeam }));
  }
  return boxedGuildMessage(ROSTER_COPY.guildHall.invite({ seekerName: name, team, spotsText, tail }));
}

export function buildBetrayalWarningEmbed({ fromTeam, toTeam }) {
  return boxedGuildMessage(ROSTER_COPY.guildHall.betrayalWarning({ fromTeam, toTeam }));
}

export function buildInviteSentEmbed({ team, mode = 'direct' }) {
  const recipient = ROSTER_COPY.guildHall.inviteRecipient[mode] || ROSTER_COPY.guildHall.inviteRecipient.direct;
  return boxedGuildMessage(ROSTER_COPY.guildHall.inviteSent({ team, recipient }));
}

export function buildLeaveTeamConfirmEmbed({ team }) {
  return boxedGuildMessage(ROSTER_COPY.guildHall.leaveTeamConfirm({ team }));
}

export function buildLeaveTeamConfirmComponents() {
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'guildhall:leave_team_confirm', label: 'Yes, Leave', style: 'danger', emoji: CUSTOM_EMOJIS.personrunning },
      { type: 'button', customId: 'guildhall:leave_team_cancel', label: 'Cancel', style: 'secondary' },
    ] },
  ];
}

export function buildLeftTeamEmbed({ team }) {
  return boxedGuildMessage(`You left Team ${team.teamNumber}. Your registration status was kept.`);
}

export function buildStayedEmbed() {
  return boxedGuildMessage(ROSTER_COPY.guildHall.stayed);
}

export function buildJoinGrantedEmbed({ team }) {
  return boxedGuildMessage(ROSTER_COPY.guildHall.joinGranted({ team }));
}

export function buildJoinDeniedEmbed({ team }) {
  return boxedGuildMessage(ROSTER_COPY.guildHall.joinDenied({ team }));
}

export function buildJoinDecisionEmbed({ seekerName, memberName, team, granted }) {
  const name = seekerName ?? memberName;
  return boxedGuildMessage(granted
    ? ROSTER_COPY.guildHall.joinDecisionGranted({ seekerName: name, team })
    : ROSTER_COPY.guildHall.joinDecisionDenied({ seekerName: name, team }));
}

export function buildGuildVoteEmbed({ seekerName, memberName, accepts, denies, total, betrayalFromTeam = null }) {
  const remaining = Math.max(0, total - accepts - denies);
  const origin = betrayalFromTeam ? ` of Team ${betrayalFromTeam.teamNumber}` : '';
  const name = seekerName ?? memberName;
  return boxedGuildMessage(ROSTER_COPY.guildHall.vote({ seekerName: name, origin, accepts, denies, remaining }));
}

export function buildGuildVoteComponents({ requestId }) {
  return [
    { type: 'row', components: [
      { type: 'button', customId: `guildhall:vote:${requestId}:accept`, label: 'Accept', style: 'success', emoji: CUSTOM_EMOJIS.checkmark4 },
      { type: 'button', customId: `guildhall:vote:${requestId}:deny`, label: 'Deny', style: 'danger', emoji: CUSTOM_EMOJIS.cancel },
    ] },
  ];
}

export function buildLeaderInviteEmbed({ inviterName, team, spotsRemaining }) {
  const spotsText = spotsRemaining === 1 ? '1 spot left' : `${spotsRemaining} spots left`;
  return boxedGuildMessage(ROSTER_COPY.guildHall.leaderInvite({ inviterName, team, spotsText }));
}

export function buildGuildInviteDecisionComponents({ requestId }) {
  return [
    { type: 'row', components: [
      { type: 'button', customId: `guildhall:invite_decision:${requestId}:accept`, label: 'Accept', style: 'success', emoji: CUSTOM_EMOJIS.checkmark4 },
      { type: 'button', customId: `guildhall:invite_decision:${requestId}:deny`, label: 'Deny', style: 'danger', emoji: CUSTOM_EMOJIS.cancel },
    ] },
  ];
}
