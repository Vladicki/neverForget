// CR-02: deterministic post-hoc citation validation. Every [chunk_id] the model
// emits must have been returned by a tool call THIS run. Unknown ids are stripped
// and flagged — injection cannot fabricate a citation regardless of the model.

// Match any bracketed citation and pull the UUID out of it, tolerating the
// prefixes models like to add: [uuid], [chunk_id: uuid], [id: uuid], [source uuid].
const CITE_RE = /\[[^\]]*?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})[^\]]*?\]/g;

export type ValidatedAnswer = {
  answer: string; // with invalid citations stripped
  cited: string[]; // valid chunk_ids actually cited
  invalid: string[]; // ids the model cited that were never retrieved
};

export function validateCitations(raw: string, retrievedIds: Set<string>): ValidatedAnswer {
  const cited = new Set<string>();
  const invalid = new Set<string>();

  const answer = raw.replace(CITE_RE, (_match, id: string) => {
    if (retrievedIds.has(id)) {
      cited.add(id);
      return `[${id}]`; // normalize to canonical [uuid]
    }
    invalid.add(id);
    return ""; // strip fabricated citation
  });

  return {
    // also scrub any stray tool-envelope markers the model echoed
    answer: answer.replace(/<<\/?[A-Z_]+[^>]*>>/g, "").replace(/\s{2,}/g, " ").trim(),
    cited: [...cited],
    invalid: [...invalid],
  };
}
