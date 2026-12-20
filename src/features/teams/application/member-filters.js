// Member filtering shared by the create/add use cases.
// Rules (parity with TeamValidator.filter_and_validate_members):
// - unknown/bot members are invalid
// - unregistered members are invalid unless allowUnregistered
// - members already in another team are "in other teams"
// - members already in the target team are "already in team"

export async function classifyMembers({
  guildId,
  memberIds,
  teamRepository,
  memberLookup,
  targetTeam = null,
  allowUnregistered,
}) {
  const valid = new Map(); // userId -> member info
  const invalid = [];
  const inOtherTeams = new Map(); // userId -> team number
  const alreadyInTeam = [];

  for (const userId of memberIds) {
    if (valid.has(userId) || invalid.includes(userId) || alreadyInTeam.includes(userId) || inOtherTeams.has(userId)) continue;

    if (targetTeam && userId in targetTeam.members) {
      alreadyInTeam.push(userId);
      continue;
    }

    const existingTeam = await teamRepository.findByMember(guildId, userId);
    if (existingTeam) {
      inOtherTeams.set(userId, existingTeam.teamNumber);
      continue;
    }

    const member = await memberLookup(userId);
    if (!member || member.bot || (!allowUnregistered && (member.roleTitle ?? 'Unregistered') === 'Unregistered')) {
      invalid.push(userId);
    } else {
      valid.set(userId, member);
    }
  }
  return { valid, invalid, inOtherTeams, alreadyInTeam };
}
