// Behaviour analyst: learns what works for this user from their own events, on this device.
// Computed on read from the event log, so there is no background job. No Chrome APIs here.
//
// Event: { type, categoryId?, slots?, ai?, rankingKey?, at }
//   made        a prompt was produced
//   inserted    the user inserted it into a page   (counts as a success)
//   copied      the user copied it                 (counts as a success)
//   didnt-work  the user pressed "Didn't work?"
//   chip        the user changed a chip (slots holds the new value)
//   open-ai     the user opened a recommended AI (ai, rankingKey)

export const EVENT_TYPES = ['made', 'inserted', 'copied', 'didnt-work', 'chip', 'open-ai'];
export const MAX_EVENTS = 1000;

const SLOT_WEIGHT = { made: 1, chip: 2, inserted: 2, copied: 2 };
const MIN_PREF_SCORE = 2; // A value needs at least this much weight to become a preference.
const MIN_USUAL = 2; // A category needs this many prompts to show as "Your usual".

export function emptyProfile() {
  return { counts: {}, slotPrefs: {}, aiPicks: {}, struggles: {}, usual: [], total: 0 };
}

function bump(map, key, by = 1) {
  map[key] = (map[key] ?? 0) + by;
}

function topEntry(map) {
  let best = null;
  for (const [key, score] of Object.entries(map)) {
    if (!best || score > best[1]) best = [key, score];
  }
  return best;
}

export function profile(events = []) {
  const result = emptyProfile();
  const slotScores = {}; // categoryId -> slotId -> value -> score

  for (const event of events) {
    const { type, categoryId } = event ?? {};
    if (type === 'made' && categoryId) {
      bump(result.counts, categoryId);
      result.total += 1;
    }
    if (type === 'didnt-work' && categoryId) bump(result.struggles, categoryId);
    if (type === 'open-ai' && event.rankingKey && event.ai) {
      result.aiPicks[event.rankingKey] ??= {};
      bump(result.aiPicks[event.rankingKey], event.ai);
    }
    const weight = SLOT_WEIGHT[type];
    if (weight && categoryId && event.slots) {
      for (const [slotId, value] of Object.entries(event.slots)) {
        if (typeof value !== 'string' || !value) continue;
        slotScores[categoryId] ??= {};
        slotScores[categoryId][slotId] ??= {};
        bump(slotScores[categoryId][slotId], value, weight);
      }
    }
  }

  for (const [categoryId, slots] of Object.entries(slotScores)) {
    for (const [slotId, values] of Object.entries(slots)) {
      const best = topEntry(values);
      if (best && best[1] >= MIN_PREF_SCORE) {
        result.slotPrefs[categoryId] ??= {};
        result.slotPrefs[categoryId][slotId] = best[0];
      }
    }
  }

  result.usual = Object.entries(result.counts)
    .filter(([, count]) => count >= MIN_USUAL)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([categoryId, count]) => ({ categoryId, count }));

  return result;
}

// The AI this user keeps opening for a ranking, if they have a clear habit.
export function favouriteAi(prof, rankingKey) {
  const best = topEntry(prof?.aiPicks?.[rankingKey] ?? {});
  return best && best[1] >= 2 ? best[0] : null;
}

// True when the user often presses "Didn't work?" for this category: give it a bigger budget.
export function struggles(prof, categoryId) {
  return (prof?.struggles?.[categoryId] ?? 0) >= 2;
}
