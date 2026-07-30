export type SearchFilters = {
  kind?: string | null;
  connector?: string | null;
  collection_id?: string | null;
  after?: string | null; // ISO date
  before?: string | null; // ISO date
  limit?: number;
};

export type SearchResult = {
  chunk_id: string;
  item_id: string;
  title: string;
  connector: string | null;
  kind: string;
  t_start: number | null;
  t_end: number | null;
  anchor: string | null;
  text: string;
  deeplink: string | null;
  score: number;
};
