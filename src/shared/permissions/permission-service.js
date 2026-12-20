// Permission policy (pure, no client attribute lookup).

function roleNames(member) {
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

function hasAdministrator(member) {
  const perms = member?.permissions;
  if (!perms) return false;
  if (perms.administrator === true) return true;
  if (typeof perms.has === 'function') {
    try { return Boolean(perms.has('Administrator')); } catch { return false; }
  }
  return false;
}

export function isModerator(member, { moderatorRoleNames = [] } = {}) {
  if (!member) return false;
  if (member.isOwner === true) return true;
  if (member.guild?.ownerId && member.id && String(member.guild.ownerId) === String(member.id)) return true;
  if (member.guild?.owner && member.id && member.guild.owner === member) return true;
  if (hasAdministrator(member)) return true;
  const names = roleNames(member);
  return names.some((name) => (moderatorRoleNames || []).includes(name));
}

export function isTeamLeader(member, team) {
  if (!member || !team || !team.members) return false;
  const entry = team.members[String(member.id ?? member.userId)];
  return Boolean(entry && entry.roleTitle === 'Team Leader');
}

export function createPermissionService({ moderatorRoleNames = [] } = {}) {
  return {
    isModerator: (member) => isModerator(member, { moderatorRoleNames }),
    isTeamLeader,
  };
}
