// discord.js adapter for the guildMemberRemove event. Normalizes the
// departing member, runs the roster application handler (team membership +
// roster cleanup), then refreshes the stored admin teams panel when team
// data changed. Best-effort throughout: a leave must never crash the bot.

import { handleMemberLeft } from '../application/member-left.js';
import { createDiscordTeamProvisioner } from '../../teams/infrastructure/discord-provisioner.js';
import { refreshStoredTeamsPanel } from '../../../app/interaction-helpers.js';
import { buildLeaderlessTeamEmbed, buildLeaderlessTeamChannelEmbed } from './panel.js';
import { toMessagePayload } from '../../../shared/discord/render.js';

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

// A team whose sole leader left needs the council's attention: notify the
// moderators in the audience chamber, and — only while the marathon is
// active (the team has a channel) — tell the team itself to elect a leader.
// One leaderless decree per departing leader per team: toggling
// leader↔member must not spam the council with repeats. A different
// departing leader notifies afresh. In-memory (resets on restart).
const leaderlessNotifiedFor = new Map();

// Ping the configured moderator roles (e.g. Moderator, Admin) by name so
// the council notice actually notifies them instead of sitting embed-only
// in the chamber.
function moderatorRoleMentions(container, guild) {
  const names = container?.env?.runtime?.moderatorRoles || [];
  if (!names.length) return '';
  const cache = guild?.roles?.cache;
  if (!cache) return '';
  const roles = typeof cache.values === 'function' ? [...cache.values()] : Object.values(cache);
  return roles
    .filter((r) => r && r.id && names.includes(r.name))
    .map((r) => `<@&${r.id}>`)
    .join(' ');
}

export async function notifyLeaderlessTeam({ container, logger, guild, guildId, leaderlessTeam }) {
  const settings = container?.repositories?.settings;
  if (!settings || !guild || !leaderlessTeam) return;

  const dedupeKey = `${guildId}:${leaderlessTeam.teamId}`;
  const departedId = leaderlessTeam.departedLeaderId ? String(leaderlessTeam.departedLeaderId) : null;
  if (departedId && leaderlessNotifiedFor.get(dedupeKey) === departedId) return;
  if (departedId) leaderlessNotifiedFor.set(dedupeKey, departedId);

  try {
    const chamberId = await settings.getChannel(guildId, 'leadersChat').catch(() => null);
    const chamber = chamberId ? await resolveChannelById(guild, chamberId) : null;
    if (chamber && typeof chamber.send === 'function') {
      const mentions = moderatorRoleMentions(container, guild);
      const payload = toMessagePayload({
        ...(mentions ? { content: mentions } : {}),
        embed: buildLeaderlessTeamEmbed({ team: leaderlessTeam }),
      });
      await chamber.send(payload);
    }
  } catch (err) {
    logger?.warn?.(`Leaderless-team audience notice failed for guild ${guildId}: ${err?.message || err}`);
  }

  try {
    const marathon = await settings.getMarathon(guildId).catch(() => ({ active: false }));
    if (marathon?.active && leaderlessTeam.channelId) {
      const teamChannel = await resolveChannelById(guild, leaderlessTeam.channelId);
      if (teamChannel && typeof teamChannel.send === 'function') {
        await teamChannel.send(toMessagePayload({ embed: buildLeaderlessTeamChannelEmbed() }));
      }
    }
  } catch (err) {
    logger?.warn?.(`Leaderless-team channel notice failed for guild ${guildId}: ${err?.message || err}`);
  }
}

export function createGuildMemberRemoveHandler({ logger, container, client, teamRepository = null, rosterRepository = null }) {
  return async function handleGuildMemberRemove(member) {
    try {
      const normalized = {
        userId: String(member?.id ?? member?.user?.id ?? ''),
        guildId: String(member?.guildId ?? member?.guild?.id ?? ''),
        username: member?.user?.username ?? member?.username ?? '',
        displayName: member?.displayName || member?.user?.globalName || member?.user?.username || '',
        bot: Boolean(member?.user?.bot ?? member?.bot),
      };
      const provisioner = member?.guild ? createDiscordTeamProvisioner({ guild: member.guild }) : null;
      const result = await handleMemberLeft({
        member: normalized,
        guildName: member?.guild?.name,
        logger,
        deps: { teamRepository, rosterRepository, provisioner },
      });
      if (result?.deletedTeam || result?.removedFromTeam != null) {
        await refreshStoredTeamsPanel(container, { client, guildId: normalized.guildId }).catch(() => false);
      }
      if (result?.leaderlessTeam) {
        await notifyLeaderlessTeam({
          container,
          logger,
          guild: member?.guild,
          guildId: normalized.guildId,
          leaderlessTeam: result.leaderlessTeam,
        }).catch(() => null);
      }
      return result;
    } catch (error) {
      logger?.warn?.(`Member-left handling failed: ${error?.message || error}`);
      return { userId: null, removedFromTeam: null, deletedTeam: false, rosterRemoved: false, rosterPreserved: false, wasLeader: false, leaderlessTeam: null };
    }
  };
}
