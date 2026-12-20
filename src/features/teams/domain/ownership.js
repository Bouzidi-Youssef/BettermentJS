// Team ownership: the owner is the true leader — the member who created
// the team (the first leader), or the successor who took over from them.
// Co-leaders hold the same Team Leader role/title as the owner; there is
// no separate co-leader role. Ownership is stored explicitly as
// `ownerUserId` on the team document (set at creation, transferred to
// the successor on forsake/step-down). Legacy teams created before that
// field existed fall back to the first Team Leader entry in member
// (join) order, which is the creator for those teams.

import { ROLE_NAMES } from '../../../config/constants.js';

export function teamMemberEntries(teamOrMembers) {
  const members = teamOrMembers?.members && typeof teamOrMembers.members === 'object'
    ? teamOrMembers.members
    : teamOrMembers;
  return Object.entries(members || {}).map(([id, m]) => ({
    userId: String(m?.userId ?? id),
    ...m,
  }));
}

export function teamLeaderEntries(teamOrMembers) {
  return teamMemberEntries(teamOrMembers).filter((m) => m.roleTitle === ROLE_NAMES.teamLeader);
}

// The owner userId for a team (or a raw members map): the stored
// ownerUserId while that member is still a leader of the team, otherwise
// the first leader in join order. Null when the team has no leader.
export function resolveTeamOwnerUserId(team) {
  const leaders = teamLeaderEntries(team);
  if (!leaders.length) return null;
  const stored = team?.ownerUserId != null && team.ownerUserId !== '' ? String(team.ownerUserId) : null;
  if (stored && leaders.some((m) => m.userId === stored)) return stored;
  return leaders[0].userId;
}

export function isTeamOwner(team, userId) {
  if (userId == null || String(userId) === '') return false;
  const ownerUserId = resolveTeamOwnerUserId(team);
  return ownerUserId !== null && ownerUserId === String(userId);
}

// The creator/first leader of a members map being assembled for a new
// team document, or null when it has no leader yet.
export function firstLeaderUserId(members) {
  return teamLeaderEntries(members)[0]?.userId ?? null;
}
