// discord.js reaction listener adapter for profile parsing.

import { isModerator as isModeratorMember } from '../../../shared/permissions/permission-service.js';
import { handleProfileParsing } from '../application/handle-reaction.js';
import { createParseQueue } from '../infrastructure/parse-queue.js';

export function createReactionListener({ container, client }) {
  const env = container?.env || {};
  const reactionEmoji = env.runtime?.reactionEmoji || '📝';
  const addReactionEmoji = env.runtime?.addReactionEmoji || '➕';
  // One shared queue per bot process: caps concurrent AI requests across
  // all guilds/users, so a reaction burst queues instead of storming the
  // provider's free-tier rate limits.
  const parseQueue = createParseQueue({
    concurrency: env.runtime?.parseConcurrency,
    maxQueue: env.runtime?.parseQueueMax,
  });

  function apiKeyForModel(providerName) {
    const ai = env.ai || {};
    if (providerName === 'poe') return ai.poeKey || null;
    if (providerName === 'openrouter') return ai.openRouterKey || null;
    return ai.poeKey || ai.openRouterKey || null;
  }

  function reactorIsModeratorCheck(member) {
    if (!member) return false;
    const service = container.services?.permissions;
    if (typeof service?.isModerator === 'function') {
      try { return Boolean(service.isModerator(member)); } catch { return false; }
    }
    return isModeratorMember(member, { moderatorRoleNames: env.runtime?.moderatorRoles || [] });
  }

  async function resolveReactorIsModerator(userObj, message, guildId) {
    if (reactorIsModeratorCheck(userObj)) return true;
    const guild = message.guild || client?.guilds?.cache?.get?.(guildId) || null;
    let member = null;
    if (guild?.members?.cache?.get) {
      member = guild.members.cache.get(String(userObj.id)) || null;
    }
    if (!member && typeof guild?.members?.fetch === 'function') {
      member = await guild.members.fetch(userObj.id).catch(() => null);
    }
    return reactorIsModeratorCheck(member);
  }

  async function handleReactionAdd(reaction, user) {
    try {
      if (!reaction || !user || user.bot) return;
      let message = reaction.message;
      if (!message) return;
      if (message.partial && typeof message.fetch === 'function') {
        message = await message.fetch();
      }
      const emoji = reaction.emoji?.name || String(reaction.emoji || '');
      // 📝 = overwrite the whole profile; ➕ = merge into it. Anything else is ignored.
      if (String(emoji) !== String(reactionEmoji) && String(emoji) !== String(addReactionEmoji)) return;
      const guildId = String(message.guildId || message.guild?.id || '');
      if (!guildId) return;

      // Removes one user's trigger reaction from the live reaction object
      // (falling back to the message's reactions cache, then whole-reaction
      // removal for shapes without a per-user API).
      const removeReaction = async (emojiToRemove, userIdToRemove) => {
        const candidates = [];
        const seen = new Set();
        const push = (r) => { if (r && !seen.has(r)) { seen.add(r); candidates.push(r); } };
        const cache = message.reactions?.cache;
        if (cache && typeof cache.values === 'function') {
          for (const r of cache.values()) {
            if (String(r?.emoji?.name || r?.emoji || '') === String(emojiToRemove)) push(r);
          }
        }
        push(reaction);
        for (const rxn of candidates) {
          if (typeof rxn?.users?.remove === 'function') {
            try { await rxn.users.remove(userIdToRemove); return true; } catch { /* try next */ }
          }
        }
        for (const rxn of candidates) {
          if (typeof rxn?.remove === 'function') {
            try { await rxn.remove(); return true; } catch { /* try next */ }
          }
        }
        return false;
      };

      // The author themself, or a moderator, may trigger parsing with 📝
      // (see handle-reaction); a stray 📝 from anyone else on someone
      // else's profile is stripped instantly there, before any AI request.
      const isAuthorReactor = Boolean(message.author?.id) && String(message.author.id) === String(user.id);
      const reactorIsModerator = isAuthorReactor ? false : await resolveReactorIsModerator(user, message, guildId);

      await handleProfileParsing({
        guildId,
        channelId: String(message.channelId || message.channel?.id || ''),
        emoji,
        message: {
          author: message.author,
          content: message.content,
          channel: message.channel,
          reactions: message.reactions,
          react: (e) => message.react(e),
          removeReaction,
        },
        authorMember: message.member || null,
        reactorId: String(user.id),
        reactorIsModerator,
        deps: {
          settingsRepository: container.repositories.settings,
          rosterRepository: container.repositories.roster,
          teamRepository: container.repositories.teams || null,
          reactionEmoji,
          addReactionEmoji,
          fetchImpl: globalThis.fetch,
          timeoutMs: env.ai?.timeoutMs,
          apiKeyForModel,
          parseQueue,
          logger: container.logger,
        },
      });
    } catch (err) {
      if (err?.code === 10008) return; // unknown message
      container.logger?.error?.(`Reaction profile parsing failed: ${err?.stack || err}`);
    }
  }

  return { handleReactionAdd, reactionEmoji, addReactionEmoji, parseQueue };
}
