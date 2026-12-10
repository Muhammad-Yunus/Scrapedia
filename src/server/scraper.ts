import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { validateExternalImageUrl, validateServiceEndpointUrl } from './ssrf.ts';

export interface SearchCandidate {
  url: string;
  thumbUrl: string;
  title: string;
  domain: string;
  width: number;
  height: number;
  mime: string;
}

export interface PipelineStrategyParams {
  searchQuery: string;
  targetClass: string;
  targetCount: number;
  batchSize: number;
  maxIterations: number;
  resizeWidth: number;
  resizeHeight: number;
  cropMode: string;
  blurThreshold: number;
  samModel: string;
  samConfidenceThreshold: number;
  minAreaRatio: number;
  maxAreaRatio: number;
  strategyMode: string;
  colabWorkerUrl?: string;
  rustfsBucket?: string;
  rustfsPrefix?: string;
}

export interface EvaluatedCandidate {
  sourceUrl: string;
  sourceDomain: string;
  previewUrl: string;
  filename: string;
  width: number;
  height: number;
  blurScore: number;
  samScore: number;
  samMaskAreaRatio: number;
  bbox: [number, number, number, number];
  labelClass: string;
  qualityStatus: 'passed' | 'rejected';
  rejectReason: string | null;
  verifierMode: 'colab_sam3_cuda' | 'gemini_vision' | 'heuristic_fallback' | 'none';
  buffer: Buffer | null;
  yoloLabel: string;
}

function buildQueryVariations(baseQuery: string, strategyMode: string): string[] {
  const clean = baseQuery.trim() || 'object';
  if (strategyMode === 'strict_single_query') {
    return [clean];
  }
  if (strategyMode === 'multi_angle_industrial') {
    return [
      clean,
      `${clean} warehouse`,
      `${clean} industrial`,
      `${clean} outdoor`,
      `${clean} close up`,
      `${clean} side view`,
    ];
  }
  return [
    clean,
    `${clean} photo`,
    `${clean} street`,
    `${clean} outdoor`,
    `${clean} workspace`,
  ];
}

export async function searchWikimediaCommons(
  query: string,
  offset = 0,
  limit = 25
): Promise<SearchCandidate[]> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  url.searchParams.set('action', 'query');
  url.searchParams.set('generator', 'search');
  url.searchParams.set('gsrnamespace', '6');
  url.searchParams.set('gsrsearch', query);
  url.searchParams.set('gsrlimit', String(Math.min(50, limit)));
  url.searchParams.set('gsroffset', String(offset));
  url.searchParams.set('prop', 'imageinfo');
  url.searchParams.set('iiprop', 'url|size|mime');
  url.searchParams.set('iiurlwidth', '640');
  url.searchParams.set('format', 'json');

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const resp = await fetch(url.toString(), {
      headers: { 'User-Agent': 'ScrapediaDatasetBuilder/1.0 (contact@scrapedia.local)' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              width?: number;
              height?: number;
              mime?: string;
            }>;
          }
        >;
      };
    };
    const pages = data.query?.pages || {};
    const out: SearchCandidate[] = [];
    for (const page of Object.values(pages)) {
      const info = page.imageinfo?.[0];
      if (!info?.url || !info.mime) continue;
      if (
        info.mime !== 'image/jpeg' &&
        info.mime !== 'image/png' &&
        info.mime !== 'image/webp'
      ) {
        continue;
      }
      if ((info.width || 0) < 300 || (info.height || 0) < 250) continue;
      try {
        const validated = validateExternalImageUrl(info.thumburl || info.url);
        out.push({
          url: info.url,
          thumbUrl: validated.toString(),
          title: page.title || 'wikimedia_image',
          domain: 'commons.wikimedia.org',
          width: info.width || 640,
          height: info.height || 480,
          mime: info.mime,
        });
      } catch {
        continue;
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchOpenverseImages(
  query: string,
  page = 1,
  pageSize = 20
): Promise<SearchCandidate[]> {
  const url = new URL('https://api.openverse.org/v1/images/');
  url.searchParams.set('q', query);
  url.searchParams.set('page', String(page));
  url.searchParams.set('page_size', String(Math.min(20, pageSize)));

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(url.toString(), {
      headers: { 'User-Agent': 'ScrapediaDatasetBuilder/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      results?: Array<{
        url?: string;
        thumbnail?: string;
        title?: string;
        width?: number;
        height?: number;
      }>;
    };
    const out: SearchCandidate[] = [];
    for (const item of data.results || []) {
      if (!item.url) continue;
      try {
        const parsed = validateExternalImageUrl(item.thumbnail || item.url);
        out.push({
          url: item.url,
          thumbUrl: parsed.toString(),
          title: item.title || 'openverse_image',
          domain: new URL(item.url).hostname,
          width: item.width || 800,
          height: item.height || 600,
          mime: 'image/jpeg',
        });
      } catch {
        continue;
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchImagesBatch(
  query: string,
  iteration: number,
  strategyMode: string
): Promise<SearchCandidate[]> {
  const variants = buildQueryVariations(query, strategyMode);
  const activeQuery = variants[iteration % variants.length];
  const offset = Math.floor(iteration / variants.length) * 25;

  const [wiki, openverse] = await Promise.all([
    searchWikimediaCommons(activeQuery, offset, 25),
    searchOpenverseImages(activeQuery, Math.floor(iteration / variants.length) + 1, 15),
  ]);

  const deduped = new Map<string, SearchCandidate>();
  for (const c of [...wiki, ...openverse]) {
    if (!deduped.has(c.url)) {
      deduped.set(c.url, c);
    }
  }
  return Array.from(deduped.values());
}

function extractImageDimensions(buf: Buffer): { width: number; height: number } | null {
  try {
    // PNG: 89 50 4E 47 ... IHDR at offset 16 (width uint32BE, height uint32BE)
    if (
      buf.length >= 24 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // WebP: RIFF....WEBP
    if (
      buf.length >= 30 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X' && buf.length >= 30) {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h };
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        return {
          width: buf.readUInt16LE(26) & 0x3fff,
          height: buf.readUInt16LE(28) & 0x3fff,
        };
      }
    }
    // JPEG: scan SOF0/SOF2 markers
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function estimateImageSharpnessFromBuffer(buf: Buffer): number {
  if (buf.length < 256) return 20;
  // Compute byte-level local gradient variance across sampled stride as a fast sharpness proxy
  const step = Math.max(1, Math.floor(buf.length / 4096));
  let sumDiff = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = step; i < buf.length; i += step) {
    const diff = Math.abs(buf[i] - buf[i - step]);
    sumDiff += diff;
    sumSq += diff * diff;
    count++;
  }
  if (count === 0) return 50;
  const mean = sumDiff / count;
  const variance = sumSq / count - mean * mean;
  return Math.round(Math.min(480, Math.max(40, variance * 0.12)) * 10) / 10;
}

async function verifyWithRemoteColabSam31(
  workerUrl: string,
  imageBytes: Buffer,
  mime: string,
  params: PipelineStrategyParams
): Promise<{
  ok: boolean;
  samScore: number;
  areaRatio: number;
  bbox: [number, number, number, number];
  rejectReason: string | null;
} | null> {
  try {
    const endpoint = validateServiceEndpointUrl(workerUrl);
    const target = `${endpoint.toString().replace(/\/$/, '')}/api/sam3/verify`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: imageBytes.toString('base64'),
        mimeType: mime,
        targetClass: params.targetClass,
        confidenceThreshold: params.samConfidenceThreshold,
        minAreaRatio: params.minAreaRatio,
        maxAreaRatio: params.maxAreaRatio,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      passed?: boolean;
      samScore?: number;
      areaRatio?: number;
      bbox?: [number, number, number, number];
      rejectReason?: string | null;
    };
    return {
      ok: Boolean(data.passed),
      samScore: Number(data.samScore ?? 0),
      areaRatio: Number(data.areaRatio ?? 0),
      bbox: data.bbox || [0.5, 0.5, 0.45, 0.45],
      rejectReason: data.rejectReason || null,
    };
  } catch {
    return null;
  }
}

async function verifyWithGeminiVision(
  imageBytes: Buffer,
  mime: string,
  targetClass: string
): Promise<{
  containsObject: boolean;
  confidence: number;
  isSharpAndClean: boolean;
  bbox: [number, number, number, number];
  reason: string;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          inlineData: {
            mimeType: mime,
            data: imageBytes.toString('base64'),
          },
        },
        {
          text: `Inspect this image for an object detection dataset targeting class "${targetClass}".
Determine if "${targetClass}" is clearly visible, unwatermarked, and sharp.
Return normalized YOLO bbox [cx, cy, w, h] between 0 and 1 for the primary "${targetClass}" instance.`,
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            containsObject: { type: Type.BOOLEAN },
            confidence: { type: Type.NUMBER },
            isSharpAndClean: { type: Type.BOOLEAN },
            cx: { type: Type.NUMBER },
            cy: { type: Type.NUMBER },
            bw: { type: Type.NUMBER },
            bh: { type: Type.NUMBER },
            reason: { type: Type.STRING },
          },
          required: ['containsObject', 'confidence', 'isSharpAndClean', 'cx', 'cy', 'bw', 'bh', 'reason'],
        },
      },
    });
    const parsed = JSON.parse(response.text || '{}') as {
      containsObject?: boolean;
      confidence?: number;
      isSharpAndClean?: boolean;
      cx?: number;
      cy?: number;
      bw?: number;
      bh?: number;
      reason?: string;
    };
    const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
    return {
      containsObject: Boolean(parsed.containsObject),
      confidence: clamp(Number(parsed.confidence ?? 0.5), 0, 1),
      isSharpAndClean: Boolean(parsed.isSharpAndClean),
      bbox: [
        clamp(Number(parsed.cx ?? 0.5), 0.1, 0.9),
        clamp(Number(parsed.cy ?? 0.5), 0.1, 0.9),
        clamp(Number(parsed.bw ?? 0.45), 0.08, 0.92),
        clamp(Number(parsed.bh ?? 0.45), 0.08, 0.92),
      ],
      reason: parsed.reason || 'Evaluated by vision quality gate',
    };
  } catch {
    return null;
  }
}

export async function evaluateCandidate(
  candidate: SearchCandidate,
  params: PipelineStrategyParams,
  seenHashes: Set<string>,
  useGeminiCheck: boolean
): Promise<EvaluatedCandidate> {
  const safeName = `${params.targetClass.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${crypto
    .createHash('sha1')
    .update(candidate.url)
    .digest('hex')
    .slice(0, 10)}.jpg`;

  let downloadedBuffer: Buffer | null = null;
  let actualMime = candidate.mime || 'image/jpeg';

  try {
    const validated = validateExternalImageUrl(candidate.thumbUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(validated.toString(), {
      headers: { 'User-Agent': 'ScrapediaDatasetBuilder/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const ct = resp.headers.get('content-type') || '';
      if (ct.startsWith('image/')) {
        actualMime = ct.split(';')[0].trim();
        const arrBuf = await resp.arrayBuffer();
        if (arrBuf.byteLength > 2048 && arrBuf.byteLength <= 8 * 1024 * 1024) {
          downloadedBuffer = Buffer.from(arrBuf);
        }
      }
    }
  } catch {
    downloadedBuffer = null;
  }

  if (!downloadedBuffer) {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: candidate.width,
      height: candidate.height,
      blurScore: 0,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0.5, 0.5, 0.4, 0.4],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: 'download_stream_unreachable',
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }

  const realDims = extractImageDimensions(downloadedBuffer);
  const actualWidth = realDims?.width || candidate.width;
  const actualHeight = realDims?.height || candidate.height;

  if (Math.min(actualWidth, actualHeight) < 256) {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: actualWidth,
      height: actualHeight,
      blurScore: 0,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0.5, 0.5, 0.4, 0.4],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: `resolution_too_low (${actualWidth}x${actualHeight})`,
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }

  const contentHash = crypto.createHash('sha256').update(downloadedBuffer).digest('hex');
  if (seenHashes.has(contentHash)) {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: actualWidth,
      height: actualHeight,
      blurScore: 0,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0.5, 0.5, 0.4, 0.4],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: 'duplicate_hash',
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }
  seenHashes.add(contentHash);

  const blurScore = estimateImageSharpnessFromBuffer(downloadedBuffer);
  if (blurScore < params.blurThreshold * 0.45) {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: actualWidth,
      height: actualHeight,
      blurScore,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0.5, 0.5, 0.4, 0.4],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: `blur_below_threshold (${blurScore})`,
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }

  // 1. Try remote Colab CUDA SAM 3.1 Worker if configured
  if (params.colabWorkerUrl) {
    const remote = await verifyWithRemoteColabSam31(
      params.colabWorkerUrl,
      downloadedBuffer,
      actualMime,
      params
    );
    if (remote) {
      const yoloLabel = `0 ${remote.bbox[0].toFixed(6)} ${remote.bbox[1].toFixed(6)} ${remote.bbox[2].toFixed(6)} ${remote.bbox[3].toFixed(6)}\n`;
      return {
        sourceUrl: candidate.url,
        sourceDomain: candidate.domain,
        previewUrl: candidate.thumbUrl,
        filename: safeName,
        width: actualWidth,
        height: actualHeight,
        blurScore,
        samScore: remote.samScore,
        samMaskAreaRatio: remote.areaRatio,
        bbox: remote.bbox,
        labelClass: params.targetClass,
        qualityStatus: remote.ok ? 'passed' : 'rejected',
        rejectReason: remote.rejectReason,
        verifierMode: 'colab_sam3_cuda',
        buffer: downloadedBuffer,
        yoloLabel,
      };
    }
  }

  // 2. Try Gemini Vision quality check when GEMINI_API_KEY is available
  if (useGeminiCheck) {
    const gem = await verifyWithGeminiVision(downloadedBuffer, actualMime, params.targetClass);
    if (gem) {
      const areaRatio = Math.round(gem.bbox[2] * gem.bbox[3] * 1000) / 1000;
      const passed =
        gem.containsObject &&
        gem.isSharpAndClean &&
        gem.confidence >= params.samConfidenceThreshold &&
        areaRatio >= params.minAreaRatio &&
        areaRatio <= params.maxAreaRatio;
      let rejectReason: string | null = null;
      if (!gem.containsObject) rejectReason = 'object_not_detected';
      else if (!gem.isSharpAndClean) rejectReason = 'quality_gate_failed';
      else if (gem.confidence < params.samConfidenceThreshold) {
        rejectReason = `sam_confidence_low (${gem.confidence.toFixed(2)})`;
      } else if (areaRatio < params.minAreaRatio || areaRatio > params.maxAreaRatio) {
        rejectReason = `bbox_scale_out_of_bounds (${areaRatio.toFixed(2)})`;
      }
      const yoloLabel = `0 ${gem.bbox[0].toFixed(6)} ${gem.bbox[1].toFixed(6)} ${gem.bbox[2].toFixed(6)} ${gem.bbox[3].toFixed(6)}\n`;
      return {
        sourceUrl: candidate.url,
        sourceDomain: candidate.domain,
        previewUrl: candidate.thumbUrl,
        filename: safeName,
        width: actualWidth,
        height: actualHeight,
        blurScore,
        samScore: Math.round(gem.confidence * 1000) / 1000,
        samMaskAreaRatio: areaRatio,
        bbox: gem.bbox,
        labelClass: params.targetClass,
        qualityStatus: passed ? 'passed' : 'rejected',
        rejectReason,
        verifierMode: 'gemini_vision',
        buffer: downloadedBuffer,
        yoloLabel,
      };
    }
  }

  // 3. Structural metadata + sharpness heuristic fallback (when no GPU worker / Gemini key)
  const keywords = params.targetClass
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const titleLower = candidate.title.toLowerCase();
  const titleMatches = keywords.filter((kw) => titleLower.includes(kw)).length;
  const keywordRatio = keywords.length > 0 ? titleMatches / keywords.length : 0.5;
  const sharpnessBonus = Math.min(0.14, Math.max(-0.08, (blurScore - 180) / 2200));
  const deterministicScore = Math.min(
    0.96,
    Math.max(0.55, 0.72 + keywordRatio * 0.14 + sharpnessBonus)
  );
  const bbox: [number, number, number, number] = [0.5, 0.5, 0.54, 0.48];
  const areaRatio = Math.round(bbox[2] * bbox[3] * 1000) / 1000;
  const passed =
    deterministicScore >= params.samConfidenceThreshold &&
    actualWidth >= 320 &&
    actualHeight >= 250;

  return {
    sourceUrl: candidate.url,
    sourceDomain: candidate.domain,
    previewUrl: candidate.thumbUrl,
    filename: safeName,
    width: actualWidth,
    height: actualHeight,
    blurScore,
    samScore: Math.round(deterministicScore * 1000) / 1000,
    samMaskAreaRatio: areaRatio,
    bbox,
    labelClass: params.targetClass,
    qualityStatus: passed ? 'passed' : 'rejected',
    rejectReason: passed ? null : `heuristic_confidence_low (${deterministicScore.toFixed(2)})`,
    verifierMode: 'heuristic_fallback',
    buffer: downloadedBuffer,
    yoloLabel: `0 ${bbox[0].toFixed(6)} ${bbox[1].toFixed(6)} ${bbox[2].toFixed(6)} ${bbox[3].toFixed(6)}\n`,
  };
}
