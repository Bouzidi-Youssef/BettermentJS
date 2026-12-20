// Command handlers wired to use cases. Each handler is a plain async function
// (interaction, args) -> void, suitable for the interaction router.

import { startMarathon, endMarathon, getMarathonStatus } from '../features/marathon/index.js';
import { runServerSetup, createDiscordSetupProvisioner, buildSetupResultEmbed, wipeServer, createDiscordWipeProvisioner } from '../features/setup/index.js';
import { syncTeams } from '../features/teams/application/sync-teams.js';
import { summonSetupPanels, announceSetupRules, announceSetupChannelEmbeds } from './panel-service.js';
import { readArchiveConfig } from '../shared/settings/archive-config.js';
import {
  reply, replyPlain, deferEphemeral, requireModerator, getGuildId,
  getString, getBoolean,
  getGuildPortForInteraction,
  getProvisionerForInteraction, refreshStoredTeamsPanel,
} from './interaction-helpers.js';

function parseKeepChannelIds(input) {
  const text = String(input || '').trim();
  if (!text) return [];
  const ids = new Set();
  for (const match of text.matchAll(/<#([A-Za-z0-9_-]+)>/g)) ids.add(String(match[1]));
  // Raw snowflakes / IDs and also allow comma/space-separated tokens.
  for (const token of text.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean)) {
    const m = token.match(/^<#([A-Za-z0-9_-]+)>$/) || token.match(/^(\d{15,25})$/) || token.match(/^([A-Za-z0-9_-]+)$/);
    if (m) ids.add(String(m[1]));
  }
  return [...ids];
}

function formatWipeResult(report) {
  const channelCount = report?.deleted?.channels ?? 0;
  const categoryCount = report?.deleted?.categories ?? 0;
  const lines = [`🧹 Deleted ${channelCount} channel(s) and ${categoryCount} categor${categoryCount === 1 ? 'y' : 'ies'}.`];
  const keptCount = Number(report?.keptCount) || 0;
  if (keptCount > 0) lines.push(`✅ Kept ${keptCount} selected channel(s)/categor(ies).`);
  const failed = report?.failed || [];
  if (failed.length) {
    lines.push(`⚠️ ${failed.length} could not be deleted:`);
    for (const failure of failed.slice(0, 10)) {
      lines.push(`• ${failure.name} (${failure.id}): ${failure.error}`);
    }
    if (failed.length > 10) lines.push(`…and ${failed.length - 10} more.`);
  }
  if (report?.deferredChannel) lines.push('This channel is being deleted last.');
  return lines.join('\n').slice(0, 1900);
}

export function createCommandHandlers(container) {
  const { repositories } = container;

  return {
    async setup(interaction) {
      if (!(await requireModerator(interaction, container))) return;
      await deferEphemeral(interaction);
      const guildId = getGuildId(interaction);
      const guild = interaction.guild;
      if (!guild) {
        await reply(interaction, '❌ This command can only be used in a server.');
        return;
      }
      try {
        const provisioner = interaction.setupProvisioner || createDiscordSetupProvisioner({
          guild,
          moderatorRoleNames: container.env?.runtime?.moderatorRoles || container.env?.discord?.moderatorRoleNames || [],
          botUserId: interaction.client?.user?.id || null,
        });
        const report = await runServerSetup({
          guildId,
          adapter: provisioner,
          settingsRepository: repositories.settings,
          logger: container.logger,
        });
        report.panels = await summonSetupPanels({
          guild,
          guildId,
          container,
          logger: container.logger,
        });
        const rulesChannel = (report.channels || []).find((entry) => entry.key === 'rules');
        report.rules = await announceSetupRules({
          guild,
          channelId: rulesChannel?.id ?? null,
          logger: container.logger,
        }).catch(() => []);
        report.channelEmbeds = await announceSetupChannelEmbeds({
          guild,
          guildId,
          container,
          channels: report.channels || [],
          logger: container.logger,
        }).catch(() => []);
        const userDisplayName = interaction.user?.displayName || interaction.member?.displayName || interaction.user?.username;
        await replyPlain(interaction, {
          embed: buildSetupResultEmbed({ report, guildName: guild.name, userDisplayName }),
        });
      } catch (err) {
        container.logger?.error?.(`Setup failed for guild ${guildId}: ${err?.stack || err}`);
        await reply(interaction, `❌ Setup failed: ${err?.message || String(err)}`);
      }
    },

    async wipe(interaction) {
      if (!(await requireModerator(interaction, container))) return;
      const confirmed = getBoolean(interaction, 'confirm');
      if (confirmed !== true) {
        await reply(interaction, '❌ Set `confirm` to `true` to confirm the wipe.');
        return;
      }
      await deferEphemeral(interaction);
      const guildId = getGuildId(interaction);
      const guild = interaction.guild;
      if (!guild) {
        await reply(interaction, '❌ This command can only be used in a server.');
        return;
      }

      const keepChannelIds = parseKeepChannelIds(getString(interaction, 'keep'));
      const currentChannel = interaction.channel || null;
      const inThread = Boolean(currentChannel && typeof currentChannel.isThread === 'function' && currentChannel.isThread());
      const rawDeferredChannelId = String(
        (inThread ? currentChannel.parentId : null) ?? interaction.channelId ?? currentChannel?.id ?? '',
      ) || null;
      // If the current channel is explicitly kept, don't delete it after the summary.
      const deferredChannelId = rawDeferredChannelId && !keepChannelIds.includes(rawDeferredChannelId)
        ? rawDeferredChannelId
        : null;

      let adapter = interaction.wipeProvisioner || null;
      let wipeCompleted = false;
      try {
        if (!adapter) adapter = createDiscordWipeProvisioner({ guild });
        const report = await wipeServer({
          guildId,
          adapter,
          deferredChannelId,
          keepChannelIds,
          logger: container.logger,
        });
        wipeCompleted = true;
        try {
          await reply(interaction, formatWipeResult(report));
        } catch (err) {
          container.logger?.warn?.(`Wipe summary could not be sent for guild ${guildId}: ${err?.message || err}`);
        }
      } catch (err) {
        container.logger?.error?.(`Wipe failed for guild ${guildId}: ${err?.stack || err}`);
        try {
          await reply(interaction, `❌ Wipe failed: ${err?.message || String(err)}`);
        } catch {
          // The channel may already be gone.
        }
      } finally {
        // Delete the channel that hosted the interaction last, after the
        // summary response has been delivered, unless it was kept.
        if (wipeCompleted && adapter && deferredChannelId) {
          try {
            await adapter.deleteChannel(deferredChannelId);
          } catch (err) {
            container.logger?.error?.(`Final channel deletion failed for guild ${guildId}: ${err?.stack || err}`);
          }
        }
      }
    },

    async sync(interaction) {
      if (!(await requireModerator(interaction, container))) return;
      await deferEphemeral(interaction);
      const guildId = getGuildId(interaction);
      try {
        const guildPort = getGuildPortForInteraction(container, interaction);
        const report = await syncTeams({ guildId, deps: { teamRepository: repositories.teams, guildPort, rosterRepository: repositories.roster } });
        container.logger?.info?.(`Sync for ${guildId}: updated=${report.updatedTeams} empty=${report.emptyTeams.join(',')} leaderless=${report.leaderlessTeams.join(',')} unassigned=${report.unassignedMembers.length}`);
        await reply(interaction, '✅ Database synchronization complete.');
      } catch (err) {
        container.logger?.error?.(`Sync command failed for guild ${guildId}: ${err?.stack || err}`);
        await reply(interaction, '❌ Sync failed. Check logs for details.');
      }
    },

    async marathon_status(interaction) {
      if (!(await requireModerator(interaction, container))) return;
      await deferEphemeral(interaction);
      const guildId = getGuildId(interaction);
      const setActive = getBoolean(interaction, 'set_active');
      try {
        if (setActive === true) {
          const deps = {
            settingsRepository: repositories.settings,
            teamRepository: repositories.teams,
            provisioner: await getProvisionerForInteraction(container, interaction),
            getTeams: async (gid) => repositories.teams.find(gid),
          };
          const report = await startMarathon({ guildId, deps });
          if (report.error) {
            await reply(interaction, `❌ ${report.error}`);
            return;
          }
          const skipped = report.skippedTeams?.length ? `\nSkipped: ${report.skippedTeams.join('; ')}` : '';
          await reply(interaction, `Marathon started. Roles: ${report.createdRoles.length}, Channels: ${report.createdChannels.length}.${skipped}`);
          await refreshStoredTeamsPanel(container, interaction);
          return;
        }
        if (setActive === false) {
          const archive = await readArchiveConfig({
            guildId,
            settingsRepository: repositories.settings,
            env: container?.env?.archive,
          });
          const deps = {
            settingsRepository: repositories.settings,
            teamRepository: repositories.teams,
            provisioner: await getProvisionerForInteraction(container, interaction),
            archive: { enabled: archive.enabled, keepMarathons: archive.keepMarathons },
            logger: container?.logger ?? null,
            getTeams: async (gid) => repositories.teams.find(gid),
          };
          const report = await endMarathon({ guildId, deps });
          if (report.error) {
            await reply(interaction, `❌ ${report.error}`);
            return;
          }
          const archived = report.archivedChannels?.length ?? 0;
          const pruned = report.removedChannels?.length ?? 0;
          const archiveFailures = report.archivePruneFailed?.length ? `\n⚠️ ${report.archivePruneFailed.length} archived channel(s) could not be removed.` : '';
          await reply(interaction, `Marathon ended. Roles removed: ${report.removedRoles.length}. Channels moved to archive: ${archived}. Old archived channels removed: ${pruned}.${archiveFailures}`);
          await refreshStoredTeamsPanel(container, interaction);
          return;
        }
        const status = await getMarathonStatus({ guildId, settingsRepository: repositories.settings });
        await reply(interaction, `Marathon status: ${status}`);
      } catch (err) {
        await reply(interaction, `❌ ${err?.message || String(err)}`);
      }
    },
  };
}
