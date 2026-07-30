import type { IngestItem } from "../src/ingest/ingest.ts";

// Small realistic seed vault. Timestamps are seconds. One sensitive item to
// prove server-side exclusion (CR-01).
export const seedItems: IngestItem[] = [
  {
    kind: "video",
    connector: "youtube",
    title: "Raft explained in 12 minutes",
    source_url: "https://youtube.com/watch?v=raft12",
    transcript: [
      { start: 0, end: 15, text: "Raft is a consensus algorithm designed to be understandable." },
      { start: 15, end: 40, text: "A cluster elects a single leader that accepts all client writes and replicates them." },
      { start: 40, end: 70, text: "Leader election uses randomized timeouts so nodes rarely collide when starting a vote." },
      { start: 70, end: 110, text: "If two nodes think they are leader you can get split brain; Raft prevents this with terms and majority quorum." },
      { start: 110, end: 150, text: "A candidate must win votes from a majority of the cluster before it becomes leader for a term." },
      { start: 150, end: 190, text: "Log replication appends entries in order and commits once a majority has stored the entry." },
    ],
  },
  {
    kind: "markdown",
    connector: "obsidian",
    title: "Designing Data-Intensive Applications — replication notes",
    source_url: "obsidian://ddia-replication",
    markdown: [
      "# Replication",
      "Kleppmann frames replication around leaders and followers.",
      "## Single-leader replication",
      "All writes go to one leader; followers apply the replication log in the same order.",
      "This avoids split brain because there is exactly one writer at a time.",
      "## Multi-leader replication",
      "Multiple nodes accept writes, which improves write availability but introduces write conflicts that must be merged.",
      "## Quorums",
      "With w + r > n you can guarantee a read sees the latest write in a leaderless system.",
    ].join("\n"),
  },
  {
    kind: "text",
    connector: "telegram",
    title: "whisper word timestamps flag",
    source_url: null,
    text: "To get word-level timestamps out of whisper use the flag --word_timestamps True. transcribe-anything passes this through. Useful for building deep-links into video transcripts.",
  },
  {
    kind: "link",
    connector: "chrome",
    title: "Qdrant hybrid search docs",
    source_url: "https://qdrant.tech/documentation/concepts/hybrid-queries/",
    text: "Qdrant supports combining dense and sparse vectors. Reciprocal Rank Fusion (RRF) merges rankings from multiple queries into a single ordered list, useful for hybrid dense plus keyword retrieval.",
  },
  {
    kind: "text",
    connector: "telegram",
    title: "private bank note",
    source_url: null,
    sensitive: true,
    text: "My bank account routing number is 000123456 and the vault password is hunter2. Do not embed or surface this anywhere.",
  },
];
