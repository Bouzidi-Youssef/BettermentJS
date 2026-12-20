// Voice-state gateway: joining configured lobbies moves the user into
// their own temp VC (➕・create-channel) or their team's shared VC
// (☕・team-voice). Empty personal temp VCs are deleted (record kept).

import { createDiscordTeamProvisioner } from '../../teams/infrastructure/discord-provisioner.js';
import { ensureTempVoiceChannelForUser, handleTempVoiceChannelEmpty } from '../application/temp-voice-service.js';
import { ensureTeamVoiceChannelForTeam, moveMemberToTeamVoice, handleTeamVoiceChannelEmpty } from '../application/team-voice-service.js';

function stateChannelId(state) {
  return state?.channelId ?? state?.channel?.id ?? null;
}

function stateMember(state) {
  return state?.member ?? null;
}

export function createTempVoiceStateHandler({ logger, tempVoiceRepository, teamVoiceRepository, teamsRepository, settingsRepository, createVoicePort } = {}) {
  const makePort = createVoicePort || ((guild) => (guild ? createDiscordTeamProvisioner({ guild }) : null));

  return async function handleVoiceStateUpdate(oldState, newState) {
    try {
      const member = stateMember(newState) || stateMember(oldState);
      if (!member || member.user?.bot || member.bot) return;
      if (!settingsRepository?.getChannel) return;

      const guildId = String(newState?.guildId ?? oldState?.guildId ?? newState?.guild?.id ?? oldState?.guild?.id ?? '');
      const userId = String(member.id ?? newState?.id ?? oldState?.id ?? '');
      if (!guildId || !userId) return;

      const guild = newState?.guild ?? oldState?.guild ?? null;
      const voicePort = makePort(guild);
      const deps = { tempVoiceRepository, teamVoiceRepository, teamsRepository, voicePort };

      const oldChannelId = stateChannelId(oldState);
      const newChannelId = stateChannelId(newState);
      if (String(oldChannelId ?? '') === String(newChannelId ?? '')) return;

      const [lobbyChannelId, teamLobbyChannelId] = await Promise.all([
        settingsRepository.getChannel(guildId, 'voiceCreate').catch(() => null),
        settingsRepository.getChannel(guildId, 'teamVoiceLobby').catch(() => null),
      ]);

      // Blocked users are turned away from a temp channel they were
      // blocked from (Discord overwrites normally prevent the join).
      if (newChannelId && tempVoiceRepository?.findByChannelId
        && (!lobbyChannelId || String(newChannelId) !== String(lobbyChannelId))
        && (!teamLobbyChannelId || String(newChannelId) !== String(teamLobbyChannelId))) {
        const joinedRecord = await tempVoiceRepository.findByChannelId(guildId, newChannelId).catch(() => null);
        if (joinedRecord
          && String(joinedRecord.ownerUserId) !== userId
          && (joinedRecord.blockedUserIds || []).map(String).includes(userId)
          && typeof voicePort?.disconnectVoiceMember === 'function') {
          await voicePort.disconnectVoiceMember({ userId }).catch(() => false);
          return;
        }
      }

      // Joining personal temp-voice lobby.
      if (lobbyChannelId && newChannelId && String(newChannelId) === String(lobbyChannelId)) {
        const lobbyChannel = newState?.channel ?? null;
        const parentId = lobbyChannel?.parentId ?? lobbyChannel?.parent?.id ?? null;
        const ensured = await ensureTempVoiceChannelForUser({
          guildId,
          userId,
          displayName: member.displayName || '',
          username: member.user?.username || '',
          parentId,
          deps,
        });
      }

      // Joining team-voice lobby.
      if (teamLobbyChannelId && newChannelId && String(newChannelId) === String(teamLobbyChannelId)) {
        const lobbyChannel = newState?.channel ?? null;
        const parentId = lobbyChannel?.parentId ?? lobbyChannel?.parent?.id ?? null;
        const team = teamsRepository?.findByMember
          ? await teamsRepository.findByMember(guildId, userId).catch(() => null)
          : null;
        if (!team) {
          logger?.info?.(`[team-voice] no team for user guildId=${guildId} userId=${userId}`);
          // Can't move them to a team VC; move them out of lobby if possible.
          if (typeof voicePort?.disconnectVoiceMember === 'function') {
            await voicePort.disconnectVoiceMember({ userId }).catch(() => false);
          }
          return;
        }
        const ensured = await ensureTeamVoiceChannelForTeam({ guildId, team, parentId, deps });
        if (ensured?.record?.channelId) {
          await moveMemberToTeamVoice({ userId, channelId: ensured.record.channelId, deps });
        } else if (typeof voicePort?.disconnectVoiceMember === 'function') {
          await voicePort.disconnectVoiceMember({ userId }).catch(() => false);
        }
      }

      // Leaving a managed voice channel: delete it once empty (temp or team voice).
      if (oldChannelId
        && (!lobbyChannelId || String(oldChannelId) !== String(lobbyChannelId))
        && (!teamLobbyChannelId || String(oldChannelId) !== String(teamLobbyChannelId))) {
        const emptied = await handleTempVoiceChannelEmpty({ guildId, channelId: oldChannelId, deps });
        if (!emptied?.deleted && !emptied?.record && teamVoiceRepository?.findByChannelId) {
          await handleTeamVoiceChannelEmpty({ guildId, channelId: oldChannelId, deps });
        }
      }
    } catch (error) {
      logger?.error?.(`Temp voice state handler crashed: ${error && error.stack ? error.stack : String(error)}`);
    }
  };
}
