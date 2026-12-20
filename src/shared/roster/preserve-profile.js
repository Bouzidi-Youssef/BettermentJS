// Profile preservation across team membership changes. A member's parsed
// profile lives in exactly one canonical place at a time: their team
// document entry while assigned, otherwise the roster pool entry. Leaving
// a team (quit, flee, removal, forsake, delete, sync drop, or leaving the
// server) must MOVE the profile to the roster pool — never erase it — so
// it can be carried into the next team (or restored on rejoin).

export function hasProfile(profile) {
  return Boolean(profile) && typeof profile === 'object' && !Array.isArray(profile)
    && Object.keys(profile).length > 0;
}

// The team entry is canonical for an assigned member; fall back to any
// profile already staged in the roster pool.
export function resolvePreservedProfile(teamProfile, rosterProfile) {
  if (hasProfile(teamProfile)) return teamProfile;
  if (hasProfile(rosterProfile)) return rosterProfile;
  return teamProfile || rosterProfile || {};
}

export async function findRosterMember(rosterRepository, guildId, userId) {
  if (!rosterRepository || typeof rosterRepository.findMember !== 'function') return null;
  return rosterRepository.findMember(guildId, String(userId)).catch(() => null);
}

// Move a (former) team member entry's profile into the roster pool.
// Best-effort: returns whether a roster record was written.
export async function preserveProfileToRoster({
  guildId,
  userId,
  entry = null,
  rosterRepository,
  kind = null,
  roleTitle = null,
  username = null,
  displayName = null,
}) {
  if (!rosterRepository || typeof rosterRepository.upsertMember !== 'function') return false;
  const id = String(userId ?? entry?.userId ?? '');
  if (!id) return false;
  const existing = await findRosterMember(rosterRepository, guildId, id);
  const profile = resolvePreservedProfile(entry?.profile, existing?.profile);
  const effectiveRoleTitle = roleTitle || entry?.roleTitle || existing?.roleTitle || null;
  const derivedKind = effectiveRoleTitle === 'Team Leader'
    ? 'leader'
    : effectiveRoleTitle === 'Team Member' || effectiveRoleTitle === 'Unregistered'
      ? 'member'
      : existing?.kind === 'leader' ? 'leader' : 'member';
  const record = {
    username: username || entry?.username || existing?.username || '',
    displayName: displayName || entry?.displayName || existing?.displayName || '',
    kind: kind || derivedKind,
    roleTitle: effectiveRoleTitle || undefined,
    profile,
  };
  try {
    await rosterRepository.upsertMember(guildId, id, record);
    return true;
  } catch {
    return false;
  }
}
