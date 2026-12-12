import crypto from 'node:crypto';
import sharp from 'sharp';
import { GoogleGenAI, Type } from '@google/genai';
import { validateExternalImageUrl, validateServiceEndpointUrl } from './ssrf.ts';
import { sharedLocalPythonWorker } from './localPythonWorker.ts';
import {
  ensureLocalSearxngRunning,
  getLocalSearxngBaseUrl,
  isLocalSearxngInstalled,
} from './localSearxng.ts';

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
  crawlMode?: 'multi_source_web' | 'searxng' | 'wikimedia_only' | 'openverse_only' | 'seed_urls' | 'local_folder_colab';
  searxngUrl?: string;
  searxngEngines?: string;
  searchQuery: string;
  targetClass: string;
  seedUrlsText?: string;
  localFolderPath?: string;
  targetCount: number;
  batchSize: number;
  extractConcurrency?: number;
  maxIterations: number;
  resizeWidth: number;
  resizeHeight: number;
  cropMode: string;
  blurThreshold: number;
  samModel: string;
  detectorMode?: 'local_python_worker' | 'colab_sam3_cuda' | 'gemini_vision';
  hfToken?: string;
  samConfidenceThreshold: number;
  minAreaRatio: number;
  maxAreaRatio: number;
  strategyMode: string;
  colabWorkerUrl?: string;
  annotationFormat?: 'yolo_txt' | 'coco_json' | 'both';
  rustfsBucket?: string;
  rustfsPrefix?: string;
  // Watermark & Text Filter
  blockedDomains?: string;
  blockStockKeywords?: boolean;
  detectWatermarkOverlay?: boolean;
  // Data Augmentation
  augmentFlip?: boolean;
  augmentBrightness?: boolean;
  augmentRotate?: boolean;
  augmentMultiplier?: number;
  // Train / Val / Test Split
  trainRatio?: number;
  valRatio?: number;
  testRatio?: number;
  generateDataYaml?: boolean;
  // Active Learning Gate
  reviewMinConfidence?: number;
  secondaryVerifyGemini?: boolean;
  queueBorderlineForReview?: boolean;
  // Archive / Export Packager
  exportZip?: boolean;
  uploadArchiveToRustfs?: boolean;
  exportWebhookUrl?: string;
  huggingfaceDatasetRepo?: string;
  roboflowProject?: string;
  roboflowApiKey?: string;
}

export interface PipelineStageFlags {
  watermarkFilterEnabled: boolean;
  preprocessEnabled: boolean;
  samEnabled: boolean;
  qualityGateEnabled: boolean;
  activeLearningEnabled: boolean;
  augmentationEnabled: boolean;
  loopEnabled: boolean;
  packEnabled: boolean;
  splitEnabled: boolean;
  uploadEnabled: boolean;
  archiveExportEnabled: boolean;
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
  qualityStatus: 'passed' | 'rejected' | 'review';
  rejectReason: string | null;
  verifierMode: 'local_python_worker' | 'colab_sam3_cuda' | 'gemini_vision' | 'none';
  buffer: Buffer | null;
  yoloLabel: string;
}

export function buildQueryVariations(baseQuery: string, strategyMode: string): string[] {
  const clean = baseQuery.trim() || 'object';
  if (strategyMode === 'strict_single_query') {
    return [clean];
  }
  if (strategyMode === 'multi_angle_industrial') {
    return [
      clean,
      `${clean} close up`,
      `${clean} side view`,
      `${clean} outdoor`,
      `${clean} high resolution`,
      `${clean} studio photo`,
    ];
  }
  return [
    clean,
    `${clean} photo`,
    `${clean} close up`,
    `${clean} outdoor`,
    `${clean} high resolution`,
  ];
}

export function getActiveSearchQuery(
  baseQuery: string,
  iteration: number,
  strategyMode: string
): string {
  const variants = buildQueryVariations(baseQuery, strategyMode);
  return variants[iteration % variants.length];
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
  url.searchParams.set('iiurlwidth', '800');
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

export async function extractCandidatesFromSeedUrls(
  seedUrlsText: string
): Promise<SearchCandidate[]> {
  const tokens = seedUrlsText
    .split(/[\n,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 60);

  const out: SearchCandidate[] = [];
  const seen = new Set<string>();

  for (const raw of tokens) {
    try {
      const parsed = validateExternalImageUrl(raw);
      const urlStr = parsed.toString();
      const lower = parsed.pathname.toLowerCase();

      if (/\.(jpe?g|png|webp)$/i.test(lower)) {
        if (!seen.has(urlStr)) {
          seen.add(urlStr);
          out.push({
            url: urlStr,
            thumbUrl: urlStr,
            title: lower.split('/').pop() || 'seed_image',
            domain: parsed.hostname,
            width: 800,
            height: 600,
            mime: 'image/jpeg',
          });
        }
        continue;
      }

      // Crawl HTTP folder/index page or JSON list for image links
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const resp = await fetch(urlStr, {
        headers: { 'User-Agent': 'ScrapediaDatasetBuilder/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) continue;

      const ctype = (resp.headers.get('content-type') || '').toLowerCase();
      if (ctype.startsWith('image/')) {
        if (!seen.has(urlStr)) {
          seen.add(urlStr);
          out.push({
            url: urlStr,
            thumbUrl: urlStr,
            title: 'seed_image',
            domain: parsed.hostname,
            width: 800,
            height: 600,
            mime: ctype.split(';')[0],
          });
        }
        continue;
      }

      if (ctype.includes('json') || ctype.includes('html') || ctype.includes('text')) {
        const body = (await resp.text()).slice(0, 300_000);
        const matches = body.matchAll(/(?:href|src)=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']|(https?:\/\/[^\s"'<>]+\.(?:jpe?g|png|webp)(?:\?[^\s"'<>]*)?)/gi);
        for (const m of matches) {
          const link = m[1] || m[2];
          if (!link) continue;
          try {
            const abs = validateExternalImageUrl(new URL(link, urlStr).toString());
            const absStr = abs.toString();
            if (!seen.has(absStr)) {
              seen.add(absStr);
              out.push({
                url: absStr,
                thumbUrl: absStr,
                title: abs.pathname.split('/').pop() || 'indexed_image',
                domain: abs.hostname,
                width: 800,
                height: 600,
                mime: 'image/jpeg',
              });
            }
          } catch {
            continue;
          }
        }
      }
    } catch {
      continue;
    }
  }
  return out;
}

export function resolveSearxngEndpointUrl(overrideUrl?: string): string {
  const custom = (overrideUrl || '').trim();
  if (custom) return custom;
  const envUrl = (process.env.SEARXNG_URL || '').trim();
  if (envUrl) return envUrl;
  if (isLocalSearxngInstalled()) {
    return getLocalSearxngBaseUrl();
  }
  return '';
}

function buildSearxngSearchUrl(
  baseUrlRaw: string,
  query: string,
  page: number,
  engines?: string
): URL {
  const parsedBase = validateServiceEndpointUrl(baseUrlRaw.trim());
  const cleanPath = parsedBase.pathname.replace(/\/+$/, '');
  const targetPath = cleanPath.endsWith('/search') ? cleanPath : `${cleanPath}/search`;
  const searchUrl = new URL(parsedBase.origin + targetPath);
  searchUrl.searchParams.set('q', query);
  searchUrl.searchParams.set('categories', 'images');
  searchUrl.searchParams.set('format', 'json');
  searchUrl.searchParams.set('pageno', String(Math.max(1, page)));
  searchUrl.searchParams.set('safesearch', '0');
  const cleanEngines = (engines || '').trim();
  if (cleanEngines) {
    searchUrl.searchParams.set('engines', cleanEngines);
  }
  return searchUrl;
}

async function fetchSearxngResponse(
  initialUrl: URL,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; contentType: string; json: unknown | null; origin: string }> {
  const localOrigin = new URL(getLocalSearxngBaseUrl()).origin;
  let targetUrl = initialUrl;
  for (let hop = 0; hop < 2; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'ScrapediaDatasetBuilder/1.0',
    };
    if (targetUrl.origin === localOrigin) {
      headers['X-Forwarded-For'] = '127.0.0.1';
      headers['X-Real-IP'] = '127.0.0.1';
    }
    const resp = await fetch(targetUrl.toString(), {
      headers,
      redirect: 'manual',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) {
        return { ok: false, status: resp.status, contentType: '', json: null, origin: targetUrl.origin };
      }
      targetUrl = validateServiceEndpointUrl(new URL(loc, targetUrl.toString()).toString());
      continue;
    }

    const ctype = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok || !ctype.includes('json')) {
      return { ok: resp.ok, status: resp.status, contentType: ctype, json: null, origin: targetUrl.origin };
    }

    const rawText = (await resp.text()).slice(0, 2_000_000);
    try {
      const parsed = JSON.parse(rawText) as unknown;
      return { ok: true, status: resp.status, contentType: ctype, json: parsed, origin: targetUrl.origin };
    } catch {
      return { ok: false, status: resp.status, contentType: ctype, json: null, origin: targetUrl.origin };
    }
  }
  return { ok: false, status: 310, contentType: '', json: null, origin: targetUrl.origin };
}

export async function testSearxngEndpoint(
  rawUrl?: string,
  engines?: string
): Promise<{ ok: boolean; message: string; count?: number; engines?: string[] }> {
  const endpoint = resolveSearxngEndpointUrl(rawUrl);
  if (!endpoint) {
    return {
      ok: false,
      message: 'SearXNG URL is required (or install local sandbox SearXNG).',
    };
  }

  if (endpoint === getLocalSearxngBaseUrl()) {
    const boot = await ensureLocalSearxngRunning();
    if (!boot.ok) {
      return { ok: false, message: boot.message };
    }
  }

  let searchUrl: URL;
  try {
    searchUrl = buildSearxngSearchUrl(endpoint, 'forklift', 1, engines);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Invalid SearXNG URL.',
    };
  }

  try {
    const res = await fetchSearxngResponse(searchUrl, 9000);

    if (res.status === 403) {
      return {
        ok: false,
        message:
          'SearXNG reachable (HTTP 403), but JSON format is disabled. Add "json" under search.formats in SearXNG settings.yml.',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        message: `SearXNG returned HTTP ${res.status} from ${res.origin}.`,
      };
    }
    if (!res.contentType.includes('json') || !res.json) {
      return {
        ok: false,
        message:
          'SearXNG returned HTML instead of JSON. Ensure "formats: [html, json]" is enabled in SearXNG settings.yml.',
      };
    }

    const data = res.json as {
      results?: Array<{ img_src?: string; url?: string; engine?: string }>;
    };
    if (!Array.isArray(data.results)) {
      return {
        ok: false,
        message: 'Unexpected JSON payload from SearXNG (missing results array).',
      };
    }
    const foundEngines = Array.from(
      new Set(data.results.map((r) => r.engine).filter((e): e is string => Boolean(e)))
    );
    return {
      ok: true,
      count: data.results.length,
      engines: foundEngines,
      message: `SearXNG JSON API online (${data.results.length} image candidates${foundEngines.length ? ` via ${foundEngines.slice(0, 4).join(', ')}` : ''}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Cannot reach SearXNG at ${searchUrl.origin}: ${err.message}`
          : 'Cannot reach SearXNG endpoint.',
    };
  }
}

export async function searchSearxngImages(
  query: string,
  page = 1,
  searxngUrl?: string,
  engines?: string
): Promise<SearchCandidate[]> {
  const endpoint = resolveSearxngEndpointUrl(searxngUrl);
  if (!endpoint) return [];

  if (endpoint === getLocalSearxngBaseUrl()) {
    const boot = await ensureLocalSearxngRunning();
    if (!boot.ok) return [];
  }

  let searchUrl: URL;
  try {
    searchUrl = buildSearxngSearchUrl(endpoint, query, page, engines);
  } catch {
    return [];
  }

  try {
    const res = await fetchSearxngResponse(searchUrl, 11000);
    if (!res.ok || !res.json) return [];

    const data = res.json as {
      results?: Array<{
        img_src?: string;
        thumbnail_src?: string;
        url?: string;
        title?: string;
        engine?: string;
        resolution?: string;
      }>;
    };

    const isLikelyThumbnailUrl = (raw: string): boolean =>
      /(?:encrypted-tbn\d*\.gstatic\.com|tse\d+\.mm\.bing\.net\/th|i\.pinimg\.com\/(?:75x|136x|170x|236x)|thumbnails?|\/thumb\/)/i.test(
        raw
      );

    const scored: Array<{ candidate: SearchCandidate; rankScore: number }> = [];
    const seen = new Set<string>();

    for (const item of data.results || []) {
      const candidateRaw =
        item.img_src ||
        (item.url && /\.(jpe?g|png|webp)(\?|$)/i.test(item.url) ? item.url : undefined);
      if (!candidateRaw) continue;

      try {
        const parsedImg = validateExternalImageUrl(candidateRaw);
        const imgUrlStr = parsedImg.toString();
        if (seen.has(imgUrlStr)) continue;

        let thumbStr = imgUrlStr;
        if (item.thumbnail_src) {
          try {
            thumbStr = validateExternalImageUrl(item.thumbnail_src).toString();
          } catch {
            thumbStr = imgUrlStr;
          }
        }

        let width = 800;
        let height = 600;
        let hasExplicitRes = false;
        if (typeof item.resolution === 'string') {
          const match = item.resolution.match(/(\d+)\s*[x×]\s*(\d+)/i);
          if (match) {
            const parsedW = Number(match[1]) || 0;
            const parsedH = Number(match[2]) || 0;
            if (parsedW > 0 && parsedH > 0) {
              if (Math.min(parsedW, parsedH) < 256) {
                continue;
              }
              width = parsedW;
              height = parsedH;
              hasExplicitRes = true;
            }
          }
        }

        seen.add(imgUrlStr);
        const areaScore = hasExplicitRes ? width * height : 800 * 600;
        const thumbPenalty = isLikelyThumbnailUrl(imgUrlStr) ? 0.1 : 1.0;

        scored.push({
          candidate: {
            url: imgUrlStr,
            thumbUrl: thumbStr,
            title: item.title || `searxng_${item.engine || 'image'}`,
            domain: parsedImg.hostname,
            width,
            height,
            mime: 'image/jpeg',
          },
          rankScore: areaScore * thumbPenalty,
        });
      } catch {
        continue;
      }
    }

    scored.sort((a, b) => b.rankScore - a.rankScore);
    return scored.map((entry) => entry.candidate);
  } catch {
    return [];
  }
}

export async function searchImagesBatch(
  query: string,
  iteration: number,
  strategyMode: string,
  crawlOptions?: {
    crawlMode?: string;
    seedUrlsText?: string;
    searxngUrl?: string;
    searxngEngines?: string;
  }
): Promise<SearchCandidate[]> {
  const mode = crawlOptions?.crawlMode || 'searxng';
  if (mode === 'seed_urls') {
    const allSeed = await extractCandidatesFromSeedUrls(crawlOptions?.seedUrlsText || '');
    const pageSize = 20;
    const start = iteration * pageSize;
    return allSeed.slice(start, start + pageSize);
  }
  if (mode === 'local_folder_colab') {
    return [];
  }

  const variants = buildQueryVariations(query, strategyMode);
  const activeQuery = variants[iteration % variants.length];
  const round = Math.floor(iteration / variants.length);
  const offset = round * 25;

  if (mode === 'searxng') {
    return searchSearxngImages(
      activeQuery,
      round + 1,
      crawlOptions?.searxngUrl,
      crawlOptions?.searxngEngines
    );
  }

  const resolvedSearxng = resolveSearxngEndpointUrl(crawlOptions?.searxngUrl);
  const [wiki, openverse, searxng] = await Promise.all([
    mode === 'openverse_only'
      ? Promise.resolve([])
      : searchWikimediaCommons(activeQuery, offset, 25),
    mode === 'wikimedia_only'
      ? Promise.resolve([])
      : searchOpenverseImages(activeQuery, round + 1, 15),
    mode === 'multi_source_web' && resolvedSearxng
      ? searchSearxngImages(activeQuery, round + 1, resolvedSearxng, crawlOptions?.searxngEngines)
      : Promise.resolve([]),
  ]);

  const deduped = new Map<string, SearchCandidate>();
  for (const c of [...searxng, ...wiki, ...openverse]) {
    if (!deduped.has(c.url)) {
      deduped.set(c.url, c);
    }
  }
  return Array.from(deduped.values());
}

/**
 * Computes a real 64-bit difference hash (dHash) from decoded grayscale pixels.
 */
async function computePerceptualDHash(buf: Buffer): Promise<bigint> {
  const { data } = await sharp(buf)
    .rotate()
    .greyscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  let hash = 0n;
  let bit = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const left = data[y * 9 + x];
      const right = data[y * 9 + x + 1];
      if (right > left) {
        hash |= 1n << bit;
      }
      bit++;
    }
  }
  return hash;
}

function hammingDistance64(a: bigint, b: bigint): number {
  let x = a ^ b;
  let count = 0;
  while (x > 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}

/**
 * Computes true 2D discrete Laplacian variance on decoded grayscale pixel luminance
 * (equivalent to OpenCV cv2.Laplacian(gray, cv2.CV_64F).var()).
 */
async function computeLaplacianBlurVariance(buf: Buffer): Promise<number> {
  const { data, info } = await sharp(buf)
    .rotate()
    .greyscale()
    .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  if (w < 3 || h < 3) return 0;

  let sum = 0;
  let sumSq = 0;
  let n = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const lap =
        data[idx - w] +
        data[idx - 1] +
        data[idx + 1] +
        data[idx + w] -
        4 * data[idx];
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }

  if (n === 0) return 0;
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  return Math.round(variance * 10) / 10;
}

/**
 * Applies physical pixel resize/crop (letterbox, center_crop, or sam_bbox_crop)
 * and transforms normalized YOLO bbox [cx, cy, bw, bh] accurately into the output canvas.
 */
async function preprocessAndRemapBBox(
  buf: Buffer,
  origW: number,
  origH: number,
  bbox: [number, number, number, number],
  targetW: number,
  targetH: number,
  cropMode: string
): Promise<{
  outputBuffer: Buffer;
  width: number;
  height: number;
  bbox: [number, number, number, number];
} | null> {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const [cx, cy, bw, bh] = bbox;
  const hasBBox = bw > 0 && bh > 0;

  if (cropMode === 'sam_bbox_crop' && hasBBox) {
    const padScale = 1.35;
    const cropW = clamp(Math.round(bw * origW * padScale), 64, origW);
    const cropH = clamp(Math.round(bh * origH * padScale), 64, origH);
    const left = clamp(Math.round(cx * origW - cropW / 2), 0, Math.max(0, origW - cropW));
    const top = clamp(Math.round(cy * origH - cropH / 2), 0, Math.max(0, origH - cropH));

    const cropped = await sharp(buf)
      .rotate()
      .extract({ left, top, width: cropW, height: cropH })
      .resize(targetW, targetH, {
        fit: 'contain',
        background: { r: 114, g: 114, b: 114 },
      })
      .jpeg({ quality: 92 })
      .toBuffer();

    const bx1 = (cx - bw / 2) * origW - left;
    const by1 = (cy - bh / 2) * origH - top;
    const bx2 = (cx + bw / 2) * origW - left;
    const by2 = (cy + bh / 2) * origH - top;

    const scale = Math.min(targetW / cropW, targetH / cropH);
    const padX = (targetW - cropW * scale) / 2;
    const padY = (targetH - cropH * scale) / 2;

    const nx1 = clamp((bx1 * scale + padX) / targetW, 0.01, 0.99);
    const ny1 = clamp((by1 * scale + padY) / targetH, 0.01, 0.99);
    const nx2 = clamp((bx2 * scale + padX) / targetW, 0.01, 0.99);
    const ny2 = clamp((by2 * scale + padY) / targetH, 0.01, 0.99);

    return {
      outputBuffer: cropped,
      width: targetW,
      height: targetH,
      bbox: [
        (nx1 + nx2) / 2,
        (ny1 + ny2) / 2,
        Math.max(0.02, nx2 - nx1),
        Math.max(0.02, ny2 - ny1),
      ],
    };
  }

  if (cropMode === 'center_crop') {
    let remapped: [number, number, number, number] = [0, 0, 0, 0];
    if (hasBBox) {
      const scale = Math.max(targetW / origW, targetH / origH);
      const scaledW = origW * scale;
      const scaledH = origH * scale;
      const offsetX = (scaledW - targetW) / 2;
      const offsetY = (scaledH - targetH) / 2;

      const nx1 = clamp(((cx - bw / 2) * scaledW - offsetX) / targetW, 0, 1);
      const ny1 = clamp(((cy - bh / 2) * scaledH - offsetY) / targetH, 0, 1);
      const nx2 = clamp(((cx + bw / 2) * scaledW - offsetX) / targetW, 0, 1);
      const ny2 = clamp(((cy + bh / 2) * scaledH - offsetY) / targetH, 0, 1);

      if (nx2 - nx1 < 0.03 || ny2 - ny1 < 0.03) {
        return null;
      }
      remapped = [(nx1 + nx2) / 2, (ny1 + ny2) / 2, nx2 - nx1, ny2 - ny1];
    }

    const cropped = await sharp(buf)
      .rotate()
      .resize(targetW, targetH, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 92 })
      .toBuffer();

    return {
      outputBuffer: cropped,
      width: targetW,
      height: targetH,
      bbox: remapped,
    };
  }

  // Default: YOLO Letterbox Pad (fit inside targetW x targetH with #727272 padding)
  const letterboxed = await sharp(buf)
    .rotate()
    .resize(targetW, targetH, {
      fit: 'contain',
      background: { r: 114, g: 114, b: 114 },
    })
    .jpeg({ quality: 92 })
    .toBuffer();

  if (!hasBBox) {
    return {
      outputBuffer: letterboxed,
      width: targetW,
      height: targetH,
      bbox: [0, 0, 0, 0],
    };
  }

  const scale = Math.min(targetW / origW, targetH / origH);
  const newW = origW * scale;
  const newH = origH * scale;
  const padX = (targetW - newW) / 2;
  const padY = (targetH - newH) / 2;

  const outCx = (cx * newW + padX) / targetW;
  const outCy = (cy * newH + padY) / targetH;
  const outBw = (bw * newW) / targetW;
  const outBh = (bh * newH) / targetH;

  return {
    outputBuffer: letterboxed,
    width: targetW,
    height: targetH,
    bbox: [
      clamp(outCx, 0.01, 0.99),
      clamp(outCy, 0.01, 0.99),
      clamp(outBw, 0.02, 0.98),
      clamp(outBh, 0.02, 0.98),
    ],
  };
}

export async function testColabWorkerHealth(workerUrl: string): Promise<{
  ok: boolean;
  message: string;
  device?: string;
  model?: string;
}> {
  try {
    const endpoint = validateServiceEndpointUrl(workerUrl);
    const base = endpoint.toString().replace(/\/$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(`${base}/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      return { ok: false, message: `Worker responded HTTP ${resp.status}` };
    }
    const data = (await resp.json()) as {
      ok?: boolean;
      device?: string;
      model?: string;
      sam3_loaded?: boolean;
    };
    if (!data.ok || data.sam3_loaded === false) {
      return {
        ok: false,
        message: 'Colab worker reachable but SAM 3.1 model is not loaded on GPU.',
      };
    }
    return {
      ok: true,
      device: data.device || 'cuda',
      model: data.model || 'sam3.1',
      message: `Connected to SAM 3.1 CUDA Worker (${data.device || 'cuda'} · ${data.model || 'sam3.1'}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to reach Colab worker URL.',
    };
  }
}

async function verifyWithRemoteColabSam31(
  workerUrl: string,
  imageBytes: Buffer,
  mime: string,
  params: PipelineStrategyParams,
  abortSignal?: AbortSignal
): Promise<
  | {
      reachable: true;
      ok: boolean;
      samScore: number;
      areaRatio: number;
      bbox: [number, number, number, number];
      rejectReason: string | null;
    }
  | {
      reachable: false;
      error: string;
    }
> {
  if (abortSignal?.aborted) {
    throw new Error('Pipeline terminated by user.');
  }
  try {
    const endpoint = validateServiceEndpointUrl(workerUrl);
    const target = `${endpoint.toString().replace(/\/$/, '')}/api/sam3/verify`;
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    abortSignal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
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
      abortSignal?.removeEventListener('abort', onParentAbort);
      if (!resp.ok) {
        return {
          reachable: false,
          error: `Colab SAM 3.1 worker returned HTTP ${resp.status}`,
        };
      }
    const data = (await resp.json()) as {
      passed?: boolean;
      samScore?: number;
      areaRatio?: number;
      bbox?: [number, number, number, number];
      rejectReason?: string | null;
    };
    if (!data.bbox || data.bbox.length !== 4) {
      return {
        reachable: true,
        ok: false,
        samScore: Number(data.samScore ?? 0),
        areaRatio: Number(data.areaRatio ?? 0),
        bbox: [0, 0, 0, 0],
        rejectReason: data.rejectReason || 'sam3_no_object_detected',
      };
    }
      return {
        reachable: true,
        ok: Boolean(data.passed),
        samScore: Number(data.samScore ?? 0),
        areaRatio: Number(data.areaRatio ?? 0),
        bbox: data.bbox,
        rejectReason: data.rejectReason || null,
      };
    } finally {
      clearTimeout(timer);
      abortSignal?.removeEventListener('abort', onParentAbort);
    }
  } catch (err) {
    if (abortSignal?.aborted) {
      throw new Error('Pipeline terminated by user.');
    }
    return {
      reachable: false,
      error: err instanceof Error ? err.message : 'Colab SAM 3.1 worker request failed',
    };
  }
}

async function verifyWithGeminiVision(
  imageBytes: Buffer,
  mime: string,
  targetClass: string
): Promise<
  | {
      ok: true;
      containsObject: boolean;
      confidence: number;
      isSharpAndClean: boolean;
      bbox: [number, number, number, number];
      reason: string;
    }
  | {
      ok: false;
      error: string;
    }
> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY is not configured' };
  }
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
          text: `You are an object detection dataset quality gate for target class "${targetClass}".
Carefully check whether a real "${targetClass}" object is clearly visible in this image (do NOT confuse different animals/objects or accept text-only/watermarked/corrupt images).
Return:
- containsObject: true ONLY if "${targetClass}" is actually present and recognizable.
- isSharpAndClean: true if the subject is crisp, unwatermarked, and usable for object detection training.
- confidence: detection confidence 0.0 to 1.0.
- box_2d: tight bounding box [ymin, xmin, ymax, xmax] scaled 0..1000 around the primary "${targetClass}" instance (or [0,0,0,0] if absent).`,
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
            ymin: { type: Type.NUMBER },
            xmin: { type: Type.NUMBER },
            ymax: { type: Type.NUMBER },
            xmax: { type: Type.NUMBER },
            reason: { type: Type.STRING },
          },
          required: [
            'containsObject',
            'confidence',
            'isSharpAndClean',
            'ymin',
            'xmin',
            'ymax',
            'xmax',
            'reason',
          ],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}') as {
      containsObject?: boolean;
      confidence?: number;
      isSharpAndClean?: boolean;
      ymin?: number;
      xmin?: number;
      ymax?: number;
      xmax?: number;
      reason?: string;
    };

    const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
    const ymin = clamp(Number(parsed.ymin ?? 0), 0, 1000) / 1000;
    const xmin = clamp(Number(parsed.xmin ?? 0), 0, 1000) / 1000;
    const ymax = clamp(Number(parsed.ymax ?? 0), 0, 1000) / 1000;
    const xmax = clamp(Number(parsed.xmax ?? 0), 0, 1000) / 1000;

    const bw = Math.max(0, xmax - xmin);
    const bh = Math.max(0, ymax - ymin);
    const cx = xmin + bw / 2;
    const cy = ymin + bh / 2;

    return {
      ok: true,
      containsObject: Boolean(parsed.containsObject) && bw > 0.02 && bh > 0.02,
      confidence: clamp(Number(parsed.confidence ?? 0), 0, 1),
      isSharpAndClean: Boolean(parsed.isSharpAndClean),
      bbox: [cx, cy, bw, bh],
      reason: parsed.reason || 'Evaluated by Gemini Vision quality gate',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gemini Vision request failed',
    };
  }
}

const DEFAULT_WATERMARK_DOMAINS = [
  'alamy.com',
  '123rf.com',
  'shutterstock.com',
  'gettyimages.com',
  'gettyimages.co.uk',
  'istockphoto.com',
  'dreamstime.com',
  'depositphotos.com',
  'stock.adobe.com',
  'vecteezy.com',
  'pond5.com',
  'bigstockphoto.com',
  'canstockphoto.com',
  'featurepics.com',
  'dissolve.com',
];

function checkCandidateWatermarkMetadata(
  candidate: SearchCandidate,
  params: PipelineStrategyParams
): string | null {
  const customDomains = (params.blockedDomains || '')
    .split(/[,\n\s]+/)
    .map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
    .filter(Boolean);
  const blockedList = Array.from(new Set([...DEFAULT_WATERMARK_DOMAINS, ...customDomains]));
  const host = candidate.domain.toLowerCase();
  for (const blocked of blockedList) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      return `watermark_blocked_domain (${blocked})`;
    }
  }

  if (params.blockStockKeywords !== false) {
    const haystack = `${candidate.url} ${candidate.title}`.toLowerCase();
    const stockMatch = haystack.match(
      /(shutterstock|alamy|123rf|gettyimages|istockphoto|dreamstime|depositphotos|bigstock|vecteezy|watermarked|stock-photo-preview|comp-image)/
    );
    if (stockMatch) {
      return `watermark_stock_keyword (${stockMatch[1]})`;
    }
  }
  return null;
}

/**
 * Pixel-level watermark / text-overlay heuristic:
 * Detects high-density semi-transparent watermark grids across the center
 * or solid text caption banners glued onto the bottom edge of stock previews.
 */
async function detectPixelWatermarkOverlay(buf: Buffer): Promise<string | null> {
  try {
    const { data, info } = await sharp(buf)
      .rotate()
      .greyscale()
      .resize(256, 256, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    if (w < 64 || h < 64) return null;

    // 1. Bottom strip caption banner check (e.g., alamy / stock ID footer bar)
    let bottomHighContrastEdges = 0;
    let bottomUniformDarkOrWhite = 0;
    const stripTop = Math.floor(h * 0.87);
    const stripPixels = (h - stripTop) * w;
    for (let y = stripTop; y < h; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const val = data[idx];
        const grad = Math.abs(data[idx + 1] - data[idx - 1]);
        if (grad > 70) bottomHighContrastEdges++;
        if (val < 18 || val > 240) bottomUniformDarkOrWhite++;
      }
    }
    const stripUniformRatio = bottomUniformDarkOrWhite / Math.max(1, stripPixels);
    const stripEdgeRatio = bottomHighContrastEdges / Math.max(1, stripPixels);
    if (stripUniformRatio > 0.72 && stripEdgeRatio > 0.04 && stripEdgeRatio < 0.35) {
      return 'watermark_footer_banner_detected';
    }

    // 2. Repeated diagonal / mid-frame crisp bright watermark strokes
    let centerBurstCount = 0;
    let centerTotal = 0;
    for (let y = Math.floor(h * 0.25); y < Math.floor(h * 0.75); y += 2) {
      for (let x = Math.floor(w * 0.2); x < Math.floor(w * 0.8); x += 2) {
        const idx = y * w + x;
        const dx = Math.abs(data[idx + 1] - data[idx - 1]);
        const dy = Math.abs(data[idx + w] - data[idx - w]);
        const diag = Math.abs(data[idx + w + 1] - data[idx - w - 1]);
        centerTotal++;
        // Semi-transparent white text watermark overlay typically creates thin sharp 1-2px bright steps
        if (diag > 28 && dx > 22 && dy > 22 && data[idx] > 185 && data[idx] < 248) {
          centerBurstCount++;
        }
      }
    }
    const burstRatio = centerBurstCount / Math.max(1, centerTotal);
    if (burstRatio > 0.16) {
      return `watermark_overlay_pattern (${(burstRatio * 100).toFixed(1)}%)`;
    }
    return null;
  } catch {
    return null;
  }
}

export async function evaluateCandidate(
  candidate: SearchCandidate,
  params: PipelineStrategyParams,
  stageFlags: PipelineStageFlags,
  seenSha256: Set<string>,
  seenDHashes: bigint[],
  abortSignal?: AbortSignal
): Promise<EvaluatedCandidate> {
  if (abortSignal?.aborted) {
    throw new Error('Pipeline terminated by user.');
  }
  const safeName = `${params.targetClass.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${crypto
    .createHash('sha1')
    .update(candidate.url)
    .digest('hex')
    .slice(0, 10)}.jpg`;

  if (stageFlags.watermarkFilterEnabled) {
    const metaReject = checkCandidateWatermarkMetadata(candidate, params);
    if (metaReject) {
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
        bbox: [0, 0, 0, 0],
        labelClass: params.targetClass,
        qualityStatus: 'rejected',
        rejectReason: metaReject,
        verifierMode: 'none',
        buffer: null,
        yoloLabel: '',
      };
    }
  }

  const downloadCandidateImage = async (rawTargetUrl: string): Promise<Buffer | null> => {
    if (abortSignal?.aborted) return null;
    try {
      const validated = validateExternalImageUrl(rawTargetUrl);
      const controller = new AbortController();
      const onParentAbort = () => controller.abort();
      abortSignal?.addEventListener('abort', onParentAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const resp = await fetch(validated.toString(), {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,*/*;q=0.8',
            Referer: `${validated.origin}/`,
          },
          signal: controller.signal,
        });
        if (!resp.ok) return null;
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('svg') || ct.includes('text/html') || ct.includes('application/json')) {
          return null;
        }
        if (!ct || ct.startsWith('image/') || ct.includes('octet-stream')) {
          const arrBuf = await resp.arrayBuffer();
          if (arrBuf.byteLength > 2048 && arrBuf.byteLength <= 12 * 1024 * 1024) {
            return Buffer.from(arrBuf);
          }
        }
        return null;
      } finally {
        clearTimeout(timer);
        abortSignal?.removeEventListener('abort', onParentAbort);
      }
    } catch {
      return null;
    }
  };

  // Always try the full-resolution source URL first; only fall back to thumbnail if unreachable
  let downloadedBuffer = await downloadCandidateImage(candidate.url);
  if (!downloadedBuffer && candidate.thumbUrl && candidate.thumbUrl !== candidate.url && !abortSignal?.aborted) {
    downloadedBuffer = await downloadCandidateImage(candidate.thumbUrl);
  }
  if (abortSignal?.aborted) {
    throw new Error('Pipeline terminated by user.');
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
      bbox: [0, 0, 0, 0],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: 'download_stream_unreachable',
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }

  // Decode actual image dimensions with Sharp (auto-oriented EXIF)
  let origW = candidate.width;
  let origH = candidate.height;
  try {
    const meta = await sharp(downloadedBuffer).rotate().metadata();
    if (!meta.width || !meta.height) {
      throw new Error('Corrupt or unsupported image binary');
    }
    origW = meta.width;
    origH = meta.height;
  } catch {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: 0,
      height: 0,
      blurScore: 0,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0, 0, 0, 0],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: 'invalid_image_binary',
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }

  if (Math.min(origW, origH) < 256) {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: origW,
      height: origH,
      blurScore: 0,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0, 0, 0, 0],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: `resolution_too_low (${origW}x${origH})`,
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }

  // Exact SHA-256 deduplication
  const contentHash = crypto.createHash('sha256').update(downloadedBuffer).digest('hex');
  if (seenSha256.has(contentHash)) {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: origW,
      height: origH,
      blurScore: 0,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0, 0, 0, 0],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: 'duplicate_sha256',
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }
  seenSha256.add(contentHash);

  // Perceptual dHash near-duplicate check
  let dhash = 0n;
  try {
    dhash = await computePerceptualDHash(downloadedBuffer);
    if (seenDHashes.some((prev) => hammingDistance64(prev, dhash) <= 4)) {
      return {
        sourceUrl: candidate.url,
        sourceDomain: candidate.domain,
        previewUrl: candidate.thumbUrl,
        filename: safeName,
        width: origW,
        height: origH,
        blurScore: 0,
        samScore: 0,
        samMaskAreaRatio: 0,
        bbox: [0, 0, 0, 0],
        labelClass: params.targetClass,
        qualityStatus: 'rejected',
        rejectReason: 'near_duplicate_dhash',
        verifierMode: 'none',
        buffer: null,
        yoloLabel: '',
      };
    }
    seenDHashes.push(dhash);
  } catch {
    // Continue if dHash fails on edge format
  }

  // Real 2D Laplacian blur check + JPEG normalization (safe against unsupported codecs like HEIC/HEVC)
  let blurScore = 0;
  let normalizedJpeg: Buffer;
  try {
    blurScore = await computeLaplacianBlurVariance(downloadedBuffer);
    if (stageFlags.preprocessEnabled && blurScore < params.blurThreshold) {
      return {
        sourceUrl: candidate.url,
        sourceDomain: candidate.domain,
        previewUrl: candidate.thumbUrl,
        filename: safeName,
        width: origW,
        height: origH,
        blurScore,
        samScore: 0,
        samMaskAreaRatio: 0,
        bbox: [0, 0, 0, 0],
        labelClass: params.targetClass,
        qualityStatus: 'rejected',
        rejectReason: `laplacian_blur_failed (${blurScore} < ${params.blurThreshold})`,
        verifierMode: 'none',
        buffer: null,
        yoloLabel: '',
      };
    }

    normalizedJpeg = await sharp(downloadedBuffer)
      .rotate()
      .jpeg({ quality: 92 })
      .toBuffer();
  } catch {
    return {
      sourceUrl: candidate.url,
      sourceDomain: candidate.domain,
      previewUrl: candidate.thumbUrl,
      filename: safeName,
      width: origW,
      height: origH,
      blurScore: 0,
      samScore: 0,
      samMaskAreaRatio: 0,
      bbox: [0, 0, 0, 0],
      labelClass: params.targetClass,
      qualityStatus: 'rejected',
      rejectReason: 'unsupported_image_codec',
      verifierMode: 'none',
      buffer: null,
      yoloLabel: '',
    };
  }

  if (abortSignal?.aborted) {
    throw new Error('Pipeline terminated by user.');
  }

  if (stageFlags.watermarkFilterEnabled && params.detectWatermarkOverlay !== false) {
    const pixelWatermarkReason = await detectPixelWatermarkOverlay(normalizedJpeg);
    if (pixelWatermarkReason) {
      return {
        sourceUrl: candidate.url,
        sourceDomain: candidate.domain,
        previewUrl: candidate.thumbUrl,
        filename: safeName,
        width: origW,
        height: origH,
        blurScore,
        samScore: 0,
        samMaskAreaRatio: 0,
        bbox: [0, 0, 0, 0],
        labelClass: params.targetClass,
        qualityStatus: 'rejected',
        rejectReason: pixelWatermarkReason,
        verifierMode: 'none',
        buffer: null,
        yoloLabel: '',
      };
    }
  }

  const detectorMode = params.detectorMode || 'local_python_worker';
  let rawBBox: [number, number, number, number] = [0, 0, 0, 0];
  let samScore = 0;
  let areaRatio = 0;
  let verifierMode: 'local_python_worker' | 'colab_sam3_cuda' | 'gemini_vision' | 'none' = 'none';
  let borderlineForReview = false;
  let borderlineReason: string | null = null;

  const evaluateActiveLearningBorderline = async (
    currentScore: number,
    currentArea: number,
    currentBBox: [number, number, number, number],
    currentRejectReason: string | null
  ): Promise<{
    action: 'pass' | 'review' | 'reject';
    score: number;
    area: number;
    bbox: [number, number, number, number];
    verifier: 'local_python_worker' | 'colab_sam3_cuda' | 'gemini_vision' | 'none';
    reason: string | null;
  }> => {
    if (!stageFlags.activeLearningEnabled) {
      return {
        action: 'reject',
        score: currentScore,
        area: currentArea,
        bbox: currentBBox,
        verifier: verifierMode,
        reason: currentRejectReason,
      };
    }

    const reviewMin = Math.max(
      0.15,
      Math.min(params.samConfidenceThreshold - 0.02, Number(params.reviewMinConfidence ?? 0.4))
    );
    const hasBBox = currentBBox[2] > 0.02 && currentBBox[3] > 0.02;
    const isBorderline =
      hasBBox &&
      currentScore >= reviewMin &&
      currentScore < params.samConfidenceThreshold &&
      currentArea >= params.minAreaRatio * 0.7 &&
      currentArea <= Math.min(0.98, params.maxAreaRatio + 0.08);

    if (!isBorderline) {
      return {
        action: 'reject',
        score: currentScore,
        area: currentArea,
        bbox: currentBBox,
        verifier: verifierMode,
        reason: currentRejectReason,
      };
    }

    // Optional secondary Gemini Vision verifier on borderline SAM scores
    if (
      params.secondaryVerifyGemini !== false &&
      process.env.GEMINI_API_KEY &&
      detectorMode !== 'gemini_vision'
    ) {
      const gem = await verifyWithGeminiVision(
        normalizedJpeg,
        'image/jpeg',
        params.targetClass
      );
      if (gem.ok && gem.containsObject && gem.isSharpAndClean) {
        const gemArea = Math.round(gem.bbox[2] * gem.bbox[3] * 1000) / 1000;
        if (gem.confidence >= params.samConfidenceThreshold) {
          return {
            action: 'pass',
            score: Math.round(gem.confidence * 1000) / 1000,
            area: gemArea,
            bbox: gem.bbox,
            verifier: 'gemini_vision',
            reason: null,
          };
        }
      }
    }

    if (params.queueBorderlineForReview !== false) {
      return {
        action: 'review',
        score: currentScore,
        area: currentArea,
        bbox: currentBBox,
        verifier: verifierMode,
        reason: `active_learning_review (score=${currentScore.toFixed(2)} in ${reviewMin.toFixed(2)}–${params.samConfidenceThreshold.toFixed(2)})`,
      };
    }

    return {
      action: 'reject',
      score: currentScore,
      area: currentArea,
      bbox: currentBBox,
      verifier: verifierMode,
      reason: currentRejectReason,
    };
  };

  if (stageFlags.samEnabled) {
    if (detectorMode === 'local_python_worker') {
      const localRes = await sharedLocalPythonWorker.verify({
        imageBytes: normalizedJpeg,
        targetClass: params.targetClass,
        samModel: params.samModel || 'auto',
        confidenceThreshold: params.samConfidenceThreshold,
        minAreaRatio: params.minAreaRatio,
        maxAreaRatio: params.maxAreaRatio,
        hfToken: params.hfToken,
        abortSignal,
      });
      if (!localRes.ok) {
        throw new Error(localRes.error || 'Local Python GPU worker inference failed.');
      }
      verifierMode = 'local_python_worker';
      samScore = localRes.samScore;
      areaRatio = localRes.areaRatio;
      rawBBox = localRes.bbox;

      if (!localRes.passed) {
        const alRes = await evaluateActiveLearningBorderline(
          samScore,
          areaRatio,
          rawBBox,
          localRes.rejectReason || 'sam3_quality_gate_rejected'
        );
        if (alRes.action === 'reject') {
          return {
            sourceUrl: candidate.url,
            sourceDomain: candidate.domain,
            previewUrl: candidate.thumbUrl,
            filename: safeName,
            width: origW,
            height: origH,
            blurScore,
            samScore,
            samMaskAreaRatio: areaRatio,
            bbox: rawBBox,
            labelClass: params.targetClass,
            qualityStatus: 'rejected',
            rejectReason: alRes.reason,
            verifierMode,
            buffer: null,
            yoloLabel: '',
          };
        }
        samScore = alRes.score;
        areaRatio = alRes.area;
        rawBBox = alRes.bbox;
        verifierMode = alRes.verifier;
        if (alRes.action === 'review') {
          borderlineForReview = true;
          borderlineReason = alRes.reason;
        }
      }
    } else if (detectorMode === 'colab_sam3_cuda') {
      if (!params.colabWorkerUrl) {
        throw new Error(
          'SAM 3.1 CUDA Worker URL is not configured. Add your Colab tunnel URL in the "SAM 3.1 Detect" node or switch Detector Engine to Local Python GPU Worker / Gemini Vision.'
        );
      }
      const remote = await verifyWithRemoteColabSam31(
        params.colabWorkerUrl,
        normalizedJpeg,
        'image/jpeg',
        params,
        abortSignal
      );
      if (!remote.reachable) {
        throw new Error(remote.error);
      }
      verifierMode = 'colab_sam3_cuda';
      samScore = remote.samScore;
      areaRatio = remote.areaRatio;
      rawBBox = remote.bbox;

      if (!remote.ok) {
        const alRes = await evaluateActiveLearningBorderline(
          samScore,
          areaRatio,
          rawBBox,
          remote.rejectReason || 'sam3_quality_gate_rejected'
        );
        if (alRes.action === 'reject') {
          return {
            sourceUrl: candidate.url,
            sourceDomain: candidate.domain,
            previewUrl: candidate.thumbUrl,
            filename: safeName,
            width: origW,
            height: origH,
            blurScore,
            samScore,
            samMaskAreaRatio: areaRatio,
            bbox: rawBBox,
            labelClass: params.targetClass,
            qualityStatus: 'rejected',
            rejectReason: alRes.reason,
            verifierMode,
            buffer: null,
            yoloLabel: '',
          };
        }
        samScore = alRes.score;
        areaRatio = alRes.area;
        rawBBox = alRes.bbox;
        verifierMode = alRes.verifier;
        if (alRes.action === 'review') {
          borderlineForReview = true;
          borderlineReason = alRes.reason;
        }
      }
    } else {
      // Explicit Gemini Vision object detection mode (no dummy fallback)
      const gem = await verifyWithGeminiVision(
        normalizedJpeg,
        'image/jpeg',
        params.targetClass
      );
      if (!gem.ok) {
        return {
          sourceUrl: candidate.url,
          sourceDomain: candidate.domain,
          previewUrl: candidate.thumbUrl,
          filename: safeName,
          width: origW,
          height: origH,
          blurScore,
          samScore: 0,
          samMaskAreaRatio: 0,
          bbox: [0, 0, 0, 0],
          labelClass: params.targetClass,
          qualityStatus: 'rejected',
          rejectReason: `vision_gate_error (${gem.error})`,
          verifierMode: 'gemini_vision',
          buffer: null,
          yoloLabel: '',
        };
      }

      verifierMode = 'gemini_vision';
      samScore = Math.round(gem.confidence * 1000) / 1000;
      rawBBox = gem.bbox;
      areaRatio = Math.round(gem.bbox[2] * gem.bbox[3] * 1000) / 1000;

      let rejectReason: string | null = null;
      if (!gem.containsObject) rejectReason = 'object_not_detected';
      else if (!gem.isSharpAndClean) rejectReason = 'vision_subject_unclear_or_watermarked';
      else if (gem.confidence < params.samConfidenceThreshold) {
        rejectReason = `confidence_below_gate (${gem.confidence.toFixed(2)} < ${params.samConfidenceThreshold})`;
      } else if (areaRatio < params.minAreaRatio || areaRatio > params.maxAreaRatio) {
        rejectReason = `bbox_scale_out_of_bounds (${areaRatio.toFixed(2)})`;
      }

      if (rejectReason) {
        const alRes = await evaluateActiveLearningBorderline(
          samScore,
          areaRatio,
          rawBBox,
          rejectReason
        );
        if (alRes.action === 'reject') {
          return {
            sourceUrl: candidate.url,
            sourceDomain: candidate.domain,
            previewUrl: candidate.thumbUrl,
            filename: safeName,
            width: origW,
            height: origH,
            blurScore,
            samScore,
            samMaskAreaRatio: areaRatio,
            bbox: rawBBox,
            labelClass: params.targetClass,
            qualityStatus: 'rejected',
            rejectReason: alRes.reason,
            verifierMode,
            buffer: null,
            yoloLabel: '',
          };
        }
        if (alRes.action === 'review') {
          borderlineForReview = true;
          borderlineReason = alRes.reason;
        }
      }
    }
  }

  // Physical resize/crop and bounding box coordinate transformation
  let finalBuffer: Buffer = normalizedJpeg;
  let finalW = origW;
  let finalH = origH;
  let finalBBox = rawBBox;

  if (stageFlags.preprocessEnabled) {
    const processed = await preprocessAndRemapBBox(
      normalizedJpeg,
      origW,
      origH,
      rawBBox,
      params.resizeWidth || 640,
      params.resizeHeight || 640,
      params.cropMode || 'letterbox'
    );
    if (!processed) {
      return {
        sourceUrl: candidate.url,
        sourceDomain: candidate.domain,
        previewUrl: candidate.thumbUrl,
        filename: safeName,
        width: origW,
        height: origH,
        blurScore,
        samScore,
        samMaskAreaRatio: areaRatio,
        bbox: rawBBox,
        labelClass: params.targetClass,
        qualityStatus: 'rejected',
        rejectReason: 'object_clipped_outside_crop',
        verifierMode,
        buffer: null,
        yoloLabel: '',
      };
    }
    finalBuffer = processed.outputBuffer;
    finalW = processed.width;
    finalH = processed.height;
    finalBBox = processed.bbox;
  }

  const finalAreaRatio =
    verifierMode !== 'none' && finalBBox[2] > 0 && finalBBox[3] > 0
      ? Math.round(finalBBox[2] * finalBBox[3] * 1000) / 1000
      : 0;
  const yoloLabel =
    verifierMode !== 'none' && finalBBox[2] > 0 && finalBBox[3] > 0
      ? `0 ${finalBBox[0].toFixed(6)} ${finalBBox[1].toFixed(6)} ${finalBBox[2].toFixed(6)} ${finalBBox[3].toFixed(6)}\n`
      : '';

  return {
    sourceUrl: candidate.url,
    sourceDomain: candidate.domain,
    previewUrl: candidate.thumbUrl,
    filename: safeName,
    width: finalW,
    height: finalH,
    blurScore,
    samScore,
    samMaskAreaRatio: finalAreaRatio,
    bbox: finalBBox,
    labelClass: params.targetClass,
    qualityStatus: borderlineForReview ? 'review' : 'passed',
    rejectReason: borderlineForReview ? borderlineReason : null,
    verifierMode,
    buffer: finalBuffer,
    yoloLabel,
  };
}

/**
 * Generates real Sharp-transformed augmented dataset variants (horizontal flip,
 * brightness/contrast jitter, slight rotation) with exact normalized YOLO bbox remapping.
 */
export async function generateAugmentedVariants(
  base: EvaluatedCandidate,
  params: PipelineStrategyParams
): Promise<EvaluatedCandidate[]> {
  if (base.qualityStatus !== 'passed' || !base.buffer) return [];

  const ops: Array<'flip' | 'bright' | 'rotate'> = [];
  if (params.augmentFlip !== false) ops.push('flip');
  if (params.augmentBrightness !== false) ops.push('bright');
  if (params.augmentRotate === true) ops.push('rotate');
  if (ops.length === 0) return [];

  const maxVariants = Math.max(1, Math.min(3, Number(params.augmentMultiplier ?? 2)));
  const chosenOps = ops.slice(0, maxVariants);
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const [cx, cy, bw, bh] = base.bbox;
  const hasBBox = base.verifierMode !== 'none' && bw > 0 && bh > 0;
  const results: EvaluatedCandidate[] = [];

  for (const op of chosenOps) {
    try {
      let augBuffer: Buffer;
      let augBBox: [number, number, number, number] = [...base.bbox];

      if (op === 'flip') {
        augBuffer = await sharp(base.buffer).flop().jpeg({ quality: 92 }).toBuffer();
        if (hasBBox) {
          augBBox = [clamp(1 - cx, 0.01, 0.99), cy, bw, bh];
        }
      } else if (op === 'bright') {
        augBuffer = await sharp(base.buffer)
          .modulate({ brightness: 1.12, saturation: 1.08 })
          .linear(1.06, -4)
          .jpeg({ quality: 92 })
          .toBuffer();
      } else {
        const angleDeg = 7;
        const rad = (angleDeg * Math.PI) / 180;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);
        augBuffer = await sharp(base.buffer)
          .rotate(angleDeg, { background: { r: 114, g: 114, b: 114 } })
          .resize(base.width, base.height, {
            fit: 'cover',
            position: 'centre',
          })
          .jpeg({ quality: 92 })
          .toBuffer();

        if (hasBBox) {
          const corners = [
            [cx - bw / 2 - 0.5, cy - bh / 2 - 0.5],
            [cx + bw / 2 - 0.5, cy - bh / 2 - 0.5],
            [cx - bw / 2 - 0.5, cy + bh / 2 - 0.5],
            [cx + bw / 2 - 0.5, cy + bh / 2 - 0.5],
          ];
          let minX = 1;
          let maxX = 0;
          let minY = 1;
          let maxY = 0;
          for (const [rx, ry] of corners) {
            const nx = clamp(rx * cosA - ry * sinA + 0.5, 0.01, 0.99);
            const ny = clamp(rx * sinA + ry * cosA + 0.5, 0.01, 0.99);
            if (nx < minX) minX = nx;
            if (nx > maxX) maxX = nx;
            if (ny < minY) minY = ny;
            if (ny > maxY) maxY = ny;
          }
          augBBox = [
            (minX + maxX) / 2,
            (minY + maxY) / 2,
            clamp(maxX - minX, 0.02, 0.98),
            clamp(maxY - minY, 0.02, 0.98),
          ];
        }
      }

      const augArea =
        hasBBox && augBBox[2] > 0 && augBBox[3] > 0
          ? Math.round(augBBox[2] * augBBox[3] * 1000) / 1000
          : 0;
      const augYolo =
        hasBBox && augBBox[2] > 0 && augBBox[3] > 0
          ? `0 ${augBBox[0].toFixed(6)} ${augBBox[1].toFixed(6)} ${augBBox[2].toFixed(6)} ${augBBox[3].toFixed(6)}\n`
          : '';

      results.push({
        ...base,
        filename: base.filename.replace(/\.jpg$/i, `_aug_${op}.jpg`),
        bbox: augBBox,
        samMaskAreaRatio: augArea,
        buffer: augBuffer,
        yoloLabel: augYolo,
      });
    } catch {
      // Skip individual augmentation failure cleanly
    }
  }
  return results;
}

/**
 * Deterministic proportional train/val/test assignment for zero-indexed passed sample `idx`.
 */
export function assignDatasetSplit(
  idx: number,
  trainRatio = 80,
  valRatio = 15,
  testRatio = 5
): 'train' | 'val' | 'test' {
  const t = Math.max(0, Number(trainRatio) || 0);
  const v = Math.max(0, Number(valRatio) || 0);
  const te = Math.max(0, Number(testRatio) || 0);
  const total = t + v + te;
  if (total <= 0) return 'train';

  // Cumulative proportional threshold matching across every 20/100 step window
  const cycle = Math.max(1, Math.round(total));
  const pos = idx % cycle;
  const valStep = v > 0 ? Math.max(1, Math.round(cycle * (v / total))) : 0;
  const testStep = te > 0 ? Math.max(1, Math.round(cycle * (te / total))) : 0;
  const trainCount = Math.max(0, cycle - valStep - testStep);

  // Interleave val and test evenly rather than dumping all at the very end of small runs
  if (te > 0 && pos === cycle - 1) return 'test';
  if (testStep > 1 && pos % Math.max(2, Math.floor(cycle / testStep)) === Math.max(1, Math.floor(cycle / testStep) - 1)) {
    return 'test';
  }
  if (valStep > 0 && pos >= trainCount && pos < trainCount + valStep) {
    return 'val';
  }
  return 'train';
}

export function buildYoloDataYaml(targetClass: string, splitEnabled: boolean): string {
  const safeClass = targetClass.replace(/'/g, "''").trim() || 'object';
  if (splitEnabled) {
    return [
      'path: .',
      'train: train/images',
      'val: val/images',
      'test: test/images',
      '',
      'nc: 1',
      `names: ['${safeClass}']`,
      '',
    ].join('\n');
  }
  return [
    'path: .',
    'train: images',
    'val: images',
    '',
    'nc: 1',
    `names: ['${safeClass}']`,
    '',
  ].join('\n');
}
