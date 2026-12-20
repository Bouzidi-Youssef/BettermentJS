// Discord member helpers. Tolerant of discord.js objects and plain test fakes.

export function roleNamesOf(member) {
  if (!member) return [];
  const roles = member.roles;
  let items = [];
  if (!roles) items = [];
  else if (Array.isArray(roles)) items = roles;
  else if (roles.cache && typeof roles.cache.values === 'function') items = [...roles.cache.values()];
  else if (typeof roles.values === 'function') items = [...roles.values()];
  else if (typeof roles === 'object') items = Object.values(roles);
  return items.map((r) => (typeof r === 'string' ? r : r?.name)).filter(Boolean);
}

export function getMemberRoleTitle(member) {
  const names = roleNamesOf(member);
  if (names.includes('Team Leader')) return 'Team Leader';
  if (names.includes('Team Member')) return 'Team Member';
  return 'Unregistered';
}

export function seekerSummary(member) {
  if (!member) return null;
  const user = member.user || member;
  const userId = String(member.id ?? user.id ?? '');
  return {
    userId,
    username: user.username || member.username || '',
    displayName: member.displayName || user.globalName || user.username || String(userId),
    bot: Boolean(user.bot ?? member.bot),
    roleTitle: getMemberRoleTitle(member),
  };
}

export function getCachedGuildMember(guild, userId) {
  if (!guild || userId === null || userId === undefined || userId === '') return null;
  try {
    return guild.members?.cache?.get?.(String(userId)) ?? null;
  } catch {
    return null;
  }
}

export async function resolveGuildMember(guild, userId) {
  if (!guild || userId === null || userId === undefined || userId === '') return null;
  const id = String(userId);
  const cached = guild.members?.cache?.get?.(id);
  if (cached) return cached;
  if (typeof guild.members?.fetch === 'function') {
    try {
      return await guild.members.fetch(id);
    } catch {
      return null;
    }
  }
  return null;
}

export function createGuildMemberLookup(guild) {
  return async (userId) => {
    const member = await resolveGuildMember(guild, userId);
    return member ? seekerSummary(member) : null;
  };
}

// Parse user mentions (<@id>, <@!id>) and bare snowflakes, preserving first-seen order.
export function parseMemberMentions(text) {
  const ids = [];
  const seen = new Set();
  const re = /<@!?(\d{17,20})>|(?<![\d>])(\d{17,20})(?![\d>])/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const id = m[1] || m[2];
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}
