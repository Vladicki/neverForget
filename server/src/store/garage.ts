import { createHash } from "node:crypto";
import { S3Client, PutObjectCommand, GetObjectCommand, CreateBucketCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { config } from "../config.ts";

// Garage speaks S3 with path-style addressing.
export const s3 = new S3Client({
  endpoint: config.garage.endpoint,
  region: config.garage.region,
  forcePathStyle: true,
  credentials: { accessKeyId: config.garage.accessKey, secretAccessKey: config.garage.secretKey },
});

const BUCKET = config.garage.bucket;

export async function ensureBucket(): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
  } catch {
    try {
      await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
    } catch (e) {
      // Garage bucket creation may require admin API; log and continue for dev.
      console.warn(`garage bucket ensure skipped: ${(e as Error).message}`);
    }
  }
}

export async function putBlob(key: string, body: Uint8Array | string, contentType?: string): Promise<string> {
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: contentType }));
  return key;
}

export async function getBlob(key: string): Promise<Uint8Array> {
  const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  return new Uint8Array(await res.Body!.transformToByteArray());
}

export async function putBlobContentAddressed(body: Uint8Array, contentType: string): Promise<{ storage_key: string; byte_size: number }> {
  const hash = createHash("sha256").update(body).digest("hex");
  const storage_key = `assets/sha256/${hash}`;
  await putBlob(storage_key, body, contentType);
  return { storage_key, byte_size: body.byteLength };
}

export async function getBlobWithType(key: string, fallbackContentType: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const bytes = await getBlob(key);
  return { bytes, contentType: fallbackContentType };
}

export { BUCKET };
