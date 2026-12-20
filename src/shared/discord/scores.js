// Visual score formatting: backend matching scores stay in 0..1, but
// people read 0..100 far more easily — convert only when displaying.

export function scoreTo100(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.min(1, Math.max(0, n)) * 100);
}

// The category score is derived from the user's goals + habits, which is
// all users know about their profile — so it is labelled "Interests".
export function formatFitScore(tzScore, catScore) {
  return `TimeZone ${scoreTo100(tzScore)} · Interests ${scoreTo100(catScore)}`;
}

// Backend score strings look like "TZ: 0.89, Cat: 1.00".
export function formatFitScoreString(score) {
  const match = /TZ:\s*([\d.]+),\s*Cat:\s*([\d.]+)/.exec(String(score || ''));
  return match ? formatFitScore(Number(match[1]), Number(match[2])) : String(score || '');
}
