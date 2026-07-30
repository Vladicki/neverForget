import { test, expect } from "bun:test";
import { scanText, scanChunks } from "./src/ingest/sensitivity.ts";
import type { RawChunk } from "./src/ingest/chunk.ts";

// Deterministic sensitivity tier — offline, no LLM quota. These are the excluded
// cases that must NEVER be embedded, per ADR phase-002.

test("excludes an api secret", () => {
  expect(scanText("AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG").tier).toBe("excluded");
  expect(scanText("api_key: sk-abcdef0123456789abcdef").tier).toBe("excluded");
});

test("excludes a valid card number (Luhn) but not a random digit run", () => {
  expect(scanText("card 4111 1111 1111 1111 on file").tier).toBe("excluded"); // valid test Visa
  expect(scanText("order id 1234567890123456 shipped").tier).not.toBe("excluded"); // fails Luhn
});

test("excludes CVV, PIN, password, 2FA codes, IBAN", () => {
  expect(scanText("CVV: 123").tier).toBe("excluded");
  expect(scanText("PIN 4021").tier).toBe("excluded");
  expect(scanText('wifi password "hunter2!"').tier).toBe("excluded");
  expect(scanText("my 2FA backup codes are 8827 1190").tier).toBe("excluded");
  expect(scanText("send to DE89 3704 0044 0532 0130 00").tier).toBe("excluded");
});

test("flags review-tier PII without excluding", () => {
  expect(scanText("call me at +1 415 555 0132 tomorrow").tier).toBe("review");
  expect(scanText("deliver to 221 Baker Street please").tier).toBe("review");
});

test("passes benign notes as auto", () => {
  expect(scanText("Klafs sauna looks nice for the cabin").tier).toBe("auto");
  expect(scanText("Нетворкинг для разведчика").tier).toBe("auto");
});

test("scanChunks drops excluded, keeps rest, flags sensitive on review survivors", () => {
  const chunks: RawChunk[] = [
    { text: "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI" },
    { text: "call me at +1 415 555 0132" },
    { text: "just a normal idea about saunas" },
  ];
  const r = scanChunks(chunks);
  expect(r.excludedCount).toBe(1);
  expect(r.kept.length).toBe(2);
  expect(r.sensitive).toBe(true);
});
