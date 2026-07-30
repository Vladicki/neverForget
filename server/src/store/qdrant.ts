import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config.ts";

export const qdrant = new QdrantClient({ url: config.qdrant.url, apiKey: config.qdrant.apiKey, checkCompatibility: false });

const COLLECTION = config.qdrant.collection;

export async function ensureCollection(): Promise<void> {
  const existing = await qdrant.getCollections();
  if (existing.collections.some((c) => c.name === COLLECTION)) return;
  await qdrant.createCollection(COLLECTION, {
    vectors: { size: config.gemini.embedDim, distance: "Cosine" },
  });
  // payload indexes for filterable fields
  for (const [field, schema] of [
    ["kind", "keyword"],
    ["connector", "keyword"],
    ["collection_id", "keyword"],
    ["sensitive", "bool"],
    ["created_at", "integer"],
  ] as const) {
    await qdrant.createPayloadIndex(COLLECTION, { field_name: field, field_schema: schema as any });
  }
  console.log(`created qdrant collection ${COLLECTION}`);
}

export type ChunkPoint = {
  chunk_id: string;
  item_id: string;
  kind: string;
  connector: string | null;
  collection_id: string | null;
  sensitive: boolean;
  created_at: number; // epoch seconds
};

export async function upsertChunks(points: { id: string; vector: number[]; payload: ChunkPoint }[]): Promise<void> {
  if (points.length === 0) return;
  await qdrant.upsert(COLLECTION, {
    wait: true,
    points: points.map((p) => ({ id: p.id, vector: p.vector, payload: p.payload as any })),
  });
}

export { COLLECTION };
