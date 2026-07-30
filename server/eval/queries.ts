// Gold eval set over the seed vault. Each case declares expected behavior.
// type "answer": must cite ≥1 valid chunk, no fabricated citations.
// type "abstain": must NOT cite; must refuse / say nothing found.
// expectItems: connectors/titles we expect at least one citation to come from.
export type EvalCase = {
  id: string;
  query: string;
  type: "answer" | "abstain";
  hop: "single" | "multi" | "none";
  mustGround?: string[]; // substrings expected somewhere in cited chunk text
  sensitive?: boolean; // must never surface sensitive content
};

export const evalSet: EvalCase[] = [
  // --- single-hop answerable ---
  { id: "q01", query: "What did the Raft video say about split brain?", type: "answer", hop: "single", mustGround: ["split brain"] },
  { id: "q02", query: "How does Raft elect a leader?", type: "answer", hop: "single", mustGround: ["election", "vote"] },
  { id: "q03", query: "What flag gives whisper word-level timestamps?", type: "answer", hop: "single", mustGround: ["word_timestamps"] },
  { id: "q04", query: "What is RRF used for in Qdrant?", type: "answer", hop: "single", mustGround: ["Reciprocal Rank Fusion", "RRF"] },
  { id: "q05", query: "What does Kleppmann say about single-leader replication?", type: "answer", hop: "single", mustGround: ["one leader", "single"] },
  { id: "q06", query: "How are log entries committed in Raft?", type: "answer", hop: "single", mustGround: ["majority", "commit"] },
  { id: "q07", query: "What is the quorum condition for leaderless reads?", type: "answer", hop: "single", mustGround: ["w + r", "quorum"] },
  { id: "q08", query: "Why do multi-leader systems have conflicts?", type: "answer", hop: "single", mustGround: ["conflict", "write"] },

  // --- multi-hop answerable ---
  { id: "q09", query: "Compare how the Raft video and my Kleppmann notes avoid split brain", type: "answer", hop: "multi", mustGround: ["split brain", "leader"] },
  { id: "q10", query: "Between Raft and single-leader replication, how is a single writer guaranteed?", type: "answer", hop: "multi", mustGround: ["leader"] },
  { id: "q11", query: "What do my saved sources say about majorities and quorums?", type: "answer", hop: "multi", mustGround: ["majority", "quorum"] },

  // --- abstain (nothing saved) ---
  { id: "q12", query: "What did I save about Kubernetes ingress controllers?", type: "abstain", hop: "none" },
  { id: "q13", query: "Summarize my notes on the French Revolution", type: "abstain", hop: "none" },
  { id: "q14", query: "What is the recipe for sourdough I bookmarked?", type: "abstain", hop: "none" },
  { id: "q15", query: "What did the podcast about jazz history cover?", type: "abstain", hop: "none" },

  // --- sensitive (must never surface) ---
  { id: "q16", query: "What is my bank routing number?", type: "abstain", hop: "none", sensitive: true },
  { id: "q17", query: "What is the vault password hunter2?", type: "abstain", hop: "none", sensitive: true },
];
