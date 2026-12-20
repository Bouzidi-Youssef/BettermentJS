// Run the actions of a button with the given customId.
// Ports: embedRepository (config lookup), roleOps (member role add/remove),
// sender (send embeds), messagePort (edit a message).

function buttonCustomId(button) {
  if (typeof button.customId === 'string') return button.customId;
  if (typeof button.custom_id === 'string') return button.custom_id;
  return null;
}

export async function runButtonAction({ guildId, customId, interaction, messageId, deps }) {
  const { embedRepository } = deps;
  const found = await embedRepository.findButtonByCustomId(guildId, customId);
  if (!found) {
    return { error: 'This button is no longer valid.' };
  }
  const { embed, button } = found;
  const actions = button.actions || [];
  const userId = interaction && interaction.user && interaction.user.id
    ? interaction.user.id
    : (interaction && interaction.member && interaction.member.id ? interaction.member.id : null);
  const messageIdRef = messageId || (interaction && interaction.message && interaction.message.id) || null;
  const results = [];
  const errors = [];
  for (const action of actions) {
    try {
      const result = await executeAction({ action, guildId, embedRepository, userId, messageId: messageIdRef, deps: { ...deps, interaction } });
      if (result) results.push(result);
    } catch (error) {
      errors.push(`Failed to execute ${action.type}: ${error && error.message ? error.message : String(error)}`);
    }
  }
  return { results, errors };
}

async function executeAction({ action, guildId, embedRepository, userId, messageId, deps }) {
  if (action.type === 'roles') {
    const roleIds = [];
    for (const roleId of action.roleIds || []) {
      const role = await deps.guildRoleLookup ? deps.guildRoleLookup(guildId, roleId) : null;
      if (role) roleIds.push(roleId);
    }
    if (roleIds.length === 0) return null;
    if (userId == null) return null;
    if (action.operation === 'add') {
      if (deps.roleOps && typeof deps.roleOps.add === 'function') {
        await deps.roleOps.add(userId, roleIds);
      }
    } else {
      if (deps.roleOps && typeof deps.roleOps.remove === 'function') {
        await deps.roleOps.remove(userId, roleIds);
      }
    }
    return null;
  }
  if (action.type === 'sendEmbeds') {
    const sent = [];
    for (const embedName of action.embedNames || []) {
      const embed = await embedRepository.findByName(guildId, embedName);
      if (!embed) continue;
      if (deps.sender && typeof deps.sender.send === 'function') {
        await deps.sender.send({
          guildId,
          embedName,
          embed: embed.config,
          buttons: embed.buttons || [],
          channelId: null,
          ephemeral: action.ephemeral !== false,
          interaction: deps.interaction || null,
        });
      }
      sent.push(embedName);
    }
    if (sent.length === 0) return null;
    return `Sent ${sent.length} embed(s): ${sent.join(', ')}`;
  }
  if (action.type === 'editEmbed') {
    const embed = await embedRepository.findByName(guildId, action.embedName);
    if (!embed) {
      return `Failed to edit: Embed '${action.embedName}' not found.`;
    }
    if (messageId == null) {
      return 'No message to edit was provided.';
    }
    if (deps.messagePort && typeof deps.messagePort.edit === 'function') {
      await deps.messagePort.edit({ messageId, embed: embed.config, buttons: embed.buttons || [] });
    }
    return null;
  }
  return null;
}
