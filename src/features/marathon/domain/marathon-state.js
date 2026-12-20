// Marathon state domain model + derived schedule helpers.

export const DEFAULT_MARATHON_NAME = 'Marathon';
export const DEFAULT_MARATHON_DURATION_DAYS = 21;
export const DEFAULT_MARATHON_BREAK_DAYS = 7;
export const MARATHON_BREAK_DAYS = DEFAULT_MARATHON_BREAK_DAYS; // compat alias

// The next marathon is scheduled exactly one break after the previous ended.
export function nextMarathonStartAt(endedAt, breakDays = DEFAULT_MARATHON_BREAK_DAYS) {
  if (!endedAt) return null;
  const ended = new Date(endedAt).getTime();
  const days = Number(breakDays);
  const safeDays = Number.isFinite(days) && days > 0 ? days : DEFAULT_MARATHON_BREAK_DAYS;
  return Number.isFinite(ended) ? new Date(ended + safeDays * 86_400_000) : null;
}

export function createMarathonState({
  active = false,
  startedAt = null,
  scheduledStartAt = null,
  endedAt = null,
  name = DEFAULT_MARATHON_NAME,
  durationDays = DEFAULT_MARATHON_DURATION_DAYS,
  breakDays = DEFAULT_MARATHON_BREAK_DAYS,
  autoStart = false,
  autoEnd = false,
  winnerRoleName = null,
} = {}) {
  const days = Number(durationDays);
  const breakDaysNum = Number(breakDays);
  return {
    active: Boolean(active),
    startedAt: startedAt ?? null,
    scheduledStartAt: scheduledStartAt ?? null,
    endedAt: endedAt ?? null,
    name: name || DEFAULT_MARATHON_NAME,
    durationDays: Number.isFinite(days) && days > 0 ? days : DEFAULT_MARATHON_DURATION_DAYS,
    breakDays: Number.isFinite(breakDaysNum) && breakDaysNum > 0 ? breakDaysNum : DEFAULT_MARATHON_BREAK_DAYS,
    autoStart: Boolean(autoStart),
    autoEnd: Boolean(autoEnd),
    winnerRoleName: winnerRoleName ? String(winnerRoleName) : null,
  };
}

export function isValidMarathonState(state) {
  return Boolean(state) && typeof state === 'object' && typeof state.active === 'boolean';
}

export function marathonEndsAt(state) {
  if (!state?.startedAt) return null;
  const start = new Date(state.startedAt).getTime();
  if (!Number.isFinite(start)) return null;
  const days = Number(state.durationDays ?? DEFAULT_MARATHON_DURATION_DAYS);
  return new Date(start + (Number.isFinite(days) && days > 0 ? days : DEFAULT_MARATHON_DURATION_DAYS) * 86_400_000);
}

export function marathonDaysRemaining(state, now = new Date()) {
  const ends = marathonEndsAt(state);
  if (!ends) return null;
  return Math.max(0, Math.ceil((ends.getTime() - now.getTime()) / 86_400_000));
}

const WEEKDAYS = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

function utcDate(year, month, day, hours = 0, minutes = 0) {
  const date = new Date(Date.UTC(year, month - 1, day, hours, minutes));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date;
}

// Parses a moderator-entered start date in non-conflicting formats only:
//   2026-12-20            (ISO, year first)
//   20/12/2026, 20-12-2026 (day-first; month-first is never assumed)
//   today | tomorrow | in 3 days | in 2 weeks | friday (next such weekday, today counts)
//   any of the above optionally suffixed with a UTC time "18:30" / "at 18:30" / "T18:30"
// Returns a Date (UTC) or null when the input matches no format / is not
// a real calendar date.
export function parseMarathonStartDate(input, now = new Date()) {
  if (typeof input !== 'string') return null;
  let text = input.trim().toLowerCase();
  if (!text) return null;

  let hours = 0;
  let minutes = 0;
  const timeMatch = /^(.*?)(?:\s+at\s+|\s+|t)(\d{1,2}):(\d{2})$/.exec(text);
  const hasClock = timeMatch && /^\S/.test(timeMatch[1]) && /[\d]/.test(timeMatch[1]);
  let datePart = text;
  if (hasClock) {
    hours = Number(timeMatch[2]);
    minutes = Number(timeMatch[3]);
    if (hours > 23 || minutes > 59) return null;
    datePart = timeMatch[1].trim();
  }
  const atTime = (d) => (d ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hours, minutes)) : null);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const DAY_MS = 86_400_000;

  if (datePart === 'today') return atTime(new Date(todayUtc));
  if (datePart === 'tomorrow') return atTime(new Date(todayUtc + DAY_MS));

  const inMatch = /^in\s+(\d+)\s+(days?|weeks?)$/.exec(datePart);
  if (inMatch) {
    const amount = Number(inMatch[1]);
    const days = inMatch[2].startsWith('week') ? amount * 7 : amount;
    return atTime(new Date(todayUtc + days * DAY_MS));
  }

  if (Object.prototype.hasOwnProperty.call(WEEKDAYS, datePart)) {
    const delta = (WEEKDAYS[datePart] - new Date(todayUtc).getUTCDay() + 7) % 7;
    return atTime(new Date(todayUtc + delta * DAY_MS));
  }

  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (match) return atTime(utcDate(Number(match[1]), Number(match[2]), Number(match[3]), hours, minutes));

  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(datePart)
    || /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(datePart);
  if (match) return atTime(utcDate(Number(match[3]), Number(match[2]), Number(match[1]), hours, minutes));

  return null;
}

// 1-based week of the marathon currently in progress, clamped to the
// configured duration (a future startedAt counts as week 1).
export function marathonCurrentWeek(state, now = new Date()) {
  if (!state?.startedAt) return null;
  const start = new Date(state.startedAt).getTime();
  if (!Number.isFinite(start)) return null;
  const durationWeeks = Math.max(1, Math.ceil((Number(state.durationDays) || DEFAULT_MARATHON_DURATION_DAYS) / 7));
  const elapsedWeeks = Math.floor((now.getTime() - start) / (7 * 86_400_000)) + 1;
  return Math.min(durationWeeks, Math.max(1, elapsedWeeks));
}

export function formatMarathonDuration(durationDays) {
  const days = Number(durationDays) || DEFAULT_MARATHON_DURATION_DAYS;
  if (days % 7 === 0) {
    const weeks = days / 7;
    return `${weeks} week${weeks === 1 ? '' : 's'} (${days} days)`;
  }
  return `${days} day${days === 1 ? '' : 's'}`;
}
