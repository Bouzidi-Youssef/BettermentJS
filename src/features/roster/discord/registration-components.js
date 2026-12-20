// Registration component handlers. Register opens the choose-your-path
// panel, unless the member is already in a team — then it confirms their
// team standing, restoring it first if they had quit the marathon to
// Unregistered (their team entry is unchanged by quitting). The choice
// buttons apply the standing (Discord roles + team/roster data) via the
// registerStanding use case and confirm with a boxed decree. Leave
// surrenders the marathon standing back to Unregistered only (the team
// entry itself is left unchanged).

import { buildChoosePathEmbed, buildChoosePathComponents, buildLeaderChosenEmbed, buildMemberChosenEmbed, buildAlreadyRegisteredEmbed, buildLeaveConfirmEmbed, buildLeaveConfirmComponents, buildFledEmbed } from './registration-panel.js';
import { registerStanding } from '../application/register-standing.js';
import { notifyLeaderlessTeam } from './member-removed.js';
import { buildLeaderMustForsakeEmbed, buildLeaderCapEmbed, buildNothingToFleeEmbed } from './panel.js';
import { isTeamOwner } from '../../teams/domain/ownership.js';
import { ROLE_NAMES } from '../../../config/constants.js';
import { roleNamesOf } from '../../../shared/discord/member-gateway.js';
import { toMessagePayloadForMessage } from '../../../shared/discord/render.js';
import {
  reply, replyPlain, deferEphemeral, getGuildId, getProvisionerForInteraction, refreshStoredTeamsPanel, updateInteractionMessage,
  resolveTeamLimitsForGuild,
} from '../../../app/interaction-helpers.js';

async function replaceEphemeralWithDecree(interaction, embed) {
  const payload = toMessagePayloadForMessage(interaction?.message, { embed });
  if (interaction.deferred && typeof interaction.editReply === 'function') {
    await interaction.editReply(payload).catch(() => null);
  } else if (typeof interaction.update === 'function') {
    await interaction.update(payload).catch(() => null);
  } else {
    await updateInteractionMessage(interaction, { embed }).catch(() => null);
  }
}

export function createRegistrationHandlers(container) {
  async function handleComponent(interaction, args) {
    const customId = String(args?.customId || interaction?.customId || interaction?.custom_id || '');

    if (customId === 'registration:panel:register') {
      await deferEphemeral(interaction);
      const guildId = getGuildId(interaction);
      const userId = String(interaction?.user?.id ?? interaction?.member?.id ?? '');
      const teamRepository = container?.repositories?.teams ?? null;
      const team = teamRepository?.findByMember
        ? await teamRepository.findByMember(guildId, userId).catch(() => null)
        : null;
      // Quitting the marathon (Leave below) deliberately leaves the team
      // entry unchanged, so an in-team member with an explicit
      // Unregistered standing has quit since joining: Register restores
      // the standing their team entry already says (Leader/Member)
      // directly, without the role-choice panel. Anyone else already in
      // a team simply gets the confirmation message.
      const currentRoleNames = roleNamesOf(interaction.member);
      const explicitlyUnregistered = currentRoleNames.includes(ROLE_NAMES.unregistered)
        && !currentRoleNames.includes(ROLE_NAMES.teamLeader)
        && !currentRoleNames.includes(ROLE_NAMES.teamMember);
      if (team && explicitlyUnregistered) {
        const standing = team.members?.[userId]?.roleTitle === ROLE_NAMES.teamLeader ? 'leader' : 'member';
        const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
        const rolePort = provisioner ? {
          async grant(id, roleName) { return provisioner.assignMemberRole({ userId: id, roleName }); },
          async revoke(id, roleNames) { await provisioner.stripMemberRoles({ userIds: [id], roleNames }); return true; },
        } : null;
        const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
        const result = await registerStanding({
          guildId,
          userId,
          standing,
          username: interaction?.user?.username ?? interaction?.member?.user?.username ?? '',
          displayName: interaction?.member?.displayName || interaction?.user?.globalName || interaction?.user?.username || '',
          deps: {
            rosterRepository: container?.repositories?.roster ?? null,
            teamRepository,
            rolePort,
            provisioner,
            maxLeadersPerTeam: teamLimits.maxLeadersPerTeam,
          },
        }).catch((err) => {
          container?.logger?.error?.(`Re-registration failed for ${userId}: ${err?.stack || err}`);
          return { error: 'failed', message: err?.message || String(err) };
        });
        if (result?.error === 'team-leader-cap') {
          await replyPlain(interaction, { embed: buildLeaderCapEmbed({ maxLeadersPerTeam: teamLimits.maxLeadersPerTeam }) });
          return;
        }
        if (result?.error === 'leader-must-forsake-redirect') {
          await replyPlain(interaction, { embed: buildLeaderMustForsakeEmbed({ teamNumber: result.inTeam }) });
          return;
        }
        if (result?.error) {
          await reply(interaction, `❌ Registration failed: ${result.message || 'please try again later'}`);
          return;
        }
        await replyPlain(interaction, {
          embed: buildAlreadyRegisteredEmbed({ team, asLeader: standing === 'leader' }),
        });
        return;
      }
      if (team) {
        await replyPlain(interaction, {
          embed: buildAlreadyRegisteredEmbed({
            team,
            asLeader: team.members?.[userId]?.roleTitle === ROLE_NAMES.teamLeader,
          }),
        });
        return;
      }
      await replyPlain(interaction, {
        embed: buildChoosePathEmbed(),
        components: buildChoosePathComponents(),
      });
      return;
    }

    if (customId === 'registration:panel:leave') {
      await deferEphemeral(interaction);
      const guildId = getGuildId(interaction);
      const userId = String(interaction?.user?.id ?? interaction?.member?.id ?? '');
      const teamRepository = container?.repositories?.teams ?? null;
      const team = teamRepository?.findByMember
        ? await teamRepository.findByMember(guildId, userId).catch(() => null)
        : null;
      const currentRoleNames = roleNamesOf(interaction.member);
      const hasStanding = currentRoleNames.includes(ROLE_NAMES.teamLeader) || currentRoleNames.includes(ROLE_NAMES.teamMember);
      if (!team && !hasStanding) {
        await replyPlain(interaction, { embed: buildNothingToFleeEmbed() });
        return;
      }
      // Already quit the marathon: the team entry deliberately remains
      // (unchanged) after Leave, so presence in a team alone is not
      // something left to flee here. Leaving the team itself is the
      // Team Directory Leave Team flow.
      if (currentRoleNames.includes(ROLE_NAMES.unregistered) && !hasStanding) {
        await replyPlain(interaction, { embed: buildNothingToFleeEmbed() });
        return;
      }
      // The team owner does not flee via this panel at all: redirect
      // straight to forsaking in the leader-hub (no confirm step), since
      // ownership must pass to a successor. Co-leaders confirm below
      // like any member — the owner keeps the team.
      if (team && isTeamOwner(team, userId)) {
        await replyPlain(interaction, { embed: buildLeaderMustForsakeEmbed({ teamNumber: team.teamNumber }) });
        return;
      }
      await replyPlain(interaction, {
        embed: buildLeaveConfirmEmbed(),
        components: buildLeaveConfirmComponents(),
      });
      return;
    }

    if (customId === 'registration:panel:leave_cancel') {
      await reply(interaction, 'Cancelled — you remain registered.');
      return;
    }

    if (customId === 'registration:panel:leave_confirm') {
      if (typeof interaction.deferUpdate === 'function') await interaction.deferUpdate().catch(() => {});
      const guildId = getGuildId(interaction);
      const userId = String(interaction?.user?.id ?? interaction?.member?.id ?? '');
      const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
      const rolePort = provisioner ? {
        async grant(id, roleName) { return provisioner.assignMemberRole({ userId: id, roleName }); },
        async revoke(id, roleNames) { await provisioner.stripMemberRoles({ userIds: [id], roleNames }); return true; },
      } : null;

      const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
      const result = await registerStanding({
        guildId,
        userId,
        standing: 'unregistered',
        username: interaction?.user?.username ?? interaction?.member?.user?.username ?? '',
        displayName: interaction?.member?.displayName || interaction?.user?.globalName || interaction?.user?.username || '',
        deps: {
          rosterRepository: container?.repositories?.roster ?? null,
          teamRepository: container?.repositories?.teams ?? null,
          rolePort,
          provisioner,
          currentRoleNames: roleNamesOf(interaction.member),
          maxLeadersPerTeam: teamLimits.maxLeadersPerTeam,
        },
      }).catch((err) => {
        container?.logger?.error?.(`Fleeing registration failed for ${userId}: ${err?.stack || err}`);
        return { error: 'failed', message: err?.message || String(err) };
      });

      if (result?.error === 'already-unregistered') {
        await replaceEphemeralWithDecree(interaction, buildNothingToFleeEmbed());
        return;
      }
      if (result?.error === 'leader-must-forsake-redirect') {
        await replaceEphemeralWithDecree(interaction, buildLeaderMustForsakeEmbed({ teamNumber: result.inTeam }));
        return;
      }
      if (result?.error) {
        await reply(interaction, `❌ Your unregistration could not be completed: ${result.message || 'please try again later'}`);
        return;
      }

      // Edit the confirmation message in place with the fled decree.
      // The replacement V2 container has no action rows, so the
      // confirm/cancel buttons are removed with the edit.
      await replaceEphemeralWithDecree(interaction, buildFledEmbed());

      if (result?.inTeam != null) {
        await refreshStoredTeamsPanel(container, interaction).catch(() => false);
      }
      if (result?.leaderlessTeam) {
        await notifyLeaderlessTeam({
          container,
          logger: container?.logger,
          guild: interaction?.guild,
          guildId,
          leaderlessTeam: result.leaderlessTeam,
        }).catch(() => null);
      }
      return;
    }

    if (customId === 'registration:panel:become_leader' || customId === 'registration:panel:become_member') {
      const standing = customId.endsWith('become_leader') ? 'leader' : 'member';
      await deferEphemeral(interaction);
      const guildId = getGuildId(interaction);
      const userId = String(interaction?.user?.id ?? interaction?.member?.id ?? '');
      const provisioner = await getProvisionerForInteraction(container, interaction).catch(() => null);
      const rolePort = provisioner ? {
        async grant(id, roleName) { return provisioner.assignMemberRole({ userId: id, roleName }); },
        async revoke(id, roleNames) { await provisioner.stripMemberRoles({ userIds: [id], roleNames }); return true; },
      } : null;
      const teamLimits = await resolveTeamLimitsForGuild(container, guildId);
      const maxLeadersPerTeam = teamLimits.maxLeadersPerTeam;

      const result = await registerStanding({
        guildId,
        userId,
        standing,
        username: interaction?.user?.username ?? interaction?.member?.user?.username ?? '',
        displayName: interaction?.member?.displayName || interaction?.user?.globalName || interaction?.user?.username || '',
        deps: {
          rosterRepository: container?.repositories?.roster ?? null,
          teamRepository: container?.repositories?.teams ?? null,
          rolePort,
          maxLeadersPerTeam,
        },
      }).catch((err) => {
        container?.logger?.error?.(`Registration failed for ${userId}: ${err?.stack || err}`);
        return { error: 'failed', message: err?.message || String(err) };
      });

      if (result?.error === 'team-leader-cap') {
        await replyPlain(interaction, { embed: buildLeaderCapEmbed({ maxLeadersPerTeam }) });
        return;
      }
      if (result?.error === 'leader-must-forsake-redirect') {
        await replyPlain(interaction, { embed: buildLeaderMustForsakeEmbed({ teamNumber: result.inTeam }) });
        return;
      }
      if (result?.error) {
        await reply(interaction, `❌ Registration failed: ${result.message || 'please try again later'}`);
        return;
      }

      await replyPlain(interaction, {
        embed: standing === 'leader' ? buildLeaderChosenEmbed() : buildMemberChosenEmbed(),
      });

      return;
    }

    await reply(interaction, 'This interaction is no longer available.');
  }

  return { handleComponent };
}
