// Marathon control panel builders (pure data). Removal-request style:
// labelled fields with markdown/plain code blocks, Discord wraps text
// naturally — no boxed banner.

import { createMarathonState, marathonEndsAt, marathonDaysRemaining, marathonCurrentWeek, formatMarathonDuration, nextMarathonStartAt } from '../domain/marathon-state.js';

export const MARATHON_PANEL_TITLE = 'Marathon Control';
export const MARATHON_PANEL_COLOR = 0x242429;

function isoDate(date) {
  return date ? new Date(date).toISOString().slice(0, 10) : null;
}

export function buildMarathonPanelEmbed({ marathon } = {}) {
  const state = createMarathonState(marathon || {});
  const daysLeft = marathonDaysRemaining(state);

  const statusValue = state.active ? 'Active' : 'Inactive';
  // Start date is moderator-controlled (scheduled when inactive, actual
  // when active); end date is read-only, derived from start + duration.
  // Legacy ended marathons with Auto-Start on derive their next start
  // (endedAt + break) for display until the checker persists it.
  const effectiveStartAt = state.active
    ? state.startedAt
    : (state.scheduledStartAt || state.startedAt || (state.autoStart ? nextMarathonStartAt(state.endedAt, state.breakDays) : null));
  const endsAt = effectiveStartAt ? marathonEndsAt({ ...state, startedAt: effectiveStartAt }) : null;

  const fields = [
    {
      name: '⟡ Marathon Name',
      value: '```markdown\n# ' + state.name + '\n```',
      inline: false,
    },
    {
      name: '⇢ Status',
      value: '```\n' + statusValue + '\n```',
      inline: true,
    },
    {
      name: '▸ Duration',
      value: '```\n' + formatMarathonDuration(state.durationDays) + '\n```',
      inline: true,
    },
    {
      name: '⇢ Automatic Start',
      value: '```\n' + (state.autoStart ? 'On' : 'Off') + '\n```',
      inline: true,
    },
    {
      name: '⇢ Start Date',
      value: '```\n' + (isoDate(effectiveStartAt) || '—') + '\n```',
      inline: true,
    },
    {
      name: '▸ End Date',
      value: '```\n' + (isoDate(endsAt) || '—') + '\n```',
      inline: true,
    },
    {
      name: '⇢ Automatic End',
      value: '```\n' + (state.autoEnd ? 'On' : 'Off') + '\n```',
      inline: true,
    },
    ...(state.active ? [
      {
        name: '⇢ Days Remaining',
        value: '```\n' + daysLeft + '\n```',
        inline: true,
      },
      {
        name: '▸ Current Week',
        value: '```\n' + marathonCurrentWeek(state) + '\n```',
        inline: true,
      },
      { name: '\u200b', value: '\u200b', inline: true },
    ] : []),
  ];

  return {
    title: MARATHON_PANEL_TITLE,
    description: state.active
      ? `**${state.name}** is underway. Configure the cycle below, or end it when done.`
      : 'No marathon is running. Configure the cycle below, then press Start Marathon.',
    color: MARATHON_PANEL_COLOR,
    fields,
  };
}

export function buildMarathonPanelComponents({ marathon } = {}) {
  const state = createMarathonState(marathon || {});
  // Row 1: lifecycle (start/end + the two automation toggles side by side).
  // Row 2: the three editors.
  return [
    { type: 'row', components: [
      {
        type: 'button', customId: 'marathon:panel:start', label: 'Start Marathon', style: 'success',
        ...(state.active ? { disabled: true } : {}),
      },
      {
        type: 'button', customId: 'marathon:panel:end', label: 'End Marathon', style: 'danger',
        ...(state.active ? {} : { disabled: true }),
      },
      {
        type: 'button', customId: 'marathon:panel:toggle_auto_start',
        label: state.autoStart ? 'Auto-Start: On' : 'Auto-Start: Off', style: 'secondary',
      },
      {
        type: 'button', customId: 'marathon:panel:toggle_auto_end',
        label: state.autoEnd ? 'Auto-End: On' : 'Auto-End: Off', style: 'secondary',
      },
    ] },
    { type: 'row', components: [
      { type: 'button', customId: 'marathon:panel:edit_name', label: 'Edit Name', style: 'secondary' },
      { type: 'button', customId: 'marathon:panel:edit_duration', label: 'Edit Duration', style: 'secondary' },
      { type: 'button', customId: 'marathon:panel:edit_start_date', label: 'Start Date', style: 'secondary' },
    ] },
  ];
}

// --- Components V2 panel -----------------------------------------------------
// Pure-data V2 container spec. Every value appears exactly once: editable
// values carry their own Edit button as the Section accessory, and the
// automation state lives only on its toggle button (On/Off) — no embed
// field duplicating the button label. Read-only values are plain text children
// in the same glyph + code-block style as the V1 fields. All customIds match
// the legacy handlers, so flows/modals are unchanged.

function codeSafe(value) {
  return String(value ?? '').replaceAll('`', '');
}

function fieldText(label, value) {
  return `${label}\n\`\`\`\n${codeSafe(value)}\n\`\`\``;
}

function codeBlock(value) {
  return `\`\`\`\n${codeSafe(value)}\n\`\`\``;
}

// Put the Edit button beside the single-line label so Discord's vertically
// centred Section accessory lines up with the label, then show the value in a
// full-width code block underneath.
function editableField(label, value, customId, editButton) {
  return [
    { type: 'section', texts: [label], accessory: editButton(customId) },
    { type: 'text', content: codeBlock(value) },
  ];
}

export function buildMarathonPanelV2({ marathon } = {}) {
  const state = createMarathonState(marathon || {});
  const daysLeft = marathonDaysRemaining(state);
  const effectiveStartAt = state.active
    ? state.startedAt
    : (state.scheduledStartAt || state.startedAt || (state.autoStart ? nextMarathonStartAt(state.endedAt, state.breakDays) : null));
  const endsAt = effectiveStartAt ? marathonEndsAt({ ...state, startedAt: effectiveStartAt }) : null;

  const editButton = (customId) => ({ type: 'button', customId, label: 'Edit', style: 'secondary' });
  const toggleButton = (customId, on) => ({
    type: 'button', customId, label: on ? 'On' : 'Off', style: on ? 'success' : 'secondary',
  });

  const children = [
    {
      type: 'section',
      texts: [`## ${MARATHON_PANEL_TITLE}`],
      accessory: editButton('marathon:panel:edit_name'),
    },
    { type: 'text', content: codeBlock(`⟡ ${state.name}`) },
    {
      type: 'text',
      content: state.active
        ? `**${codeSafe(state.name)}** is underway. Configure the settings below.`
        : 'No marathon is running. Configure the settings below.',
    },
    { type: 'separator' },
    { type: 'text', content: fieldText('⇢ Status', state.active ? 'Active' : 'Inactive') },
    {
      type: 'section',
      texts: ['⇢ Automatic Start'],
      accessory: toggleButton('marathon:panel:toggle_auto_start', state.autoStart),
    },
    {
      type: 'section',
      texts: ['⇢ Automatic End'],
      accessory: toggleButton('marathon:panel:toggle_auto_end', state.autoEnd),
    },
    { type: 'separator' },
    ...editableField('▸ Winner Role', state.winnerRoleName || '—', 'marathon:panel:edit_winner_role', editButton),
    ...editableField('▸ Duration', formatMarathonDuration(state.durationDays), 'marathon:panel:edit_duration', editButton),
    ...editableField('▸ Break Duration', formatMarathonDuration(state.breakDays), 'marathon:panel:edit_break_duration', editButton),
    ...editableField('⇢ Start Date', isoDate(effectiveStartAt) || '—', 'marathon:panel:edit_start_date', editButton),
    { type: 'text', content: fieldText('▸ End Date', isoDate(endsAt) || '—') },
  ];

  if (state.active) {
    children.push(
      { type: 'text', content: fieldText('⇢ Days Remaining', daysLeft) },
      { type: 'text', content: fieldText('▸ Current Week', marathonCurrentWeek(state)) },
    );
  }

  children.push(
    { type: 'separator' },
    {
      type: 'row',
      components: [
        {
          type: 'button', customId: 'marathon:panel:start', label: 'Start Marathon', style: 'success',
          ...(state.active ? { disabled: true } : {}),
        },
        {
          type: 'button', customId: 'marathon:panel:end', label: 'End Marathon', style: 'danger',
          ...(state.active ? {} : { disabled: true }),
        },
      ],
    },
  );

  return { type: 'container', accentColor: MARATHON_PANEL_COLOR, children };
}

export function buildMarathonEndConfirmEmbed({ marathon } = {}) {
  const state = createMarathonState(marathon || {});
  return {
    title: 'End Marathon?',
    description: `End **${state.name}** now?\n\nTeam channels and roles will be removed, and all members stepped down to Unregistered.`,
    color: MARATHON_PANEL_COLOR,
  };
}

export function buildMarathonEndConfirmComponents() {
  return [{
    type: 'row',
    components: [
      {
        type: 'button',
        customId: 'marathon:end_confirm',
        label: 'Confirm End',
        style: 'danger',
      },
      { type: 'button', customId: 'marathon:end_cancel', label: 'Cancel', style: 'secondary' },
    ],
  }];
}
