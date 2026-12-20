// Start marathon: validate teams, provision Discord resources, set state active.

import { GUILD_CATEGORY_NAME, MARATHON_CATEGORY_NAME, ROLE_NAMES } from '../../../config/constants.js';

function isValidTeamMember(member) {
  return Boolean(member) && !member.bot && (member.roleTitle ?? ROLE_NAMES.unregistered) !== ROLE_NAMES.unregistered;
}

function teamRoleName(team) {
  return `Team ${team.teamNumber}`;
}

export async function startMarathon({ guildId, deps }) {
  const { settingsRepository, provisioner, teamRepository } = deps;
  const marathon = await settingsRepository.getMarathon(guildId);
  if (marathon.active) {
    return { error: 'Marathon is already active for this server' };
  }
  const teams = await deps.getTeams(guildId);
  const report = { createdRoles: [], createdChannels: [], skippedTeams: [], categoryId: null };
  let categoryId;
  let categoryResolved = false;

  // The teams/marathon feature owns the guilds category. Resolve it lazily so
  // an existing configured category is reused and a fresh server gets it on
  // the first actual team-channel creation. Always ensured (not just when
  // unstored) so it stays positioned directly below the marathon category;
  // falls back to the stored id when the provisioner cannot resolve it.
  async function resolveCategoryId() {
    if (categoryResolved) return categoryId ?? null;
    categoryResolved = true;
    let storedId = null;
    try {
      storedId = (await settingsRepository.getCategory?.(guildId, 'marathon')) ?? null;
    } catch {
      storedId = null;
    }
    if (typeof provisioner.ensureCategory === 'function') {
      const ensured = await provisioner.ensureCategory({
        name: GUILD_CATEGORY_NAME,
        belowName: MARATHON_CATEGORY_NAME,
      }).catch(() => null);
      if (ensured) {
        categoryId = String(ensured.id);
        if (categoryId !== storedId && typeof settingsRepository.setCategory === 'function') {
          await settingsRepository.setCategory(guildId, 'marathon', categoryId).catch(() => null);
        }
        report.categoryId = categoryId;
        return categoryId;
      }
    }
    categoryId = storedId;
    report.categoryId = categoryId ?? null;
    return categoryId;
  }

  for (const team of teams) {
    const validMembers = Object.values(team.members || {}).filter((m) => isValidTeamMember(m));
    const hasLeader = validMembers.some((m) => m.roleTitle === ROLE_NAMES.teamLeader);
    if (!validMembers.length || !hasLeader) {
      report.skippedTeams.push(`${teamRoleName(team)} (No valid leader or members)`);
      continue;
    }
    const teamRole = teamRoleName(team);
    const teamCategoryId = await resolveCategoryId();
    const role = await provisioner.ensureTeamRole({ name: teamRole });
    const channel = await provisioner.ensurePrivateTeamChannel({ channelName: team.channelName, teamRole, categoryId: teamCategoryId });
    for (const member of validMembers) {
      await provisioner.assignMemberRole({ userId: member.userId, roleName: teamRole });
    }
    await teamRepository.setDiscordRefs(guildId, team.teamId, {
      roleId: role ? String(role.id) : null,
      channelId: channel ? String(channel.id) : null,
    });
    if (role) report.createdRoles.push(role.name || teamRole);
    if (channel) report.createdChannels.push(channel.name || channel.channelName || team.channelName);
  }
  // Activate even when the resources already existed. A moderator-set
  // scheduled start date is consumed as this run's startedAt.
  await settingsRepository.setMarathon(guildId, {
    active: true,
    startedAt: marathon.scheduledStartAt ? new Date(marathon.scheduledStartAt) : new Date(),
    scheduledStartAt: null,
    endedAt: null,
  });
  report.marathon_state = 'activated';
  return report;
}
