// Team management panel builders (pure data, no discord.js import).
// Copy is preserved where neutral; theme-heavy team-manager panel copy is neutralized
// per user instruction.

import { formatFitScoreString } from '../../../shared/discord/scores.js';
import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';

export const TEAM_PANEL_TITLE = 'Team Management';
export const TEAM_PANEL_COLOR = 0x242429;

function teamNumberSortKey(team) {
  const match = /\d+/.exec(String(team?.teamNumber ?? team?.teamRole ?? ''));
  return match ? Number(match[0]) : Number.MAX_SAFE_INTEGER;
}

export function buildTeamsPanelEmbed({ teams = [] } = {}) {
  // Display order is always numeric; Mongo finds have no inherent order, so
  // a later-renumbered team must not jump the queue by document age.
  // Marathon lifecycle/status lives on the Marathon Control panel; this
  // panel no longer carries a Marathon Status field.
  const sorted = [...teams].sort((a, b) => teamNumberSortKey(a) - teamNumberSortKey(b));
  const description = sorted.length === 0
    ? 'No teams are registered yet. Use `/create_team` or the `Fetch Data` button to find teams.'
    : '**Registered Teams:**\n' + sorted
      .map((t) => `• \`${t.teamRole}\` (${Object.keys(t.members || {}).length} members) - \`#${t.channelName}\``)
      .join('\n');

  return {
    title: TEAM_PANEL_TITLE,
    description,
    color: TEAM_PANEL_COLOR,
  };
}

export function buildTeamsPanelComponents() {
  // Row 0: core actions; Row 1: sync. Marathon lifecycle lives on its own
  // Marathon Control panel (marathon feature), decoupled from this panel.
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'teams:panel:view', label: 'View Teams', style: 'primary' },
      { type: 'button', customId: 'teams:panel:delete', label: 'Delete Team', style: 'danger' },
      { type: 'button', customId: 'teams:panel:reflect', label: 'Reflect & Form Teams', style: 'secondary' },
    ] },
    { type: 'row', components: [
      { type: 'button', customId: 'teams:panel:fetch_data', label: 'Fetch Data', style: 'secondary' },
      { type: 'button', customId: 'teams:panel:refresh', label: 'Refresh', style: 'secondary' },
    ] },
  ];
}

export function buildReflectionEmbed(results) {
  const embed = {
    title: '🔍 Reflection Report',
    color: 0x9b59b6,
    fields: [
      { name: 'Unassigned Leaders', value: String(results?.unassignedLeaderCount ?? 0), inline: true },
      { name: 'Unassigned Members', value: String(results?.unassignedMemberCount ?? 0), inline: true },
      { name: '\u200b', value: '\u200b', inline: true },
    ],
  };
  const sortKey = (t) => { const m = /\d+/.exec(String(t)); return m ? Number(m[0]) : 0; };
  const warningLines = [];
  if (results?.emptyTeams?.length) warningLines.push(`- Empty Team(s): ${[...results.emptyTeams].sort((a, b) => sortKey(a) - sortKey(b)).map((t) => `\`${t}\``).join(' - ')}`);
  if (results?.noLeaderTeams?.length) warningLines.push(`- Teams without Leader: ${[...results.noLeaderTeams].sort((a, b) => sortKey(a) - sortKey(b)).map((t) => `\`${t}\``).join(' - ')}`);
  if (warningLines.length) embed.fields.push({ name: '⚠️ Warnings', value: warningLines.join('\n'), inline: false });
  if (results?.unassignedMembers?.length) {
    embed.fields.push({ name: 'Unassigned Members', value: '```' + results.unassignedMembers.join('\n') + '```', inline: false });
  } else {
    embed.fields.push({ name: 'Unassigned Members', value: '✅ All registered members are assigned to teams.', inline: false });
  }
  return embed;
}

export function teamDisplayName(team) {
  return `Team ${team.teamNumber}`;
}

export function buildTeamDetailEmbed({ team, resolvedMembers = {} }) {
  const teamRole = team.teamRole || teamDisplayName(team);
  const embed = {
    title: `Team Details: ${teamRole}`,
    color: 0x3498db,
    fields: [
      { name: 'Channel', value: `\`#${team.channelName}\``, inline: true },
      { name: 'Team Number', value: `\`${team.teamNumber}\``, inline: true },
    ],
    footer: { text: `Team ID: ${teamRole}` },
  };
  const entries = Object.entries(team.members || {});
  if (entries.length === 0) {
    embed.fields.push({ name: 'Members (0)', value: 'This team has no members.', inline: false });
    return embed;
  }
  const lines = entries.map(([userId, member], i) => {
    const resolved = resolvedMembers[userId];
    const label = resolved
      ? `${i + 1} • ${resolved.displayName} • ${resolved.roleTitle}`
      : `${i + 1} • ${member.displayName || userId} • ${member.roleTitle || 'Team Member'}`;
    return `\`${label}\``;
  });
  embed.fields.push({ name: `Members (${entries.length})`, value: lines.join('\n'), inline: false });
  return embed;
}

export function buildTeamSelect({ teams, action }) {
  return {
    type: 'select',
    customId: `teams:select:${action}`,
    placeholder: `Select a team to ${action}...`,
    minValues: 1,
    maxValues: 1,
    options: (teams || []).slice(0, 25).map((team) => ({
      label: teamDisplayName(team),
      description: `#${team.channelName} | ${Object.keys(team.members || {}).length} members`,
      value: String(team.teamId),
    })),
  };
}

export function buildTeamManagementComponents({ team }) {
  const buttons = [
    { type: 'button', customId: `teams:team:${team.teamId}:edit_channel`, label: 'Edit Channel', style: 'secondary' },
  ];
  if (team.members && Object.keys(team.members).length > 0) {
    buttons.push({ type: 'button', customId: `teams:team:${team.teamId}:remove_member`, label: 'Remove Member', style: 'danger' });
  }
  return [{ type: 'row', components: buttons }];
}

export function buildConfirmDeleteComponents({ teamId }) {
  return [{
    type: 'row',
    components: [
      { type: 'button', customId: `teams:team:${teamId}:confirm_delete`, label: 'Confirm & Delete', style: 'danger' },
    ],
  }];
}

export function buildReflectionActionsComponents() {
  return [{
    type: 'row',
    components: [
      { type: 'button', customId: 'teams:panel:assign_member', label: 'Assign Member', style: 'success' },
      { type: 'button', customId: 'teams:panel:form_teams', label: 'Form New Teams', style: 'primary' },
    ],
  }];
}

export function buildProposedFormationEmbed({ proposedTeams }) {
  const fields = (proposedTeams || []).map((team, i) => ({
    name: `Team ${i + 1}`,
    value: (team.members || []).map((m) => `• ${m.displayName} (${m.roleTitle})`).join('\n') || 'No members',
    inline: false,
  }));
  return {
    title: '🚀 Proposed Team Formation',
    description: `Algorithm suggests **${(proposedTeams || []).length}** new team(s).`,
    color: 0x3498db,
    fields,
  };
}

export function buildFormationConfirmComponents({ count }) {
  return [{
    type: 'row',
    components: [
      { type: 'button', customId: 'teams:formation:confirm', label: `Create ${count} New Teams`, style: 'success' },
    ],
  }];
}

export function buildAssignMemberSelect({ members }) {
  return {
    type: 'select',
    customId: 'teams:assign:member_select',
    placeholder: 'Select an unassigned member...',
    minValues: 1,
    maxValues: 1,
    options: (members || []).slice(0, 25).map((m) => ({
      label: m.displayName || m.username || String(m.userId),
      description: `Role: ${m.roleTitle || (m.kind === 'leader' ? 'Team Leader' : 'Team Member')}`,
      value: String(m.userId),
    })),
  };
}

// --- Components V2 panel -----------------------------------------------------
// Pure-data V2 container specs (converted once in render.js). The stored
// Team Management panel is a paginated directory: one Section per team with
// its own View button (no select-to-view two-step), pagination for >4
// teams, and the full moderator CRUD surface on the panel itself.

export const TEAMS_PANEL_PAGE_SIZE = 4;
export const TEAM_DETAIL_PAGE_SIZE = 5;

export function sortTeamsNumeric(teams = []) {
  return [...teams].sort((a, b) => teamNumberSortKey(a) - teamNumberSortKey(b));
}

export function teamStats(team, maxTeamSize = 12) {
  const members = Object.values(team?.members || {});
  const leaders = members.filter((m) => (m.roleTitle || '') === 'Team Leader');
  const count = members.length;
  return {
    count,
    leaders,
    leaderNames: leaders.map((m) => m.displayName || m.username || m.userId).filter(Boolean),
    spots: Math.max(0, maxTeamSize - count),
    full: count >= maxTeamSize,
    empty: count === 0,
    leaderless: count > 0 && leaders.length === 0,
  };
}

function teamHealthNote(stats) {
  const notes = [];
  if (stats.empty) notes.push('empty');
  if (stats.leaderless) notes.push('no leader');
  if (stats.full) notes.push('full');
  return notes.length ? ` · ${notes.join(' · ')}` : '';
}

function paginate(items, page, pageSize) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(0, Number(page) || 0), totalPages - 1);
  return {
    pageItems: items.slice(safePage * pageSize, safePage * pageSize + pageSize),
    page: safePage,
    totalPages,
  };
}

export function buildTeamsPanelV2({ teams = [], page = 0, maxTeamSize = 12 } = {}) {
  const sorted = sortTeamsNumeric(teams);
  const totalMembers = sorted.reduce((n, t) => n + Object.keys(t.members || {}).length, 0);
  const attention = sorted.filter((t) => { const s = teamStats(t, maxTeamSize); return s.empty || s.leaderless || s.full; }).length;
  const { pageItems, page: safePage, totalPages } = paginate(sorted, page, TEAMS_PANEL_PAGE_SIZE);

  const children = [
    { type: 'text', content: `## Team Management\n\`\`\`\n${sorted.length} team${sorted.length === 1 ? '' : 's'} · ${totalMembers} member${totalMembers === 1 ? '' : 's'}\n\`\`\`${attention ? `\n▸ ${attention} team${attention === 1 ? '' : 's'} need attention (empty / no leader / full)` : ''}` },
    { type: 'separator' },
  ];

  if (!sorted.length) {
    children.push({ type: 'text', content: 'No teams are registered yet. Create one below, or use **Fetch Data** to import teams from Discord roles.' });
  } else {
    for (const team of pageItems) {
      const stats = teamStats(team, maxTeamSize);
      const ledBy = stats.leaderNames.length ? `▸ Led by ${stats.leaderNames.join(', ')}` : '▸ No leader assigned';
      children.push({
        type: 'section',
        texts: [`**\`${teamDisplayName(team)}\`** (#${team.channelName}) — \`${stats.count}/${maxTeamSize} members\`${teamHealthNote(stats)}\n${ledBy}`],
        accessory: { type: 'button', customId: `teams:v2:view:${team.teamId}`, label: 'View', style: 'primary' },
      });
    }
  }

  children.push({ type: 'separator' });
  if (totalPages > 1) {
    children.push({
      type: 'row',
      components: [
        { type: 'button', customId: `teams:v2:page:${safePage - 1}`, label: 'Prev', style: 'secondary', emoji: CUSTOM_EMOJIS.chevron_left, disabled: safePage === 0 },
        { type: 'button', customId: `teams:v2:page:${safePage + 1}`, label: 'Next', style: 'secondary', emoji: CUSTOM_EMOJIS.chevron_right, disabled: safePage >= totalPages - 1 },
      ],
    });
    children.push({ type: 'text', content: `-# Page ${safePage + 1} of ${totalPages}` });
  }
  children.push({
    type: 'row',
    components: [
      // Fullwidth '+' U+FF0B as a text glyph: it scales with the label font.
      // A custom-emoji accessory renders at Discord's fixed emoji size
      // (larger than the label text) and the API offers no size control.
      { type: 'button', customId: 'teams:v2:create', label: '＋ Create Team', style: 'success' },
      { type: 'button', customId: 'teams:panel:reflect', label: 'Reflect & Form Teams', style: 'secondary' },
      { type: 'button', customId: 'teams:panel:fetch_data', label: 'Fetch Data', style: 'secondary' },
      { type: 'button', customId: 'teams:panel:refresh', label: 'Refresh', style: 'secondary' },
    ],
  });
  return { type: 'container', accentColor: TEAM_PANEL_COLOR, children };
}

export function buildTeamDetailV2({ team, resolvedMembers = {}, page = 0, maxTeamSize = 12 } = {}) {
  const stats = teamStats(team, maxTeamSize);
  const entries = Object.entries(team.members || {});
  const { pageItems, page: safePage, totalPages } = paginate(entries, page, TEAM_DETAIL_PAGE_SIZE);
  const children = [
    {
      type: 'text',
      content: `## \`${teamDisplayName(team)}\`\n#${team.channelName} · \`${stats.count}/${maxTeamSize} members\` · ${stats.spots} spot${stats.spots === 1 ? '' : 's'} open${teamHealthNote(stats)}\n${stats.leaderNames.length ? `▸ Led by ${stats.leaderNames.join(', ')}` : '▸ No leader assigned'}`,
    },
    { type: 'separator' },
  ];
  if (!entries.length) {
    children.push({ type: 'text', content: 'This team has no members yet. Use **Add Member** below.' });
  } else {
    for (const [userId, member] of pageItems) {
      const resolved = resolvedMembers[userId];
      const name = resolved?.displayName || member.displayName || member.username || userId;
      const roleTitle = resolved?.roleTitle || member.roleTitle || 'Team Member';
      children.push({
        type: 'section',
        texts: [`**${name}** — ${roleTitle}`],
        accessory: { type: 'button', customId: `teams:v2:manage:${team.teamId}:${userId}:${safePage}`, label: 'Manage', style: 'secondary' },
      });
    }
  }
  if (totalPages > 1) {
    children.push({
      type: 'row',
      components: [
        { type: 'button', customId: `teams:v2:detail_page:${team.teamId}:${safePage - 1}`, label: 'Prev', style: 'secondary', emoji: CUSTOM_EMOJIS.chevron_left, disabled: safePage === 0 },
        { type: 'button', customId: `teams:v2:detail_page:${team.teamId}:${safePage + 1}`, label: 'Next', style: 'secondary', emoji: CUSTOM_EMOJIS.chevron_right, disabled: safePage >= totalPages - 1 },
      ],
    });
    children.push({ type: 'text', content: `-# Page ${safePage + 1} of ${totalPages}` });
  }
  const actionButtons = [
    { type: 'button', customId: `teams:v2:add:${team.teamId}:${safePage}`, label: 'Add Member', style: 'success', disabled: stats.full },
    { type: 'button', customId: `teams:team:${team.teamId}:edit_channel`, label: 'Edit Channel', style: 'secondary' },
  ];
  if (stats.count > 0) {
    actionButtons.push({ type: 'button', customId: `teams:v2:remove:${team.teamId}:${safePage}`, label: 'Remove Member…', style: 'danger' });
  }
  actionButtons.push({ type: 'button', customId: `teams:v2:delete:${team.teamId}:${safePage}`, label: 'Delete Team', style: 'danger' });
  children.push({ type: 'row', components: actionButtons });
  return { type: 'container', accentColor: TEAM_PANEL_COLOR, children };
}

export function buildManageMemberV2({ team, userId, member = {}, page = 0, leaderAtCap = false } = {}) {
  const name = member.displayName || member.username || userId;
  const roleTitle = member.roleTitle || 'Team Member';
  const isLeader = roleTitle === 'Team Leader';
  const buttons = [];
  if (!isLeader) buttons.push({ type: 'button', customId: `teams:v2:promote:${team.teamId}:${userId}:${page}`, label: 'Promote to Leader', style: 'primary', disabled: leaderAtCap });
  if (isLeader) buttons.push({ type: 'button', customId: `teams:v2:demote:${team.teamId}:${userId}:${page}`, label: 'Demote to Member', style: 'secondary' });
  buttons.push({ type: 'button', customId: `teams:v2:transfer:${team.teamId}:${userId}:${page}`, label: 'Transfer…', style: 'secondary' });
  buttons.push({ type: 'button', customId: `teams:v2:edit_profile:${team.teamId}:${userId}:${page}`, label: 'Edit Profile', style: 'secondary' });
  buttons.push({ type: 'button', customId: `teams:v2:remove_one:${team.teamId}:${userId}:${page}`, label: 'Remove from Team', style: 'danger' });
  const children = [
    { type: 'text', content: `## Manage — ${name}\n<@${userId}> · ${roleTitle} · \`${teamDisplayName(team)}\`` },
  ];
  if (member.profile?.timezone) {
    children.push({ type: 'text', content: `⇢ TimeZone\n\`\`\`\n${member.profile.timezone}\n\`\`\`` });
  }
  if (Array.isArray(member.profile?.goals) && member.profile.goals.length) {
    children.push({ type: 'text', content: `⇢ Goals\n\`\`\`\n${member.profile.goals.join(', ')}\n\`\`\`` });
  }
  if (Array.isArray(member.profile?.habits) && member.profile.habits.length) {
    children.push({ type: 'text', content: `⇢ Habits\n\`\`\`\n${member.profile.habits.join(', ')}\n\`\`\`` });
  }
  children.push({ type: 'separator' });
  // Rows of up to 5 buttons; chunk sequentially preserving order.
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push({ type: 'row', components: buttons.slice(i, i + 5) });
  children.push(...rows);
  children.push({
    type: 'row',
    components: [{ type: 'button', customId: `teams:v2:detail_page:${team.teamId}:${page}`, label: '‹ Back to Team', style: 'secondary' }],
  });
  if (leaderAtCap && !isLeader) {
    children.push({ type: 'text', content: '-# This team is at the leader limit; demote a leader first.' });
  }
  return { type: 'container', accentColor: TEAM_PANEL_COLOR, children };
}

export function buildRemoveMemberSelect({ team }) {
  const entries = Object.entries(team.members || {});
  return {
    type: 'select',
    customId: `teams:v2:remove_select:${team.teamId}`,
    placeholder: 'Select member(s) to remove…',
    minValues: 1,
    maxValues: Math.min(entries.length, 25),
    options: entries.slice(0, 25).map(([userId, m]) => ({
      label: m.displayName || m.username || String(userId),
      description: m.roleTitle || 'Team Member',
      value: String(userId),
    })),
  };
}

export function buildTransferTeamSelect({ teams, fromTeamId, userId, page = 0, maxTeamSize = 12 }) {
  const others = sortTeamsNumeric((teams || []).filter((t) => String(t.teamId) !== String(fromTeamId)));
  return {
    type: 'select',
    customId: `teams:v2:transfer_select:${fromTeamId}:${userId}:${page}`,
    placeholder: 'Select destination team…',
    minValues: 1,
    maxValues: 1,
    options: others.slice(0, 25).map((t) => {
      const stats = teamStats(t, maxTeamSize);
      return {
        label: teamDisplayName(t),
        description: `#${t.channelName} | ${stats.count}/${maxTeamSize} members${stats.full ? ' | FULL' : ''}`,
        value: String(t.teamId),
      };
    }),
  };
}

export function buildConfirmDeleteV2({ team, page = 0 } = {}) {
  return {
    type: 'container',
    accentColor: TEAM_PANEL_COLOR,
    children: [
      { type: 'text', content: `## Delete ${teamDisplayName(team)}?\nThis permanently deletes **#${team.channelName}**, its Discord role and channel (if they exist). Members' profiles are preserved to the roster pool — never erased.` },
      { type: 'row', components: [
        { type: 'button', customId: `teams:v2:confirm_delete:${team.teamId}`, label: 'Confirm & Delete', style: 'danger' },
        { type: 'button', customId: `teams:v2:detail_page:${team.teamId}:${page}`, label: 'Cancel', style: 'secondary' },
      ] },
    ],
  };
}

export function buildTeamRecommendationSelect({ userId, recommendations }) {
  return {
    type: 'select',
    customId: `teams:assign:team_select:${userId}`,
    placeholder: 'Choose a team to assign the member to...',
    minValues: 1,
    maxValues: 1,
    options: (recommendations || []).slice(0, 25).map((r) => ({
      label: r.teamName,
      description: `Fit Score: ${formatFitScoreString(r.score)}`,
      value: String(r.teamId),
    })),
  };
}
