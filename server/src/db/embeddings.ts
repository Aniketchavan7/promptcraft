export const EMBEDDING_DIM = 384;

function fnv1a(str: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Deterministic 384-dim signed feature-hashing embedding over word unigrams,
 * word bigrams, and character 3-grams, L2-normalized for cosine similarity.
 * Zero network latency and zero token cost; works identically in pgvector and LocalVectorStore.
 */
export function embedText(text: string): number[] {
  const vec = new Float64Array(EMBEDDING_DIM);
  const clean = (text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) {
    vec[0] = 1;
    return Array.from(vec);
  }

  const words = clean.split(' ');
  const features: Array<[string, number]> = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w) continue;
    features.push([`w:${w}`, 2.0]);
    if (i + 1 < words.length) {
      features.push([`b:${w}_${words[i + 1]}`, 2.5]);
    }
    const padded = `^${w}$`;
    for (let j = 0; j <= padded.length - 3; j++) {
      features.push([`c:${padded.slice(j, j + 3)}`, 0.7]);
    }
  }

  for (const [feat, weight] of features) {
    const idx = fnv1a(feat) % EMBEDDING_DIM;
    const sign = (fnv1a(feat, 0x9e3779b9) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  }

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq) || 1;

  const out = new Array<number>(EMBEDDING_DIM);
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    out[i] = Number((vec[i] / norm).toFixed(6));
  }
  return out;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

export function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.join(',')}]`;
}
