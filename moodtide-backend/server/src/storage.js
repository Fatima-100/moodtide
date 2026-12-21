// Audio storage for creator uploads (task A33: Cloudflare R2, private bucket).
// Creates short-lived signed PUT URLs (10 min) and signed GET URLs for approved tracks.
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
export const SIGNED_UPLOAD_TTL_SEC = 10 * 60;     // 10 minutes
export const SIGNED_READ_TTL_SEC = 60 * 60;       // 1 hour

let cachedClient = null;
let testAdapter = null;

function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

function getClient(cfg) {
  if (!cachedClient) {
    cachedClient = new S3Client({
      region: 'auto',
      endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }
  return cachedClient;
}

/** True when Cloudflare R2 env vars are configured (or a test adapter is installed). */
export function isStorageConfigured() {
  return Boolean(testAdapter || getR2Config());
}

/** Override storage operations in automated tests. Pass null to restore default R2 behavior. */
export function setStorageAdapter(adapter) {
  testAdapter = adapter;
}

/**
 * Create a short-lived signed PUT URL (10 minutes) for one audio file.
 * Returns null if storage is not configured.
 */
export async function createSignedUpload(fileKey, contentType, sizeBytes) {
  if (testAdapter) return testAdapter.createSignedUpload(fileKey, contentType, sizeBytes);
  const cfg = getR2Config();
  if (!cfg) return null;

  const cmd = new PutObjectCommand({
    Bucket: cfg.bucket,
    Key: fileKey,
    ContentType: contentType,
    ...(sizeBytes ? { ContentLength: sizeBytes } : {}),
  });
  const url = await getSignedUrl(getClient(cfg), cmd, { expiresIn: SIGNED_UPLOAD_TTL_SEC });
  return {
    url,
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    expires_in: SIGNED_UPLOAD_TTL_SEC,
    max_bytes: MAX_UPLOAD_BYTES,
  };
}

/** Check whether an object exists in the private bucket and read its size and content type. */
export async function headObject(fileKey) {
  if (testAdapter) return testAdapter.headObject(fileKey);
  const cfg = getR2Config();
  if (!cfg) throw new Error('Object storage is not configured');

  try {
    const res = await getClient(cfg).send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: fileKey }));
    return {
      exists: true,
      size: Number(res.ContentLength ?? 0),
      contentType: (res.ContentType || '').split(';')[0].trim().toLowerCase(),
    };
  } catch (err) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchKey') {
      return { exists: false };
    }
    throw err;
  }
}

/**
 * SEC-16: Verify actual uploaded audio file header bytes match the declared MIME type.
 * Prevents disguised HTML/script uploads claiming audio/mpeg or audio/aac.
 */
export function validateAudioMagicBytes(bytes, expectedContentType) {
  if (!bytes || bytes.length < 4) return false;
  const b = Buffer.from(bytes);
  const mime = String(expectedContentType || '').split(';')[0].trim().toLowerCase();
  if (mime === 'audio/mpeg') {
    const isId3 = b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33; // "ID3"
    const isMpegFrame = b[0] === 0xff && (b[1] & 0xe0) === 0xe0;
    return isId3 || isMpegFrame;
  }
  if (mime === 'audio/aac') {
    const isAdts = b[0] === 0xff && (b[1] & 0xf0) === 0xf0;
    const isAdif = b[0] === 0x41 && b[1] === 0x44 && b[2] === 0x49 && b[3] === 0x46; // "ADIF"
    const isFtyp = b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70; // MP4/M4A
    return isAdts || isAdif || isFtyp;
  }
  return false;
}

/** Read the first N bytes of an object from R2 for magic-byte verification (returns null if unsupported by test adapter). */
export async function readObjectHeader(fileKey, byteCount = 16) {
  if (testAdapter) return testAdapter.readObjectHeader ? testAdapter.readObjectHeader(fileKey, byteCount) : null;
  const cfg = getR2Config();
  if (!cfg) throw new Error('Object storage is not configured');
  const res = await getClient(cfg).send(
    new GetObjectCommand({ Bucket: cfg.bucket, Key: fileKey, Range: `bytes=0-${Math.max(3, byteCount - 1)}` }),
  );
  if (res.Body && typeof res.Body.transformToByteArray === 'function') {
    return Buffer.from(await res.Body.transformToByteArray());
  }
  return null;
}

/** Delete an object from the bucket (used to clean up invalid or oversized uploads). */
export async function deleteObject(fileKey) {
  if (testAdapter) return testAdapter.deleteObject(fileKey);
  const cfg = getR2Config();
  if (!cfg) return;
  await getClient(cfg).send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: fileKey }));
}

/** Create a short-lived signed GET URL for an approved creator track. */
export async function createSignedRead(fileKey, expiresIn = SIGNED_READ_TTL_SEC) {
  if (testAdapter) return testAdapter.createSignedRead(fileKey, expiresIn);
  const cfg = getR2Config();
  if (!cfg) return null;

  const cmd = new GetObjectCommand({ Bucket: cfg.bucket, Key: fileKey });
  return getSignedUrl(getClient(cfg), cmd, { expiresIn });
}
