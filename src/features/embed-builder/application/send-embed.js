// Send an embed definition to a channel through the sender port.

import { NotFoundError } from '../../../shared/errors.js';

export async function sendEmbed({ guildId, name, channelId, deps }) {
  const { embedRepository, sender } = deps;
  const embed = await embedRepository.findByName(guildId, name);
  if (!embed) {
    throw new NotFoundError(`Embed '${name}' not found.`);
  }
  if (!channelId) {
    throw new NotFoundError('A channelId is required to send an embed.');
  }
  await sender.send({ guildId: String(guildId), embedName: name, embed: embed.config, buttons: embed.buttons || [], channelId: String(channelId) });
  return { sent: [{ embedName: name, channelId: String(channelId) }] };
}
