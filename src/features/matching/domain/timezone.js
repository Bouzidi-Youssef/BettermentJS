// Timezone parsing and compatibility scoring (parity with Python TimezoneProcessor).

export const TIMEZONE_OFFSETS = {
  EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6,
  PST: -8, PDT: -7, AKST: -9, AKDT: -8, HST: -10, GMT: 0, UTC: 0,
  CET: 1, CEST: 2, EET: 2, EEST: 3, IST: 5.5, JST: 9, AEST: 10, AEDT: 11,
};

const OFFSET_PATTERN = /^(?:UTC|GMT)\s?([+-])(\d{1,2})(?::(\d{2}))?/;

export function parseToUtcOffset(value) {
  if (typeof value !== 'string') return null;
  const upper = value.toUpperCase().trim();
  if (Object.prototype.hasOwnProperty.call(TIMEZONE_OFFSETS, upper)) {
    return TIMEZONE_OFFSETS[upper];
  }
  const match = OFFSET_PATTERN.exec(upper);
  if (match) {
    const sign = match[1] === '-' ? -1 : 1;
    const hours = Number(match[2]);
    const minutes = match[3] ? Number(match[3]) : 0;
    const offset = hours + (minutes / 60);
    return sign * offset;
  }
  return null;
}

export function timezoneCompatibility(offset1, offset2) {
  if (offset1 === null || offset1 === undefined || offset2 === null || offset2 === undefined) return 0;
  const hourDiff = Math.abs(offset1 - offset2);
  return Math.max(0, 1 - hourDiff / 9);
}
