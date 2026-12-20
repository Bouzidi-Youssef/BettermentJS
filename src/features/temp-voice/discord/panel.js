// Temp voice interface panel builders (pure data). The stored panel in
// the interface channel carries one button set; handlers resolve the
// clicker's channel from the DB/voice state server-side.

export const TEMP_VOICE_COLOR = 0x242429;

const TV_EMOJIS = {
  name: { id: '1583810431850512444', name: 'textinput' },
  limit: { id: '1583811061717401650', name: 'limit' },
  privacy: { id: '1583810415534805085', name: 'lock' },
  trust: { id: '1583810351781117972', name: 'userplus' },
  untrust: { id: '1583810114433847497', name: 'userplusoff' },
  block: { id: '1583810379941683323', name: 'userban' },
  unblock: { id: '1583810148441395310', name: 'userbanoff' },
  invite: { id: '1583810295946543114', name: 'phoneplus' },
  kick: { id: '1583810313969606706', name: 'phoneban' },
  claim: { id: '1583810555733479624', name: 'crownclaim' },
  transfer: { id: '1583810329748709376', name: 'crownoff' },
  teamVoice: { id: '1583965346262417568', name: 'voicechannel' },
};

export function buildTempVoiceControlsEmbed() {
  return {
    description: [
      '```',
      '✦ VOICE INTERFACE ✦',
      '',
      'Join ➕・create-channel to get',
      'your own temporary voice channel,',
      'then manage it with the buttons',
      'below.',
      '```',
    ].join('\n'),
    color: TEMP_VOICE_COLOR,
  };
}

function controlButton(customId, label, emoji) {
  return { type: 'button', customId, label, style: 'secondary', emoji };
}

export function buildTempVoiceControlsComponents() {
  return [
    { type: 'row', components: [
      controlButton('voice:controls:name', 'Name', TV_EMOJIS.name),
      controlButton('voice:controls:limit', 'Limit', TV_EMOJIS.limit),
      controlButton('voice:controls:privacy', 'Privacy', TV_EMOJIS.privacy),
    ] },
    { type: 'row', components: [
      controlButton('voice:controls:trust', 'Trust', TV_EMOJIS.trust),
      controlButton('voice:controls:untrust', 'Untrust', TV_EMOJIS.untrust),
      controlButton('voice:controls:invite', 'Invite', TV_EMOJIS.invite),
    ] },
    { type: 'row', components: [
      controlButton('voice:controls:kick', 'Kick', TV_EMOJIS.kick),
      controlButton('voice:controls:block', 'Block', TV_EMOJIS.block),
      controlButton('voice:controls:unblock', 'Unblock', TV_EMOJIS.unblock),
    ] },
    { type: 'row', components: [
      controlButton('voice:controls:claim', 'Claim', TV_EMOJIS.claim),
      controlButton('voice:controls:transfer', 'Transfer', TV_EMOJIS.transfer),
      controlButton('voice:controls:team', 'Team Voice', TV_EMOJIS.teamVoice),
    ] },
  ];
}

const PRIVACY_EMOJIS = {
  lock: { id: '1583810415534805085', name: 'lock' },
  unlock: { id: '1583913458406006897', name: 'unlock' },
  open_chat: { id: '1583913490052030495', name: 'openchat' },
  close_chat: { id: '1583913475808297023', name: 'closechat' },
  visible: { id: '1583913423068987413', name: 'visible' },
  invisible: { id: '1583913438277541968', name: 'invisible' },
};

export const TEMP_VOICE_PRIVACY_OPTIONS = [
  { value: 'lock', label: 'Lock', description: 'Only trusted users will be able to join your voice channel', emoji: PRIVACY_EMOJIS.lock },
  { value: 'unlock', label: 'Unlock', description: 'Everyone will be able to join your voice channel', emoji: PRIVACY_EMOJIS.unlock },
  { value: 'invisible', label: 'Invisible', description: 'Only trusted users will be able to view your voice channel', emoji: PRIVACY_EMOJIS.invisible },
  { value: 'visible', label: 'Visible', description: 'Everyone will be able to view your voice channel', emoji: PRIVACY_EMOJIS.visible },
  { value: 'close_chat', label: 'Close Chat', description: 'Only trusted users will be able to text in your chat', emoji: PRIVACY_EMOJIS.close_chat },
  { value: 'open_chat', label: 'Open Chat', description: 'Everyone will be able to text in your chat', emoji: PRIVACY_EMOJIS.open_chat },
];

export function buildTempVoicePrivacyComponents(record) {
  return [{
    type: 'row',
    components: [{
      type: 'select',
      customId: `voice:privacy:select:${record.channelId}`,
      placeholder: 'Select a Privacy option',
      minValues: 1,
      maxValues: 1,
      options: TEMP_VOICE_PRIVACY_OPTIONS.map((o) => ({ label: o.label, value: o.value, description: o.description, emoji: o.emoji })),
    }],
  }];
}

export function buildTempVoiceFeedbackContainer({ title = 'Updated!', body = '' } = {}) {
  return {
    type: 'container',
    accentColor: TEMP_VOICE_COLOR,
    children: [
      { type: 'text', content: `## ${title}` },
      { type: 'separator' },
      { type: 'text', content: String(body) },
    ],
  };
}

export function buildTempVoicePrivacyUpdatedContainer(channelName, optionValue) {
  const name = String(channelName || 'This channel').trim() || 'This channel';
  const lines = {
    lock: `${name} is now **locked**.`,
    unlock: `${name} is now **unlocked**.`,
    invisible: `${name} is now **invisible**.`,
    visible: `${name} is now **visible**.`,
    close_chat: `${name} chat is now **closed**.`,
    open_chat: `${name} chat is now **open**.`,
  };
  return buildTempVoiceFeedbackContainer({
    title: 'Updated!',
    body: lines[optionValue] || `${name} privacy was updated.`,
  });
}

export function buildTempVoiceUserSelect({ customId, placeholder, options = [] }) {
  return {
    type: 'select',
    customId,
    placeholder,
    minValues: 1,
    maxValues: 1,
    options: options.slice(0, 25).map((o) => ({
      label: String(o.label || o.userId).slice(0, 100),
      ...(o.description ? { description: String(o.description).slice(0, 100) } : {}),
      value: String(o.userId),
    })),
  };
}

export function buildTeamVoiceActionsContainer(team, record) {
  const teamName = String(team?.channelName || `team-${team?.teamNumber ?? ''}`);
  const locked = Boolean(record?.locked);
  const chatOpen = record?.chatOpen !== false;
  const limit = Number(record?.userLimit ?? 0);
  return {
    type: 'container',
    accentColor: TEMP_VOICE_COLOR,
    children: [
      { type: 'text', content: `## Team Voice\nManage the shared voice channel for **${teamName}**.` },
      { type: 'separator' },
      { type: 'text', content: `Limit: **${limit > 0 ? limit : 'Unlimited'}** · Lock: **${locked ? 'Locked' : 'Unlocked'}** · Chat: **${chatOpen ? 'Open' : 'Closed'}**` },
      {
        type: 'row',
        components: [
          { type: 'button', customId: `voice:team:limit:${team.teamId}`, label: 'Limit', style: 'secondary', emoji: TV_EMOJIS.limit },
          { type: 'button', customId: `voice:team:lock:${team.teamId}`, label: locked ? 'Unlock' : 'Lock', style: 'secondary', emoji: TV_EMOJIS.privacy },
          { type: 'button', customId: `voice:team:chat:${team.teamId}`, label: chatOpen ? 'Close Chat' : 'Open Chat', style: 'secondary', emoji: TV_EMOJIS.name },
        ],
      },
      {
        type: 'row',
        components: [
          { type: 'button', customId: `voice:team:sync:${team.teamId}`, label: 'Sync Name', style: 'secondary', emoji: TV_EMOJIS.name },
          { type: 'button', customId: `voice:team:refresh:${team.teamId}`, label: 'Refresh Access', style: 'secondary', emoji: TV_EMOJIS.trust },
          { type: 'button', customId: `voice:team:invite:${team.teamId}`, label: 'Invite', style: 'secondary', emoji: TV_EMOJIS.invite },
        ],
      },
    ],
  };
}
