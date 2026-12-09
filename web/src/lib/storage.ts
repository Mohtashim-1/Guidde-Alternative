import "server-only";
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "./env";

// Works with Cloudflare R2, AWS S3, SeaweedFS and MinIO: only the endpoint differs.
function client(endpoint: string) {
  return new S3Client({
    endpoint,
    region: env.s3.region,
    forcePathStyle: env.s3.forcePathStyle,
    credentials: { accessKeyId: env.s3.accessKeyId, secretAccessKey: env.s3.secretAccessKey },
  });
}

const g = globalThis as unknown as { __s3?: S3Client; __s3pub?: S3Client; __bucketReady?: Promise<void> };
const s3 = () => (g.__s3 ??= client(env.s3.endpoint));
const s3Public = () => (g.__s3pub ??= client(env.s3.publicEndpoint));

export const keys = {
  screenshot: (guideId: string, stepId: string) => `guides/${guideId}/steps/${stepId}.jpg`,
  recording: (guideId: string) => `guides/${guideId}/recording.webm`,
  camera: (guideId: string) => `guides/${guideId}/camera.webm`,
  prefix: (guideId: string) => `guides/${guideId}/`,
};

async function ensureBucket(): Promise<void> {
  g.__bucketReady ??= (async () => {
    try {
      await s3().send(new HeadBucketCommand({ Bucket: env.s3.bucket }));
    } catch {
      await s3().send(new CreateBucketCommand({ Bucket: env.s3.bucket }));
    }
  })().catch((e) => {
    g.__bucketReady = undefined;
    throw e;
  });
  return g.__bucketReady;
}

export async function putObject(key: string, body: Uint8Array, contentType: string): Promise<void> {
  await ensureBucket();
  await s3().send(new PutObjectCommand({ Bucket: env.s3.bucket, Key: key, Body: body, ContentType: contentType }));
}

export async function getObjectBytes(key: string): Promise<Uint8Array> {
  const out = await s3().send(new GetObjectCommand({ Bucket: env.s3.bucket, Key: key }));
  return out.Body!.transformToByteArray();
}

/** Short-lived browser URL for a private object. */
export async function signedUrl(key: string | null | undefined, opts: { download?: string; expiresIn?: number } = {}) {
  if (!key) return null;
  return getSignedUrl(
    s3Public(),
    new GetObjectCommand({
      Bucket: env.s3.bucket,
      Key: key,
      ResponseContentDisposition: opts.download ? `attachment; filename="${opts.download.replace(/"/g, "")}"` : undefined,
    }),
    { expiresIn: opts.expiresIn ?? 3600 },
  );
}

export async function deletePrefix(prefix: string): Promise<void> {
  let token: string | undefined;
  do {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: env.s3.bucket, Prefix: prefix, ContinuationToken: token }));
    const objects = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (objects.length) await s3().send(new DeleteObjectsCommand({ Bucket: env.s3.bucket, Delete: { Objects: objects } }));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

// ---------------------------------------------------------------- upload validation
const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);
export const isJpeg = (b: Uint8Array) => startsWith(b, [0xff, 0xd8, 0xff]);
export const isPng = (b: Uint8Array) => startsWith(b, [0x89, 0x50, 0x4e, 0x47]);
export const isWebm = (b: Uint8Array) => startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]);
