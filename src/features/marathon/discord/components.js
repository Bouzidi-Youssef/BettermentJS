// Marathon control panel handlers. All actions are moderator-gated;
// lifecycle changes refresh both the marathon panel and the teams panel
// (whose read-only status field mirrors marathon state).

import {
  reply, replyPlain, requireModerator, showModal, getGuildId, getSelectValues,
  getModalValue, getProvisionerForInteraction, refreshStoredTeamsPanel, deferEphemeral, dismissReply, updateInteractionMessage,
} from '../../../app/interaction-helpers.js';
import { readArchiveConfig } from '../../../shared/settings/archive-config.js';
import { ROLE_NAMES } from '../../../config/constants.js';
import { toMessagePayload } from '../../../shared/discord/render.js';
import { createDiscordTeamProvisioner } from '../../teams/infrastructure/discord-provisioner.js';
import { SERVER_LAYOUT } from '../../setup/domain/server-layout.js';
import { createDiscordSetupProvisioner } from '../../setup/infrastructure/discord-provisioner.js';
import { announceSetupChannelEmbeds } from '../../../app/panel-service.js';
import { startMarathon } from '../application/start-marathon.js';
import { endMarathon } from '../application/end-marathon.js';
import { checkMarathonAutoEnd } from '../application/auto-end.js';
import { checkMarathonAutoStart } from '../application/auto-start.js';
import { createMarathonState, marathonEndsAt, parseMarathonStartDate, nextMarathonStartAt } from '../domain/marathon-state.js';
import {
  buildMarathonPanelV2,
  buildMarathonEndConfirmEmbed, buildMarathonEndConfirmComponents,
  MARATHON_PANEL_COLOR,
} from './panel.js';
import { buildMarathonNameModal, buildMarathonDurationModal, buildMarathonStartDateModal, buildMarathonBreakDurationModal, buildMarathonWinnerRoleModal, MARATHON_DURATION_WEEKS, MARATHON_BREAK_WEEKS } from './modals.js';

function interactorId(interaction) {
  return String(interaction?.user?.id ?? interaction?.member?.id ?? '');
}

// Per-cycle halls reset at marathon end (deleted + recreated fresh so
// last cycle's profiles/negotiations/council traffic do not leak into
// the next cycle), unlike team channels which stay deleted until start.
const CYCLE_RESET_CHANNEL_KEYS = ['recruitment', 'parley', 'audience-chamber'];

async function buildCycleReset({ container, guild, guildId }) {
  const settings = container?.repositories?.settings;
  if (!guild || !settings) return null;
  const channels = [];
  for (const categorySpec of SERVER_LAYOUT) {
    for (const channelSpec of categorySpec.channels || []) {
      if (!CYCLE_RESET_CHANNEL_KEYS.includes(channelSpec.key)) continue;
      channels.push({
        ...channelSpec,
        categoryName: categorySpec.name,
        categoryPolicy: categorySpec.policy || [],
        channelId: channelSpec.setting && settings.getChannel
          ? await settings.getChannel(guildId, channelSpec.setting).catch(() => null)
          : null,
      });
    }
  }
  if (!channels.length) return null;
  return {
    provisioner: createDiscordSetupProvisioner({
      guild,
      moderatorRoleNames: container?.env?.runtime?.moderatorRoles || container?.env?.discord?.moderatorRoleNames || [],
      botUserId: guild.client?.user?.id || guild.members?.me?.id || null,
    }),
    channels,
  };
}

async function announceRecreatedCycleEmbeds({ container, guild, guildId, recreatedCycleChannels }) {
  if (!recreatedCycleChannels?.length) return;
  await announceSetupChannelEmbeds({
    guild,
    guildId,
    container,
    channels: recreatedCycleChannels,
    logger: container?.logger,
    channelKeys: CYCLE_RESET_CHANNEL_KEYS,
  }).catch(() => []);
}

async function marathonDeps(container, interaction) {
  const guildId = getGuildId(interaction);
  const archive = await readArchiveConfig({
    guildId,
    settingsRepository: container?.repositories?.settings,
    env: container?.env?.archive,
  });
  return {
    settingsRepository: container.repositories.settings,
    teamRepository: container.repositories.teams,
    provisioner: await getProvisionerForInteraction(container, interaction),
    archive: { enabled: archive.enabled, keepMarathons: archive.keepMarathons },
    logger: container?.logger ?? null,
    getTeams: async (gid) => container.repositories.teams.find(gid),
    cycleReset: await buildCycleReset({ container, guild: interaction?.guild ?? null, guildId }),
  };
}

async function resolveChannel(guild, channelId) {
  if (!guild || !channelId) return null;
  const id = String(channelId);
  const cached = guild.channels?.cache?.get?.(id);
  if (cached) return cached;
  if (typeof guild.channels?.fetch === 'function') {
    try { return await guild.channels.fetch(id); } catch { return null; }
  }
  return null;
}

async function currentMarathon(container, guildId) {
  const raw = await container.repositories.settings.getMarathon(guildId).catch(() => null);
  return createMarathonState(raw || {});
}

// Plain V2 payload: callers convert exactly once via toMessagePayload /
// updateInteractionMessage. Returning an already-built payload here caused
// double conversion — ActionRows nested inside an ActionRow, which Discord
// rejects (50035 UNION_TYPE_CHOICES).
function marathonPanelPayload(marathon) {
  return { container: buildMarathonPanelV2({ marathon }) };
}

export async function refreshMarathonPanel({ container, guild, guildId }) {
  try {
    const settings = container?.repositories?.settings;
    if (!settings || typeof settings.getPanel !== 'function') return false;
    const ref = await settings.getPanel(guildId, 'marathon');
    if (!ref) return false;
    const channel = await resolveChannel(guild, ref.channelId);
    if (!channel || typeof channel.messages?.fetch !== 'function') return false;
    const message = await channel.messages.fetch(String(ref.messageId));
    if (!message || typeof message.edit !== 'function') return false;
    const marathon = await currentMarathon(container, guildId);
    await message.edit(toMessagePayload(marathonPanelPayload(marathon)));
    return true;
  } catch {
    return false;
  }
}

async function refreshPanels(container, interaction, guildId) {
  await refreshMarathonPanel({ container, guild: interaction?.guild ?? null, guildId });
  await refreshStoredTeamsPanel(container, interaction).catch(() => false);
}

// Runs one auto-end check for a guild (startup + hourly tick +
// manual calls). On a due marathon: tears down without a winner award,
// refreshes the panel, and posts a notice in the control channel.
export async function runMarathonAutoEndCheck({ container, guild, guildId }) {
  const settings = container?.repositories?.settings;
  const teams = container?.repositories?.teams;
  if (!settings || !teams) return { ended: false };
  const provisioner = guild ? createDiscordTeamProvisioner({
    guild,
    moderatorRoleNames: container?.env?.runtime?.moderatorRoles || container?.env?.discord?.moderatorRoleNames || [],
    botUserId: guild.members?.me?.id || guild.client?.user?.id || null,
  }) : null;
  const archive = await readArchiveConfig({
    guildId,
    settingsRepository: settings,
    env: container?.env?.archive,
  });
  const result = await checkMarathonAutoEnd({
    guildId,
    deps: {
      settingsRepository: settings,
      teamRepository: teams,
      provisioner,
      archive: { enabled: archive.enabled, keepMarathons: archive.keepMarathons },
      logger: container?.logger ?? null,
      getTeams: async (gid) => teams.find(gid),
      cycleReset: await buildCycleReset({ container, guild, guildId }),
    },
  }).catch((err) => {
    container?.logger?.warn?.(`Marathon auto-end check failed for guild ${guildId}: ${err?.message || err}`);
    return { ended: false };
  });
  if (result.ended) {
    await refreshMarathonPanel({ container, guild, guildId });
    await announceRecreatedCycleEmbeds({
      container, guild, guildId,
      recreatedCycleChannels: result.report?.recreatedCycleChannels,
    });
    try {
      const channelId = await settings.getChannel(guildId, 'marathonControl').catch(() => null);
      const channel = await resolveChannel(guild, channelId);
      if (channel && typeof channel.send === 'function') {
        await channel.send(toMessagePayload({
          embed: {
            title: 'Marathon Ended',
            description: `**${result.marathon?.name || 'Marathon'}** has ended automatically (its configured duration elapsed). Configure the next cycle below and press Start Marathon when ready.`,
            color: MARATHON_PANEL_COLOR,
          },
        })).catch(() => null);
      }
    } catch { /* best effort notice */ }
  }
  return result;
}

// Runs one auto-start check for a guild. On a due scheduled start:
// provisions/activates the marathon (consuming the schedule) and
// refreshes the panel. No extra notice message is posted.
export async function runMarathonAutoStartCheck({ container, guild, guildId }) {
  const settings = container?.repositories?.settings;
  const teams = container?.repositories?.teams;
  if (!settings || !teams) return { started: false };
  const provisioner = guild ? createDiscordTeamProvisioner({
    guild,
    moderatorRoleNames: container?.env?.runtime?.moderatorRoles || container?.env?.discord?.moderatorRoleNames || [],
    botUserId: guild.members?.me?.id || guild.client?.user?.id || null,
  }) : null;
  const result = await checkMarathonAutoStart({
    guildId,
    deps: {
      settingsRepository: settings,
      teamRepository: teams,
      provisioner,
      getTeams: async (gid) => teams.find(gid),
    },
  }).catch((err) => {
    container?.logger?.warn?.(`Marathon auto-start check failed for guild ${guildId}: ${err?.message || err}`);
    return { started: false };
  });
  if (result.started) {
    await refreshMarathonPanel({ container, guild, guildId });
  }
  return result;
}

function modalSelectValues(interaction, customId) {
  const fields = interaction?.fields;
  try {
    const viaGetter = fields?.getStringSelectValues?.(customId);
    if (Array.isArray(viaGetter)) return viaGetter.map(String);
  } catch { /* fall through */ }
  try {
    const field = fields?.getField?.(customId);
    if (Array.isArray(field?.values)) return field.values.map(String);
  } catch { /* fall through */ }
  return getSelectValues(interaction);
}

export function createMarathonHandlers(container) {
  async function handleComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!(await requireModerator(interaction, container))) return;
    const guildId = getGuildId(interaction);
    const teamRepository = container.repositories.teams;

    if (customId === 'marathon:panel:start') {
      await deferEphemeral(interaction);
      const teams = await teamRepository.find(guildId).catch(() => []);
      if (!teams || teams.length === 0) {
        await reply(interaction, '❌ No registered teams found to start a marathon.');
        return;
      }
      const deps = await marathonDeps(container, interaction);
      const report = await startMarathon({ guildId, deps });
      if (report.error) return reply(interaction, `❌ ${report.error}`);
      const skipped = report.skippedTeams?.length ? `\nSkipped: ${report.skippedTeams.join('; ')}` : '';
      await reply(interaction, `Marathon started. Roles: ${report.createdRoles.length}, Channels: ${report.createdChannels.length}.${skipped}`);
      await refreshPanels(container, interaction, guildId);
      return;
    }

    if (customId === 'marathon:panel:end') {
      await deferEphemeral(interaction);
      const marathon = await currentMarathon(container, guildId);
      if (!marathon.active) {
        await reply(interaction, '❌ No active marathon to end.');
        return;
      }
      await replyPlain(interaction, {
        embed: buildMarathonEndConfirmEmbed({ marathon }),
        components: buildMarathonEndConfirmComponents(),
      });
      return;
    }

    // Confirm end (no winner award flow).
    if (customId === 'marathon:end_confirm' || /^marathon:end_confirm:/.test(customId)) {
      await deferEphemeral(interaction);
      const deps = await marathonDeps(container, interaction);
      const report = await endMarathon({ guildId, deps });
      if (report.error) return reply(interaction, `❌ ${report.error}`);
      const archived = report.archivedChannels?.length ?? 0;
      const pruned = report.removedChannels?.length ?? 0;
      const archiveFailures = report.archivePruneFailed?.length ? `\n⚠️ ${report.archivePruneFailed.length} archived channel(s) could not be removed.` : '';
      await reply(interaction, `Marathon ended. Roles removed: ${report.removedRoles.length}. Channels moved to archive: ${archived}. Old archived channels removed: ${pruned}.${archiveFailures}`);
      await refreshPanels(container, interaction, guildId);
      await announceRecreatedCycleEmbeds({
        container, guild: interaction?.guild ?? null, guildId,
        recreatedCycleChannels: report.recreatedCycleChannels,
      });
      return;
    }

    if (customId === 'marathon:end_cancel') {
      await updateInteractionMessage(interaction, {
        embed: { title: 'End Marathon', description: 'End cancelled — the marathon is unchanged.', color: MARATHON_PANEL_COLOR },
        components: [],
      }).catch(() => null);
      return;
    }

    if (customId === 'marathon:panel:edit_name') {
      const marathon = await currentMarathon(container, guildId);
      await showModal(interaction, buildMarathonNameModal(marathon.name));
      return;
    }

    if (customId === 'marathon:panel:edit_duration') {
      const marathon = await currentMarathon(container, guildId);
      await showModal(interaction, buildMarathonDurationModal(marathon.durationDays));
      return;
    }

    if (customId === 'marathon:panel:edit_start_date') {
      const marathon = await currentMarathon(container, guildId);
      const effectiveStart = marathon.active ? marathon.startedAt : (marathon.scheduledStartAt || marathon.startedAt);
      await showModal(interaction, buildMarathonStartDateModal(effectiveStart));
      return;
    }

    if (customId === 'marathon:panel:edit_break_duration') {
      const marathon = await currentMarathon(container, guildId);
      await showModal(interaction, buildMarathonBreakDurationModal(marathon.breakDays));
      return;
    }

    if (customId === 'marathon:panel:edit_winner_role') {
      const marathon = await currentMarathon(container, guildId);
      await showModal(interaction, buildMarathonWinnerRoleModal(marathon.winnerRoleName || ''));
      return;
    }

    if (customId === 'marathon:panel:toggle_auto_start') {
      const marathon = await currentMarathon(container, guildId);
      const patch = { autoStart: !marathon.autoStart };
      // Turning Auto-Start on after a marathon already ended backfills
      // the next scheduled start (endedAt + break) if none is set.
      if (patch.autoStart && !marathon.active && !marathon.scheduledStartAt && marathon.endedAt) {
        const derived = nextMarathonStartAt(marathon.endedAt, marathon.breakDays);
        if (derived) patch.scheduledStartAt = derived;
      }
      const updated = await container.repositories.settings.updateMarathon(guildId, patch);
      await updateInteractionMessage(interaction, marathonPanelPayload(createMarathonState(updated)));
      // Turning it on with a date already due starts right away instead
      // of waiting for the next minute tick.
      if (!marathon.autoStart) {
        await runMarathonAutoStartCheck({ container, guild: interaction?.guild ?? null, guildId });
      }
      return;
    }

    if (customId === 'marathon:panel:toggle_auto_end') {
      const marathon = await currentMarathon(container, guildId);
      const updated = await container.repositories.settings.updateMarathon(guildId, { autoEnd: !marathon.autoEnd });
      await updateInteractionMessage(interaction, marathonPanelPayload(createMarathonState(updated)));
      return;
    }
  }

  async function handleModal(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');
    if (!(await requireModerator(interaction, container))) return;
    const guildId = getGuildId(interaction);
    const settings = container.repositories.settings;

    if (customId === 'marathon:modal:name') {
      await deferEphemeral(interaction);
      const name = String(getModalValue(interaction, 'marathon_name') || '').trim();
      if (!name || name.length > 80) {
        await reply(interaction, '❌ Marathon name must be 1–80 characters.');
        return;
      }
      const patch = typeof settings.updateMarathon === 'function'
        ? await settings.updateMarathon(guildId, { name })
        : null;
      if (!patch && typeof settings.setMarathon === 'function') {
        const current = await currentMarathon(container, guildId);
        await settings.setMarathon(guildId, { ...current, name });
      }
      await refreshMarathonPanel({ container, guild: interaction?.guild ?? null, guildId });
      await dismissReply(interaction);
      return;
    }

    if (customId === 'marathon:modal:duration') {
      await deferEphemeral(interaction);
      const [rawWeeks] = modalSelectValues(interaction, 'duration_weeks');
      const weeks = Number(rawWeeks);
      if (!MARATHON_DURATION_WEEKS.includes(weeks)) {
        await reply(interaction, '❌ Please pick a duration from the list.');
        return;
      }
      const durationDays = weeks * 7;
      if (typeof settings.updateMarathon === 'function') {
        await settings.updateMarathon(guildId, { durationDays });
      } else if (typeof settings.setMarathon === 'function') {
        const current = await currentMarathon(container, guildId);
        await settings.setMarathon(guildId, { ...current, durationDays });
      }
      await refreshMarathonPanel({ container, guild: interaction?.guild ?? null, guildId });
      await dismissReply(interaction);
      return;
    }

    if (customId === 'marathon:modal:break_duration') {
      await deferEphemeral(interaction);
      const [rawWeeks] = modalSelectValues(interaction, 'break_weeks');
      const weeks = Number(rawWeeks);
      if (!MARATHON_BREAK_WEEKS.includes(weeks)) {
        await reply(interaction, '❌ Please pick a break duration from the list.');
        return;
      }
      const breakDays = weeks * 7;
      const current = await currentMarathon(container, guildId);
      const patch = { breakDays };
      // If a next start was derived from the previous end, keep it in sync.
      if (!current.active && current.endedAt && (current.autoStart || current.scheduledStartAt)) {
        const derived = nextMarathonStartAt(current.endedAt, breakDays);
        if (derived) patch.scheduledStartAt = derived.toISOString();
      }
      if (typeof settings.updateMarathon === 'function') {
        await settings.updateMarathon(guildId, patch);
      } else if (typeof settings.setMarathon === 'function') {
        await settings.setMarathon(guildId, { ...current, ...patch });
      }
      await refreshMarathonPanel({ container, guild: interaction?.guild ?? null, guildId });
      await dismissReply(interaction);
      return;
    }

    if (customId === 'marathon:modal:winner_role') {
      await deferEphemeral(interaction);
      const name = String(getModalValue(interaction, 'winner_role_name') || '').trim();
      const winnerRoleName = name ? name.slice(0, 100) : null;
      if (typeof settings.updateMarathon === 'function') {
        await settings.updateMarathon(guildId, { winnerRoleName });
      } else if (typeof settings.setMarathon === 'function') {
        const current = await currentMarathon(container, guildId);
        await settings.setMarathon(guildId, { ...current, winnerRoleName });
      }
      await refreshMarathonPanel({ container, guild: interaction?.guild ?? null, guildId });
      await dismissReply(interaction);
      return;
    }

    if (customId === 'marathon:modal:start_date') {
      await deferEphemeral(interaction);
      const parsed = parseMarathonStartDate(getModalValue(interaction, 'start_date'), new Date());
      if (!parsed) {
        await reply(interaction, '❌ Could not read that date. Use e.g. 2026-12-20, 20/12/2026, tomorrow, in 3 days, or Friday — optionally with a time like 18:30.');
        return;
      }
      const marathon = await currentMarathon(container, guildId);
      const patch = marathon.active ? { startedAt: parsed } : { scheduledStartAt: parsed };
      if (typeof settings.updateMarathon === 'function') {
        await settings.updateMarathon(guildId, patch);
      } else if (typeof settings.setMarathon === 'function') {
        await settings.setMarathon(guildId, { ...marathon, ...patch });
      }
      await refreshMarathonPanel({ container, guild: interaction?.guild ?? null, guildId });
      await dismissReply(interaction);
      // With Auto-Start on, a date that is already due starts right away.
      if (!marathon.active && marathon.autoStart) {
        await runMarathonAutoStartCheck({ container, guild: interaction?.guild ?? null, guildId });
      }
      return;
    }

  }

  return { handleComponent, handleModal };
}

export { marathonEndsAt };
