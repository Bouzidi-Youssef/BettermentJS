// Local Transformers.js embeddings (all-MiniLM-L6-v2) behind an adapter port.

let embedderPromise = null;

function toArray(tensor) {
  if (!tensor) return [];
  if (Array.isArray(tensor)) return tensor;
  if (typeof tensor.tolist === 'function') return tensor.tolist();
  if (tensor.data && Array.isArray(tensor.data)) return tensor.data;
  return [];
}

async function cosineMatrix(embA, embB) {
  // embA: number[][] (n x d), embB: number[][] (m x d)
  const matrix = [];
  for (let i = 0; i < embA.length; i += 1) {
    const row = [];
    for (let j = 0; j < embB.length; j += 1) {
      let dot = 0;
      let normA = 0;
      let normB = 0;
      for (let k = 0; k < embA[i].length; k += 1) {
        dot += embA[i][k] * embB[j][k];
        normA += embA[i][k] * embA[i][k];
        normB += embB[j][k] * embB[j][k];
      }
      const cos = normA > 0 && normB > 0 ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
      row.push(Math.max(-1, Math.min(1, cos)));
    }
    matrix.push(row);
  }
  return matrix;
}

async function loadEmbedder() {
  const mod = await import('@huggingface/transformers');
  const extractor = await mod.pipeline('feature-extraction', 'all-MiniLM-L6-v2');
  return async function embed(texts) {
    return toArray(await extractor(texts));
  };
}

export async function getEmbedder() {
  if (!embedderPromise) {
    embedderPromise = loadEmbedder();
  }
  return embedderPromise;
}

export function createEmbeddingsAdapter() {
  return {
    async compare(listA, listB) {
      const embedder = await getEmbedder();
      const embA = await embedder(listA);
      const embB = await embedder(listB);
      return cosineMatrix(embA, embB);
    },
  };
}
