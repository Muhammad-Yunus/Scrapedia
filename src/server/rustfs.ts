import { HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { validateServiceEndpointUrl } from './ssrf.ts';

export interface RustfsConnection {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  prefix: string;
}

function formatS3Error(err: unknown): string {
  if (!err || typeof err !== 'object') return 'Unknown RustFS S3 error';
  const e = err as {
    name?: string;
    Code?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const code = e.Code || e.name || 'S3Error';
  const status = e.$metadata?.httpStatusCode ? ` (HTTP ${e.$metadata.httpStatusCode})` : '';
  const msg = e.message || '';
  return `${code}${status}${msg ? `: ${msg}` : ''}`;
}

export function createRustfsClient(conn: RustfsConnection): S3Client {
  const validEndpoint = validateServiceEndpointUrl(conn.endpoint);
  return new S3Client({
    endpoint: validEndpoint.toString().replace(/\/$/, ''),
    region: conn.region || 'us-east-1',
    credentials: {
      accessKeyId: conn.accessKey,
      secretAccessKey: conn.secretKey,
    },
    forcePathStyle: true,
  });
}

export async function testRustfsConnection(conn: RustfsConnection): Promise<{
  ok: boolean;
  message: string;
}> {
  try {
    const client = createRustfsClient(conn);
    await client.send(new HeadBucketCommand({ Bucket: conn.bucket }));
    return { ok: true, message: `Connected to RustFS bucket "${conn.bucket}".` };
  } catch (err: unknown) {
    return { ok: false, message: formatS3Error(err) };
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
  try {
    const client = createRustfsClient(conn);
    await client.send(
      new PutObjectCommand({
        Bucket: conn.bucket,
        Key: objectKey,
        Body: body,
        ContentType: contentType,
      })
    );
    return { uploaded: true, objectKey };
  } catch (err: unknown) {
    return { uploaded: false, objectKey, error: formatS3Error(err) };
  }
}
