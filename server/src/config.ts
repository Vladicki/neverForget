// Central config from env (.env loaded by Bun automatically).
function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env: ${name}`);
  return v;
}

export const config = {
  gemini: {
    apiKey: req("GEMINI_API_KEY"),
    embedModel: "gemini-embedding-001",
    embedDim: 1536,
    chatModel: process.env.GEMINI_CHAT_MODEL ?? "gemini-2.5-flash",
    graderModel: "gemini-2.5-pro",
    base: "https://generativelanguage.googleapis.com/v1beta",
  },
  postgres: {
    url: process.env.POSTGRES_URL ?? "postgres://postgres:devpassword@localhost:5433/app",
  },
  qdrant: {
    url: process.env.QDRANT_URL ?? "http://localhost:6333",
    apiKey: process.env.QDRANT_API_KEY ?? "devkey",
    collection: "chunks",
  },
  garage: {
    endpoint: process.env.GARAGE_S3_ENDPOINT ?? "http://localhost:3900",
    region: "garage",
    bucket: process.env.GARAGE_BUCKET ?? "neverforget",
    accessKey: process.env.GARAGE_ACCESS_KEY ?? "",
    secretKey: process.env.GARAGE_SECRET_KEY ?? "",
  },
  server: { port: Number(process.env.PORT ?? 8787) },
} as const;
