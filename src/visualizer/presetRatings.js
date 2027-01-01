// Ratings of the presets, 0 to 3, kept in the database (setting preset_ratings, by name): the random pick takes a higher
// rated one more often and never one rated 0, and next and previous pass those by.
export const PRESET_RATINGS = 'preset_ratings';
export const RATINGS = [0, 1, 2, 3];
// How often each comes up against the others; one without a rating between 1 and 2
const WEIGHTS = { none: 2, 0: 0, 1: 1, 2: 3, 3: 5 };

export function readRatings(database) {
  const kept = database?.getSetting?.(PRESET_RATINGS, null) ?? {};
  return Object.fromEntries(Object.entries(kept).filter(([, rating]) => RATINGS.includes(rating)));
}

// rating: 0 to 3, or null to take it away
export function ratePreset(database, name, rating) {
  const { [name]: _, ...rest } = readRatings(database);
  const next = rating === null ? rest : { ...rest, [name]: rating };
  database.setSetting(PRESET_RATINGS, next);
  return next;
}

// 0 to 3 or none (null) as typed; undefined for anything else
export function ratingValue(value) {
  if (value === 'none') return null;
  return /^[0-3]$/.test(String(value)) ? Number(value) : undefined;
}

export const ratingWords = rating => (rating === null || rating === undefined ? 'not rated' : rating === 0 ? '0, never picked' : `${rating} of 3`);

// One of names at random by its rating, other than the current where there is another; null for none
export function pickRated(names, current, ratings = {}, random = Math.random) {
  const others = names.filter(name => name !== current).map(name => ({ name, weight: WEIGHTS[ratings[name] ?? 'none'] })).filter(item => item.weight);
  let at = random() * others.reduce((sum, item) => sum + item.weight, 0);
  return (others.find(item => (at -= item.weight) < 0) ?? others.at(-1))?.name ?? null;
}

// The one delta places on from the current, around the end, without those rated 0; null when there is no other
export function stepRated(names, current, delta, ratings = {}) {
  const at = names.indexOf(current);
  // From one that is not in the list, next is the first and previous the last
  const from = at === -1 && delta < 0 ? 0 : at;
  for (let step = 1; step <= names.length; step++) {
    const name = names[(((from + delta * step) % names.length) + names.length) % names.length];
    if (name !== current && ratings[name] !== 0) return name;
  }
  return null;
}
