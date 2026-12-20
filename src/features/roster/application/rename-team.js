// Rename a team channel: DB always; Discord when marathon is active.

import { NotFoundError, ValidationError } from '../../../shared/errors.js';
import { formatAndValidateChannelName } from '../../teams/domain/validation.js';

export async function renameTeamChannel({ guildId, teamNumber, newChannelName, deps }) {
  const { teamRepository, settingsRepository, provisioner } = deps;
  if (typeof newChannelName !== 'string' || newChannelName.trim() === '') {
    throw new ValidationError('Channel name cannot be empty.');
  }
  const team = await teamRepository.findByNumber(guildId, teamNumber);
  if (!team) {
    throw new NotFoundError(`Team 'Team ${teamNumber}' not found.`);
  }
  if (newChannelName === team.channelName) {
    throw new ValidationError('New channel name is the same as the current name.');
  }
  const formatted = formatAndValidateChannelName(newChannelName);
  const marathon = await settingsRepository.getMarathon(guildId);
  await teamRepository.setChannelName(guildId, team.teamId, formatted);
  let renameError = null;
  if (marathon.active && provisioner && typeof provisioner.renameChannel === 'function') {
    try {
      await provisioner.renameChannel({ channelId: team.channelId, channelName: team.channelName, newName: formatted });
    } catch (err) {
      renameError = err?.message || String(err);
    }
  }
  return { team: { ...team, channelName: formatted }, renameError };
}
