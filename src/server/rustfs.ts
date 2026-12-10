import {
  DeleteObjectsCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { validateServiceEndpointUrl } from './ssrf.ts';

export interface RustfsConnection {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  prefix: string;
  decryptError?: string;
}

export function normalizeRustfsEndpoint(rawEndpoint: string): string {
  const validEndpoint = validateServiceEndpointUrl(rawEndpoint.trim());
  const pathname = validEndpoint.pathname.replace(/\/+$/, '');
  if (/\/rustfs\/console/i.test(pathname) || /\/browser/i.test(pathname)) {
    throw new Error(
      'Endpoint points to a web console UI path. Use the RustFS S3 API endpoint (e.g. http://host:9000 without /rustfs/console).'
    );
  }
  return validEndpoint.toString().replace(/\/+$/, '');
}

function formatS3Error(err: unknown, context?: { endpoint?: string; bucket?: string }): string {
  if (!err || typeof err !== 'object') return 'Unknown RustFS S3 error';
  const e = err as {
    name?: string;
    Code?: string;
    message?: string;
    code?: string;
    cause?: { code?: string; message?: string };
    $metadata?: { httpStatusCode?: number };
    $response?: { statusCode?: number; headers?: Record<string, string> };
  };

  const statusNum = e.$metadata?.httpStatusCode ?? e.$response?.statusCode;
  const status = statusNum ? ` (HTTP ${statusNum})` : '';
  const code = e.Code || e.name || e.code || e.cause?.code || 'S3Error';
  const rawMsg = e.message || e.cause?.message || '';

  if (/EPROTO|wrong version number|SSL routines|tls_validate_record_header/i.test(rawMsg)) {
    return `TLS/SSL mismatch${status}: Endpoint "${context?.endpoint || ''}" rejected HTTPS handshake. If your RustFS S3 port (e.g. :9000) serves plain HTTP, switch https:// to http://.`;
  }
  if (/ECONNREFUSED/i.test(rawMsg) || e.cause?.code === 'ECONNREFUSED') {
    return `Connection refused at ${context?.endpoint || 'endpoint'}. Verify RustFS server is running and the S3 API port (e.g. :9000) is reachable.`;
  }
  if (/ETIMEDOUT|TimeoutError|AbortError|timed out/i.test(`${code} ${rawMsg}`)) {
    return `Connection timed out reaching ${context?.endpoint || 'endpoint'}. Check firewall/security group for the S3 API port.`;
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(rawMsg)) {
    return `DNS lookup failed for ${context?.endpoint || 'endpoint'}. Verify the hostname or IP address.`;
  }
  if (
    /Deserialization error|char '<'|Unexpected token|non-xml|InvalidXml/i.test(rawMsg) ||
    (e.$response?.headers?.['content-type'] || '').includes('text/html')
  ) {
    return `Endpoint returned HTML/non-S3 response${status}. Make sure you entered the RustFS S3 API port (usually :9000), not the Web Console UI port (e.g. :9001).`;
  }
  if (code === 'Unknown' || rawMsg === 'UnknownError') {
    if (statusNum === 403) {
      return `Access denied (HTTP 403) for bucket "${context?.bucket || ''}". Check Access Key, Secret Key, or bucket permissions.`;
    }
    if (statusNum === 404) {
      return `Bucket "${context?.bucket || ''}" not found (HTTP 404). Create the bucket in RustFS first or verify the bucket name.`;
    }
    if (statusNum === 400) {
      return `Bad S3 request (HTTP 400). Verify endpoint URL, region, and bucket name.`;
    }
    return `RustFS returned HTTP ${statusNum || 'error'} without an XML error body. Verify S3 API endpoint and credentials.`;
  }

  return `${code}${status}${rawMsg ? `: ${rawMsg}` : ''}`;
}

export function createRustfsClient(conn: RustfsConnection): S3Client {
  const endpoint = normalizeRustfsEndpoint(conn.endpoint);
  return new S3Client({
    endpoint,
    region: conn.region?.trim() || 'us-east-1',
    credentials: {
      accessKeyId: conn.accessKey.trim(),
      secretAccessKey: conn.secretKey,
    },
    forcePathStyle: true,
    // Disable AWS SDK v3.729+ default automatic CRC32 / aws-chunked headers for S3-compatible servers like RustFS
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

export async function testRustfsConnection(conn: RustfsConnection): Promise<{
  ok: boolean;
  message: string;
}> {
  if (conn.decryptError) {
    return { ok: false, message: conn.decryptError };
  }
  const endpoint = conn.endpoint?.trim() || '';
  const bucket = conn.bucket?.trim() || '';
  const accessKey = conn.accessKey?.trim() || '';
  const secretKey = conn.secretKey || '';

  if (!endpoint) {
    return { ok: false, message: 'RustFS Endpoint URL is required.' };
  }
  if (!bucket) {
    return { ok: false, message: 'RustFS Bucket name is required.' };
  }
  if (!accessKey || !secretKey) {
    return {
      ok: false,
      message: 'RustFS Access Key and Secret Key are required (or re-enter your saved Secret Key).',
    };
  }

  try {
    const client = createRustfsClient(conn);
    try {
      // ListObjectsV2 returns a full XML error body on 403/404 (unlike HeadBucket which returns an empty body -> UnknownError)
      await client.send(
        new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }),
        { abortSignal: AbortSignal.timeout(12000) }
      );
      return { ok: true, message: `Connected to RustFS bucket "${bucket}".` };
    } catch (listErr: unknown) {
      const e = listErr as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
      // If ListObjectsV2 is denied solely due to write-only/no-list IAM policy, verify bucket access with HeadBucket
      if (e?.Code === 'AccessDenied' || e?.name === 'AccessDenied') {
        try {
          await client.send(
            new HeadBucketCommand({ Bucket: bucket }),
            { abortSignal: AbortSignal.timeout(12000) }
          );
          return { ok: true, message: `Connected to RustFS bucket "${bucket}" (write/head access verified).` };
        } catch {
          return {
            ok: false,
            message: formatS3Error(listErr, { endpoint, bucket }),
          };
        }
      }
      return {
        ok: false,
        message: formatS3Error(listErr, { endpoint, bucket }),
      };
    }
  } catch (err: unknown) {
    return { ok: false, message: formatS3Error(err, { endpoint, bucket }) };
  }
}

export async function uploadDatasetArtifactToRustfs(
  conn: RustfsConnection,
  key: string,
  body: Buffer | string,
  contentType: string
): Promise<{ uploaded: boolean; objectKey: string; error?: string }> {
  const cleanPrefix = conn.prefix.replace(/^\/+/, '').replace(/\/+$/, '');
  const objectKey = cleanPrefix ? `${cleanPrefix}/${key}` : key;
  if (conn.decryptError) {
    return { uploaded: false, objectKey, error: conn.decryptError };
  }
  try {
    const client = createRustfsClient(conn);
    await client.send(
      new PutObjectCommand({
        Bucket: conn.bucket.trim(),
        Key: objectKey,
        Body: body,
        ContentType: contentType,
      }),
      { abortSignal: AbortSignal.timeout(30000) }
    );
    return { uploaded: true, objectKey };
  } catch (err: unknown) {
    return {
      uploaded: false,
      objectKey,
      error: formatS3Error(err, { endpoint: conn.endpoint, bucket: conn.bucket }),
    };
  }
}

export async function deleteObjectsFromRustfs(
  conn: RustfsConnection,
  objectKeys: string[]
): Promise<{ deletedCount: number; error?: string }> {
  const expanded = new Set<string>();
  for (const key of objectKeys) {
    const clean = key.trim();
    if (!clean) continue;
    expanded.add(clean);
    if (clean.includes('/images/')) {
      expanded.add(clean.replace('/images/', '/labels/').replace(/\.(jpg|jpeg|png|webp)$/i, '.txt'));
    }
  }
  const keys = Array.from(expanded);
  if (keys.length === 0) return { deletedCount: 0 };
  if (conn.decryptError) return { deletedCount: 0, error: conn.decryptError };

  try {
    const client = createRustfsClient(conn);
    let deletedCount = 0;
    for (let i = 0; i < keys.length; i += 500) {
      const batch = keys.slice(i, i + 500);
      await client.send(
        new DeleteObjectsCommand({
          Bucket: conn.bucket.trim(),
          Delete: {
            Objects: batch.map((Key) => ({ Key })),
            Quiet: true,
          },
        }),
        { abortSignal: AbortSignal.timeout(30000) }
      );
      deletedCount += batch.length;
    }
    return { deletedCount };
  } catch (err: unknown) {
    return {
      deletedCount: 0,
      error: formatS3Error(err, { endpoint: conn.endpoint, bucket: conn.bucket }),
    };
  }
}
