// Team manager panel builders (pure data). Theme-based copy neutralized per user instruction.

import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';
import { normalizedMemberName, padToWidth, wrapText } from '../../../shared/discord/display-name.js';
import { scoreTo100, formatFitScore } from '../../../shared/discord/scores.js';
import { ROSTER_COPY } from './copy.js';

export const TEAM_MANAGER_COLOR = 0x242429;

export function buildTeamManagerEmbed({ maxTeamSize = 12, maxLeadersPerTeam = 2 } = {}) {
  const lines = typeof ROSTER_COPY.teamManager.embedLines === 'function'
    ? ROSTER_COPY.teamManager.embedLines({ maxTeamSize, maxLeadersPerTeam })
    : ROSTER_COPY.teamManager.embedLines;
  return {
    description: lines.join('\n'),
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildTeamManagerComponents() {
  return [
    { type: 'row', components: [
      { type: 'button', customId: 'roster:panel:create_team', label: ROSTER_COPY.teamManager.createTeamLabel, style: 'success', emoji: CUSTOM_EMOJIS.plus },
      { type: 'button', customId: 'roster:panel:view_team', label: ROSTER_COPY.teamManager.viewTeamLabel, style: 'primary', emoji: CUSTOM_EMOJIS.view },
      { type: 'button', customId: 'roster:panel:forsake_team', label: ROSTER_COPY.teamManager.forsakeLabel, style: 'danger', emoji: CUSTOM_EMOJIS.personrunning },
    ] },
    { type: 'row', components: [
      { type: 'button', customId: 'roster:panel:search_members', label: ROSTER_COPY.teamManager.searchMembersLabel, style: 'success', emoji: CUSTOM_EMOJIS.search },
      { type: 'button', customId: 'roster:panel:invite_members', label: ROSTER_COPY.teamManager.inviteMembersLabel, style: 'primary', emoji: CUSTOM_EMOJIS.mail },
    ] },
  ];
}

// Member search (leader-facing counterpart of Suitable Guilds): same
// removal-request-inspired structured embed, three inline fields per
// member (Seeker / Fit / invisible spacer completing the 3-column row).
export const MEMBER_SEARCH_PAGE_SIZE = 4;

export function buildMemberSearchEmbed({ results = [], page = 0, pageCount = 1, selectedCount = 0, hasTeamProfile = true } = {}) {
  const base = { title: ROSTER_COPY.memberSearch.title, color: TEAM_MANAGER_COLOR };

  if (!hasTeamProfile) {
    return { ...base, description: ROSTER_COPY.memberSearch.noProfile };
  }
  if (!results.length) {
    return { ...base, description: ROSTER_COPY.memberSearch.noMatches };
  }

  return {
    ...base,
    description: ROSTER_COPY.memberSearch.description
      + ROSTER_COPY.memberSearch.selected(selectedCount)
      + (pageCount > 1 ? ROSTER_COPY.memberSearch.page(page, pageCount) : ''),
    fields: results.slice(0, MEMBER_SEARCH_PAGE_SIZE).flatMap((result) => [
      {
        name: '⟡ Seeker',
        value: '```markdown\n# ' + result.displayName + '\n* @' + result.username + '\n```',
        inline: true,
      },
      {
        name: '▸ Fit',
        value: '```\nTimeZone: ' + scoreTo100(result.tzScore) + '\nInterests: ' + scoreTo100(result.catScore) + '\n```',
        inline: true,
      },
      { name: '\u200b', value: '\u200b', inline: true },
    ]),
  };
}

export function buildMemberSearchSelect({ results = [], selected = new Set() } = {}) {
  const selectedSet = selected instanceof Set ? selected : new Set(selected || []);
  return {
    type: 'select',
    customId: 'roster:search_members_select',
    placeholder: ROSTER_COPY.memberSearch.selectPlaceholder,
    minValues: 0,
    maxValues: Math.max(1, results.length),
    options: results.slice(0, MEMBER_SEARCH_PAGE_SIZE).map((result) => ({
      label: String(result.displayName || result.username || result.userId).slice(0, 100),
      description: `${formatFitScore(result.tzScore, result.catScore)} · @${result.username}`.slice(0, 100),
      value: String(result.userId),
      default: selectedSet.has(String(result.userId)),
    })),
  };
}

export function buildMemberSearchPaginationComponents({ page = 0, pageCount = 1 } = {}) {
  if (!pageCount || pageCount <= 1) return [];
  return [{
    type: 'row',
    components: [
      {
        type: 'button',
        customId: `roster:search_members_page:${Math.max(0, page - 1)}`,
        label: 'Previous',
        style: 'secondary',
        emoji: CUSTOM_EMOJIS.chevron_left,
        disabled: page <= 0,
      },
      {
        type: 'button',
        customId: `roster:search_members_page:${Math.min(pageCount - 1, page + 1)}`,
        label: 'Next',
        style: 'secondary',
        emoji: CUSTOM_EMOJIS.chevron_right,
        disabled: page >= pageCount - 1,
      },
    ],
  }];
}

export function buildSendInvitesButton({ selectedCount = 0 } = {}) {
  return {
    type: 'button',
    customId: 'roster:search_members_send',
    label: selectedCount > 0 ? ROSTER_COPY.memberSearch.sendInvitesCount(selectedCount) : ROSTER_COPY.memberSearch.sendInvites,
    style: 'success',
    emoji: CUSTOM_EMOJIS.mailing,
    ...(selectedCount > 0 ? {} : { disabled: true }),
  };
}

function forsakeDisplayName(member) {
  return normalizedMemberName(member, '');
}

// Successor candidates for leaving/stepping down: every other team
// member (co-leaders included), so the leader can pick anyone — a regular
// member can succeed instead of a co-leader. `candidates` (all others, in
// team order) wins when supplied; otherwise the list is rebuilt from the
// co-leader(s) plus the regular members for legacy callers/tests.
function forsakeCandidateList({ candidates = null, coLeaders = [], secondLeader = null, regularMembers = [] } = {}) {
  const list = Array.isArray(candidates) && candidates.length
    ? candidates
    : [...(coLeaders || []), ...(secondLeader ? [secondLeader] : []), ...(regularMembers || [])];
  const seen = new Set();
  return list.filter((m) => {
    if (!m || m.userId == null) return false;
    const id = String(m.userId);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function forsakeDefaultSuccessor({ candidates = [], coLeaders = [], secondLeader = null } = {}) {
  if (secondLeader) return secondLeader;
  if ((coLeaders || []).length) return coLeaders[0];
  return candidates.find((m) => m.roleTitle === 'Team Leader') ?? null;
}

export function buildForsakeTeamEmbed({ team, secondLeader = null, coLeaders = [], regularMembers = [], candidates = null, selectedUserId = null, isOwner = true }) {
  const allCandidates = forsakeCandidateList({ candidates, coLeaders, secondLeader, regularMembers });
  const defaultSuccessor = forsakeDefaultSuccessor({ candidates: allCandidates, coLeaders, secondLeader });
  const selected = selectedUserId != null
    ? allCandidates.find((m) => String(m.userId) === String(selectedUserId)) ?? null
    : null;
  let guidance;
  if (!isOwner) {
    // A co-leader using this panel is not passing ownership on — the pick
    // only takes their place as a leader; the owner stays owner. Leaving
    // the selector empty is also valid: no successor is chosen at all.
    guidance = selected
      ? ROSTER_COPY.forsake.replacementChosen({ name: forsakeDisplayName(selected) })
      : ROSTER_COPY.forsake.coLeaderNoSuccessor;
  } else if (selected && (!defaultSuccessor || String(selected.userId) !== String(defaultSuccessor.userId))) {
    // The leader picked someone other than the default co-leader successor.
    guidance = ROSTER_COPY.forsake.successorChosen({ name: forsakeDisplayName(selected) });
  } else if (defaultSuccessor) {
    guidance = ROSTER_COPY.forsake.secondLeader({ name: forsakeDisplayName(defaultSuccessor) });
  } else if (allCandidates.length) {
    guidance = ROSTER_COPY.forsake.chooseSuccessor;
  } else {
    guidance = ROSTER_COPY.forsake.solo;
  }

  const lines = [
    `✦ ${ROSTER_COPY.forsake.title} ✦`,
    '',
    ...wrapText(ROSTER_COPY.forsake.question({ team }), 34),
    '',
    ...wrapText(guidance, 34),
    '',
    ROSTER_COPY.forsake.cannotUndo,
  ];
  return {
    description: '```\n' + lines.join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildForsakeMemberSelect({ teamId, candidates = null, regularMembers = [], selectedUserId = null }) {
  const optionsSource = Array.isArray(candidates) && candidates.length ? candidates : regularMembers;
  return {
    type: 'select',
    customId: `roster:forsake:select_member:${teamId}`,
    placeholder: ROSTER_COPY.forsake.selectPlaceholder,
    minValues: 1,
    maxValues: 1,
    options: (optionsSource || []).slice(0, 25).map((m) => ({
      label: m.displayName || m.username || String(m.userId),
      description: `Username: ${m.username || ''}`,
      value: String(m.userId),
      default: selectedUserId !== null && String(m.userId) === String(selectedUserId),
      emoji: CUSTOM_EMOJIS.author2,
    })),
  };
}

export function buildForsakeTeamComponents({ teamId, secondLeader = null, coLeaders = [], regularMembers = [], candidates = null, selectedUserId = null, isOwner = true }) {
  const disassemble = {
    type: 'button',
    customId: `roster:forsake:disassemble:${teamId}`,
    label: ROSTER_COPY.forsake.disassemble,
    style: 'danger',
    emoji: CUSTOM_EMOJIS.trash,
  };
  const confirmButton = (successorUserId, disabled = false) => ({
    type: 'button',
    customId: `roster:forsake:confirm:${teamId}:${successorUserId}`,
    label: ROSTER_COPY.forsake.confirm,
    style: 'secondary',
    emoji: CUSTOM_EMOJIS.unlink,
    ...(disabled ? { disabled: true } : {}),
  });
  const stepDownButton = (successorUserId, disabled = false) => ({
    type: 'button',
    customId: `roster:forsake:step_down:${teamId}:${successorUserId}`,
    label: ROSTER_COPY.forsake.stepDown,
    style: 'primary',
    emoji: CUSTOM_EMOJIS.arrow_down,
    ...(disabled ? { disabled: true } : {}),
  });

  // The selector is shown whenever anyone can succeed the leader — with a
  // co-leader around it comes pre-selected with them (and Confirm/Step
  // Down start enabled for them), but the leader may pick any other
  // member (or another co-leader) instead. Without a co-leader nobody is
  // pre-selected and Confirm/Step Down stay disabled until a pick.
  // Only the owner may disband the team: a co-leader's panel omits the
  // Disband button entirely (the use case rejects it regardless).
  const allCandidates = forsakeCandidateList({ candidates, coLeaders, secondLeader, regularMembers });
  if (!allCandidates.length) {
    return isOwner ? [{ type: 'row', components: [disassemble] }] : [];
  }
  const defaultSuccessor = forsakeDefaultSuccessor({ candidates: allCandidates, coLeaders, secondLeader });
  const picked = selectedUserId != null
    && allCandidates.some((m) => String(m.userId) === String(selectedUserId))
    ? String(selectedUserId)
    : null;
  // The owner always has a successor (pre-selected co-leader or a pick);
  // a co-leader may leave the selector empty, which Confirm/Step Down
  // carry as 'none' (enabled) meaning no successor at all.
  const effectiveSuccessor = picked ?? (isOwner && defaultSuccessor ? String(defaultSuccessor.userId) : null);
  return [
    { type: 'row', components: [buildForsakeMemberSelect({ teamId, candidates: allCandidates, selectedUserId: effectiveSuccessor })] },
    { type: 'row', components: [
      effectiveSuccessor ? confirmButton(effectiveSuccessor) : confirmButton('none', isOwner),
      effectiveSuccessor ? stepDownButton(effectiveSuccessor) : stepDownButton('none', isOwner),
      ...(isOwner ? [disassemble] : []),
    ] },
  ];
}

export function buildRemovalRequestEmbed({ team, member, reason, requester }) {
  return {
    title: ROSTER_COPY.removal.title,
    color: TEAM_MANAGER_COLOR,
    author: requester ? { name: requester.displayName || requester.username || '', iconUrl: requester.avatarUrl } : undefined,
    fields: [
      { name: '⟡ Team', value: '```markdown\n# ' + team.channelName + '\n```', inline: true },
      { name: '⇢ Member', value: '```markdown\n* ' + (member.username || member.displayName || member.userId) + '\n```', inline: true },
      { name: '▸ Reason Provided', value: '```' + reason + '```', inline: false },
    ],
  };
}

export function buildRemovalRequestComponents({ requestId }) {
  return [{
    type: 'row',
    components: [
      { type: 'button', customId: `roster:removal:${requestId}:approve`, label: ROSTER_COPY.removal.approveLabel, style: 'success', emoji: CUSTOM_EMOJIS.checkmark4 },
      { type: 'button', customId: `roster:removal:${requestId}:deny`, label: ROSTER_COPY.removal.denyLabel, style: 'danger', emoji: CUSTOM_EMOJIS.cancel },
    ],
  }];
}

export function buildRemovalSuccessEmbed(args = {}) {
  const member = args?.member;
  const name = normalizedMemberName(member);
  const sentence = ROSTER_COPY.removal.submitted({ name });
  return {
    description: '```\n' + wrapText(sentence, 34).join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

function buildRemovalOutcomeEmbed({ member } = {}, outcome) {
  const name = normalizedMemberName(member);
  const sentence = ROSTER_COPY.removal.outcome({ name, outcome });
  return {
    description: '```\n' + wrapText(sentence, 34).join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildRemovalDeniedEmbed(args) {
  return buildRemovalOutcomeEmbed(args, ROSTER_COPY.removal.denied);
}

export function buildRemovalApprovedEmbed(args) {
  return buildRemovalOutcomeEmbed(args, ROSTER_COPY.removal.approved);
}

export function boxedGuildMessage(sentence) {
  return {
    description: '```\n' + wrapText(String(sentence), 34).join('\n') + '\n```',
    color: TEAM_MANAGER_COLOR,
  };
}

export function buildLeaderMustForsakeEmbed({ teamNumber }) {
  return boxedGuildMessage(ROSTER_COPY.decrees.leaderMustForsake({ teamNumber }));
}

export function buildFleeingRefusedEmbed() {
  return boxedGuildMessage(ROSTER_COPY.decrees.fleeingRefused);
}

export function buildAlreadySwornEmbed({ team, asLeader = false }) {
  return boxedGuildMessage(asLeader
    ? ROSTER_COPY.decrees.alreadySwornLeader({ team })
    : ROSTER_COPY.decrees.alreadySwornMember({ team }));
}

export function buildLeaderCapEmbed({ maxLeadersPerTeam }) {
  return boxedGuildMessage(ROSTER_COPY.decrees.leaderCap({ maxLeadersPerTeam }));
}

export function buildNothingToFleeEmbed() {
  return boxedGuildMessage(ROSTER_COPY.decrees.nothingToFlee);
}

export function buildNoOpenSpotEmbed() {
  return boxedGuildMessage(ROSTER_COPY.decrees.noOpenSpot);
}

export function buildNoLeaderToReceiveEmbed() {
  return boxedGuildMessage(ROSTER_COPY.decrees.noLeaderToReceive);
}

export function buildLeaderPetitionRefusedEmbed() {
  return boxedGuildMessage(ROSTER_COPY.decrees.leaderPetitionRefused);
}

export function buildSeekerAlreadySwornEmbed({ teamNumber }) {
  return boxedGuildMessage(ROSTER_COPY.decrees.memberAlreadySworn({ teamNumber }));
}

export function buildLeaderlessTeamEmbed({ team } = {}) {
  return boxedGuildMessage(ROSTER_COPY.decrees.leaderlessTeam({ team }));
}

export function buildLeaderlessTeamChannelEmbed() {
  return boxedGuildMessage(ROSTER_COPY.decrees.leaderlessTeamChannel);
}

export function buildRemoveMemberSelect({ teamId, regularMembers, selectedUserId = null }) {
  return {
    type: 'select',
    customId: `roster:removal:select_member:${teamId}`,
    placeholder: 'Select a member to remove...',
    minValues: 1,
    maxValues: 1,
    options: (regularMembers || []).slice(0, 25).map((m) => ({
      label: m.displayName || m.username || String(m.userId),
      description: `Username: ${m.username || ''}`,
      value: String(m.userId),
      default: String(m.userId) === String(selectedUserId),
      emoji: CUSTOM_EMOJIS.author2,
    })),
  };
}

export function buildPromoteMemberSelect({ teamId, regularMembers = [], selectedUserId = null }) {
  return {
    type: 'select',
    customId: `roster:promote:select_member:${teamId}`,
    placeholder: 'Select a member to promote...',
    minValues: 1,
    maxValues: 1,
    options: (regularMembers || []).slice(0, 25).map((m) => ({
      label: m.displayName || m.username || String(m.userId),
      description: `Username: ${m.username || ''}`,
      value: String(m.userId),
      default: selectedUserId !== null && String(m.userId) === String(selectedUserId),
      emoji: CUSTOM_EMOJIS.author2,
    })),
  };
}

export function buildRosterTeamComponents({ teamId, hasLeaderSpot = false }) {
  const removeButton = { type: 'button', customId: `roster:team:${teamId}:remove_member`, label: 'Remove Member', style: 'danger', emoji: CUSTOM_EMOJIS.remove4 };
  const renameButton = { type: 'button', customId: `roster:team:${teamId}:rename_channel`, label: 'Rename Channel', style: 'secondary', emoji: CUSTOM_EMOJIS.edit2 };
  // Promote is shown only while the team is below its configured leader
  // cap (any leader may use it). When it appears it shares the first row
  // with Remove Member and Rename Channel drops to a second row alone;
  // without it, Rename Channel is back in the first row.
  if (hasLeaderSpot) {
    const promoteButton = { type: 'button', customId: `roster:team:${teamId}:promote_member`, label: 'Promote to Leader', style: 'primary', emoji: CUSTOM_EMOJIS.crown };
    return [
      { type: 'row', components: [removeButton, promoteButton] },
      { type: 'row', components: [renameButton] },
    ];
  }
  return [{ type: 'row', components: [removeButton, renameButton] }];
}
