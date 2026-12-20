// Guild hall component handlers. The stored panel lists guilds with open
// spots; Request to Join opens an ephemeral picker (so members never fight
// over shared panel state), and Send Petition delivers the invite: DM to
// every leader of the guild, plus a backup copy in the audience chamber —
// or in the team's own channel while the marathon is active.

import { randomUUID } from 'node:crypto';
import { MessageFlags } from 'discord.js';
import {
  buildGuildTeamsEmbed, buildGuildHallTeamSelect, buildGuildHallBackButton, buildGuildHallInviteButton, buildGuildSearchEmbed,
  buildGuildSearchPaginationComponents, filterGuildSearchResults, GUILD_SEARCH_PAGE_SIZE,
  buildGuildInviteEmbed, buildInviteSentEmbed, buildGuildJoinDecisionComponents,
  buildJoinGrantedEmbed, buildJoinDeniedEmbed, buildJoinDecisionEmbed,
  buildGuildVoteEmbed, buildGuildVoteComponents, guildHallSpots, buildBetrayalWarningEmbed,
  paginateGuildTeams, guildTeamsPageForTeam, buildGuildTeamsPaginationComponents,
  buildLeaveTeamConfirmEmbed, buildLeaveTeamConfirmComponents, buildLeftTeamEmbed, buildStayedEmbed,
} from './guild-hall-panel.js';
import { trySendRemovalOutcomeDm } from './components.js';
import { notifyLeaderlessTeam } from './member-removed.js';
import { buildFellowshipEmbed } from '../application/fellowship.js';
import {
  buildAlreadySwornEmbed, buildFleeingRefusedEmbed, buildNoOpenSpotEmbed,
  buildNoLeaderToReceiveEmbed, buildLeaderPetitionRefusedEmbed, buildSeekerAlreadySwornEmbed,
} from './panel.js';
import { leaveTeam } from '../application/leave-team.js';
import { preserveProfileToRoster, resolvePreservedProfile, findRosterMember, hasProfile } from '../../../shared/roster/preserve-profile.js';
import { findBestTeams } from '../../matching/index.js';
import { formatFitScore } from '../../../shared/discord/scores.js';
import { addMembersToTeam } from '../../teams/application/add-members.js';
import { deleteTeam } from '../../teams/application/delete-team.js';
import { createDiscordTeamProvisioner } from '../../teams/infrastructure/discord-provisioner.js';
import { createGuildMemberLookup, roleNamesOf } from '../../../shared/discord/member-gateway.js';
import { isModerator } from '../../../shared/permissions/permission-service.js';
import { ROLE_NAMES } from '../../../config/constants.js';
import { isTeamOwner } from '../../teams/domain/ownership.js';
import { normalizedMemberName } from '../../../shared/discord/display-name.js';
import { toMessagePayload, toMessagePayloadForMessage } from '../../../shared/discord/render.js';
import {
  reply, replyPlain, deferEphemeral, getGuildId, getSelectValues, updateInteractionMessage,
  moderatorRoleNamesOf, refreshStoredTeamsPanel, resolveTeamLimitsForGuild,
} from '../../../app/interaction-helpers.js';

function interactorId(interaction) {
  return String(interaction?.user?.id ?? interaction?.member?.id ?? '');
}

async function deleteChamberBackup({ container, guild, guildId, request }) {
  if (!guild || request?.backupKind !== 'chamber' || !request.backupMessageId || !request.backupChannelId) return;
  try {
    const channel = await resolveChannelById(guild, request.backupChannelId);
    const message = channel?.messages?.fetch
      ? await channel.messages.fetch(request.backupMessageId).catch(() => null)
      : null;
    if (message && typeof message.delete === 'function') await message.delete().catch(() => null);
  } catch (err) {
    container?.logger?.warn?.(`Chamber backup cleanup failed for guild ${guildId}: ${err?.message || err}`);
  }
}

// The vote panel pings the whole Team role (one mention) rather than
// every voter individually; falls back to per-voter mentions when the
// role cannot be resolved from the team document or the guild cache.
function teamRoleMention(guild, team) {
  if (team?.roleId) return `<@&${team.roleId}>`;
  const cache = guild?.roles?.cache;
  if (!cache) return null;
  let roles = [];
  if (Array.isArray(cache)) roles = cache;
  else if (typeof cache.values === 'function') roles = [...cache.values()];
  else if (typeof cache === 'object') roles = Object.values(cache);
  const roleName = `Team ${team.teamNumber}`;
  const found = roles.find((r) => r && String(r.name) === roleName && r.id);
  return found ? `<@&${found.id}>` : null;
}

async function resolveChannelById(guild, channelId) {
  if (!guild || !channelId) return null;
  const id = String(channelId);
  const cached = guild.channels?.cache?.get?.(id) ?? null;
  if (cached) return cached;
  if (typeof guild.channels?.fetch === 'function') {
    try {
      return await guild.channels.fetch(id);
    } catch {
      return null;
    }
  }
  return null;
}

const teamLocks = new Map();

function withTeamLock(key, fn) {
  const previous = teamLocks.get(key) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(() => fn());
  const chained = run.finally(() => {
    if (teamLocks.get(key) === chained) teamLocks.delete(key);
  });
  teamLocks.set(key, chained);
  return chained;
}

async function editDecisionMessage(interaction, embed) {
  const payload = interaction?.message && typeof interaction.message.edit === 'function'
    ? toMessagePayloadForMessage(interaction.message, { embed })
    : toMessagePayload({ embed });
  if (typeof interaction.message?.edit === 'function') {
    await interaction.message.edit(payload).catch(() => null);
    return;
  }
  if (interaction.deferred && typeof interaction.editReply === 'function') {
    await interaction.editReply(payload).catch(() => null);
    return;
  }
  if (typeof interaction.update === 'function') {
    await interaction.update(payload).catch(() => null);
  }
}

async function replaceMessageWithDecree(interaction, embed) {
  const payload = toMessagePayloadForMessage(interaction?.message, { embed });
  if (interaction.deferred && typeof interaction.editReply === 'function') {
    await interaction.editReply(payload).catch(() => null);
  } else if (typeof interaction.update === 'function') {
    await interaction.update(payload).catch(() => null);
  } else {
    await updateInteractionMessage(interaction, { embed }).catch(() => null);
  }
}

async function replyEphemeralError(interaction, text) {
  if (typeof interaction.followUp === 'function') {
    return interaction.followUp({ content: text, flags: MessageFlags.Ephemeral }).catch(() => null);
  }
  return reply(interaction, text);
}

async function replyEphemeralEmbed(interaction, embed) {
  const payload = toMessagePayload({ embed });
  if (typeof interaction.followUp === 'function') {
    const flags = Number(payload.flags ?? 0) | MessageFlags.Ephemeral;
    return interaction.followUp({ ...payload, flags }).catch(() => null);
  }
  return replyPlain(interaction, { embed });
}

async function swearSeekerIn({ container, guild, guildId, team, seekerUserId, provisioner, teamLimits = null }) {
  const settings = container?.repositories?.settings ?? null;
  const teamsRepo = container?.repositories?.teams ?? null;
  const rosterRepo = container?.repositories?.roster ?? null;
  const marathon = settings?.getMarathon ? await settings.getMarathon(guildId).catch(() => ({ active: false })) : { active: false };

  // Capture the member's profile BEFORE any transfer step: betrayal and
  // invite transfers must carry it into the new team, never erase it.
  const previousTeam = teamsRepo?.findByMember
    ? await teamsRepo.findByMember(guildId, seekerUserId).catch(() => null)
    : null;
  const previousEntry = previousTeam?.members?.[String(seekerUserId)] ?? null;
  const rosterEntry = await findRosterMember(rosterRepo, guildId, seekerUserId);
  const capturedProfile = resolvePreservedProfile(previousEntry?.profile, rosterEntry?.profile);
  const isTransfer = Boolean(previousTeam && String(previousTeam.teamId) !== String(team.teamId));

  // Transfer: a member sworn to another guild leaves it first (their old
  // team may empty out or go leaderless — handled like a departure).
  let leaderlessTeam = null;
  if (isTransfer) {
    const wasLeader = previousEntry?.roleTitle === ROLE_NAMES.teamLeader;
    const remaining = Object.values(previousTeam.members || {}).filter((m) => String(m.userId) !== String(seekerUserId));
    if (remaining.length === 0) {
      await deleteTeam({ guildId, teamId: previousTeam.teamId, deps: { teamRepository: teamsRepo, provisioner, rosterRepository: rosterRepo } }).catch(() => null);
    } else {
      const updated = {};
      for (const remainingMember of remaining) updated[String(remainingMember.userId)] = remainingMember;
      await teamsRepo.updateMembers(guildId, previousTeam.teamId, updated);
      if (wasLeader && !remaining.some((m) => m.roleTitle === ROLE_NAMES.teamLeader)) {
        leaderlessTeam = {
          teamId: previousTeam.teamId,
          teamNumber: previousTeam.teamNumber,
          channelName: previousTeam.channelName,
          channelId: previousTeam.channelId ?? null,
          memberCount: remaining.length,
          departedLeaderId: String(seekerUserId),
        };
      }
    }
    if (marathon?.active && provisioner?.stripMemberRoles) {
      await provisioner.stripMemberRoles({
        userIds: [String(seekerUserId)],
        roleNames: [`Team ${previousTeam.teamNumber}`],
      }).catch(() => null);
    }
  }

  const baseLookup = guild ? createGuildMemberLookup(guild) : null;
  const seekerSummary = baseLookup ? await baseLookup(seekerUserId).catch(() => null) : null;
  // Only an Unregistered member needs the Team Member grant first; a Team
  // Leader petitioner must never receive it.
  if (provisioner && seekerSummary?.roleTitle === ROLE_NAMES.unregistered
    && typeof provisioner.assignMemberRole === 'function') {
    await provisioner.assignMemberRole({ userId: String(seekerUserId), roleName: ROLE_NAMES.teamMember }).catch(() => null);
  }
  const memberLookup = async (id) => {
    const summary = baseLookup ? await baseLookup(id).catch(() => null) : null;
    if (!summary) return null;
    const withProfile = {
      ...summary,
      username: summary.username || previousEntry?.username || rosterEntry?.username || '',
      displayName: summary.displayName || previousEntry?.displayName || rosterEntry?.displayName || summary.displayName,
      profile: capturedProfile,
    };
    if (summary.roleTitle === 'Team Leader' || summary.roleTitle === 'Team Member') return withProfile;
    return { ...withProfile, roleTitle: ROLE_NAMES.teamMember };
  };
  const limits = teamLimits || await resolveTeamLimitsForGuild(container, guildId);
  const addResult = await addMembersToTeam({
    guildId,
    teamNumber: team.teamNumber,
    memberIds: [String(seekerUserId)],
    deps: {
      teamRepository: container?.repositories?.teams ?? null,
      settingsRepository: settings,
      memberLookup,
      rosterRepository: rosterRepo,
      maxTeamSize: limits.maxTeamSize,
      maxLeadersPerTeam: limits.maxLeadersPerTeam,
    },
  }).catch(() => null);
  if (!addResult?.added?.includes(String(seekerUserId))) {
    // Transfer failed after leaving the old team: park the captured
    // profile in the roster pool rather than losing it.
    if (isTransfer) {
      await preserveProfileToRoster({
        guildId,
        userId: seekerUserId,
        entry: previousEntry || rosterEntry,
        rosterRepository: rosterRepo,
      });
    }
    return { sworn: false, leaderlessTeam };
  }
  if (marathon?.active && provisioner && typeof provisioner.assignMemberRole === 'function') {
    await provisioner.assignMemberRole({ userId: String(seekerUserId), roleName: `Team ${team.teamNumber}` }).catch(() => null);
  }
  return { sworn: true, leaderlessTeam };
}

export function createGuildHallHandlers(container) {

  async function handleComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    const guildId = getGuildId(interaction);
    const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
    const maxTeamSize = () => teamLimits.maxTeamSize;
    const teamsRepo = container?.repositories?.teams ?? null;
    const rosterRepo = container?.repositories?.roster ?? null;
    const settings = container?.repositories?.settings ?? null;
    // View Teams list, paginated. With no explicit page (pressing View
    // Teams or Go Back from a legacy message) it opens on the viewer's
    // own team page when they are in a team, else the first page.
    const guildTeamsPayload = async (page = null) => {
      const teams = teamsRepo?.find ? (await teamsRepo.find(guildId).catch(() => [])) || [] : [];
      const userId = interactorId(interaction);
      const ownTeam = teamsRepo?.findByMember ? await teamsRepo.findByMember(guildId, userId).catch(() => null) : null;
      const requestedPage = page ?? guildTeamsPageForTeam(teams, ownTeam?.teamId ?? null);
      const { pageTeams, page: clampedPage, pageCount } = paginateGuildTeams(teams, requestedPage);
      return {
        embed: buildGuildTeamsEmbed({
          teams,
          maxTeamSize: maxTeamSize(),
          currentTeamId: ownTeam?.teamId ?? null,
          page: clampedPage,
        }),
        components: [
          ...(pageTeams.length
            ? [{ type: 'row', components: [buildGuildHallTeamSelect({
              teams: pageTeams,
              maxTeamSize: maxTeamSize(),
              ...(pageCount > 1 ? { customId: `guildhall:join_select:${clampedPage}` } : {}),
            })] }]
            : []),
          ...buildGuildTeamsPaginationComponents({ page: clampedPage, pageCount }),
        ],
      };
    };

    const guildSearchResults = async (userId) => {
      const teams = teamsRepo?.find ? (await teamsRepo.find(guildId).catch(() => [])) || [] : [];
      // Canonical profile: team entry when assigned, roster pool otherwise.
      const ownTeam = teamsRepo?.findByMember ? await teamsRepo.findByMember(guildId, userId).catch(() => null) : null;
      const ownEntry = ownTeam?.members?.[userId] ?? null;
      const rosterEntry = await findRosterMember(rosterRepo, guildId, userId);
      const profile = resolvePreservedProfile(ownEntry?.profile, rosterEntry?.profile);

      const results = [];
      if (hasProfile(profile)) {
        const adapted = teams.map((team) => ({
          teamRole: `Team ${team.teamNumber}`,
          teamId: team.teamId,
          teamNumber: team.teamNumber,
          members: Object.values(team.members || {}),
        }));
        const recommendations = await findBestTeams({ memberProfile: profile, teams: adapted, maxTeamSize: maxTeamSize() }).catch(() => []);
        const byName = new Map(teams.map((t) => [`Team ${t.teamNumber}`, t]));
        for (const rec of recommendations || []) {
          const match = /TZ:\s*([\d.]+),\s*Cat:\s*([\d.]+)/.exec(String(rec.score || ''));
          const tzScore = match ? Number(match[1]) : 0;
          const catScore = match ? Number(match[2]) : 0;
          const team = byName.get(String(rec.team_name));
          if (!team) continue;
          if (ownTeam && String(team.teamId) === String(ownTeam.teamId)) continue;
          if (guildHallSpots(team, maxTeamSize()) <= 0) continue;
          results.push({ team, tzScore, catScore, scoreLabel: formatFitScore(tzScore, catScore) });
        }
      }
      return { results: filterGuildSearchResults(results), hasProfile: hasProfile(profile) };
    };

    const guildSearchPagePayload = async (page) => {
      const userId = interactorId(interaction);
      const { results, hasProfile: profilePresent } = await guildSearchResults(userId);
      const pageCount = Math.max(1, Math.ceil(results.length / GUILD_SEARCH_PAGE_SIZE));
      const clampedPage = Math.min(Math.max(0, Math.floor(page) || 0), pageCount - 1);
      const pageResults = results.slice(clampedPage * GUILD_SEARCH_PAGE_SIZE, (clampedPage + 1) * GUILD_SEARCH_PAGE_SIZE);
      const optionDescriptions = new Map(
        pageResults.map((r) => [String(r.team.teamId), `${r.scoreLabel} · ${Object.keys(r.team.members || {}).length}/${maxTeamSize()} members`]),
      );
      return {
        embed: buildGuildSearchEmbed({
          results: pageResults,
          maxTeamSize: maxTeamSize(),
          hasProfile: profilePresent,
          page: clampedPage,
          pageCount,
        }),
        components: [
          ...(pageResults.length
            ? [{ type: 'row', components: [buildGuildHallTeamSelect({
              teams: pageResults.map((r) => r.team),
              maxTeamSize: maxTeamSize(),
              preserveOrder: true,
              optionDescriptions,
              customId: `guildhall:search_select:${clampedPage}`,
            })] }]
            : []),
          ...buildGuildSearchPaginationComponents({ page: clampedPage, pageCount }),
        ],
      };
    };

    if (customId === 'guildhall:panel:view_teams') {
      await deferEphemeral(interaction);
      await replyPlain(interaction, await guildTeamsPayload());
      return;
    }

    if (customId === 'guildhall:panel:search_teams') {
      // Defer first so Discord shows "thinking…" while the matching system
      // scores the guilds against this member's profile.
      await deferEphemeral(interaction);
      await replyPlain(interaction, await guildSearchPagePayload(0));
      return;
    }

    const searchPageMatch = /^guildhall:search_page:(\d+)$/.exec(customId);
    if (searchPageMatch) {
      await updateInteractionMessage(interaction, await guildSearchPagePayload(Number(searchPageMatch[1])));
      return;
    }

    const teamsPageMatch = /^guildhall:teams_page:(\d+)$/.exec(customId);
    if (teamsPageMatch) {
      await updateInteractionMessage(interaction, await guildTeamsPayload(Number(teamsPageMatch[1])));
      return;
    }

    if (customId === 'guildhall:panel:leave_team') {
      await deferEphemeral(interaction);
      const userId = interactorId(interaction);
      const myTeam = teamsRepo?.findByMember ? await teamsRepo.findByMember(guildId, userId).catch(() => null) : null;
      if (!myTeam) {
        await reply(interaction, 'You are not in a team.');
        return;
      }
      // Only the owner is refused here (they must pass ownership on in
      // the leader-hub); co-leaders leave like any member.
      if (isTeamOwner(myTeam, userId)) {
        await replyPlain(interaction, { embed: buildFleeingRefusedEmbed() });
        return;
      }
      await replyPlain(interaction, {
        embed: buildLeaveTeamConfirmEmbed({ team: myTeam }),
        components: buildLeaveTeamConfirmComponents(),
      });
      return;
    }

    // Roster pick: from View Teams (join_select) or from Search results
    // (search_select:<page>). The origin rides along in the customIds so
    // Go Back returns to the list the member actually came from.
    const searchSelectMatch = /^guildhall:search_select:(\d+)$/.exec(customId);
    const joinSelectMatch = /^guildhall:join_select(?::(\d+))?$/.exec(customId);
    if (joinSelectMatch || searchSelectMatch) {
      const searchOriginPage = searchSelectMatch ? Number(searchSelectMatch[1]) : null;
      const teamsOriginPage = joinSelectMatch?.[1] != null ? Number(joinSelectMatch[1]) : null;
      const [teamId] = getSelectValues(interaction);
      const teams = teamsRepo?.find ? (await teamsRepo.find(guildId).catch(() => [])) || [] : [];
      const team = teams.find((t) => String(t.teamId) === String(teamId)) ?? null;
      if (!team) {
        await reply(interaction, '❌ That team no longer exists.');
        return;
      }
      const marathon = settings?.getMarathon ? await settings.getMarathon(guildId).catch(() => ({ active: false })) : { active: false };
      await updateInteractionMessage(interaction, {
        embed: buildFellowshipEmbed({
          team: { ...team, teamRole: `Team ${team.teamNumber}` },
          marathonActive: Boolean(marathon?.active),
        }),
        components: [
          { type: 'row', components: [buildGuildHallTeamSelect({
            teams,
            maxTeamSize: maxTeamSize(),
            selectedTeamId: team.teamId,
            ...(searchOriginPage !== null ? { customId: `guildhall:search_select:${searchOriginPage}` } : {}),
          })] },
          { type: 'row', components: [
            buildGuildHallBackButton(searchOriginPage !== null
              ? `guildhall:back_to_search:${searchOriginPage}`
              : teamsOriginPage !== null ? `guildhall:back_to_teams:${teamsOriginPage}` : 'guildhall:back_to_teams'),
            buildGuildHallInviteButton({ teamId: team.teamId }),
          ] },
        ],
      });
      return;
    }

    const backToTeamsMatch = /^guildhall:back_to_teams(?::(\d+))?$/.exec(customId);
    if (backToTeamsMatch) {
      await updateInteractionMessage(interaction, await guildTeamsPayload(
        backToTeamsMatch[1] != null ? Number(backToTeamsMatch[1]) : null,
      ));
      return;
    }

    const backToSearchMatch = /^guildhall:back_to_search:(\d+)$/.exec(customId);
    if (backToSearchMatch) {
      await updateInteractionMessage(interaction, await guildSearchPagePayload(Number(backToSearchMatch[1])));
      return;
    }

    const inviteMatch = /^guildhall:invite:(.+)$/.exec(customId);
    if (inviteMatch) {
      if (typeof interaction.deferUpdate === 'function') await interaction.deferUpdate().catch(() => {});
      const teamId = inviteMatch[1];
      const userId = interactorId(interaction);
      const team = teamsRepo?.findByTeamId ? await teamsRepo.findByTeamId(guildId, teamId).catch(() => null) : null;
      if (!team) {
        await replyEphemeralError(interaction, '❌ That team no longer exists.');
        return;
      }
      const myTeam = teamsRepo?.findByMember ? await teamsRepo.findByMember(guildId, userId).catch(() => null) : null;
      if (myTeam && String(myTeam.teamId) === String(team.teamId)) {
        await replyEphemeralEmbed(interaction, buildAlreadySwornEmbed({ team: myTeam, asLeader: myTeam.members?.[userId]?.roleTitle === ROLE_NAMES.teamLeader }));
        return;
      }
      const betrayalFromTeam = myTeam
        ? { teamNumber: myTeam.teamNumber, channelName: myTeam.channelName }
        : null;
      const spots = guildHallSpots(team, maxTeamSize());
      if (spots <= 0) {
        await replyEphemeralEmbed(interaction, buildNoOpenSpotEmbed());
        return;
      }
      const leaders = Object.values(team.members || {}).filter((m) => m.roleTitle === ROLE_NAMES.teamLeader);
      const seekerStanding = roleNamesOf(interaction.member).includes(ROLE_NAMES.teamLeader) ? 'leader' : 'member';
      if (leaders.length && seekerStanding === 'leader') {
        await replyEphemeralEmbed(interaction, buildLeaderPetitionRefusedEmbed());
        return;
      }
      if (!leaders.length && seekerStanding !== 'leader') {
        await replyEphemeralEmbed(interaction, buildNoLeaderToReceiveEmbed());
        return;
      }

      const memberName = normalizedMemberName({
        displayName: interaction?.member?.displayName,
        username: interaction?.user?.username,
        userId,
      }, 'A member');

      const marathon = settings?.getMarathon ? await settings.getMarathon(guildId).catch(() => ({ active: false })) : { active: false };
      const mode = leaders.length ? 'direct' : (marathon?.active && team.channelId ? 'vote' : 'council');

      const joinRequests = container?.repositories?.joinRequests ?? null;
      let requestId = null;
      if (joinRequests) {
        const existingPending = typeof joinRequests.findPending === 'function'
          ? await joinRequests.findPending(guildId, team.teamId, userId).catch(() => null)
          : null;
        if (existingPending) {
          await replyEphemeralError(interaction, `❌ Your request to join Team ${team.teamNumber} has already been sent.`);
          return;
        }
        requestId = randomUUID();
        await joinRequests.create({
          guildId: String(guildId),
          requestId,
          teamId: team.teamId,
          seekerUserId: String(userId),
          memberName,
          seekerStanding,
          mode,
          voterIds: mode === 'vote' ? Object.keys(team.members || {}) : [],
          votes: {},
          backupKind: mode === 'vote' ? 'vote' : mode === 'council' ? 'chamber' : (marathon?.active && team.channelId ? 'team' : 'chamber'),
          backupChannelId: null,
          backupMessageId: null,
          status: 'pending',
          createdAt: new Date(),
          resolvedAt: null,
          resolvedByUserId: null,
        }).catch(() => null);
      }

      if (mode === 'vote') {
        const voterMentions = teamRoleMention(interaction.guild, team)
          || Object.keys(team.members || {}).map((id) => `<@${id}>`).join(' ');
        const votePayload = toMessagePayload({
          ...(voterMentions ? { content: voterMentions } : {}),
          embed: buildGuildVoteEmbed({ memberName, accepts: 0, denies: 0, total: Object.keys(team.members || {}).length, betrayalFromTeam }),
          components: requestId ? buildGuildVoteComponents({ requestId }) : undefined,
        });
        const teamChannel = await resolveChannelById(interaction.guild, team.channelId);
        if (teamChannel && typeof teamChannel.send === 'function') await teamChannel.send(votePayload).catch(() => null);
      } else if (mode === 'council') {
        const payload = toMessagePayload({
          embed: buildGuildInviteEmbed({ memberName, team, spotsRemaining: spots, mode, betrayalFromTeam }),
          components: requestId ? buildGuildJoinDecisionComponents({ requestId }) : undefined,
        });
        const chamberId = await settings?.getChannel(guildId, 'leadersChat').catch(() => null);
        const chamber = chamberId ? await resolveChannelById(interaction.guild, chamberId) : null;
        if (chamber && typeof chamber.send === 'function') {
          const chamberMessage = await chamber.send(payload).catch(() => null);
          if (chamberMessage?.id && joinRequests?.setBackupMessage) {
            await joinRequests.setBackupMessage(guildId, requestId, { channelId: chamber.id, messageId: chamberMessage.id }).catch(() => null);
          }
        }
      } else {
        const payload = toMessagePayload({
          embed: buildGuildInviteEmbed({ memberName, team, spotsRemaining: spots, betrayalFromTeam }),
          components: requestId ? buildGuildJoinDecisionComponents({ requestId }) : undefined,
        });

        for (const leader of leaders) {
          await trySendRemovalOutcomeDm(interaction, String(leader.userId), payload).catch(() => false);
        }

        try {
          const backupChannelId = marathon?.active && team.channelId
            ? team.channelId
            : await settings?.getChannel(guildId, 'leadersChat').catch(() => null);
          const backup = backupChannelId ? await resolveChannelById(interaction.guild, backupChannelId) : null;
          if (backup && typeof backup.send === 'function') {
            // Backup copies ping the guild's leaders so the chamber/team
            // channel copy is actually noticed, not just posted silently.
            const leaderMentions = leaders.map((l) => `<@${l.userId}>`).join(' ');
            const backupPayload = leaderMentions
              ? toMessagePayload({
                content: leaderMentions,
                embed: buildGuildInviteEmbed({ memberName, team, spotsRemaining: spots, betrayalFromTeam }),
                components: requestId ? buildGuildJoinDecisionComponents({ requestId }) : undefined,
              })
              : payload;
            const backupMessage = await backup.send(backupPayload).catch(() => null);
            if (backupMessage?.id && joinRequests?.setBackupMessage) {
              await joinRequests.setBackupMessage(guildId, requestId, { channelId: backup.id, messageId: backupMessage.id }).catch(() => null);
            }
          }
        } catch (err) {
          container?.logger?.warn?.(`Guild invite backup failed for guild ${guildId}: ${err?.message || err}`);
        }
      }

      // Replace the picker message with the sent decree (buttons cleared).
      const sentPayload = toMessagePayloadForMessage(interaction?.message, {
        embed: betrayalFromTeam
          ? buildBetrayalWarningEmbed({ fromTeam: betrayalFromTeam, toTeam: team })
          : buildInviteSentEmbed({ team, mode }),
      });
      if (interaction.deferred && typeof interaction.editReply === 'function') {
        await interaction.editReply(sentPayload).catch(() => null);
      } else if (typeof interaction.update === 'function') {
        await interaction.update(sentPayload).catch(() => null);
      }
      return;
    }

    if (customId === 'guildhall:leave_team_confirm') {
      if (typeof interaction.deferUpdate === 'function') await interaction.deferUpdate().catch(() => {});
      const userId = interactorId(interaction);
      const provisioner = interaction.guild ? createDiscordTeamProvisioner({ guild: interaction.guild }) : null;
      const result = await leaveTeam({
        guildId,
        userId,
        deps: {
          teamRepository: teamsRepo,
          settingsRepository: settings,
          provisioner,
          rosterRepository: container?.repositories?.roster ?? null,
        },
      }).catch((err) => {
        container?.logger?.error?.(`Leave-team failed for ${userId}: ${err?.stack || err}`);
        return { error: 'failed', message: err?.message || String(err) };
      });

      if (result?.error === 'leader-must-forsake') {
        await reply(interaction, '❌ The team owner must use "Leave Team" in 🧭・leader-hub.');
        return;
      }
      if (result?.error === 'not-in-team') {
        await reply(interaction, 'You are not in a team.');
        return;
      }
      if (result?.error) {
        await reply(interaction, `❌ Your departure could not be completed: ${result.message || 'please try again later'}`);
        return;
      }

      await replaceMessageWithDecree(interaction, buildLeftTeamEmbed({ team: { teamNumber: result.inTeam } }));
      await refreshStoredTeamsPanel(container, interaction).catch(() => false);
      return;
    }

    if (customId === 'guildhall:leave_team_cancel') {
      await replaceMessageWithDecree(interaction, buildStayedEmbed());
      return;
    }

    const inviteDecisionMatch = /^guildhall:invite_decision:([^:]+):(accept|deny)$/.exec(customId);
    if (inviteDecisionMatch) {
      await deferEphemeral(interaction);
      const [, requestId, action] = inviteDecisionMatch;
      const joinRequests = container?.repositories?.joinRequests ?? null;
      const request = joinRequests?.findByRequestId
        ? await joinRequests.findByRequestId(requestId).catch(() => null)
        : null;
      if (!request || request.direction !== 'invite') {
        await reply(interaction, '❌ That invitation no longer exists.');
        return;
      }
      const actingGuildId = String(request.guildId);
      const guild = interaction.guild ?? interaction.client?.guilds?.cache?.get?.(actingGuildId) ?? null;
      const actingUserId = interactorId(interaction);

      let actingMember = interaction.member ?? null;
      if (!actingMember && guild?.members?.fetch) {
        actingMember = await guild.members.fetch(actingUserId).catch(() => null);
      }
      const isInvitee = String(request.seekerUserId) === actingUserId;
      const isModeratorUser = isModerator(actingMember, { moderatorRoleNames: moderatorRoleNamesOf(container) });
      if (!isInvitee && !isModeratorUser) {
        await reply(interaction, '❌ Only the invited member or a moderator can respond to this invitation.');
        return;
      }
      if (request.status !== 'pending') {
        await reply(interaction, 'This invitation has already been answered.');
        return;
      }
      const team = teamsRepo?.findByTeamId ? await teamsRepo.findByTeamId(actingGuildId, request.teamId).catch(() => null) : null;
      if (!team) {
        await reply(interaction, '❌ That team no longer exists.');
        return;
      }
      const memberName = request.memberName || 'A member';
      const isChamberBackupCopy = request.backupKind === 'chamber'
        && request.backupMessageId
        && String(interaction.message?.id) === String(request.backupMessageId);

      if (action === 'deny') {
        await joinRequests.resolve(actingGuildId, requestId, { status: 'denied', resolvedByUserId: actingUserId }).catch(() => null);
        if (isChamberBackupCopy) {
          await interaction.message.delete().catch(() => null);
        } else {
          await editDecisionMessage(interaction, buildJoinDecisionEmbed({ memberName, team, granted: false }));
          await deleteChamberBackup({ container, guild, guildId: actingGuildId, request });
        }
        await reply(interaction, '❌ Invitation declined.');
        return;
      }

      // Acceptance is serialized per team: simultaneous accepts re-check
      // spots/leader slots against fresh state inside the lock, so the
      // last seat can only be taken once.
      const outcome = await withTeamLock(`${actingGuildId}:${team.teamId}`, async () => {
        const freshTeam = teamsRepo?.findByTeamId ? await teamsRepo.findByTeamId(actingGuildId, request.teamId).catch(() => null) : null;
        if (!freshTeam) return { ok: false, reason: 'gone' };
        const seekerTeam = teamsRepo?.findByMember ? await teamsRepo.findByMember(actingGuildId, request.seekerUserId).catch(() => null) : null;
        if (seekerTeam) return { ok: false, reason: 'sworn', teamNumber: seekerTeam.teamNumber };
        if (guildHallSpots(freshTeam, maxTeamSize()) <= 0) return { ok: false, reason: 'full' };
        if (request.seekerStanding === 'leader') {
          const leaderCount = Object.values(freshTeam.members || {}).filter((m) => m.roleTitle === ROLE_NAMES.teamLeader).length;
          if (leaderCount >= teamLimits.maxLeadersPerTeam) return { ok: false, reason: 'leader-cap' };
        }
        const provisioner = guild ? createDiscordTeamProvisioner({ guild }) : null;
        const sworn = await swearSeekerIn({
          container, guild, guildId: actingGuildId, team: freshTeam, seekerUserId: request.seekerUserId, provisioner, teamLimits,
        }).catch(() => ({ sworn: false, leaderlessTeam: null }));
        return sworn?.sworn ? { ok: true, leaderlessTeam: sworn.leaderlessTeam ?? null } : { ok: false, reason: 'failed' };
      }).catch(() => ({ ok: false, reason: 'failed' }));

      if (!outcome.ok) {
        const message = outcome.reason === 'sworn'
          ? `❌ You are already a member of Team ${outcome.teamNumber}.`
          : outcome.reason === 'full'
            ? '❌ That team has no open spots.'
            : outcome.reason === 'leader-cap'
              ? '❌ That team already has the maximum number of leaders.'
              : outcome.reason === 'gone'
                ? '❌ That team no longer exists.'
                : '❌ You could not be added to the team.';
        await reply(interaction, message);
        return;
      }

      await joinRequests.resolve(actingGuildId, requestId, { status: 'accepted', resolvedByUserId: actingUserId }).catch(() => null);
      if (isChamberBackupCopy) {
        await interaction.message.delete().catch(() => null);
      } else {
        await editDecisionMessage(interaction, buildJoinDecisionEmbed({ memberName, team, granted: true }));
        await deleteChamberBackup({ container, guild, guildId: actingGuildId, request });
      }
      await reply(interaction, `✅ Invitation accepted — welcome to Team ${team.teamNumber}.`);
      if (outcome.leaderlessTeam) {
        await notifyLeaderlessTeam({ container, logger: container?.logger, guild, guildId: actingGuildId, leaderlessTeam: outcome.leaderlessTeam }).catch(() => null);
      }
      await refreshStoredTeamsPanel(container, { client: interaction.client, guildId: actingGuildId }).catch(() => false);
      return;
    }

    const voteMatch = /^guildhall:vote:([^:]+):(accept|deny)$/.exec(customId);
    if (voteMatch) {
      await deferEphemeral(interaction);
      const [, requestId, vote] = voteMatch;
      const joinRequests = container?.repositories?.joinRequests ?? null;
      const request = joinRequests?.findByRequestId
        ? await joinRequests.findByRequestId(requestId).catch(() => null)
        : null;
      if (!request || request.mode !== 'vote') {
        await reply(interaction, '❌ That request no longer exists.');
        return;
      }
      if (request.status !== 'pending') {
        await reply(interaction, 'This request has already been answered.');
        return;
      }
      const actingGuildId = String(request.guildId);
      const actingUserId = interactorId(interaction);
      const voterIds = request.voterIds || [];
      if (!voterIds.includes(actingUserId)) {
        await reply(interaction, '❌ Only members of this team may vote on this request.');
        return;
      }
      const team = teamsRepo?.findByTeamId ? await teamsRepo.findByTeamId(actingGuildId, request.teamId).catch(() => null) : null;
      if (!team) {
        await reply(interaction, '❌ That team no longer exists.');
        return;
      }

      await joinRequests.recordVote(actingGuildId, requestId, actingUserId, vote).catch(() => null);
      const fresh = joinRequests?.findByRequestId
        ? await joinRequests.findByRequestId(requestId).catch(() => null)
        : null;
      const votes = fresh?.votes || request.votes || {};
      const accepts = voterIds.filter((id) => votes[id] === 'accept').length;
      const denies = voterIds.filter((id) => votes[id] === 'deny').length;
      const memberName = request.memberName || 'A member';
      const guild = interaction.guild ?? interaction.client?.guilds?.cache?.get?.(actingGuildId) ?? null;

      if (accepts + denies < voterIds.length) {
        await interaction.message?.edit(toMessagePayloadForMessage(interaction.message, {
          embed: buildGuildVoteEmbed({ memberName, accepts, denies, total: voterIds.length }),
          components: buildGuildVoteComponents({ requestId }),
        })).catch(() => null);
        await reply(interaction, vote === 'accept' ? 'Your vote to accept is recorded.' : 'Your vote to deny is recorded.');
        return;
      }

      const granted = accepts > denies;
      await joinRequests.resolve(actingGuildId, requestId, { status: granted ? 'accepted' : 'denied', resolvedByUserId: actingUserId }).catch(() => null);
      if (granted) {
        const provisioner = guild ? createDiscordTeamProvisioner({ guild }) : null;
        const { leaderlessTeam: transferLeaderlessTeam } = await withTeamLock(
          `${actingGuildId}:${team.teamId}`,
          () => swearSeekerIn({ container, guild, guildId: actingGuildId, team, seekerUserId: request.seekerUserId, provisioner, teamLimits }),
        ).catch(() => ({ sworn: false, leaderlessTeam: null }));
        await refreshStoredTeamsPanel(container, { client: interaction.client, guildId: actingGuildId }).catch(() => false);
        if (transferLeaderlessTeam) {
          await notifyLeaderlessTeam({ container, logger: container?.logger, guild, guildId: actingGuildId, leaderlessTeam: transferLeaderlessTeam }).catch(() => null);
        }
      }
      await interaction.message?.edit(
        toMessagePayloadForMessage(interaction.message, { embed: buildJoinDecisionEmbed({ memberName, team, granted }) }),
      ).catch(() => null);
      await trySendRemovalOutcomeDm(
        interaction,
        String(request.seekerUserId),
        toMessagePayload({ embed: granted ? buildJoinGrantedEmbed({ team }) : buildJoinDeniedEmbed({ team }) }),
      ).catch(() => false);
      await reply(interaction, vote === 'accept' ? 'Your vote to accept is recorded.' : 'Your vote to deny is recorded.');
      return;
    }

    const decisionMatch = /^guildhall:decision:([^:]+):(accept|deny)$/.exec(customId);
    if (decisionMatch) {
      await deferEphemeral(interaction);
      const [, requestId, action] = decisionMatch;
      const joinRequests = container?.repositories?.joinRequests ?? null;
      const request = joinRequests?.findByRequestId
        ? await joinRequests.findByRequestId(requestId).catch(() => null)
        : null;
      if (!request) {
        await reply(interaction, '❌ That request no longer exists.');
        return;
      }
      const actingGuildId = String(request.guildId);
      const guild = interaction.guild ?? interaction.client?.guilds?.cache?.get?.(actingGuildId) ?? null;
      const actingUserId = interactorId(interaction);
      const team = teamsRepo?.findByTeamId ? await teamsRepo.findByTeamId(actingGuildId, request.teamId).catch(() => null) : null;
      if (!team) {
        await reply(interaction, '❌ That team no longer exists.');
        return;
      }

      const isTeamLeader = team.members?.[actingUserId]?.roleTitle === ROLE_NAMES.teamLeader;
      let actingMember = interaction.member ?? null;
      if (!actingMember && guild?.members?.fetch) {
        actingMember = await guild.members.fetch(actingUserId).catch(() => null);
      }
      const isModeratorUser = isModerator(actingMember, { moderatorRoleNames: moderatorRoleNamesOf(container) });
      if (!isTeamLeader && !isModeratorUser) {
        await reply(interaction, '❌ Only that team’s leaders or a moderator may respond to this request.');
        return;
      }

      if (request.status !== 'pending') {
        await reply(interaction, 'This request has already been answered.');
        return;
      }
      if (request.mode === 'vote') {
        await reply(interaction, '❌ This request must be decided by a team vote.');
        return;
      }

      const memberName = request.memberName || 'A member';
      const isChamberBackupCopy = request.backupKind === 'chamber'
        && request.backupMessageId
        && String(interaction.message?.id) === String(request.backupMessageId);

      if (action === 'deny') {
        await joinRequests.resolve(actingGuildId, requestId, { status: 'denied', resolvedByUserId: actingUserId }).catch(() => null);
        if (isChamberBackupCopy) {
          await interaction.message.delete().catch(() => null);
        } else {
          await editDecisionMessage(interaction, buildJoinDecisionEmbed({ memberName, team, granted: false }));
          await deleteChamberBackup({ container, guild, guildId: actingGuildId, request });
        }
        await trySendRemovalOutcomeDm(
          interaction,
          String(request.seekerUserId),
          toMessagePayload({ embed: buildJoinDeniedEmbed({ team }) }),
        ).catch(() => false);
        await reply(interaction, '❌ Request denied.');
        return;
      }

      const myTeam = teamsRepo?.findByMember ? await teamsRepo.findByMember(actingGuildId, request.seekerUserId).catch(() => null) : null;
      if (myTeam && String(myTeam.teamId) === String(team.teamId)) {
        await replyEphemeralEmbed(interaction, buildSeekerAlreadySwornEmbed({ teamNumber: myTeam.teamNumber }));
        return;
      }
      if (guildHallSpots(team, maxTeamSize()) <= 0) {
        await replyEphemeralEmbed(interaction, buildNoOpenSpotEmbed());
        return;
      }

      const provisioner = guild ? createDiscordTeamProvisioner({ guild }) : null;
      const { sworn, leaderlessTeam: transferLeaderlessTeam } = await withTeamLock(
        `${actingGuildId}:${team.teamId}`,
        () => swearSeekerIn({ container, guild, guildId: actingGuildId, team, seekerUserId: request.seekerUserId, provisioner, teamLimits }),
      ).catch(() => ({ sworn: false, leaderlessTeam: null }));
      if (!sworn) {
        await replyEphemeralError(interaction, '❌ That member could not be added to the team.');
        return;
      }

      await joinRequests.resolve(actingGuildId, requestId, { status: 'accepted', resolvedByUserId: actingUserId }).catch(() => null);
      if (isChamberBackupCopy) {
        await interaction.message.delete().catch(() => null);
      } else {
        await editDecisionMessage(interaction, buildJoinDecisionEmbed({ memberName, team, granted: true }));
        await deleteChamberBackup({ container, guild, guildId: actingGuildId, request });
      }
      await trySendRemovalOutcomeDm(
        interaction,
        String(request.seekerUserId),
        toMessagePayload({ embed: buildJoinGrantedEmbed({ team }) }),
      ).catch(() => false);
      if (transferLeaderlessTeam) {
        await notifyLeaderlessTeam({
          container,
          logger: container?.logger,
          guild,
          guildId: actingGuildId,
          leaderlessTeam: transferLeaderlessTeam,
        }).catch(() => null);
      }
      await reply(interaction, '✅ Request approved.');
      await refreshStoredTeamsPanel(container, { client: interaction.client, guildId: actingGuildId }).catch(() => false);
      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  }

  return { handleComponent };
}
