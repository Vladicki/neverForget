import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";

test("graph migration defines entities, relationships, evidence, communities, and membership tables", () => {
  const sql = readFileSync("server/migrations/007_graph.sql", "utf8");

  for (const table of ["graph_entities", "graph_relationships", "graph_evidence", "graph_communities", "graph_community_entities"]) {
    expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
  }
  expect(sql).toContain("chunk_id UUID NOT NULL REFERENCES chunks(id) ON DELETE CASCADE");
  expect(sql).toContain("quote TEXT NOT NULL");
});

test("graph retrieval SQL enforces the non-sensitive item boundary", () => {
  const source = readFileSync("server/src/graph/store.ts", "utf8");

  expect(source).toContain("let itemWhere = `i.sensitive = false`");
  expect(source).toContain("JOIN items i ON i.id = c.item_id");
  expect(source).toContain("WHERE ${itemWhere}");
});
