// Short purpose embeds posted by /setup to six channels, in the same
// boxed-banner style as the Rules embeds. Each entry names the layout
// channel key it belongs to and the settings key that stores that
// channel's ID (used as a fallback when no setup report is available).

function boxedDescription(title, lines) {
  return ['```', `✦ ${title} ✦`, '', ...lines, '```'].join('\n');
}

function channelEmbed(name, channelKey, setting, title, lines) {
  return {
    name,
    channelKey,
    setting,
    embed: { description: boxedDescription(title, lines), color: 2368553 },
  };
}

export const CHANNEL_INFO_EMBEDS = [
  channelEmbed('Announcements', 'announcements', 'news', 'OFFICIAL ANNOUNCEMENTS', [
    'Official updates from the moderators.',
    '',
    '☥ Official Updates',
    '  ❖ News, dates, and rule changes.',
    '  ❖ Mods post only. Reactions OK.',
  ]),
  channelEmbed('Heroes', 'heroes', 'heroes', 'HEROES', [
    'Recognition for member achievements.',
    '',
    '☥ Recognition',
    '  ❖ Wins, milestones, and progress.',
    '  ❖ Celebrate your teammates here.',
  ]),
  channelEmbed('Recruitment', 'recruitment', 'communication', 'RECRUITMENT', [
    'Profiles only — introductions here.',
    '',
    '☥ Post Your Profile',
    '  ❖ Share TimeZone, goals, and habits.',
    '  ❖ Helps match you with teams.',
    '',
    '☥ Save Your Profile',
    '  ❖ 📝 parse the whole message.',
    '    Replaces what was saved before.',
    '  ❖ ➕ add this message to profile.',
    '    Updates details, keeps the rest.',
    '  ❖ Missed a detail? Post it,',
    '    then react ➕.',
    '',
    '☥ Keep Chat Elsewhere',
    '  ❖ Use 🤝・discussion for conversations.',
  ]),
  channelEmbed('Discussion', 'parley', 'parley', 'DISCUSSION', [
    'Discuss team placement and availability.',
    '',
    '☥ Use This Channel For',
    '  ❖ Profiles, invites, and team fit.',
    '  ❖ Recruitment is for profiles only.',
  ]),
  channelEmbed('Removal Requests', 'removal-requests', 'memberRemovalRequests', 'REMOVAL REQUESTS', [
    'Removal requests are reviewed here.',
    '',
    '☥ Requests Only',
    '  ❖ Leaders submit a clear reason.',
    '  ❖ Mods review and decide here.',
  ]),
  channelEmbed('Leader Chat', 'audience-chamber', 'leadersChat', 'LEADER CHAT', [
    'Private channel for leaders/mods.',
    '',
    '☥ Leadership Coordination',
    '  ❖ Requests and invites handled here.',
    '  ❖ Members cannot access.',
  ]),
];
