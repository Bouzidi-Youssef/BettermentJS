// Member-left handler: when a member leaves the guild, remove them from
// their team — but MOVE their profile into the roster pool instead of
// erasing it, so it survives the departure and is restored if they rejoin.
// A roster-only member's record is likewise kept as-is. If they were the
// team's only member, the team is deleted entirely (reusing the teams
// delete flow, renumbering included); if they were the last leader, the
// team stays but is flagged leaderless. Discord roles need no stripping —
// a departed user loses guild roles automatically. Pure application logic;
// Discord shapes are normalized by the adapter.

import { ROLE_NAMES } from '../../../config/constants.js';
import { deleteTeam } from '../../teams/application/delete-team.js';
import { preserveProfileToRoster } from '../../../shared/roster/preserve-profile.js';

export async function handleMemberLeft({ member, guildName, logger, deps }) {
  const { teamRepository, rosterRepository, provisioner } = deps || {};
  const result = {
    userId: member?.userId ? String(member.userId) : null,
    guildId: member?.guildId ? String(member.guildId) : null,
    removedFromTeam: null,
    deletedTeam: false,
    renumbered: [],
    wasLeader: false,
    leaderlessTeam: null,
    rosterRemoved: false,
    rosterPreserved: false,
  };
  if (!member?.userId || member.bot) return result;
  const guildId = String(member.guildId ?? '');
  const userId = String(member.userId);

  // Team membership first (the consequential data), then preserve the
  // profile in the roster pool. The roster record itself is never deleted
  // on departure.
  let departingEntry = null;
  if (teamRepository && typeof teamRepository.findByMember === 'function') {
    try {
      const team = await teamRepository.findByMember(guildId, userId).catch(() => null);
      if (team) {
        departingEntry = team.members?.[userId] ?? null;
        result.wasLeader = departingEntry?.roleTitle === ROLE_NAMES.teamLeader;
        const remaining = Object.values(team.members || {}).filter((m) => String(m.userId) !== userId);
        result.removedFromTeam = team.teamNumber;
        if (remaining.length === 0) {
          const deleted = await deleteTeam({ guildId, teamId: team.teamId, deps: { teamRepository, provisioner, rosterRepository } }).catch((err) => {
            logger?.warn?.(`Empty-team cleanup failed for Team ${team.teamNumber}: ${err?.message || err}`);
            return null;
          });
          result.deletedTeam = Boolean(deleted?.deleted);
          result.renumbered = deleted?.renumbered || [];
        } else {
          const updated = {};
          for (const remainingMember of remaining) updated[String(remainingMember.userId)] = remainingMember;
          await teamRepository.updateMembers(guildId, team.teamId, updated);
          if (result.wasLeader && !remaining.some((m) => m.roleTitle === ROLE_NAMES.teamLeader)) {
            logger?.warn?.(`Team ${team.teamNumber} (${team.channelName}) in guild ${guildId} has no leader after ${userId} left.`);
            result.leaderlessTeam = {
              teamId: team.teamId,
              teamNumber: team.teamNumber,
              channelName: team.channelName,
              channelId: team.channelId ?? null,
              memberCount: remaining.length,
              departedLeaderId: userId,
            };
          }
        }
      }
    } catch (err) {
      logger?.warn?.(`Member-left team cleanup failed: ${err?.message || err}`);
    }
  }

  if (departingEntry) {
    result.rosterPreserved = await preserveProfileToRoster({
      guildId, userId, entry: departingEntry, rosterRepository,
    });
  }

  logger?.info?.(
    `Member ${userId} left guild ${guildId}: team=${result.removedFromTeam ?? 'none'} deletedTeam=${result.deletedTeam} rosterPreserved=${result.rosterPreserved}.`,
  );
  return result;
}
