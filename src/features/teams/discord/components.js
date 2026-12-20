// Teams component handlers for panel buttons, selects and formation confirm.

import { deleteTeam } from '../application/delete-team.js';
import { syncTeams } from '../application/sync-teams.js';
import { fetchServerTeams } from '../application/fetch-server-teams.js';
import { reflectTeams } from '../application/reflect.js';
import { batchCreateTeams } from '../application/batch-create-teams.js';
import { findBestTeamsForMember } from '../application/form-new-teams.js';
import { assignMemberToTeam as assignMember } from '../application/assign-member.js';
import { resolveGuildMember } from '../../../shared/discord/member-gateway.js';
import {
  buildTeamsPanelEmbed, buildReflectionEmbed, buildTeamDetailEmbed, buildTeamSelect,
  buildTeamManagementComponents, buildConfirmDeleteComponents, buildReflectionActionsComponents,
  buildAssignMemberSelect, buildTeamRecommendationSelect, teamDisplayName,
  buildTeamsPanelV2, buildTeamDetailV2, buildManageMemberV2, buildConfirmDeleteV2,
  buildRemoveMemberSelect, buildTransferTeamSelect, teamStats, TEAM_DETAIL_PAGE_SIZE,
} from './panel.js';
import { buildEditChannelModal, buildRemoveMembersModal, buildFormationModal, buildCreateTeamModal, buildAddMembersModal, buildEditProfileModal, createTeamsModalHandler } from './modals.js';
import { removeMembersFromTeam } from '../application/remove-members.js';
import { assignMemberToTeam } from '../application/assign-member.js';
import {
  reply, replyPlain, deferEphemeral, requireModerator, showModal, getGuildId, getSelectValues,
  getGuildPortForInteraction, getProvisionerForInteraction, refreshStoredTeamsPanel, updateInteractionMessage,
  getTeamLimitsForInteraction,
} from '../../../app/interaction-helpers.js';
import { toMessagePayload } from '../../../shared/discord/render.js';

export function createTeamsHandlers(container) {
  const pendingFormations = new Map();
  const handleModal = createTeamsModalHandler(container, pendingFormations);

  async function handleComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!(await requireModerator(interaction, container))) return;
    const guildId = getGuildId(interaction);
    const { teams: teamRepository, settings: settingsRepository, roster: rosterRepository } = container.repositories;

    // --- Sync / fetch / refresh ---
    if (customId === 'teams:panel:refresh') {
      await deferEphemeral(interaction);
      const guildPort = getGuildPortForInteraction(container, interaction);
      await syncTeams({ guildId, deps: { teamRepository, guildPort, rosterRepository } }).catch(() => null);
      await refreshStoredTeamsPanel(container, interaction);
      await reply(interaction, '✅ Panel and data refreshed.');
      return;
    }
    if (customId === 'teams:panel:fetch_data') {
      await deferEphemeral(interaction);
      const guildPort = getGuildPortForInteraction(container, interaction);
      const report = await fetchServerTeams({ guildId, deps: { teamRepository, guildPort, rosterRepository } });
      const details = (report.details || []).map((d) => `\`${d.role}\` (${d.reason})`).join('\n');
      await replyPlain(interaction, {
        embed: {
          title: '🔄 Data Fetch Results',
          color: 0x3498db,
          fields: [
            { name: 'Registered Teams', value: String(report.registered), inline: true },
            { name: 'Skipped Registered Teams', value: String(report.skipped), inline: true },
            ...(details ? [{ name: 'Details', value: details, inline: false }] : []),
          ],
        },
      });
      if (report.registered > 0) await refreshStoredTeamsPanel(container, interaction);
      return;
    }

    // --- Components V2 directory / detail / manage ---
    const teamLimits = await getTeamLimitsForInteraction(container, interaction);
    const maxTeamSize = teamLimits.maxTeamSize;
    const maxLeaders = teamLimits.maxLeadersPerTeam;

    // Live resolution for the displayed page only, at bounded concurrency:
    // the fetched member supplies the fresh nickname/displayName, while
    // roleTitle always comes from the stored team entry (the DB is the
    // source of truth for standing; live role derivation is not used).
    // A changed nickname is written back to the stored entry (and applied
    // to this render's team object) so the header/directory leader lines
    // never disagree with the member row about a member's name.
    async function resolveMembersFor(team, userIds = null) {
      const resolvedMembers = {};
      if (!interaction.guild) return resolvedMembers;
      const queue = [...(userIds ?? Object.keys(team.members || {}))];
      let nameChanged = false;
      const workers = Array.from({ length: Math.min(8, queue.length) }, async () => {
        while (queue.length) {
          const userId = queue.shift();
          const stored = team.members?.[userId] || {};
          const member = await resolveGuildMember(interaction.guild, userId).catch(() => null);
          const liveName = member?.displayName || member?.user?.username || null;
          if (liveName && stored.displayName && stored.displayName !== liveName && team.members?.[userId]) {
            team.members[userId] = { ...team.members[userId], displayName: liveName };
            nameChanged = true;
          }
          resolvedMembers[userId] = {
            displayName: liveName || stored.displayName || stored.username || userId,
            roleTitle: stored.roleTitle || 'Team Member',
            avatarUrl: member?.displayAvatarURL?.() || member?.user?.displayAvatarURL?.() || null,
          };
        }
      });
      await Promise.all(workers);
      if (nameChanged && team.teamId && typeof teamRepository.updateMembers === 'function') {
        await teamRepository.updateMembers(guildId, team.teamId, team.members).catch(() => null);
      }
      return resolvedMembers;
    }

    function pageMemberIds(team, page = 0) {
      const ids = Object.keys(team.members || {});
      const totalPages = Math.max(1, Math.ceil(ids.length / TEAM_DETAIL_PAGE_SIZE));
      const safe = Math.min(Math.max(0, Number(page) || 0), totalPages - 1);
      return ids.slice(safe * TEAM_DETAIL_PAGE_SIZE, safe * TEAM_DETAIL_PAGE_SIZE + TEAM_DETAIL_PAGE_SIZE);
    }

    // Discord invalidates an interaction that is not acknowledged within
    // ~3s (10062 Unknown interaction on the eventual update). Flows that
    // do DB/REST work before updating must deferUpdate() up front, then
    // edit the interaction response via editReply() (update() is invalid
    // after a defer, and message.edit() cannot address ephemeral
    // messages — 10008). Test fakes without deferUpdate fall back to
    // update().
    let ackedViaDefer = false;
    async function ackUpdate() {
      if (ackedViaDefer || typeof interaction?.deferUpdate !== 'function') return ackedViaDefer;
      try {
        await interaction.deferUpdate();
        ackedViaDefer = typeof interaction?.editReply === 'function' || typeof interaction?.message?.edit === 'function';
      } catch {
        ackedViaDefer = false;
      }
      return ackedViaDefer;
    }

    async function updateContainer(container) {
      if (ackedViaDefer) {
        const payload = toMessagePayload({ container });
        if (typeof interaction.editReply === 'function') return interaction.editReply(payload);
        return interaction.message.edit(payload);
      }
      return updateInteractionMessage(interaction, { container });
    }

    async function showDirectory(page) {
      await ackUpdate();
      const teams = await teamRepository.find(guildId);
      await updateContainer(buildTeamsPanelV2({ teams: teams || [], page, maxTeamSize }));
    }

    async function showDetail(team, page = 0) {
      await ackUpdate();
      const resolvedMembers = await resolveMembersFor(team, pageMemberIds(team, page));
      await updateContainer(buildTeamDetailV2({ team, resolvedMembers, page, maxTeamSize }));
    }

    async function showManage(team, userId, page = 0) {
      await ackUpdate();
      const member = team.members?.[userId];
      if (!member) {
        await reply(interaction, `❌ Member \`${userId}\` is no longer in \`${teamDisplayName(team)}\`.`);
        return;
      }
      const stats = teamStats(team, maxTeamSize);
      const leaderAtCap = member.roleTitle !== 'Team Leader' && stats.leaders.length >= maxLeaders;
      await updateContainer(buildManageMemberV2({ team, userId, member, page, leaderAtCap }));
    }

    const directoryPage = /^teams:v2:page:(-?\d+)$/.exec(customId);
    if (directoryPage) {
      await showDirectory(Number(directoryPage[1]));
      return;
    }
    const directoryBack = /^teams:v2:back:(-?\d+)$/.exec(customId);
    if (directoryBack) {
      await showDirectory(Number(directoryBack[1]));
      return;
    }
    if (customId === 'teams:v2:create') {
      await showModal(interaction, buildCreateTeamModal());
      return;
    }
    const viewTeam = /^teams:v2:view:([^:]+)$/.exec(customId);
    if (viewTeam) {
      // Acknowledge within Discord's ~3s window before the live fetches;
      // the deferred ephemeral reply is then edited with the V2 detail.
      await deferEphemeral(interaction);
      const team = await teamRepository.findByTeamId(guildId, viewTeam[1]);
      if (!team) {
        await reply(interaction, `❌ Team \`${viewTeam[1]}\` no longer exists.`);
        return;
      }
      const resolvedMembers = await resolveMembersFor(team, pageMemberIds(team, 0));
      await replyPlain(interaction, {
        container: buildTeamDetailV2({ team, resolvedMembers, page: 0, maxTeamSize }),
      });
      return;
    }
    const detailPage = /^teams:v2:detail_page:([^:]+):(-?\d+)$/.exec(customId);
    if (detailPage) {
      const team = await teamRepository.findByTeamId(guildId, detailPage[1]);
      if (!team) {
        await reply(interaction, `❌ Team \`${detailPage[1]}\` no longer exists.`);
        return;
      }
      await showDetail(team, Number(detailPage[2]));
      return;
    }
    const manage = /^teams:v2:manage:([^:]+):([^:]+):(-?\d+)$/.exec(customId);
    if (manage) {
      const team = await teamRepository.findByTeamId(guildId, manage[1]);
      if (!team) {
        await reply(interaction, `❌ Team \`${manage[1]}\` no longer exists.`);
        return;
      }
      await showManage(team, manage[2], Number(manage[3]));
      return;
    }
    const standing = /^teams:v2:(promote|demote):([^:]+):([^:]+):(-?\d+)$/.exec(customId);
    if (standing) {
      await ackUpdate();
      const [, action, teamId, userId, pageRaw] = standing;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      const entry = team?.members?.[userId];
      if (!team || !entry) {
        await reply(interaction, `❌ Member \`${userId}\` is no longer in team \`${teamId}\`.`);
        return;
      }
      const target = action === 'promote' ? 'Team Leader' : 'Team Member';
      const stats = teamStats(team, maxTeamSize);
      if (target === 'Team Leader' && stats.leaders.length >= maxLeaders) {
        await reply(interaction, `❌ \`${teamDisplayName(team)}\` already has the maximum of ${maxLeaders} leader(s). Demote a leader first.`);
        return;
      }
      const previous = entry.roleTitle || 'Team Member';
      await teamRepository.updateMembers(guildId, team.teamId, {
        ...team.members,
        [userId]: { ...entry, roleTitle: target },
      });
      const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
      if (provisioner && previous !== target) {
        if (typeof provisioner.stripMemberRoles === 'function') {
          await provisioner.stripMemberRoles({ userIds: [String(userId)], roleNames: [previous] }).catch(() => null);
        }
        if (typeof provisioner.assignMemberRole === 'function') {
          await provisioner.assignMemberRole({ userId: String(userId), roleName: target }).catch(() => null);
        }
      }
      // The stored directory panel mirrors leader assignment ("Led by …" /
      // "No leader assigned") — refresh it immediately so it never goes stale.
      await refreshStoredTeamsPanel(container, interaction).catch(() => false);
      const fresh = await teamRepository.findByTeamId(guildId, teamId);
      await showManage(fresh, userId, Number(pageRaw));
      await reply(interaction, target === 'Team Leader'
        ? `✅ ${entry.displayName || userId} promoted to **Team Leader**.`
        : `✅ ${entry.displayName || userId} demoted to **Team Member**.`);
      return;
    }
    const transferOpen = /^teams:v2:transfer:([^:]+):([^:]+):(-?\d+)$/.exec(customId);
    if (transferOpen) {
      const [, teamId, userId] = transferOpen;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team?.members?.[userId]) {
        await reply(interaction, `❌ Member \`${userId}\` is no longer in team \`${teamId}\`.`);
        return;
      }
      const teams = await teamRepository.find(guildId);
      if ((teams || []).filter((t) => String(t.teamId) !== String(teamId)).length === 0) {
        await reply(interaction, 'ℹ️ There is no other team to transfer this member to.');
        return;
      }
      await replyPlain(interaction, {
        content: `Transfer **${team.members[userId].displayName || userId}** from \`${teamDisplayName(team)}\` to:`,
        components: [{ type: 'row', components: [buildTransferTeamSelect({ teams: teams || [], fromTeamId: teamId, userId, page: Number(transferOpen[3]), maxTeamSize })] }],
      });
      return;
    }
    const transferSelect = /^teams:v2:transfer_select:([^:]+):([^:]+):(-?\d+)$/.exec(customId);
    if (transferSelect) {
      const [, fromTeamId, userId, pageRaw] = transferSelect;
      const [destTeamId] = getSelectValues(interaction);
      await deferEphemeral(interaction);
      const source = await teamRepository.findByTeamId(guildId, fromTeamId);
      const dest = destTeamId ? await teamRepository.findByTeamId(guildId, destTeamId) : null;
      if (!source?.members?.[userId] || !dest) {
        await reply(interaction, '❌ Transfer is no longer possible (member or destination team missing).');
        return;
      }
      const entry = source.members[userId];
      const destStats = teamStats(dest, maxTeamSize);
      if (destStats.full) {
        await reply(interaction, `❌ \`${teamDisplayName(dest)}\` is full (${destStats.count}/${maxTeamSize}).`);
        return;
      }
      if ((entry.roleTitle || '') === 'Team Leader' && destStats.leaders.length >= maxLeaders) {
        await reply(interaction, `❌ \`${teamDisplayName(dest)}\` already has the maximum of ${maxLeaders} leader(s).`);
        return;
      }
      try {
        const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
        await removeMembersFromTeam({ guildId, teamNumber: source.teamNumber, userIds: [String(userId)], deps: { teamRepository, rosterRepository } });
        const assigned = await assignMemberToTeam({
          guildId, userId: String(userId), teamId: dest.teamId,
          deps: { teamRepository, rosterRepository, settingsRepository, provisioner },
        });
        if (!assigned.success) {
          // Park the profile back in the roster pool so it is never lost.
          await reply(interaction, `❌ Transfer failed: ${assigned.message} (profile preserved in the roster pool).`);
          await refreshStoredTeamsPanel(container, interaction);
          return;
        }
        if (provisioner && typeof provisioner.stripMemberRoles === 'function') {
          await provisioner.stripMemberRoles({ userIds: [String(userId)], roleNames: [teamDisplayName(source)] }).catch(() => null);
        }
        await reply(interaction, `✅ ${entry.displayName || userId} transferred from \`${teamDisplayName(source)}\` to \`${teamDisplayName(dest)}\` (profile carried over).`);
        await refreshStoredTeamsPanel(container, interaction);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }
    const editProfileOpen = /^teams:v2:edit_profile:([^:]+):([^:]+):(-?\d+)$/.exec(customId);
    if (editProfileOpen) {
      const team = await teamRepository.findByTeamId(guildId, editProfileOpen[1]);
      const entry = team?.members?.[editProfileOpen[2]];
      if (!team || !entry) {
        await reply(interaction, `❌ Member \`${editProfileOpen[2]}\` is no longer in team \`${editProfileOpen[1]}\`.`);
        return;
      }
      await showModal(interaction, buildEditProfileModal(team.teamId, editProfileOpen[2], entry));
      return;
    }
    const removeOpen = /^teams:v2:remove:([^:]+):(-?\d+)$/.exec(customId);
    if (removeOpen) {
      const team = await teamRepository.findByTeamId(guildId, removeOpen[1]);
      if (!team || Object.keys(team.members || {}).length === 0) {
        await reply(interaction, `❌ Team \`${removeOpen[1]}\` has no members to remove.`);
        return;
      }
      await replyPlain(interaction, {
        content: `Select member(s) to remove from \`${teamDisplayName(team)}\` (profiles move to the roster pool):`,
        components: [{ type: 'row', components: [buildRemoveMemberSelect({ team })] }],
      });
      return;
    }
    const removeSelect = /^teams:v2:remove_select:([^:]+)$/.exec(customId);
    if (removeSelect) {
      await deferEphemeral(interaction);
      const team = await teamRepository.findByTeamId(guildId, removeSelect[1]);
      if (!team) {
        await reply(interaction, `❌ Team \`${removeSelect[1]}\` no longer exists.`);
        return;
      }
      const userIds = getSelectValues(interaction);
      try {
        const result = await removeMembersFromTeam({ guildId, teamNumber: team.teamNumber, userIds, deps: { teamRepository, rosterRepository } });
        if (result.removed.length) {
          const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
          if (provisioner?.stripMemberRoles) {
            await provisioner.stripMemberRoles({ userIds: result.removed.map(String), roleNames: [teamDisplayName(team)] }).catch(() => null);
          }
        }
        await reply(interaction, `✅ Removed ${result.removed.length} member(s) from \`${teamDisplayName(team)}\` (profiles preserved in the roster pool).`);
        await refreshStoredTeamsPanel(container, interaction);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }
    const removeOneOpen = /^teams:v2:remove_one:([^:]+):([^:]+):(-?\d+)$/.exec(customId);
    if (removeOneOpen) {
      const [, teamId, userId, pageRaw] = removeOneOpen;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      const entry = team?.members?.[userId];
      if (!team || !entry) {
        await reply(interaction, `❌ Member \`${userId}\` is no longer in team \`${teamId}\`.`);
        return;
      }
      await ackUpdate();
      await updateContainer({
        type: 'container',
        accentColor: 0x242429,
        children: [
          { type: 'text', content: `## Remove ${entry.displayName || userId}?\nThey leave \`${teamDisplayName(team)}\`. Their profile moves to the roster pool — never erased.` },
          { type: 'row', components: [
            { type: 'button', customId: `teams:v2:confirm_remove_one:${teamId}:${userId}:${pageRaw}`, label: 'Confirm Remove', style: 'danger' },
            { type: 'button', customId: `teams:v2:manage:${teamId}:${userId}:${pageRaw}`, label: 'Cancel', style: 'secondary' },
          ] },
        ],
      });
      return;
    }
    const removeOneConfirm = /^teams:v2:confirm_remove_one:([^:]+):([^:]+):(-?\d+)$/.exec(customId);
    if (removeOneConfirm) {
      await ackUpdate();
      const [, teamId, userId, pageRaw] = removeOneConfirm;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team?.members?.[userId]) {
        await reply(interaction, `❌ Member \`${userId}\` is no longer in team \`${teamId}\`.`);
        return;
      }
      try {
        const removedName = team.members[userId].displayName || userId;
        await removeMembersFromTeam({ guildId, teamNumber: team.teamNumber, userIds: [String(userId)], deps: { teamRepository, rosterRepository } });
        const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
        if (provisioner?.stripMemberRoles) {
          await provisioner.stripMemberRoles({ userIds: [String(userId)], roleNames: [teamDisplayName(team)] }).catch(() => null);
        }
        await refreshStoredTeamsPanel(container, interaction);
        const fresh = await teamRepository.findByTeamId(guildId, teamId);
        if (fresh) {
          const resolvedMembers = await resolveMembersFor(fresh, pageMemberIds(fresh, Number(pageRaw)));
          await updateContainer(buildTeamDetailV2({ team: fresh, resolvedMembers, page: Number(pageRaw), maxTeamSize }));
        }
        await reply(interaction, `✅ ${removedName} removed from \`${teamDisplayName(team)}\` (profile preserved).`);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }
    const addOpen = /^teams:v2:add:([^:]+):(-?\d+)$/.exec(customId);
    if (addOpen) {
      const team = await teamRepository.findByTeamId(guildId, addOpen[1]);
      if (!team) {
        await reply(interaction, `❌ Team \`${addOpen[1]}\` no longer exists.`);
        return;
      }
      if (teamStats(team, maxTeamSize).full) {
        await reply(interaction, `❌ \`${teamDisplayName(team)}\` is full (${maxTeamSize}/${maxTeamSize}).`);
        return;
      }
      await showModal(interaction, buildAddMembersModal(team.teamId));
      return;
    }
    const deleteOpen = /^teams:v2:delete:([^:]+):(-?\d+)$/.exec(customId);
    if (deleteOpen) {
      const team = await teamRepository.findByTeamId(guildId, deleteOpen[1]);
      if (!team) {
        await reply(interaction, `❌ Team \`${deleteOpen[1]}\` no longer exists.`);
        return;
      }
      await ackUpdate();
      await updateContainer(buildConfirmDeleteV2({ team, page: Number(deleteOpen[2]) }));
      return;
    }
    const deleteConfirm = /^teams:v2:confirm_delete:([^:]+)$/.exec(customId);
    if (deleteConfirm) {
      await deferEphemeral(interaction);
      const teamId = deleteConfirm[1];
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team) {
        await reply(interaction, `❌ Team \`${teamId}\` no longer exists.`);
        return;
      }
      try {
        const provisioner = await getProvisionerForInteraction(container, interaction);
        const result = await deleteTeam({ guildId, teamId: team.teamId, deps: { teamRepository, provisioner, rosterRepository } });
        await reply(interaction, `✅ \`${teamDisplayName(result.team)}\` and its resources have been deleted (member profiles preserved).`);
        await refreshStoredTeamsPanel(container, interaction);
        await container.services?.refreshBotPresence?.().catch(() => null);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    // --- Reflect ---
    if (customId === 'teams:panel:reflect') {
      await deferEphemeral(interaction);
      const guildPort = getGuildPortForInteraction(container, interaction);
      const report = await reflectTeams({ guildId, deps: { teamRepository, rosterRepository, guildPort } });
      const hasUnassigned = (report.unassignedLeaderCount || 0) + (report.unassignedMemberCount || 0) > 0;
      await replyPlain(interaction, {
        embed: buildReflectionEmbed(report),
        components: hasUnassigned ? buildReflectionActionsComponents() : [],
      });
      return;
    }

    // --- View / delete team selects ---
    if (customId === 'teams:panel:view' || customId === 'teams:panel:delete') {
      const action = customId.endsWith(':view') ? 'view' : 'delete';
      const teams = (await teamRepository.find(guildId) || []).slice().sort((a, b) => a.teamNumber - b.teamNumber);
      if (!teams.length) {
        await reply(interaction, action === 'view' ? 'ℹ️ No teams are registered in the database.' : 'ℹ️ No teams are available to delete.');
        return;
      }
      await replyPlain(interaction, {
        content: action === 'view' ? 'Select a team to view its details:' : 'Select a team to delete:',
        components: [{ type: 'row', components: [buildTeamSelect({ teams, action })] }],
      });
      return;
    }
    if (customId === 'teams:select:view') {
      const [teamId] = getSelectValues(interaction);
      const team = teamId ? await teamRepository.findByTeamId(guildId, teamId) : null;
      if (!team) {
        await reply(interaction, `❌ Team \`${teamId || 'unknown'}\` no longer exists.`);
        return;
      }
      const resolvedMembers = {};
      if (interaction.guild) {
        for (const userId of Object.keys(team.members || {})) {
          const member = await resolveGuildMember(interaction.guild, userId).catch(() => null);
          if (member) {
            resolvedMembers[userId] = {
              displayName: member.displayName || member.user?.username || userId,
              roleTitle: member.roles ? undefined : undefined,
            };
            const { getMemberRoleTitle } = await import('../../../shared/discord/member-gateway.js');
            resolvedMembers[userId].roleTitle = getMemberRoleTitle(member);
          }
        }
      }
      await updateInteractionMessage(interaction, {
        embed: buildTeamDetailEmbed({ team, resolvedMembers }),
        components: buildTeamManagementComponents({ team }),
      });
      return;
    }
    if (customId === 'teams:select:delete') {
      const [teamId] = getSelectValues(interaction);
      const team = teamId ? await teamRepository.findByTeamId(guildId, teamId) : null;
      if (!team) {
        await reply(interaction, `❌ Team \`${teamId || 'unknown'}\` no longer exists.`);
        return;
      }
      await updateInteractionMessage(interaction, {
        content: `**Are you sure you want to permanently delete \`${teamDisplayName(team)}\`?**\nThis will also delete its Discord role and channel, if they exist.`,
        components: buildConfirmDeleteComponents({ teamId: team.teamId }),
      });
      return;
    }
    const teamAction = /^teams:team:([^:]+):(confirm_delete|edit_channel|remove_member)$/.exec(customId);
    if (teamAction) {
      const [, teamId, action] = teamAction;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team) {
        await reply(interaction, `❌ Team \`${teamId}\` no longer exists.`);
        return;
      }
      if (action === 'edit_channel') {
        await showModal(interaction, buildEditChannelModal(team));
        return;
      }
      if (action === 'remove_member') {
        await showModal(interaction, buildRemoveMembersModal(team.teamId));
        return;
      }
      // confirm_delete
      await deferEphemeral(interaction);
      try {
        const provisioner = await getProvisionerForInteraction(container, interaction);
        const result = await deleteTeam({ guildId, teamId: team.teamId, deps: { teamRepository, provisioner, rosterRepository } });
        await reply(interaction, `✅ \`${teamDisplayName(result.team)}\` and its resources have been deleted.`);
        await refreshStoredTeamsPanel(container, interaction);
        await container.services?.refreshBotPresence?.().catch(() => null);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    // --- Assign member flow ---
    if (customId === 'teams:panel:assign_member') {
      const doc = await rosterRepository.get(guildId);
      const members = Object.values(doc.members || {});
      if (!members.length) {
        await reply(interaction, 'ℹ️ There are no unassigned members to assign.');
        return;
      }
      await replyPlain(interaction, {
        content: 'Select a member to find a suitable team for them:',
        components: [{ type: 'row', components: [buildAssignMemberSelect({ members })] }],
      });
      return;
    }
    if (customId === 'teams:assign:member_select') {
      await deferEphemeral(interaction);
      const [userId] = getSelectValues(interaction);
      const recommendations = userId
        ? await findBestTeamsForMember({ guildId, userId, deps: { rosterRepository, teamRepository, limits: teamLimits } })
        : null;
      if (recommendations === null) {
        await reply(interaction, '❌ Could not find profile for the selected member.');
        return;
      }
      if (!recommendations.length) {
        await reply(interaction, 'ℹ️ No suitable teams found for this member.');
        return;
      }
      await replyPlain(interaction, {
        content: 'Select a recommended team to assign the member to:',
        components: [{ type: 'row', components: [buildTeamRecommendationSelect({ userId, recommendations })] }],
      });
      return;
    }
    const assignSelect = /^teams:assign:team_select:(.+)$/.exec(customId);
    if (assignSelect) {
      await deferEphemeral(interaction);
      const userId = assignSelect[1];
      const [teamId] = getSelectValues(interaction);
      try {
        const provisioner = await getProvisionerForInteraction(container, interaction);
        const result = await assignMember({
          guildId, userId, teamId,
          deps: { teamRepository, rosterRepository, settingsRepository, provisioner },
        });
        await reply(interaction, result.success ? result.message : `❌ ${result.message}`);
        if (result.success) await refreshStoredTeamsPanel(container, interaction);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    // --- Formation flow ---
    if (customId === 'teams:panel:form_teams') {
      await showModal(interaction, buildFormationModal());
      return;
    }
    if (customId === 'teams:formation:confirm') {
      await deferEphemeral(interaction);
      const userId = String(interaction.user?.id || interaction.member?.id || '');
      const key = `${guildId}:${userId}`;
      const proposed = pendingFormations.get(key);
      if (!proposed) {
        await reply(interaction, 'This interaction is no longer available.');
        return;
      }
      try {
        const provisioner = await getProvisionerForInteraction(container, interaction);
        const result = await batchCreateTeams({
          guildId, proposedTeams: proposed,
          deps: { teamRepository, rosterRepository, settingsRepository, provisioner },
        });
        pendingFormations.delete(key);
        await reply(interaction, `✅ Formation complete! Created: ${result.created}, Failed: ${result.failed.length}.`);
        await refreshStoredTeamsPanel(container, interaction);
        if ((result.created || 0) > 0) {
          await container.services?.refreshBotPresence?.().catch(() => null);
        }
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  }

  return { handleComponent, handleModal, pendingFormations };
}

export function createTeamsComponentHandler(container) {
  return createTeamsHandlers(container).handleComponent;
}
