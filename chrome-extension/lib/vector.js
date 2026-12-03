// Vector helpers for on-device memory. No Chrome APIs, so tests can import it.
// hashEmbed is the always-available fallback: a deterministic, normalised bag of words and
// word pairs (feature hashing). It finds near-duplicate requests without any AI call.

export const HASH_SPACE = 'hash-256';
const DIMS = 256;

export function tokenize(text) {
  return (text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

// FNV-1a, 32 bit.
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function normalize(vec) {
  let sum = 0;
  for (const v of vec) sum += v * v;
  const len = Math.sqrt(sum);
  return len === 0 ? vec : vec.map((v) => v / len);
}

export function hashEmbed(text, dims = DIMS) {
  const vec = new Array(dims).fill(0);
  const words = tokenize(text);
  const features = [...words, ...words.slice(1).map((word, i) => `${words[i]} ${word}`)];
  for (const feature of features) {
    const h = hash(feature);
    // The sign bit spreads collisions so they cancel instead of piling up.
    vec[h % dims] += h & 0x80000000 ? -1 : 1;
  }
  return normalize(vec);
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

// items: [{ ...anything, vec }]. Returns the k best with score >= minSim, best first.
export function topK(query, items, k = 3, minSim = 0) {
  return items
    .map((item) => ({ item, score: cosine(query, item.vec) }))
    .filter((hit) => hit.score >= minSim)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
