// Roster component handlers. CustomIds:
//   roster:panel:view_team | create_team | forsake_team
//   roster:forsake:select_member:<teamId>
//   roster:forsake:confirm:<teamId>:<successorUserId> | disassemble:<teamId>
//   roster:team:<teamId>:remove_member | promote_member | rename_channel
//   roster:promote:select_member:<teamId> | roster:promote:confirm:<teamId>:<userId>
//   roster:removal:select_member:<teamId>
//   roster:removal:confirm:<teamId>:<userId>
//   roster:removal:<requestId>:approve | deny  (moderators)

import { CUSTOM_EMOJIS } from '../../../shared/discord/emojis.js';
import { toMessagePayload } from '../../../shared/discord/render.js';
import { getMemberRoleTitle } from '../../../shared/discord/member-gateway.js';
import { isTeamLeader } from '../../../shared/permissions/permission-service.js';
import { buildFellowshipEmbed, buildFellowshipView } from '../application/fellowship.js';
import { resolveRemoval } from '../application/resolve-removal.js';
import { forsakeTeam } from '../application/forsake-team.js';
import { isTeamOwner } from '../../teams/domain/ownership.js';
import { stepDownTeam } from '../application/step-down-team.js';
import { registerStanding } from '../application/register-standing.js';
import {
  buildRemoveMemberSelect, buildPromoteMemberSelect, buildRosterTeamComponents, buildLeaderCapEmbed,
  buildForsakeTeamEmbed, buildForsakeTeamComponents, buildRemovalDeniedEmbed, buildRemovalApprovedEmbed,
  buildMemberSearchEmbed, buildMemberSearchSelect, buildMemberSearchPaginationComponents, buildSendInvitesButton,
  boxedGuildMessage, MEMBER_SEARCH_PAGE_SIZE,
} from './panel.js';
import { filterGuildSearchResults } from './guild-hall-panel.js';
import { buildRenameChannelModal, buildRemovalReasonModal, buildCreateTeamModal, buildInviteMembersModal, createRosterModalHandler, sendLeaderInvites } from './modals.js';
import { createScoringEngine, createCategoryMatcher, baseDomainKeywords } from '../../matching/index.js';
import { normalizedMemberName } from '../../../shared/discord/display-name.js';
import { hasProfile } from '../../../shared/roster/preserve-profile.js';
import {
  reply, replyPlain, requireModerator, showModal, getGuildId, getSelectValues,
  getProvisionerForInteraction, refreshStoredTeamsPanel, deferEphemeral, updateInteractionMessage, resolveTeamLimitsForGuild,
} from '../../../app/interaction-helpers.js';

function interactorId(interaction) {
  return String(interaction?.user?.id ?? interaction?.member?.id ?? '');
}

// Member-search sessions: one in-flight search per leader per guild,
// carrying the cross-page selection set between pagination clicks
// (Discord selects are stateless per message edit). In-memory only —
// a restart simply means reopening the search.
const MEMBER_SEARCH_SESSION_TTL_MS = 15 * 60_000;
const memberSearchSessions = new Map();

function memberSearchSessionKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function getMemberSearchSession(guildId, userId) {
  const key = memberSearchSessionKey(guildId, userId);
  const session = memberSearchSessions.get(key);
  if (!session) return null;
  if (Date.now() - session.updatedAt > MEMBER_SEARCH_SESSION_TTL_MS) {
    memberSearchSessions.delete(key);
    return null;
  }
  return session;
}

function setMemberSearchSession(guildId, userId, session) {
  const now = Date.now();
  for (const [key, s] of memberSearchSessions) {
    if (now - s.updatedAt > MEMBER_SEARCH_SESSION_TTL_MS) memberSearchSessions.delete(key);
  }
  session.updatedAt = now;
  memberSearchSessions.set(memberSearchSessionKey(guildId, userId), session);
  return session;
}

function clearMemberSearchSession(guildId, userId) {
  memberSearchSessions.delete(memberSearchSessionKey(guildId, userId));
}
function mappedTeam(team) {
  return { ...team, teamRole: `Team ${team.teamNumber}` };
}
function regularMembersOf(team) {
  return buildFellowshipView({ team: mappedTeam(team) }).regularMembers;
}
function leaderCountOf(team) {
  return Object.values(team?.members || {}).filter((m) => m.roleTitle === 'Team Leader').length;
}

function forsakeContext(team, userId) {
  const others = Object.entries(team.members || {})
    .map(([id, m]) => ({ userId: String(m.userId ?? id), ...m }))
    .filter((m) => m.userId !== String(userId));
  const coLeaders = others.filter((m) => m.roleTitle === 'Team Leader');
  return {
    // First co-leader: the default successor the selector pre-selects.
    secondLeader: coLeaders[0] ?? null,
    coLeaders,
    regularMembers: others.filter((m) => m.roleTitle !== 'Team Leader'),
    // Every other member can be picked as successor, co-leader or not.
    candidates: others,
  };
}

async function showForsakeConfirmation(interaction, team, selectedUserId = null, { update = false } = {}) {
  const callerId = String(interaction?.user?.id ?? interaction?.member?.id ?? '');
  const { secondLeader, coLeaders, regularMembers, candidates } = forsakeContext(team, callerId);
  // The owner gets the full succession panel (incl. Disband); a
  // co-leader gets the same selector/confirm/step-down without Disband.
  const isOwner = isTeamOwner(team, callerId);
  const payload = {
    embed: buildForsakeTeamEmbed({ team, secondLeader, coLeaders, regularMembers, candidates, selectedUserId, isOwner }),
    components: buildForsakeTeamComponents({ teamId: team.teamId, secondLeader, coLeaders, regularMembers, candidates, selectedUserId, isOwner }),
  };
  if (update) await updateInteractionMessage(interaction, payload);
  else await replyPlain(interaction, payload);
}

export async function trySendRemovalOutcomeDm(interaction, userId, payload) {
  const client = interaction?.client;
  if (!client?.users || !userId) return false;
  let user = client.users.cache?.get?.(String(userId)) ?? null;
  if (!user && typeof client.users.fetch === 'function') {
    user = await client.users.fetch(String(userId)).catch(() => null);
  }
  if (!user || typeof user.send !== 'function') return false;
  try {
    await user.send(payload);
    return true;
  } catch {
    return false;
  }
}

export function createRosterHandlers(container) {
  const handleModal = createRosterModalHandler(container);

  async function handleComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    const guildId = getGuildId(interaction);
    const { teams: teamRepository, settings: settingsRepository, removals: removalRepository, roster: rosterRepository } = container.repositories;

    const computeMemberSearchResults = async (team) => {
      // Whole-team scoring (same algorithm as guild search): candidates
      // are fitted against a summary of every led-team member's profile,
      // not just the leaders'.
      const teamProfiles = Object.values(team.members || {}).map((m) => m.profile || {});
      const hasTeamProfile = teamProfiles.some((p) => hasProfile(p));
      if (!hasTeamProfile) return { results: [], hasTeamProfile: false };

      const doc = rosterRepository?.get ? await rosterRepository.get(guildId).catch(() => ({ members: {} })) : { members: {} };
      const allTeams = teamRepository?.find ? await teamRepository.find(guildId).catch(() => []) : [];
      const teamedIds = new Set((allTeams || []).flatMap((t) => Object.keys(t.members || {})));
      const scoring = createScoringEngine({ categoryMatcher: createCategoryMatcher(baseDomainKeywords), embedder: null });
      const teamSummary = scoring.summarizeTeam(teamProfiles);

      const scored = [];
      for (const entry of Object.values(doc?.members || {})) {
        const candidateId = String(entry.userId || '');
        if (!candidateId || teamedIds.has(candidateId)) continue;
        // Only marathon-registered members are invitable: a stored
        // Unregistered standing (fresh joiner / fled back) is not a
        // candidate, whatever profile was preserved for them. Legacy
        // records without a stored standing fall through to scoring.
        if (entry.roleTitle === 'Unregistered') continue;
        const fit = scoring.teamFit(scoring.prepareMemberProfile(entry.profile || {}), teamSummary);
        scored.push({
          userId: candidateId,
          username: entry.username || '',
          displayName: normalizedMemberName(entry, entry.username || candidateId),
          tzScore: fit.tzScore,
          catScore: fit.catScore,
        });
      }
      scored.sort((a, b) => (b.tzScore - a.tzScore) || (b.catScore - a.catScore) || a.displayName.localeCompare(b.displayName));
      return { results: filterGuildSearchResults(scored), hasTeamProfile: true };
    };

    const memberSearchPagePayload = async ({ team, session, page }) => {
      const { results, hasTeamProfile } = await computeMemberSearchResults(team);
      const pageCount = Math.max(1, Math.ceil(results.length / MEMBER_SEARCH_PAGE_SIZE));
      const clampedPage = Math.min(Math.max(0, Math.floor(page) || 0), pageCount - 1);
      const pageResults = results.slice(clampedPage * MEMBER_SEARCH_PAGE_SIZE, (clampedPage + 1) * MEMBER_SEARCH_PAGE_SIZE);
      session.page = clampedPage;
      session.pageIds = pageResults.map((r) => r.userId);
      session.updatedAt = Date.now();
      return {
        embed: buildMemberSearchEmbed({
          results: pageResults,
          page: clampedPage,
          pageCount,
          selectedCount: session.selected.size,
          hasTeamProfile,
        }),
        components: [
          ...(pageResults.length
            ? [{ type: 'row', components: [buildMemberSearchSelect({ results: pageResults, selected: session.selected })] }]
            : []),
          ...buildMemberSearchPaginationComponents({ page: clampedPage, pageCount }),
          ...(results.length
            ? [{ type: 'row', components: [buildSendInvitesButton({ selectedCount: session.selected.size })] }]
            : []),
        ],
      };
    };

    const ledTeamForSearch = async (userId, teamId = null) => {
      const team = teamId
        ? await teamRepository.findByTeamId(guildId, teamId).catch(() => null)
        : null;
      if (team) return isTeamLeader({ id: userId }, team) ? team : null;
      const teams = await teamRepository.find(guildId).catch(() => []);
      return (teams || []).find((t) => t.members && t.members[userId] && t.members[userId].roleTitle === 'Team Leader') ?? null;
    };

    if (customId === 'roster:panel:view_team') {
      await deferEphemeral(interaction);
      const userId = interactorId(interaction);
      const teams = await teamRepository.find(guildId);
      const team = (teams || []).find((t) => t.members && t.members[userId] && t.members[userId].roleTitle === 'Team Leader');
      if (!team) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const marathon = await settingsRepository.getMarathon(guildId);
      const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
      await replyPlain(interaction, {
        embed: buildFellowshipEmbed({ team: mappedTeam(team), marathonActive: Boolean(marathon.active) }),
        components: buildRosterTeamComponents({
          teamId: team.teamId,
          hasLeaderSpot: leaderCountOf(team) < teamLimits.maxLeadersPerTeam,
        }),
      });
      return;
    }

    if (customId === 'roster:panel:create_team') {
      const userId = interactorId(interaction);
      const teams = await teamRepository.find(guildId);
      const ledTeam = (teams || []).find((t) => t.members && t.members[userId] && t.members[userId].roleTitle === 'Team Leader');
      if (ledTeam) {
        await reply(interaction, `ℹ️ You already lead **Team ${ledTeam.teamNumber}** (\`#${ledTeam.channelName}\`). Use **View My Team** to manage it.`);
        return;
      }
      if (getMemberRoleTitle(interaction.member) !== 'Team Leader') {
        await reply(interaction, '❌ Only team leaders can create a team.');
        return;
      }
      await showModal(interaction, buildCreateTeamModal());
      return;
    }

    if (customId === 'roster:panel:invite_members') {
      const userId = interactorId(interaction);
      const ledTeam = await ledTeamForSearch(userId);
      if (!ledTeam) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      await showModal(interaction, buildInviteMembersModal());
      return;
    }

    if (customId === 'roster:panel:search_members') {
      const userId = interactorId(interaction);
      const ledTeam = await ledTeamForSearch(userId);
      if (!ledTeam) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      await deferEphemeral(interaction);
      const session = setMemberSearchSession(guildId, userId, {
        teamId: ledTeam.teamId,
        selected: new Set(),
        page: 0,
        pageIds: [],
        updatedAt: Date.now(),
      });
      await replyPlain(interaction, await memberSearchPagePayload({ team: ledTeam, session, page: 0 }));
      return;
    }

    if (customId === 'roster:search_members_select') {
      const userId = interactorId(interaction);
      const session = getMemberSearchSession(guildId, userId);
      if (!session) {
        await reply(interaction, '⌛ Your member search has expired — press **Search Members** again.');
        return;
      }
      const team = await ledTeamForSearch(userId, session.teamId);
      if (!team) {
        clearMemberSearchSession(guildId, userId);
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      // The submitted values are this page's complete selection: swap the
      // page's ids in the session set, keep selections from other pages.
      const submitted = new Set(getSelectValues(interaction).map(String));
      for (const id of session.pageIds || []) session.selected.delete(id);
      for (const id of submitted) session.selected.add(id);
      await updateInteractionMessage(interaction, await memberSearchPagePayload({ team, session, page: session.page || 0 }));
      return;
    }

    const searchMembersPageMatch = /^roster:search_members_page:(\d+)$/.exec(customId);
    if (searchMembersPageMatch) {
      const userId = interactorId(interaction);
      const session = getMemberSearchSession(guildId, userId);
      if (!session) {
        await reply(interaction, '⌛ Your member search has expired — press **Search Members** again.');
        return;
      }
      const team = await ledTeamForSearch(userId, session.teamId);
      if (!team) {
        clearMemberSearchSession(guildId, userId);
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      await updateInteractionMessage(interaction, await memberSearchPagePayload({ team, session, page: Number(searchMembersPageMatch[1]) }));
      return;
    }

    if (customId === 'roster:search_members_send') {
      const userId = interactorId(interaction);
      const session = getMemberSearchSession(guildId, userId);
      if (!session) {
        await reply(interaction, '⌛ Your member search has expired — press **Search Members** again.');
        return;
      }
      const team = await ledTeamForSearch(userId, session.teamId);
      if (!team) {
        clearMemberSearchSession(guildId, userId);
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const selectedIds = [...session.selected];
      clearMemberSearchSession(guildId, userId);
      await deferEphemeral(interaction);
      const { sent, passedOver } = await sendLeaderInvites({ container, interaction, guildId, team, userId, selectedIds });
      await replyPlain(interaction, {
        embed: boxedGuildMessage(`Invites sent to ${sent} member(s). ${passedOver} skipped (unregistered, already in a team, unreachable, or already invited).`),
        components: [],
      });
      return;
    }

    if (customId === 'roster:panel:forsake_team') {
      const userId = interactorId(interaction);
      const teams = await teamRepository.find(guildId);
      const team = (teams || []).find((t) => t.members && t.members[userId] && t.members[userId].roleTitle === 'Team Leader');
      if (!team) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      await showForsakeConfirmation(interaction, team);
      return;
    }

    const forsakeSelect = /^roster:forsake:select_member:(.+)$/.exec(customId);
    if (forsakeSelect) {
      const team = await teamRepository.findByTeamId(guildId, forsakeSelect[1]);
      if (!team || !isTeamLeader({ id: interactorId(interaction) }, team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const [selectedUserId] = getSelectValues(interaction);
      const { candidates } = forsakeContext(team, interactorId(interaction));
      if (!selectedUserId || !candidates.some((m) => m.userId === String(selectedUserId))) {
        await reply(interaction, '❌ Invalid member selected.');
        return;
      }
      await showForsakeConfirmation(interaction, team, String(selectedUserId), { update: true });
      return;
    }

    const forsakeMatch = /^roster:forsake:(confirm|disassemble|step_down):([^:]+)(?::(.+))?$/.exec(customId);
    if (forsakeMatch) {
      await deferEphemeral(interaction);
      const [, action, teamId, successorUserId] = forsakeMatch;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team || !isTeamLeader({ id: interactorId(interaction) }, team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      try {
        const provisioner = await getProvisionerForInteraction(container, interaction);
        if (action === 'step_down') {
          const stepped = await stepDownTeam({
            guildId,
            teamId: team.teamId,
            userId: interactorId(interaction),
            successorUserId: successorUserId ?? null,
            deps: { teamRepository, provisioner },
          });
          if (stepped.successor && stepped.callerWasOwner) {
            const successorName = stepped.successor.displayName || stepped.successor.username || stepped.successor.userId;
            await reply(interaction, `✅ You have stepped down. **${successorName}** now leads Team ${team.teamNumber}.`);
          } else if (stepped.successor && stepped.promoted) {
            const successorName = stepped.successor.displayName || stepped.successor.username || stepped.successor.userId;
            await reply(interaction, `✅ You have stepped down. **${successorName}** is now a leader of Team ${team.teamNumber}.`);
          } else {
            await reply(interaction, `✅ You have stepped down to **Team Member** in Team ${team.teamNumber}.`);
          }
          return;
        }
        const result = await forsakeTeam({
          guildId,
          teamId: team.teamId,
          userId: interactorId(interaction),
          successorUserId: action === 'confirm' ? successorUserId : null,
          disassemble: action === 'disassemble',
          deps: { teamRepository, provisioner, rosterRepository },
        });
        if (result.disassembled) {
          await reply(interaction, `✅ **Team ${team.teamNumber}** has been disassembled and deleted.`);
        } else if (result.successor && result.callerWasOwner) {
          const successorName = result.successor.displayName || result.successor.username || result.successor.userId;
          await reply(interaction, `✅ You have left **Team ${team.teamNumber}**. **${successorName}** is now the team leader.`);
        } else if (result.successor && result.promoted) {
          const successorName = result.successor.displayName || result.successor.username || result.successor.userId;
          await reply(interaction, `✅ You have left **Team ${team.teamNumber}**. **${successorName}** is now a leader of Team ${team.teamNumber}.`);
        } else {
          await reply(interaction, `✅ You have left **Team ${team.teamNumber}**.`);
        }
        if (result.disassembled) {
          await container.services?.refreshBotPresence?.().catch(() => null);
        }
        await refreshStoredTeamsPanel(container, interaction);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    const teamAction = /^roster:team:([^:]+):(remove_member|promote_member|rename_channel)$/.exec(customId);
    if (teamAction) {
      const [, teamId, action] = teamAction;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team || !isTeamLeader({ id: interactorId(interaction) }, team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      if (action === 'rename_channel') {
        await showModal(interaction, buildRenameChannelModal(team));
        return;
      }
      if (action === 'promote_member') {
        await deferEphemeral(interaction);
        const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
        if (leaderCountOf(team) >= teamLimits.maxLeadersPerTeam) {
          await replyPlain(interaction, { embed: buildLeaderCapEmbed({ maxLeadersPerTeam: teamLimits.maxLeadersPerTeam }) });
          return;
        }
        const regularMembers = regularMembersOf(team);
        if (!regularMembers.length) {
          await reply(interaction, '❌ There are no regular members in your team to promote.');
          return;
        }
        await replyPlain(interaction, {
          components: [{ type: 'row', components: [buildPromoteMemberSelect({ teamId: team.teamId, regularMembers })] }],
        });
        return;
      }
      await deferEphemeral(interaction);
      const regularMembers = regularMembersOf(team);
      if (!regularMembers.length) {
        await reply(interaction, '❌ There are no regular members in your team to remove.');
        return;
      }
      await replyPlain(interaction, {
        components: [{ type: 'row', components: [buildRemoveMemberSelect({ teamId: team.teamId, regularMembers })] }],
      });
      return;
    }

    const promoteSelectMatch = /^roster:promote:select_member:(.+)$/.exec(customId);
    if (promoteSelectMatch) {
      const teamId = promoteSelectMatch[1];
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team || !isTeamLeader({ id: interactorId(interaction) }, team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const [selectedUserId] = getSelectValues(interaction);
      const regularMembers = regularMembersOf(team);
      const selected = regularMembers.find((m) => String(m.userId) === String(selectedUserId));
      if (!selected) {
        await reply(interaction, '❌ Invalid member selected.');
        return;
      }
      const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
      if (leaderCountOf(team) >= teamLimits.maxLeadersPerTeam) {
        await replyPlain(interaction, { embed: buildLeaderCapEmbed({ maxLeadersPerTeam: teamLimits.maxLeadersPerTeam }) });
        return;
      }
      await updateInteractionMessage(interaction, {
        components: [
          { type: 'row', components: [buildPromoteMemberSelect({ teamId: team.teamId, regularMembers, selectedUserId })] },
          { type: 'row', components: [{ type: 'button', customId: `roster:promote:confirm:${team.teamId}:${selected.userId}`, label: 'Promote to Leader', style: 'primary', emoji: CUSTOM_EMOJIS.crown }] },
        ],
      });
      return;
    }

    const promoteConfirmMatch = /^roster:promote:confirm:([^:]+):(.+)$/.exec(customId);
    if (promoteConfirmMatch) {
      await deferEphemeral(interaction);
      const [, teamId, targetUserId] = promoteConfirmMatch;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team || !isTeamLeader({ id: interactorId(interaction) }, team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const selected = regularMembersOf(team).find((m) => String(m.userId) === String(targetUserId));
      if (!selected) {
        await reply(interaction, '❌ Invalid member selected.');
        return;
      }
      const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
      const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
      const rolePort = provisioner ? {
        async grant(id, roleName) { return provisioner.assignMemberRole({ userId: id, roleName }); },
        async revoke(id, roleNames) { await provisioner.stripMemberRoles({ userIds: [id], roleNames }); return true; },
      } : null;
      const result = await registerStanding({
        guildId,
        userId: selected.userId,
        standing: 'leader',
        username: selected.username || '',
        displayName: selected.displayName || '',
        deps: {
          rosterRepository: container?.repositories?.roster ?? null,
          teamRepository,
          rolePort,
          provisioner,
          maxLeadersPerTeam: teamLimits.maxLeadersPerTeam,
        },
      }).catch((err) => {
        container?.logger?.error?.(`Promotion failed for ${selected.userId}: ${err?.stack || err}`);
        return { error: 'failed', message: err?.message || String(err) };
      });
      if (result?.error === 'team-leader-cap') {
        await replyPlain(interaction, { embed: buildLeaderCapEmbed({ maxLeadersPerTeam: teamLimits.maxLeadersPerTeam }) });
        return;
      }
      if (result?.error) {
        await reply(interaction, `❌ Promotion failed: ${result.message || 'please try again later'}`);
        return;
      }
      await refreshStoredTeamsPanel(container, interaction).catch(() => false);
      const promotedName = normalizedMemberName(selected, String(selected.userId));
      await reply(interaction, `✅ **${promotedName}** promoted to **Team Leader**.`);
      return;
    }

    const selectMatch = /^roster:removal:select_member:(.+)$/.exec(customId);
    if (selectMatch) {
      const teamId = selectMatch[1];
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team || !isTeamLeader({ id: interactorId(interaction) }, team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      const [selectedUserId] = getSelectValues(interaction);
      const regularMembers = regularMembersOf(team);
      const selected = regularMembers.find((m) => String(m.userId) === String(selectedUserId));
      if (!selected) {
        await reply(interaction, '❌ Invalid member selected.');
        return;
      }
      await updateInteractionMessage(interaction, {
        components: [
          { type: 'row', components: [buildRemoveMemberSelect({ teamId: team.teamId, regularMembers, selectedUserId })] },
          { type: 'row', components: [{ type: 'button', customId: `roster:removal:confirm:${team.teamId}:${selected.userId}`, label: 'Request Removal', style: 'danger', emoji: CUSTOM_EMOJIS.mailing }] },
        ],
      });
      return;
    }

    const confirmMatch = /^roster:removal:confirm:([^:]+):(.+)$/.exec(customId);
    if (confirmMatch) {
      const [, teamId, userId] = confirmMatch;
      const team = await teamRepository.findByTeamId(guildId, teamId);
      if (!team || !isTeamLeader({ id: interactorId(interaction) }, team)) {
        await reply(interaction, '❌ You are not a leader of any team.');
        return;
      }
      await showModal(interaction, buildRemovalReasonModal(team.teamId, userId));
      return;
    }

    const resolveMatch = /^roster:removal:([^:]+):(approve|deny)$/.exec(customId);
    if (resolveMatch) {
      const [, requestId, action] = resolveMatch;
      if (!(await requireModerator(interaction, container))) return;
      // Acknowledge before the DB/Discord work: Discord drops interactions
      // that are not answered within 3s, which made old request panels look
      // dead. The request itself is durable (Mongo-validated by requestId),
      // so it can be resolved at any time once acknowledged.
      await deferEphemeral(interaction);
      const requestBefore = await removalRepository.findById(guildId, requestId).catch(() => null);
      const teamBefore = requestBefore ? await teamRepository.findById(guildId, requestBefore.teamId).catch(() => null) : null;
      const memberBefore = teamBefore?.members?.[requestBefore?.userId] || null;
      try {
        const result = await resolveRemoval({
          guildId,
          requestId,
          action,
          resolvedByUserId: interactorId(interaction),
          deps: { removalRepository, teamRepository, rosterRepository },
        });
        if (action === 'approve' && teamBefore) {
          const marathon = settingsRepository?.getMarathon ? await settingsRepository.getMarathon(guildId).catch(() => ({ active: false })) : { active: false };
          if (marathon.active) {
            const provisioner = await getProvisionerForInteraction(container, interaction);
            if (provisioner?.stripMemberRoles) {
              await provisioner.stripMemberRoles({
                userIds: [requestBefore.userId],
                // Remove the numbered Team N role; keep Team Member standing
                // (consistent with leaving a team / roster record).
                roleNames: [`Team ${teamBefore.teamNumber}`],
              }).catch(() => {});
            }
          }
        }
        try { await interaction.message?.delete?.(); } catch { /* best effort */ }
        const display = memberBefore?.displayName || requestBefore?.userId || 'member';
        const teamLabel = teamBefore ? `Team ${teamBefore.teamNumber}` : 'the team';
        const approved = result.request.status === 'approved';
        if (approved) {
          await reply(interaction, `✅ Successfully removed **${display}** from **${teamLabel}**.`);
          await refreshStoredTeamsPanel(container, interaction);
        } else {
          await reply(interaction, `❌ Denied removal request for **${display}** from **${teamLabel}**.`);
        }
        // Notify the requesting leader by DM; fall back to a ping in the
        // audience chamber (leaders + moderators) when the DM cannot be
        // delivered. If both fail, the notice is dropped silently.
        try {
          const outcomeEmbed = approved
            ? buildRemovalApprovedEmbed({ member: memberBefore ?? { userId: requestBefore.userId } })
            : buildRemovalDeniedEmbed({ member: memberBefore ?? { userId: requestBefore.userId } });
          const outcomePayload = toMessagePayload({ embed: outcomeEmbed });
          let delivered = false;
          if (requestBefore?.requestedByUserId) {
            delivered = await trySendRemovalOutcomeDm(interaction, String(requestBefore.requestedByUserId), outcomePayload);
          }
          if (!delivered) {
            const chamberId = await settingsRepository.getChannel(guildId, 'leadersChat').catch(() => null);
            if (chamberId && requestBefore?.requestedByUserId) {
              let chamber = interaction.guild?.channels?.cache?.get?.(String(chamberId)) ?? null;
              if (!chamber && typeof interaction.guild?.channels?.fetch === 'function') {
                chamber = await interaction.guild.channels.fetch(String(chamberId)).catch(() => null);
              }
              if (chamber && typeof chamber.send === 'function') {
                await chamber.send(toMessagePayload({
                  content: `<@${requestBefore.requestedByUserId}>`,
                  embed: outcomeEmbed,
                }));
              }
            }
          }
        } catch (err) {
          container.logger?.warn?.(`Removal-${approved ? 'approved' : 'denied'} notice failed for guild ${guildId}: ${err?.message || err}`);
        }
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  }

  return { handleComponent, handleModal };
}

export function createRosterComponentHandler(container) {
  return createRosterHandlers(container).handleComponent;
}
