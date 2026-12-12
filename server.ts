import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { isPostgresConfigured } from './src/db/index.ts';
import { maskAccessKey, repo, tryDecryptSecret } from './src/db/repository.ts';
import {
  type AuthenticatedRequest,
  createSessionToken,
  hashPassword,
  requireAuth,
  verifyPassword,
} from './src/server/auth.ts';
import {
  type ColabExportParams,
  generateColabNotebookJson,
  generateColabPythonScript,
} from './src/server/colabTemplate.ts';
import {
  deleteObjectsFromRustfs,
  getRustfsObjectBytes,
  listRustfsDatasetObjects,
  normalizeRustfsEndpoint,
  type ParsedRustfsObject,
  type RustfsConnection,
  testRustfsConnection,
  uploadDatasetArtifactToRustfs,
} from './src/server/rustfs.ts';
import {
  assignDatasetSplit,
  buildYoloDataYaml,
  type EvaluatedCandidate,
  evaluateCandidate,
  generateAugmentedVariants,
  getActiveSearchQuery,
  type PipelineStageFlags,
  type PipelineStrategyParams,
  searchImagesBatch,
  testColabWorkerHealth,
  testSearxngEndpoint,
} from './src/server/scraper.ts';
import {
  checkHuggingFaceSamStatus,
  checkLocalPythonEnvironment,
  sharedLocalPythonWorker,
} from './src/server/localPythonWorker.ts';
import {
  ensureLocalSearxngRunning,
  getLocalSearxngStatus,
  isLocalSearxngInstalled,
} from './src/server/localSearxng.ts';
import { validateExternalImageUrl, validateServiceEndpointUrl } from './src/server/ssrf.ts';

const EXPORTS_DIR = path.resolve(process.cwd(), '.data', 'exports');

function sanitizeNodesForStorage(nodesRaw: unknown) {
  if (!Array.isArray(nodesRaw)) return [];
  return nodesRaw.map((node) => {
    if (!node || typeof node !== 'object') return node;
    const n = node as { config?: Record<string, unknown> };
    if (
      !n.config ||
      typeof n.config !== 'object' ||
      (!('hfToken' in n.config) && !('roboflowApiKey' in n.config))
    ) {
      return node;
    }
    const { hfToken: _omitHf, roboflowApiKey: _omitRf, ...cleanConfig } = n.config;
    return { ...node, config: cleanConfig };
  });
}

function sanitizeStrategyForStorage(strategyRaw: unknown) {
  if (!strategyRaw || typeof strategyRaw !== 'object') return {};
  const { hfToken: _omitHf, roboflowApiKey: _omitRf, ...clean } = strategyRaw as Record<
    string,
    unknown
  >;
  return clean;
}

const PORT = 3000;

interface ServerLogEntry {
  id: number;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
}

const serverEventLogs: ServerLogEntry[] = [];
let nextServerLogId = 1;

function redactSensitiveText(input: string): string {
  return input
    .replace(/hf_[a-zA-Z0-9]{12,}/g, 'hf_***')
    .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer ***')
    .replace(/(secretKey|password|apiKey|token)\s*[:=]\s*\S+/gi, '$1=***');
}

function recordServerLog(
  source: string,
  level: 'info' | 'warn' | 'error',
  message: string
): void {
  serverEventLogs.push({
    id: nextServerLogId++,
    timestamp: new Date().toISOString(),
    level,
    source,
    message: redactSensitiveText(message).slice(0, 600),
  });
  if (serverEventLogs.length > 300) {
    serverEventLogs.shift();
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  recordServerLog(
    'server',
    'info',
    `Scrapedia backend initialized (${isPostgresConfigured() ? 'PostgreSQL' : 'Local Workspace Store'})`
  );

  // ==========================================
  // 1. Authentication (Username & Password)
  // ==========================================
  app.post('/api/auth/register', async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const confirmPassword = req.body?.confirmPassword;

      if (name.length < 2 || name.length > 80) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }
      if (!/^[a-zA-Z0-9_.+@-]{3,64}$/.test(username)) {
        res.status(400).json({
          error:
            'Username or email must be 3–64 characters using letters, numbers, @, dots, underscores, or hyphens.',
        });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }
      if (confirmPassword !== undefined && password !== String(confirmPassword)) {
        res.status(400).json({ error: 'Password and confirm password do not match.' });
        return;
      }

      const existing = await repo.findUserByUsername(username);
      if (existing) {
        res.status(409).json({ error: 'Username or email is already registered.' });
        return;
      }

      const passwordHash = hashPassword(password);
      const user = await repo.createUser(username, passwordHash, name);
      const token = createSessionToken({
        uid: user.id,
        username: user.username,
        role: user.role,
      });

      res.status(201).json({
        token,
        user: {
          id: user.id,
          name: user.name || user.username,
          username: user.username,
          role: user.role,
        },
      });
    } catch (err) {
      console.error('Register error:', err);
      const pgCode =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
      if (pgCode === '23505') {
        res.status(409).json({ error: 'Username or email is already registered.' });
        return;
      }
      res.status(500).json({ error: 'Failed to create account. Please try again.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');

      if (!username || !password) {
        res.status(400).json({ error: 'Username and password are required.' });
        return;
      }

      const user = await repo.findUserByUsername(username);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }

      const token = createSessionToken({
        uid: user.id,
        username: user.username,
        role: user.role,
      });

      res.json({
        token,
        user: {
          id: user.id,
          name: user.name || user.username,
          username: user.username,
          role: user.role,
        },
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Sign in failed.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      user: req.user,
      storageBackend: isPostgresConfigured() ? 'postgresql-drizzle' : 'local-workspace-store',
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/health/db', async (_req, res) => {
    try {
      if (!isPostgresConfigured()) {
        res.json({ ok: true, backend: 'local-workspace-store' });
        return;
      }
      await repo.findUserById(0);
      res.json({ ok: true, backend: 'postgresql-drizzle' });
    } catch (err) {
      res.status(500).json({
        ok: false,
        backend: 'postgresql-drizzle',
        error: err instanceof Error ? err.message : 'Database connection error',
      });
    }
  });

  // ==========================================
  // 2. Pipelines (Protected)
  // ==========================================
  app.get('/api/pipelines', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const list = await repo.listPipelines(req.user!.id);
      res.json({ pipelines: list });
    } catch (err) {
      console.error('List pipelines failed:', err);
      res.status(500).json({ error: 'Could not load pipelines.' });
    }
  });

  app.post('/api/pipelines', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.body?.name || 'Untitled Project').slice(0, 120);
      const targetClass = String(req.body?.targetClass || 'object').slice(0, 80);
      const targetCount = Math.min(10000, Math.max(1, Number(req.body?.targetCount || 500)));
      const activeVersion = String(req.body?.activeVersion || 'v1')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '')
        .slice(0, 24) || 'v1';
      const versionsJson = Array.isArray(req.body?.versionsJson)
        ? (req.body.versionsJson as string[]).filter((v) => typeof v === 'string' && v.trim())
        : undefined;
      const saved = await repo.savePipeline(req.user!.id, {
        id: req.body?.id ? Number(req.body.id) : undefined,
        name,
        targetClass,
        targetCount,
        activeVersion,
        versionsJson,
        nodesJson: sanitizeNodesForStorage(req.body?.nodesJson),
        edgesJson: req.body?.edgesJson || [],
        strategyConfigJson: sanitizeStrategyForStorage(req.body?.strategyConfigJson),
        rustfsConfigId: req.body?.rustfsConfigId ? Number(req.body.rustfsConfigId) : null,
      });
      res.json({ pipeline: saved });
    } catch (err) {
      console.error('Save pipeline failed:', err);
      res.status(500).json({ error: 'Could not save project.' });
    }
  });

  app.post('/api/pipelines/:id/versions', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const pipelineId = Number(req.params.id);
      const version = String(req.body?.version || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '')
        .slice(0, 24);
      if (!pipelineId || !version) {
        res.status(400).json({ error: 'Valid project ID and version name are required.' });
        return;
      }
      const updated = await repo.setPipelineVersion(req.user!.id, pipelineId, version, true);
      if (!updated) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      res.json({ pipeline: updated });
    } catch (err) {
      console.error('Switch/create project version error:', err);
      res.status(500).json({ error: 'Failed to update project version.' });
    }
  });

  app.delete('/api/pipelines/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const pipelineId = Number(req.params.id);
      const proj = await repo.getPipeline(req.user!.id, pipelineId);
      if (!proj) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      const { deleted, objectKeys } = await repo.deletePipeline(req.user!.id, pipelineId);
      let rustfsCleaned = 0;
      if (deleted && objectKeys.length > 0) {
        const rustfsConn = await resolveRustfsConnection(req.user!.id, proj.rustfsConfigId, {
          searchQuery: '',
          targetClass: proj.targetClass,
          targetCount: proj.targetCount,
          batchSize: 1,
          maxIterations: 1,
          resizeWidth: 640,
          resizeHeight: 640,
          cropMode: 'letterbox',
          blurThreshold: 110,
          samModel: 'sam3.1_hiera_large',
          samConfidenceThreshold: 0.82,
          minAreaRatio: 0.08,
          maxAreaRatio: 0.88,
          strategyMode: 'multi_angle_industrial',
        });
        if (rustfsConn) {
          const s3Res = await deleteObjectsFromRustfs(rustfsConn, objectKeys);
          rustfsCleaned = s3Res.deletedCount;
        }
      }
      res.json({ deleted, rustfsCleaned });
    } catch (err) {
      console.error('Delete pipeline failed:', err);
      res.status(500).json({ error: 'Failed to delete project.' });
    }
  });

  // ==========================================
  // 3. RustFS Storage Configurations (Protected)
  // ==========================================
  app.get('/api/rustfs-configs', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const rows = await repo.listRustfsConfigs(req.user!.id);
      res.json({
        configs: rows.map((c) => {
          const dec = tryDecryptSecret(c.secretKeyEncrypted);
          return {
            id: c.id,
            name: c.name,
            endpoint: c.endpoint,
            region: c.region,
            bucket: c.bucket,
            accessKeyMasked: maskAccessKey(c.accessKey),
            prefix: c.prefix,
            useSsl: c.useSsl,
            needsKeyReentry: !dec.ok,
            createdAt: c.createdAt,
          };
        }),
      });
    } catch (err) {
      console.error('List RustFS configs error:', err);
      res.status(500).json({ error: 'Failed to list RustFS storage configurations.' });
    }
  });

  app.post('/api/rustfs-configs', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.body?.name || 'Primary RustFS').slice(0, 80);
      const rawEndpoint = String(req.body?.endpoint || '').trim();
      const region = String(req.body?.region || 'us-east-1').trim() || 'us-east-1';
      const bucket = String(req.body?.bucket || '').trim();
      const accessKey = String(req.body?.accessKey || '').trim();
      const secretKey = String(req.body?.secretKey || '').trim();
      const prefix = String(req.body?.prefix || 'datasets/').trim();

      if (!rawEndpoint || !bucket || !accessKey || !secretKey) {
        res.status(400).json({
          error: 'Endpoint, bucket, access key, and secret key are required.',
        });
        return;
      }

      const endpoint = normalizeRustfsEndpoint(rawEndpoint);
      const useSsl = Boolean(req.body?.useSsl ?? endpoint.startsWith('https://'));

      const saved = await repo.saveRustfsConfig(req.user!.id, {
        name,
        endpoint,
        region,
        bucket,
        accessKey,
        secretKey,
        prefix,
        useSsl,
      });

      res.status(201).json({
        config: {
          id: saved.id,
          name: saved.name,
          endpoint: saved.endpoint,
          region: saved.region,
          bucket: saved.bucket,
          accessKeyMasked: maskAccessKey(saved.accessKey),
          prefix: saved.prefix,
          useSsl: saved.useSsl,
          needsKeyReentry: false,
          createdAt: saved.createdAt,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save RustFS configuration.';
      res.status(400).json({ error: message });
    }
  });

  app.put('/api/rustfs-configs/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: 'Invalid configuration ID.' });
        return;
      }
      const existing = await repo.getRustfsConfig(req.user!.id, id);
      if (!existing) {
        res.status(404).json({ error: 'RustFS configuration not found.' });
        return;
      }

      const rawEndpoint =
        req.body?.endpoint !== undefined ? String(req.body.endpoint).trim() : existing.endpoint;
      const endpoint = normalizeRustfsEndpoint(rawEndpoint);
      const name =
        req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 80) : existing.name;
      const region =
        req.body?.region !== undefined
          ? String(req.body.region).trim() || 'us-east-1'
          : existing.region;
      const bucket =
        req.body?.bucket !== undefined ? String(req.body.bucket).trim() : existing.bucket;
      const accessKey =
        req.body?.accessKey !== undefined ? String(req.body.accessKey).trim() : existing.accessKey;
      const secretKey =
        req.body?.secretKey !== undefined ? String(req.body.secretKey).trim() : '';
      const prefix =
        req.body?.prefix !== undefined ? String(req.body.prefix).trim() : existing.prefix;

      if (!bucket || !accessKey) {
        res.status(400).json({ error: 'Bucket and access key cannot be empty.' });
        return;
      }

      const existingDec = tryDecryptSecret(existing.secretKeyEncrypted);
      if (!secretKey && !existingDec.ok) {
        res.status(400).json({
          error: 'Secret key is required because the previous stored secret key could not be decrypted.',
        });
        return;
      }

      const updated = await repo.updateRustfsConfig(req.user!.id, id, {
        name: name || existing.name,
        endpoint,
        region,
        bucket,
        accessKey,
        secretKey: secretKey || undefined,
        prefix,
        useSsl: endpoint.startsWith('https://'),
      });
      if (!updated) {
        res.status(404).json({ error: 'RustFS configuration not found.' });
        return;
      }
      const dec = tryDecryptSecret(updated.secretKeyEncrypted);
      res.json({
        config: {
          id: updated.id,
          name: updated.name,
          endpoint: updated.endpoint,
          region: updated.region,
          bucket: updated.bucket,
          accessKeyMasked: maskAccessKey(updated.accessKey),
          prefix: updated.prefix,
          useSsl: updated.useSsl,
          needsKeyReentry: !dec.ok,
          createdAt: updated.createdAt,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update RustFS configuration.';
      res.status(400).json({ error: message });
    }
  });

  app.delete('/api/rustfs-configs/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const ok = await repo.deleteRustfsConfig(req.user!.id, id);
      res.json({ deleted: ok });
    } catch {
      res.status(500).json({ error: 'Failed to delete configuration.' });
    }
  });

  app.get('/api/rustfs-configs/env-status', (_req, res) => {
    const configured = Boolean(
      process.env.RUSTFS_ENDPOINT &&
        process.env.RUSTFS_ACCESS_KEY &&
        process.env.RUSTFS_SECRET_KEY
    );
    res.json({
      configured,
      endpoint: configured ? process.env.RUSTFS_ENDPOINT || null : null,
      bucket: process.env.RUSTFS_BUCKET || null,
    });
  });

  app.post('/api/rustfs-configs/test-env', async (req, res) => {
    const conn = await resolveRustfsConnection(null, null, {
      searchQuery: '',
      targetClass: '',
      targetCount: 1,
      batchSize: 1,
      maxIterations: 1,
      resizeWidth: 640,
      resizeHeight: 640,
      cropMode: 'letterbox',
      blurThreshold: 110,
      samModel: 'sam3.1_hiera_large',
      samConfidenceThreshold: 0.82,
      minAreaRatio: 0.08,
      maxAreaRatio: 0.88,
      strategyMode: 'multi_angle_industrial',
      rustfsBucket: typeof req.body?.bucket === 'string' ? req.body.bucket : undefined,
      rustfsPrefix: typeof req.body?.prefix === 'string' ? req.body.prefix : undefined,
    });
    if (!conn) {
      res.json({ ok: false, message: 'No RustFS environment variables configured.' });
      return;
    }
    const result = await testRustfsConnection(conn);
    res.json(result);
  });

  app.post('/api/rustfs-configs/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      let conn: RustfsConnection;
      if (req.body?.configId) {
        const stored = await repo.getRustfsConfig(req.user!.id, Number(req.body.configId));
        if (!stored) {
          res.json({ ok: false, message: 'Saved RustFS configuration not found.' });
          return;
        }
        const dec = tryDecryptSecret(stored.secretKeyEncrypted);
        if (!dec.ok) {
          res.json({
            ok: false,
            needsKeyReentry: true,
            message:
              'Stored Secret Key could not be decrypted (server encryption key changed). Click "Edit" on this saved target to re-save your Secret Key.',
          });
          return;
        }
        const bucketOverride =
          typeof req.body?.bucket === 'string' && req.body.bucket.trim()
            ? req.body.bucket.trim()
            : stored.bucket;
        conn = {
          endpoint: stored.endpoint,
          region: stored.region,
          bucket: bucketOverride,
          accessKey: stored.accessKey,
          secretKey: dec.value,
          prefix: stored.prefix,
        };
      } else {
        conn = {
          endpoint: String(req.body?.endpoint || ''),
          region: String(req.body?.region || 'us-east-1'),
          bucket: String(req.body?.bucket || ''),
          accessKey: String(req.body?.accessKey || ''),
          secretKey: String(req.body?.secretKey || ''),
          prefix: String(req.body?.prefix || 'datasets/'),
        };
      }
      const result = await testRustfsConnection(conn);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Connection test failed.';
      res.json({ ok: false, message });
    }
  });

  async function resolveRustfsConnection(
    userId: number | null,
    rustfsConfigId: number | null | undefined,
    params: PipelineStrategyParams
  ): Promise<RustfsConnection | null> {
    const overrideBucket = params.rustfsBucket?.trim();
    const overridePrefix = params.rustfsPrefix?.trim();

    if (userId) {
      let stored = rustfsConfigId
        ? await repo.getRustfsConfig(userId, Number(rustfsConfigId))
        : null;
      if (!stored) {
        const allConfigs = await repo.listRustfsConfigs(userId);
        stored = allConfigs[0] ?? null;
      }
      if (stored) {
        const dec = tryDecryptSecret(stored.secretKeyEncrypted);
        const effectiveBucket =
          overrideBucket && overrideBucket !== 'scrapedia-datasets'
            ? overrideBucket
            : overrideBucket || stored.bucket;
        return {
          endpoint: stored.endpoint,
          region: stored.region,
          bucket: stored.bucket && (!overrideBucket || overrideBucket === 'scrapedia-datasets')
            ? stored.bucket
            : effectiveBucket,
          accessKey: stored.accessKey,
          secretKey: dec.value,
          prefix: overridePrefix || stored.prefix,
          decryptError: dec.ok
            ? undefined
            : `Stored Secret Key for "${stored.name}" could not be decrypted after server restart. Open RustFS Storage settings and click Edit to re-enter your Secret Key.`,
        };
      }
    }

    if (
      process.env.RUSTFS_ENDPOINT &&
      process.env.RUSTFS_ACCESS_KEY &&
      process.env.RUSTFS_SECRET_KEY
    ) {
      const envBucket = process.env.RUSTFS_BUCKET || 'scrapedia-datasets';
      return {
        endpoint: process.env.RUSTFS_ENDPOINT,
        region: process.env.RUSTFS_REGION || 'us-east-1',
        bucket:
          overrideBucket && overrideBucket !== 'scrapedia-datasets'
            ? overrideBucket
            : envBucket || overrideBucket || 'scrapedia-datasets',
        accessKey: process.env.RUSTFS_ACCESS_KEY,
        secretKey: process.env.RUSTFS_SECRET_KEY,
        prefix: overridePrefix || 'datasets/',
      };
    }

    return null;
  }

  app.get('/api/detector/status', async (_req, res) => {
    const [localPython, localSearxng] = await Promise.all([
      checkLocalPythonEnvironment('auto'),
      getLocalSearxngStatus(),
    ]);
    res.json({
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      hfTokenEnvConfigured: Boolean((process.env.HF_TOKEN || '').trim()),
      searxngEnvConfigured: Boolean((process.env.SEARXNG_URL || '').trim()) || localSearxng.installed,
      localSearxng,
      localPython,
    });
  });

  app.post('/api/searxng/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    const searxngUrl = typeof req.body?.searxngUrl === 'string' ? req.body.searxngUrl : undefined;
    const searxngEngines =
      typeof req.body?.searxngEngines === 'string' ? req.body.searxngEngines : undefined;
    const result = await testSearxngEndpoint(searxngUrl, searxngEngines);
    res.json(result);
  });

  app.post('/api/sam/test-local', requireAuth, async (req: AuthenticatedRequest, res) => {
    const samModel = typeof req.body?.samModel === 'string' ? req.body.samModel : 'auto';
    const hfToken = typeof req.body?.hfToken === 'string' ? req.body.hfToken : undefined;
    const result = await checkLocalPythonEnvironment(samModel, hfToken);
    res.json(result);
  });

  app.post('/api/sam/hf-status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const hfToken = typeof req.body?.hfToken === 'string' ? req.body.hfToken : undefined;
    const result = await checkHuggingFaceSamStatus(hfToken);
    res.json(result);
  });

  app.post('/api/colab/test-worker', requireAuth, async (req: AuthenticatedRequest, res) => {
    const workerUrl = String(req.body?.workerUrl || '').trim();
    if (!workerUrl) {
      res.status(400).json({ ok: false, message: 'Colab CUDA Worker URL is required.' });
      return;
    }
    const result = await testColabWorkerHealth(workerUrl);
    res.status(result.ok ? 200 : 400).json(result);
  });

  interface GraphNodeInput {
    id: string;
    kind: string;
  }
  interface GraphEdgeInput {
    source: string;
    target: string;
  }

  function resolveGraphAndStageFlags(
    nodesRaw: unknown,
    edgesRaw: unknown
  ): { ok: true; stageFlags: PipelineStageFlags } | { ok: false; error: string } {
    const nodes = Array.isArray(nodesRaw) ? (nodesRaw as GraphNodeInput[]) : [];
    const edges = Array.isArray(edgesRaw) ? (edgesRaw as GraphEdgeInput[]) : [];

    if (nodes.length === 0) {
      return {
        ok: false,
        error: 'Pipeline canvas has no nodes. Add Image Search and Extract & Fetch nodes first.',
      };
    }

    const nodeById = new Map<string, GraphNodeInput>();
    for (const n of nodes) {
      if (n && typeof n.id === 'string' && typeof n.kind === 'string') {
        nodeById.set(n.id, n);
      }
    }

    const searchNodes = nodes.filter((n) => n.kind === 'image_search');
    if (searchNodes.length === 0) {
      return {
        ok: false,
        error: 'An "Image Search" trigger node is required to run the pipeline.',
      };
    }

    const adj = new Map<string, string[]>();
    for (const e of edges) {
      if (!e || typeof e.source !== 'string' || typeof e.target !== 'string') continue;
      if (!adj.has(e.source)) adj.set(e.source, []);
      adj.get(e.source)!.push(e.target);
    }

    const visited = new Set<string>();
    const queue = searchNodes.map((n) => n.id);
    for (const id of queue) visited.add(id);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const nextId of adj.get(curr) || []) {
        if (!visited.has(nextId) && nodeById.has(nextId)) {
          visited.add(nextId);
          queue.push(nextId);
        }
      }
    }

    const reachableKinds = new Set<string>();
    for (const id of visited) {
      const node = nodeById.get(id);
      if (node) reachableKinds.add(node.kind);
    }

    if (!reachableKinds.has('extract_fetch')) {
      return {
        ok: false,
        error: 'Connect "Image Search" to an "Extract & Fetch" node to download images.',
      };
    }

    return {
      ok: true,
      stageFlags: {
        watermarkFilterEnabled: reachableKinds.has('watermark_filter'),
        preprocessEnabled: reachableKinds.has('opencv_preprocess'),
        samEnabled: reachableKinds.has('sam_detect'),
        qualityGateEnabled: reachableKinds.has('quality_gate'),
        activeLearningEnabled: reachableKinds.has('active_learning_gate'),
        augmentationEnabled: reachableKinds.has('data_augmentation'),
        loopEnabled: reachableKinds.has('loop_strategy'),
        packEnabled: reachableKinds.has('yolo_pack'),
        splitEnabled: reachableKinds.has('dataset_split'),
        uploadEnabled: reachableKinds.has('rustfs_upload'),
        archiveExportEnabled: reachableKinds.has('archive_export'),
      },
    };
  }

  const activePipelineRuns = new Map<
    number,
    { userId: number; controller: AbortController; detectorMode: string }
  >();

  // ==========================================
  // 4. Pipeline Execution Engine (SSE Streaming)
  // ==========================================
  async function streamPipelineExecution(
    req: AuthenticatedRequest,
    res: express.Response,
    params: PipelineStrategyParams,
    stageFlags: PipelineStageFlags,
    options: {
      userId: number;
      pipelineId: number;
      datasetVersion: string;
      rustfsConn: RustfsConnection | null;
    }
  ) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch {
        // Ignore broken pipe on client disconnect
      }
    };

    const requestedBatchCap = Math.max(1, Number(params.batchSize || 12));
    const runTargetCap = stageFlags.loopEnabled
      ? Math.max(1, Number(params.targetCount || requestedBatchCap))
      : requestedBatchCap;
    const extractConcurrency = Math.max(
      1,
      Math.min(32, Number(params.extractConcurrency || 12))
    );
    const maxLoopIterations = stageFlags.loopEnabled
      ? Math.max(1, Number(params.maxIterations || 8))
      : 1;
    const detectorMode = params.detectorMode || 'local_python_worker';

    const run = await repo.createScrapeRun(options.userId, {
      pipelineId: options.pipelineId,
      datasetVersion: options.datasetVersion,
      searchQuery: params.searchQuery,
      targetCount: params.targetCount,
      cudaDevice:
        detectorMode === 'local_python_worker'
          ? `local-python:${params.samModel || 'auto'}`
          : detectorMode === 'colab_sam3_cuda'
            ? 'colab-remote-cuda'
            : 'gemini-vision-api',
    });
    const runId = run.id;
    const runController = new AbortController();
    activePipelineRuns.set(runId, {
      userId: options.userId,
      controller: runController,
      detectorMode,
    });

    const onClientClose = () => {
      if (!res.writableEnded) {
        runController.abort();
      }
    };
    req.on('close', onClientClose);
    res.on('close', onClientClose);

    sendEvent('started', { runId, runTargetCap, maxLoopIterations });

    const seenSha256 = new Set<string>();
    const seenDHashes: bigint[] = [];
    const logs: string[] = [];
    const zip = new JSZip();
    const manifestEntries: Array<{
      filename: string;
      split: 'train' | 'val' | 'test' | 'all';
      samScore: number;
      blurScore: number;
      bbox: [number, number, number, number];
      sourceUrl: string;
    }> = [];
    const uploadedPayloadsForRoboflow: Array<{
      filename: string;
      buffer: Buffer;
      yoloLabel: string;
      split: 'train' | 'val' | 'test' | null;
    }> = [];
    const cocoImages: Array<{ id: number; file_name: string; width: number; height: number }> = [];
    const cocoAnnotations: Array<{
      id: number;
      image_id: number;
      category_id: number;
      bbox: [number, number, number, number];
      area: number;
      iscrowd: number;
    }> = [];
    let searchedCount = 0;
    let downloadedCount = 0;
    let preprocessedCount = 0;
    let passedSamCount = 0;
    let uploadedCount = 0;
    let rejectedCount = 0;
    let reviewCount = 0;
    let splitPassedCounter = 0;
    let iterations = 0;

    const pushLog = (msg: string) => {
      const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
      logs.push(line);
      sendEvent('log', { line });
    };

    try {
      recordServerLog(
        `run:${runId}`,
        'info',
        `Started pipeline #${options.pipelineId} (${params.targetClass}, version ${options.datasetVersion}, mode=${detectorMode})`
      );
      pushLog(
        `Starting Scrapedia pipeline for "${params.targetClass}" (run target: ${runTargetCap} / dataset goal: ${params.targetCount} · max loops: ${maxLoopIterations} · stream batch: ${extractConcurrency})`
      );
      pushLog(
        `Active graph stages: Search -> Extract${stageFlags.watermarkFilterEnabled ? ' -> Watermark Filter' : ''}${stageFlags.preprocessEnabled ? ' -> Preprocess(Sharp)' : ''}${stageFlags.samEnabled ? ' -> SAM/Vision Detect' : ''}${stageFlags.qualityGateEnabled ? ' -> Quality Gate' : ''}${stageFlags.activeLearningEnabled ? ' -> Active Learning' : ''}${stageFlags.augmentationEnabled ? ' -> Data Augment' : ''}${stageFlags.packEnabled ? ` -> Pack(${params.annotationFormat || 'yolo_txt'})` : ''}${stageFlags.splitEnabled ? ` -> Split(${params.trainRatio ?? 80}/${params.valRatio ?? 15}/${params.testRatio ?? 5})` : ''}${stageFlags.uploadEnabled ? ' -> RustFS Store' : ''}${stageFlags.archiveExportEnabled ? ' -> Archive Export' : ''}`
      );

      // Strict Pre-Flight Checks (Zero Dummy Fallbacks)
      if (stageFlags.samEnabled) {
        if (detectorMode === 'local_python_worker') {
          const localHealth = await checkLocalPythonEnvironment(
            params.samModel || 'auto',
            params.hfToken
          );
          if (!localHealth.ok) {
            if (localHealth.message.includes('HF_TOKEN')) {
              throw new Error(localHealth.message);
            }
            throw new Error(
              `${localHealth.message} Run the full Scrapedia app inside Google Colab GPU, or switch Detector Engine to Remote Colab Worker URL / Gemini Vision.`
            );
          }
          if (
            localHealth.resolvedModel?.includes('sam3') &&
            !localHealth.weightsCached
          ) {
            const hfCheck = await checkHuggingFaceSamStatus(params.hfToken);
            const targetRepo =
              localHealth.resolvedModel === 'sam3.pt' ? 'facebook/sam3' : 'facebook/sam3.1';
            const repoEntry = hfCheck.repos.find((r) => r.repo === targetRepo);
            if (!hfCheck.tokenProvided) {
              throw new Error(
                `HF_TOKEN tidak terdeteksi! Model wajib SAM 3.1 (${localHealth.resolvedModel}) membutuhkan HF_TOKEN dengan akses repo gated ${targetRepo}.`
              );
            }
            if (!hfCheck.tokenValid) {
              throw new Error(
                `HF_TOKEN tidak valid atau kedaluwarsa di Hugging Face (${hfCheck.summary}).`
              );
            }
            if (
              repoEntry &&
              repoEntry.reachable &&
              !repoEntry.accessGranted &&
              repoEntry.statusCode !== 404
            ) {
              throw new Error(
                `HF_TOKEN terdeteksi (${hfCheck.username || 'authenticated'}), tetapi akses gated repo ${targetRepo} belum disetujui (${repoEntry.note}).`
              );
            }
          }
          pushLog(localHealth.message);
        } else if (detectorMode === 'colab_sam3_cuda') {
          if (!params.colabWorkerUrl?.trim()) {
            throw new Error(
              'Remote Colab Worker URL is not configured in the "SAM 3.1 Detect" node. Paste your Colab tunnel URL or switch Detector Engine to Local Python GPU Worker / Gemini Vision.'
            );
          }
          const workerHealth = await testColabWorkerHealth(params.colabWorkerUrl);
          if (!workerHealth.ok) {
            throw new Error(`Colab SAM 3.1 CUDA worker check failed: ${workerHealth.message}`);
          }
          pushLog(workerHealth.message);
        } else {
          if (!process.env.GEMINI_API_KEY) {
            throw new Error(
              'Detector Engine is set to Gemini Vision, but GEMINI_API_KEY is not configured on the server.'
            );
          }
          pushLog('Detector Engine: Gemini Vision object localization + quality gate.');
        }
      } else {
        pushLog(
          'No SAM 3.1 / Vision Detect node connected — running extraction & preprocessing without object bounding-box detection.'
        );
      }

      if (stageFlags.uploadEnabled) {
        if (!options.rustfsConn) {
          throw new Error(
            '"RustFS Store" node is active in the flow, but no RustFS Endpoint/Access Key/Secret Key are configured.'
          );
        }
        const preflight = await testRustfsConnection(options.rustfsConn);
        const cleanPref = options.rustfsConn.prefix.replace(/^\/+/, '');
        if (!preflight.ok) {
          throw new Error(`RustFS preflight failed: ${preflight.message}`);
        }
        pushLog(
          `RustFS connected -> s3://${options.rustfsConn.bucket}/${cleanPref} (${options.rustfsConn.endpoint})`
        );
      }

      // Validate crawl mode inputs
      const crawlMode = params.crawlMode || 'searxng';
      if (crawlMode === 'local_folder_colab') {
        throw new Error(
          `Crawl mode is set to "Local Folder (Colab)". Web server cannot access your local/Google Drive directory "${params.localFolderPath || '/content/raw_images'}". Export the Colab CUDA script and run it in Google Colab, or switch Crawl Source to Web Search / SearXNG / Seed URLs.`
        );
      }
      if (crawlMode === 'seed_urls' && !params.seedUrlsText?.trim()) {
        throw new Error(
          'Crawl mode is set to "Seed URLs / Directory Index", but no URLs are configured in the Image Search node.'
        );
      }
      if (crawlMode === 'searxng') {
        const searxCheck = await testSearxngEndpoint(params.searxngUrl, params.searxngEngines);
        if (!searxCheck.ok) {
          throw new Error(`SearXNG crawl check failed: ${searxCheck.message}`);
        }
        pushLog(searxCheck.message);
      }

      // Validate Archive Export endpoints / targets before crawling
      if (stageFlags.archiveExportEnabled) {
        if (params.exportWebhookUrl?.trim()) {
          validateServiceEndpointUrl(params.exportWebhookUrl.trim());
        }
        if (
          params.huggingfaceDatasetRepo?.trim() &&
          !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(params.huggingfaceDatasetRepo.trim())
        ) {
          throw new Error(
            'Invalid Hugging Face Dataset Repo format. Expected "username/dataset-name".'
          );
        }
        if (
          params.roboflowProject?.trim() &&
          !/^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)?$/.test(params.roboflowProject.trim())
        ) {
          throw new Error(
            'Invalid Roboflow Project format. Expected "workspace/project" or "project-slug".'
          );
        }
      }

      pushLog(
        `Project dataset version: ${options.datasetVersion} | Crawl source: ${crawlMode}`
      );

      const seenCandidateUrls = new Set<string>();
      for (let iter = 0; iter < maxLoopIterations; iter++) {
        if (runController.signal.aborted || passedSamCount >= runTargetCap) break;
        iterations = iter + 1;

        const activeQuery = getActiveSearchQuery(
          params.searchQuery,
          iter,
          params.strategyMode
        );
        sendEvent('stage', { stage: 'search', iteration: iterations });
        pushLog(
          crawlMode === 'seed_urls'
            ? `Loop ${iterations}: Crawling configured Seed URLs / folder index...`
            : `Loop ${iterations}: Querying image sources (${crawlMode}) for "${activeQuery}"...`
        );
        const candidates = await searchImagesBatch(
          params.searchQuery,
          iter,
          params.strategyMode,
          {
            crawlMode,
            seedUrlsText: params.seedUrlsText,
            searxngUrl: params.searxngUrl,
            searxngEngines: params.searxngEngines,
          }
        );
        if (runController.signal.aborted) break;

        const freshCandidates = candidates.filter((c) => !seenCandidateUrls.has(c.url));
        searchedCount += freshCandidates.length;
        sendEvent('metrics', {
          searchedCount,
          downloadedCount,
          preprocessedCount,
          passedSamCount,
          uploadedCount,
          rejectedCount,
          iterations,
        });
        pushLog(
          `Found ${candidates.length} candidate URLs in loop ${iterations} (${freshCandidates.length} unseen).`
        );

        const remainingNeeded = Math.max(1, runTargetCap - passedSamCount);
        const remainingLoops = Math.max(1, maxLoopIterations - iter);
        const perLoopCandidateCap = stageFlags.loopEnabled
          ? Math.max(
              extractConcurrency * 3,
              Math.ceil((remainingNeeded * 2.5) / remainingLoops)
            )
          : freshCandidates.length;
        const batchSlice = freshCandidates.slice(0, perLoopCandidateCap);

        for (const candidate of batchSlice) {
          if (runController.signal.aborted || passedSamCount >= runTargetCap) break;
          seenCandidateUrls.add(candidate.url);

          sendEvent('stage', { stage: 'extract', iteration: iterations });
          if (stageFlags.watermarkFilterEnabled) {
            sendEvent('stage', { stage: 'watermark_filter', iteration: iterations });
          }
          if (stageFlags.preprocessEnabled) {
            sendEvent('stage', { stage: 'preprocess', iteration: iterations });
          }
          if (stageFlags.samEnabled) {
            sendEvent('stage', { stage: 'sam_detect', iteration: iterations });
          }

          const evaluated = await evaluateCandidate(
            candidate,
            params,
            stageFlags,
            seenSha256,
            seenDHashes,
            runController.signal
          );
          if (runController.signal.aborted) break;
          if (evaluated.width > 0) {
            downloadedCount++;
            if (stageFlags.preprocessEnabled) preprocessedCount++;
          }

          if (stageFlags.qualityGateEnabled) {
            sendEvent('stage', { stage: 'quality_gate', iteration: iterations });
          }

          const modeTag =
            evaluated.verifierMode === 'local_python_worker'
              ? `local-python:${params.samModel || 'auto'}`
              : evaluated.verifierMode === 'colab_sam3_cuda'
                ? 'remote-cuda'
                : evaluated.verifierMode === 'gemini_vision'
                  ? 'gemini-vision'
                  : 'no-detector';

          if (evaluated.qualityStatus === 'passed') {
            const itemsToCommit: EvaluatedCandidate[] = [evaluated];
            if (stageFlags.activeLearningEnabled && evaluated.verifierMode === 'gemini_vision') {
              sendEvent('stage', { stage: 'active_learning', iteration: iterations });
            }
            if (stageFlags.augmentationEnabled && evaluated.buffer) {
              sendEvent('stage', { stage: 'data_augmentation', iteration: iterations });
              const augmented = await generateAugmentedVariants(evaluated, params);
              if (augmented.length > 0) {
                itemsToCommit.push(...augmented);
                pushLog(
                  `[AUGMENT] Generated +${augmented.length} variant(s) for ${evaluated.filename}`
                );
              }
            }

            for (const commitItem of itemsToCommit) {
              if (runController.signal.aborted || passedSamCount >= runTargetCap) break;
              passedSamCount++;

              const splitGroup: 'train' | 'val' | 'test' | null = stageFlags.splitEnabled
                ? assignDatasetSplit(
                    splitPassedCounter++,
                    params.trainRatio ?? 80,
                    params.valRatio ?? 15,
                    params.testRatio ?? 5
                  )
                : null;
              if (stageFlags.splitEnabled) {
                sendEvent('stage', { stage: 'dataset_split', iteration: iterations });
              }

              const imgRelPath = splitGroup
                ? `${splitGroup}/images/${commitItem.filename}`
                : `images/${commitItem.filename}`;
              const lblRelPath = splitGroup
                ? `${splitGroup}/labels/${commitItem.filename.replace(/\.jpg$/i, '.txt')}`
                : `labels/${commitItem.filename.replace(/\.jpg$/i, '.txt')}`;

              let rustfsObjectKey: string | null = null;
              if (stageFlags.uploadEnabled && options.rustfsConn && commitItem.buffer) {
                sendEvent('stage', { stage: 'rustfs_upload', iteration: iterations });
                const imgUpload = await uploadDatasetArtifactToRustfs(
                  options.rustfsConn,
                  imgRelPath,
                  commitItem.buffer,
                  'image/jpeg'
                );

                const format = params.annotationFormat || 'yolo_txt';
                let lblWarn = '';
                if (
                  stageFlags.packEnabled &&
                  (format === 'yolo_txt' || format === 'both') &&
                  commitItem.yoloLabel
                ) {
                  const lblUpload = await uploadDatasetArtifactToRustfs(
                    options.rustfsConn,
                    lblRelPath,
                    commitItem.yoloLabel,
                    'text/plain'
                  );
                  if (!lblUpload.uploaded) {
                    lblWarn = ` (label upload failed: ${lblUpload.error || 'unknown error'})`;
                  }
                }

                if (imgUpload.uploaded) {
                  rustfsObjectKey = imgUpload.objectKey;
                  uploadedCount++;
                  pushLog(
                    `PASS ${commitItem.filename}${splitGroup ? ` [${splitGroup}]` : ''} | Score=${commitItem.samScore.toFixed(2)} [${modeTag}] | Blur=${commitItem.blurScore} | UPLOADED -> s3://${options.rustfsConn.bucket}/${imgUpload.objectKey}${lblWarn}`
                  );
                } else {
                  rustfsObjectKey = null;
                  pushLog(
                    `PASS ${commitItem.filename}${splitGroup ? ` [${splitGroup}]` : ''} | Score=${commitItem.samScore.toFixed(2)} [${modeTag}] | Blur=${commitItem.blurScore} | RUSTFS UPLOAD FAILED (${imgUpload.error || 'unknown error'})`
                  );
                }
              } else {
                pushLog(
                  `PASS ${commitItem.filename}${splitGroup ? ` [${splitGroup}]` : ''} | Score=${commitItem.samScore.toFixed(2)} [${modeTag}] | Blur=${commitItem.blurScore} | ${commitItem.width}x${commitItem.height}`
                );
              }

              const format = params.annotationFormat || 'yolo_txt';
              if (
                (stageFlags.packEnabled || stageFlags.archiveExportEnabled) &&
                (format === 'coco_json' || format === 'both') &&
                commitItem.verifierMode !== 'none' &&
                commitItem.bbox[2] > 0 &&
                commitItem.bbox[3] > 0
              ) {
                const imgIdx = cocoImages.length + 1;
                cocoImages.push({
                  id: imgIdx,
                  file_name: imgRelPath,
                  width: commitItem.width,
                  height: commitItem.height,
                });
                const [cx, cy, bw, bh] = commitItem.bbox;
                const bx = Math.max(0, (cx - bw / 2) * commitItem.width);
                const by = Math.max(0, (cy - bh / 2) * commitItem.height);
                const bwPx = bw * commitItem.width;
                const bhPx = bh * commitItem.height;
                cocoAnnotations.push({
                  id: imgIdx,
                  image_id: imgIdx,
                  category_id: 1,
                  bbox: [
                    Math.round(bx * 100) / 100,
                    Math.round(by * 100) / 100,
                    Math.round(bwPx * 100) / 100,
                    Math.round(bhPx * 100) / 100,
                  ],
                  area: Math.round(bwPx * bhPx * 100) / 100,
                  iscrowd: 0,
                });
              }

              if (stageFlags.archiveExportEnabled && commitItem.buffer) {
                zip.file(imgRelPath, commitItem.buffer);
                if (commitItem.yoloLabel) {
                  zip.file(lblRelPath, commitItem.yoloLabel);
                }
                manifestEntries.push({
                  filename: imgRelPath,
                  split: splitGroup || 'all',
                  samScore: commitItem.samScore,
                  blurScore: commitItem.blurScore,
                  bbox: commitItem.bbox,
                  sourceUrl: commitItem.sourceUrl,
                });
                if (params.roboflowProject?.trim() && uploadedPayloadsForRoboflow.length < 30) {
                  uploadedPayloadsForRoboflow.push({
                    filename: commitItem.filename,
                    buffer: commitItem.buffer,
                    yoloLabel: commitItem.yoloLabel,
                    split: splitGroup,
                  });
                }
              }

              const itemPayload = {
                sourceUrl: commitItem.sourceUrl,
                sourceDomain: commitItem.sourceDomain,
                filename: commitItem.filename,
                width: commitItem.width,
                height: commitItem.height,
                blurScore: commitItem.blurScore,
                samScore: commitItem.samScore,
                samMaskAreaRatio: commitItem.samMaskAreaRatio,
                bboxJson: commitItem.bbox,
                labelClass: commitItem.labelClass,
                qualityStatus: commitItem.qualityStatus,
                rejectReason: commitItem.rejectReason,
                verifierMode: commitItem.verifierMode,
                splitGroup,
                rustfsObjectKey,
                previewUrl: commitItem.previewUrl,
              };

              const insertedItems = await repo.insertDatasetItems([
                {
                  runId,
                  pipelineId: options.pipelineId,
                  userId: options.userId,
                  datasetVersion: options.datasetVersion,
                  ...itemPayload,
                },
              ]);

              sendEvent('item', {
                id: insertedItems[0]?.id ?? `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                pipelineId: options.pipelineId,
                runId,
                datasetVersion: options.datasetVersion,
                ...itemPayload,
                createdAt: insertedItems[0]?.createdAt ?? new Date().toISOString(),
              });
            }
          } else {
            if (evaluated.qualityStatus === 'review') {
              reviewCount++;
              sendEvent('stage', { stage: 'active_learning', iteration: iterations });
              pushLog(
                `REVIEW QUEUE ${evaluated.filename} [${modeTag}] | Score=${evaluated.samScore.toFixed(2)} | ${evaluated.rejectReason}`
              );
            } else {
              rejectedCount++;
              pushLog(
                `REJECT ${evaluated.filename} [${modeTag}] | Reason: ${evaluated.rejectReason}`
              );
            }

            const itemPayload = {
              sourceUrl: evaluated.sourceUrl,
              sourceDomain: evaluated.sourceDomain,
              filename: evaluated.filename,
              width: evaluated.width,
              height: evaluated.height,
              blurScore: evaluated.blurScore,
              samScore: evaluated.samScore,
              samMaskAreaRatio: evaluated.samMaskAreaRatio,
              bboxJson: evaluated.bbox,
              labelClass: evaluated.labelClass,
              qualityStatus: evaluated.qualityStatus,
              rejectReason: evaluated.rejectReason,
              verifierMode: evaluated.verifierMode,
              splitGroup: null as string | null,
              rustfsObjectKey: null as string | null,
              previewUrl: evaluated.previewUrl,
            };

            const insertedItems = await repo.insertDatasetItems([
              {
                runId,
                pipelineId: options.pipelineId,
                userId: options.userId,
                datasetVersion: options.datasetVersion,
                ...itemPayload,
              },
            ]);

            sendEvent('item', {
              id: insertedItems[0]?.id ?? `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              pipelineId: options.pipelineId,
              runId,
              datasetVersion: options.datasetVersion,
              ...itemPayload,
              createdAt: insertedItems[0]?.createdAt ?? new Date().toISOString(),
            });
          }

          sendEvent('metrics', {
            searchedCount,
            downloadedCount,
            preprocessedCount,
            passedSamCount,
            uploadedCount,
            rejectedCount,
            iterations,
          });
        }

        if (!runController.signal.aborted && passedSamCount < runTargetCap && stageFlags.loopEnabled) {
          sendEvent('stage', { stage: 'loop_strategy', iteration: iterations });
          pushLog(
            `Loop Strategy: ${passedSamCount}/${runTargetCap} batch verified. Expanding query strategy for next iteration.`
          );
        }
      }

      if (runController.signal.aborted) {
        if (detectorMode === 'local_python_worker') {
          sharedLocalPythonWorker.terminate();
        }
        pushLog(
          `[TERMINATED] Pipeline execution stopped cleanly by user (${passedSamCount} verified, ${uploadedCount} uploaded).`
        );
        await repo.updateScrapeRun(options.userId, runId, {
          status: 'aborted',
          searchedCount,
          downloadedCount,
          preprocessedCount,
          passedSamCount,
          uploadedCount,
          rejectedCount,
          iterations,
          logsJson: logs,
          completedAt: new Date().toISOString(),
        });
        sendEvent('stopped', {
          runId,
          searchedCount,
          downloadedCount,
          preprocessedCount,
          passedSamCount,
          uploadedCount,
          rejectedCount,
          iterations,
        });
        if (!res.writableEnded) res.end();
        return;
      }

      // Generate YOLO data.yaml when Dataset Split or Archive Export is active
      const dataYamlContent =
        stageFlags.splitEnabled || stageFlags.archiveExportEnabled
          ? buildYoloDataYaml(params.targetClass, stageFlags.splitEnabled)
          : null;
      if (
        dataYamlContent &&
        stageFlags.splitEnabled &&
        params.generateDataYaml !== false &&
        stageFlags.uploadEnabled &&
        options.rustfsConn
      ) {
        const yamlUpload = await uploadDatasetArtifactToRustfs(
          options.rustfsConn,
          'data.yaml',
          dataYamlContent,
          'text/yaml'
        );
        if (yamlUpload.uploaded) {
          pushLog(`Uploaded YOLO data.yaml -> s3://${options.rustfsConn.bucket}/${yamlUpload.objectKey}`);
        }
      }

      let cocoPayload: string | null = null;
      if (
        cocoImages.length > 0 &&
        (params.annotationFormat === 'coco_json' || params.annotationFormat === 'both')
      ) {
        cocoPayload = JSON.stringify(
          {
            images: cocoImages,
            annotations: cocoAnnotations,
            categories: [{ id: 1, name: params.targetClass }],
          },
          null,
          2
        );
        if (stageFlags.uploadEnabled && stageFlags.packEnabled && options.rustfsConn) {
          const cocoUpload = await uploadDatasetArtifactToRustfs(
            options.rustfsConn,
            'annotations/instances.json',
            cocoPayload,
            'application/json'
          );
          if (cocoUpload.uploaded) {
            pushLog(
              `Uploaded COCO annotations -> s3://${options.rustfsConn.bucket}/${cocoUpload.objectKey}`
            );
          } else {
            pushLog(`COCO annotations upload failed: ${cocoUpload.error || 'unknown error'}`);
          }
        }
      }

      // Archive / Export Packager (ZIP + RustFS archive + Hugging Face + Roboflow + Webhook)
      if (stageFlags.archiveExportEnabled) {
        sendEvent('stage', { stage: 'archive_export', iteration: iterations });
        if (dataYamlContent) {
          zip.file('data.yaml', dataYamlContent);
        }
        if (cocoPayload) {
          zip.file('annotations/instances.json', cocoPayload);
        }
        const manifestPayload = JSON.stringify(
          {
            runId,
            pipelineId: options.pipelineId,
            datasetVersion: options.datasetVersion,
            targetClass: params.targetClass,
            splitEnabled: stageFlags.splitEnabled,
            augmentationEnabled: stageFlags.augmentationEnabled,
            totalPassed: passedSamCount,
            totalReviewQueued: reviewCount,
            totalRejected: rejectedCount,
            generatedAt: new Date().toISOString(),
            items: manifestEntries,
          },
          null,
          2
        );
        zip.file('manifest.json', manifestPayload);

        let zipBuffer: Buffer | null = null;
        let zipUrl: string | null = null;
        if (params.exportZip !== false) {
          fs.mkdirSync(EXPORTS_DIR, { recursive: true });
          zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
          const zipFileOnDisk = path.join(EXPORTS_DIR, `run_${runId}.zip`);
          fs.writeFileSync(zipFileOnDisk, zipBuffer);
          zipUrl = `/api/runs/${runId}/export.zip`;
          const slugClass = params.targetClass.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'dataset';
          pushLog(
            `[ARCHIVE] Dataset ZIP packaged (${Math.max(1, Math.round(zipBuffer.byteLength / 1024))} KB) -> ${zipUrl}`
          );
          sendEvent('archive', {
            runId,
            zipUrl,
            filename: `${slugClass}_${options.datasetVersion}_run_${runId}.zip`,
          });

          if (
            params.uploadArchiveToRustfs !== false &&
            stageFlags.uploadEnabled &&
            options.rustfsConn
          ) {
            const archiveUpload = await uploadDatasetArtifactToRustfs(
              options.rustfsConn,
              `exports/dataset_${options.datasetVersion}_run_${runId}.zip`,
              zipBuffer,
              'application/zip'
            );
            if (archiveUpload.uploaded) {
              pushLog(
                `[ARCHIVE] Uploaded ZIP -> s3://${options.rustfsConn.bucket}/${archiveUpload.objectKey}`
              );
            } else {
              pushLog(
                `[ARCHIVE] ZIP RustFS upload failed: ${archiveUpload.error || 'unknown error'}`
              );
            }
          }
        }

        // Hugging Face Datasets Push
        const hfRepo = params.huggingfaceDatasetRepo?.trim();
        const hfToken = (params.hfToken || process.env.HF_TOKEN || '').trim();
        if (hfRepo) {
          if (!hfToken) {
            pushLog('[HF PUSH] Skipped: HF_TOKEN not provided.');
          } else {
            try {
              const ndjsonLines = [
                JSON.stringify({
                  key: 'header',
                  value: {
                    summary: `Scrapedia dataset push (${params.targetClass} ${options.datasetVersion} run #${runId})`,
                  },
                }),
              ];
              if (dataYamlContent) {
                ndjsonLines.push(
                  JSON.stringify({
                    key: 'file',
                    value: {
                      path: 'data.yaml',
                      encoding: 'base64',
                      content: Buffer.from(dataYamlContent, 'utf8').toString('base64'),
                    },
                  })
                );
              }
              ndjsonLines.push(
                JSON.stringify({
                  key: 'file',
                  value: {
                    path: 'manifest.json',
                    encoding: 'base64',
                    content: Buffer.from(manifestPayload, 'utf8').toString('base64'),
                  },
                })
              );
              if (zipBuffer && zipBuffer.byteLength <= 35 * 1024 * 1024) {
                ndjsonLines.push(
                  JSON.stringify({
                    key: 'file',
                    value: {
                      path: `exports/run_${runId}.zip`,
                      encoding: 'base64',
                      content: zipBuffer.toString('base64'),
                    },
                  })
                );
              }
              const hfResp = await fetch(
                `https://huggingface.co/api/datasets/${hfRepo}/commit/main`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${hfToken}`,
                    'Content-Type': 'application/x-ndjson',
                  },
                  body: ndjsonLines.join('\n'),
                }
              );
              if (hfResp.ok) {
                pushLog(`[HF PUSH] Committed dataset artifacts to https://huggingface.co/datasets/${hfRepo}`);
              } else {
                const errTxt = (await hfResp.text()).slice(0, 180);
                pushLog(`[HF PUSH] Failed (HTTP ${hfResp.status}): ${errTxt}`);
              }
            } catch (hfErr) {
              pushLog(
                `[HF PUSH] Error: ${hfErr instanceof Error ? hfErr.message : 'Commit request failed'}`
              );
            }
          }
        }

        // Roboflow Upload API Push
        const rfProj = params.roboflowProject?.trim();
        const rfKey = (params.roboflowApiKey || process.env.ROBOFLOW_API_KEY || '').trim();
        if (rfProj) {
          if (!rfKey) {
            pushLog('[ROBOFLOW PUSH] Skipped: Roboflow API key not provided.');
          } else {
            let rfUploaded = 0;
            for (const entry of uploadedPayloadsForRoboflow) {
              try {
                const rfUrl = new URL(`https://api.roboflow.com/dataset/${rfProj}/upload`);
                rfUrl.searchParams.set('api_key', rfKey);
                rfUrl.searchParams.set('name', entry.filename);
                if (entry.split) rfUrl.searchParams.set('split', entry.split);
                const form = new FormData();
                form.append(
                  'file',
                  new Blob([new Uint8Array(entry.buffer)], { type: 'image/jpeg' }),
                  entry.filename
                );
                const rfResp = await fetch(rfUrl.toString(), {
                  method: 'POST',
                  body: form,
                });
                if (rfResp.ok) rfUploaded++;
              } catch {
                // continue uploading remaining samples
              }
            }
            pushLog(
              `[ROBOFLOW PUSH] Uploaded ${rfUploaded}/${uploadedPayloadsForRoboflow.length} sample(s) to Roboflow project "${rfProj}".`
            );
          }
        }

        // Webhook Notification POST (SSRF-validated)
        if (params.exportWebhookUrl?.trim()) {
          try {
            const safeWebhook = validateServiceEndpointUrl(params.exportWebhookUrl.trim());
            const whResp = await fetch(safeWebhook.toString(), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                event: 'scrapedia.dataset.exported',
                runId,
                pipelineId: options.pipelineId,
                datasetVersion: options.datasetVersion,
                targetClass: params.targetClass,
                metrics: {
                  searchedCount,
                  downloadedCount,
                  preprocessedCount,
                  passedSamCount,
                  uploadedCount,
                  rejectedCount,
                  reviewCount,
                  iterations,
                },
                zipUrl,
                exportedAt: new Date().toISOString(),
              }),
            });
            pushLog(`[WEBHOOK] Delivered export notification (HTTP ${whResp.status}).`);
          } catch (whErr) {
            pushLog(
              `[WEBHOOK] Delivery failed: ${whErr instanceof Error ? whErr.message : 'Request error'}`
            );
          }
        }
      }

      await repo.updateScrapeRun(options.userId, runId, {
        status: 'completed',
        searchedCount,
        downloadedCount,
        preprocessedCount,
        passedSamCount,
        uploadedCount,
        rejectedCount,
        iterations,
        logsJson: logs,
        completedAt: new Date().toISOString(),
      });

      recordServerLog(
        `run:${runId}`,
        'info',
        `Completed pipeline #${options.pipelineId}: ${passedSamCount} verified, ${uploadedCount} uploaded, ${rejectedCount} rejected`
      );
      pushLog(
        `Pipeline finished: ${passedSamCount} verified images, ${uploadedCount} uploaded to RustFS, ${reviewCount} queued for review, ${rejectedCount} rejected across ${iterations} loop(s).`
      );
      sendEvent('done', {
        runId,
        searchedCount,
        downloadedCount,
        preprocessedCount,
        passedSamCount,
        uploadedCount,
        rejectedCount,
        iterations,
      });
      if (!res.writableEnded) res.end();
    } catch (err) {
      if (runController.signal.aborted) {
        if (detectorMode === 'local_python_worker') {
          sharedLocalPythonWorker.terminate();
        }
        recordServerLog(
          `run:${runId}`,
          'warn',
          `Pipeline #${options.pipelineId} terminated by user (${passedSamCount} verified, ${uploadedCount} uploaded)`
        );
        pushLog(
          `[TERMINATED] Pipeline execution stopped cleanly by user (${passedSamCount} verified, ${uploadedCount} uploaded).`
        );
        await repo.updateScrapeRun(options.userId, runId, {
          status: 'aborted',
          searchedCount,
          downloadedCount,
          preprocessedCount,
          passedSamCount,
          uploadedCount,
          rejectedCount,
          iterations,
          logsJson: logs,
          completedAt: new Date().toISOString(),
        });
        sendEvent('stopped', {
          runId,
          searchedCount,
          downloadedCount,
          preprocessedCount,
          passedSamCount,
          uploadedCount,
          rejectedCount,
          iterations,
        });
        if (!res.writableEnded) res.end();
        return;
      }

      const msg = err instanceof Error ? err.message : 'Execution interrupted';
      recordServerLog(`run:${runId}`, 'error', `Pipeline #${options.pipelineId} failed: ${msg}`);
      pushLog(`Error: ${msg}`);
      await repo.updateScrapeRun(options.userId, runId, {
        status: 'failed',
        logsJson: logs,
        completedAt: new Date().toISOString(),
      });
      sendEvent('error', { message: msg });
      if (!res.writableEnded) res.end();
    } finally {
      req.off('close', onClientClose);
      res.off('close', onClientClose);
      activePipelineRuns.delete(runId);
    }
  }

  app.post('/api/pipeline/execute', requireAuth, async (req: AuthenticatedRequest, res) => {
    const params = req.body?.params as PipelineStrategyParams;
    if (!params?.searchQuery || !params?.targetClass) {
      res.status(400).json({ error: 'Search query and target class are required.' });
      return;
    }

    const graphCheck = resolveGraphAndStageFlags(req.body?.nodesJson, req.body?.edgesJson);
    if (!graphCheck.ok) {
      res.status(400).json({ error: graphCheck.error });
      return;
    }

    const datasetVersion = String(req.body?.datasetVersion || 'v1')
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '') || 'v1';

    const savedPipeline = await repo.savePipeline(req.user!.id, {
      id: req.body?.pipelineId ? Number(req.body.pipelineId) : undefined,
      name: String(req.body?.pipelineName || `${params.targetClass} Dataset Flow`),
      targetClass: params.targetClass,
      targetCount: params.targetCount,
      activeVersion: datasetVersion,
      nodesJson: sanitizeNodesForStorage(req.body?.nodesJson),
      edgesJson: req.body?.edgesJson || [],
      strategyConfigJson: sanitizeStrategyForStorage(req.body?.strategyConfigJson ?? params),
      rustfsConfigId: req.body?.rustfsConfigId ? Number(req.body.rustfsConfigId) : null,
    });

    const rustfsConn = await resolveRustfsConnection(
      req.user!.id,
      req.body?.rustfsConfigId ? Number(req.body.rustfsConfigId) : null,
      params
    );

    await streamPipelineExecution(req, res, params, graphCheck.stageFlags, {
      userId: req.user!.id,
      pipelineId: savedPipeline.id,
      datasetVersion,
      rustfsConn,
    });
  });

  app.post('/api/pipeline/stop', requireAuth, async (req: AuthenticatedRequest, res) => {
    const requestedRunId = req.body?.runId ? Number(req.body.runId) : null;
    const stoppedRunIds: number[] = [];
    let shouldTerminateLocalWorker = false;

    if (requestedRunId && activePipelineRuns.has(requestedRunId)) {
      const entry = activePipelineRuns.get(requestedRunId)!;
      if (entry.userId === req.user!.id) {
        entry.controller.abort();
        stoppedRunIds.push(requestedRunId);
        if (entry.detectorMode === 'local_python_worker') {
          shouldTerminateLocalWorker = true;
        }
      }
    }

    if (stoppedRunIds.length === 0) {
      for (const [id, entry] of activePipelineRuns.entries()) {
        if (entry.userId === req.user!.id) {
          entry.controller.abort();
          stoppedRunIds.push(id);
          if (entry.detectorMode === 'local_python_worker') {
            shouldTerminateLocalWorker = true;
          }
        }
      }
    }

    if (shouldTerminateLocalWorker) {
      sharedLocalPythonWorker.terminate();
    }

    res.json({ ok: true, stoppedRunIds });
  });

  app.get('/api/runs', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const pipelineId = req.query.pipelineId ? Number(req.query.pipelineId) : undefined;
      const runs = await repo.listScrapeRuns(req.user!.id, pipelineId);
      res.json({ runs });
    } catch {
      res.status(500).json({ error: 'Failed to load run history.' });
    }
  });

  app.get('/api/dataset-items', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const pipelineId = req.query.pipelineId ? Number(req.query.pipelineId) : undefined;
      const runId = req.query.runId ? Number(req.query.runId) : undefined;
      const datasetVersion =
        typeof req.query.version === 'string' && req.query.version !== 'all'
          ? req.query.version
          : undefined;
      const items = await repo.listDatasetItems(req.user!.id, {
        pipelineId,
        runId,
        datasetVersion,
      });
      res.json({ items });
    } catch {
      res.status(500).json({ error: 'Failed to load dataset items.' });
    }
  });

  app.get('/api/runs/:runId/export.zip', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const runId = Number(req.params.runId);
      if (!Number.isInteger(runId) || runId <= 0) {
        res.status(400).json({ error: 'Invalid runId.' });
        return;
      }
      const run = await repo.getScrapeRun(req.user!.id, runId);
      if (!run) {
        res.status(404).json({ error: 'Scrape run not found.' });
        return;
      }
      const resolvedPath = path.resolve(EXPORTS_DIR, `run_${runId}.zip`);
      if (!resolvedPath.startsWith(EXPORTS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
        res.status(404).json({ error: 'Archive ZIP has not been packaged for this run.' });
        return;
      }
      const safeSlug = run.searchQuery.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'dataset';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="scrapedia_${safeSlug}_${run.datasetVersion}_run_${runId}.zip"`
      );
      fs.createReadStream(resolvedPath).pipe(res);
    } catch (err) {
      console.error('Export ZIP stream error:', err);
      res.status(500).json({ error: 'Failed to stream export ZIP.' });
    }
  });

  app.patch('/api/dataset-items/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const itemId = Number(req.params.id);
      const nextStatus = req.body?.qualityStatus;
      const splitGroup =
        req.body?.splitGroup === 'train' ||
        req.body?.splitGroup === 'val' ||
        req.body?.splitGroup === 'test'
          ? (req.body.splitGroup as 'train' | 'val' | 'test')
          : undefined;

      if (!itemId || (nextStatus !== 'passed' && nextStatus !== 'rejected')) {
        res.status(400).json({ error: 'Valid item id and qualityStatus ("passed" | "rejected") are required.' });
        return;
      }

      const existing = await repo.getDatasetItem(req.user!.id, itemId);
      if (!existing) {
        res.status(404).json({ error: 'Dataset item not found.' });
        return;
      }

      let nextRustfsKey = existing.rustfsObjectKey;
      if (nextStatus === 'passed' && !nextRustfsKey && existing.previewUrl) {
        try {
          const proj = await repo.getPipeline(req.user!.id, existing.pipelineId);
          const rustfsConn = await resolveRustfsConnection(req.user!.id, proj?.rustfsConfigId, {
            searchQuery: '',
            targetClass: proj?.targetClass || existing.labelClass,
            targetCount: proj?.targetCount || 1,
            batchSize: 1,
            maxIterations: 1,
            resizeWidth: 640,
            resizeHeight: 640,
            cropMode: 'letterbox',
            blurThreshold: 110,
            samModel: 'auto',
            samConfidenceThreshold: 0.5,
            minAreaRatio: 0.08,
            maxAreaRatio: 0.88,
            strategyMode: 'multi_angle_industrial',
          });
          if (rustfsConn) {
            const safeUrl = validateExternalImageUrl(existing.sourceUrl || existing.previewUrl);
            const imgResp = await fetch(safeUrl.toString());
            if (imgResp.ok) {
              const buf = Buffer.from(await imgResp.arrayBuffer());
              const prefixSplit = splitGroup || existing.splitGroup;
              const imgPath = prefixSplit
                ? `${prefixSplit}/images/${existing.filename}`
                : `images/${existing.filename}`;
              const up = await uploadDatasetArtifactToRustfs(
                rustfsConn,
                imgPath,
                buf,
                'image/jpeg'
              );
              if (up.uploaded) {
                nextRustfsKey = up.objectKey;
              }
              const bbox = Array.isArray(existing.bboxJson)
                ? (existing.bboxJson as [number, number, number, number])
                : [0, 0, 0, 0];
              if (bbox[2] > 0 && bbox[3] > 0) {
                const lblPath = prefixSplit
                  ? `${prefixSplit}/labels/${existing.filename.replace(/\.jpg$/i, '.txt')}`
                  : `labels/${existing.filename.replace(/\.jpg$/i, '.txt')}`;
                const yoloLine = `0 ${bbox[0].toFixed(6)} ${bbox[1].toFixed(6)} ${bbox[2].toFixed(6)} ${bbox[3].toFixed(6)}\n`;
                await uploadDatasetArtifactToRustfs(rustfsConn, lblPath, yoloLine, 'text/plain');
              }
            }
          }
        } catch {
          // Non-blocking: still mark approved in DB even if remote source URL expired
        }
      }

      const updated = await repo.updateDatasetItem(req.user!.id, itemId, {
        qualityStatus: nextStatus,
        rejectReason:
          nextStatus === 'passed'
            ? null
            : typeof req.body?.rejectReason === 'string' && req.body.rejectReason.trim()
              ? req.body.rejectReason.trim()
              : 'rejected_by_human_review',
        rustfsObjectKey: nextRustfsKey,
        ...(splitGroup ? { splitGroup } : {}),
      });

      res.json({ item: updated });
    } catch (err) {
      console.error('Review dataset item error:', err);
      res.status(500).json({ error: 'Failed to update dataset item review status.' });
    }
  });

  app.delete('/api/dataset-items/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const itemId = Number(req.params.id);
      const pipelineId = Number(req.query.pipelineId || req.body?.pipelineId);
      if (!itemId || !pipelineId) {
        res.status(400).json({ error: 'itemId and pipelineId are required.' });
        return;
      }
      const { deletedCount, objectKeys } = await repo.deleteDatasetItems(req.user!.id, {
        pipelineId,
        itemId,
      });
      let rustfsCleaned = 0;
      if (deletedCount > 0 && objectKeys.length > 0) {
        const proj = await repo.getPipeline(req.user!.id, pipelineId);
        const rustfsConn = await resolveRustfsConnection(req.user!.id, proj?.rustfsConfigId, {
          searchQuery: '',
          targetClass: proj?.targetClass || '',
          targetCount: proj?.targetCount || 1,
          batchSize: 1,
          maxIterations: 1,
          resizeWidth: 640,
          resizeHeight: 640,
          cropMode: 'letterbox',
          blurThreshold: 110,
          samModel: 'sam3.1_hiera_large',
          samConfidenceThreshold: 0.82,
          minAreaRatio: 0.08,
          maxAreaRatio: 0.88,
          strategyMode: 'multi_angle_industrial',
        });
        if (rustfsConn) {
          const s3Res = await deleteObjectsFromRustfs(rustfsConn, objectKeys);
          rustfsCleaned = s3Res.deletedCount;
        }
      }
      res.json({ deletedCount, rustfsCleaned });
    } catch (err) {
      console.error('Delete dataset item failed:', err);
      res.status(500).json({ error: 'Failed to delete dataset item.' });
    }
  });

  app.post('/api/dataset-items/bulk-delete', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const pipelineId = Number(req.body?.pipelineId);
      const mode = String(req.body?.mode || '');
      const qualityStatus =
        req.body?.qualityStatus === 'passed' ||
        req.body?.qualityStatus === 'rejected' ||
        req.body?.qualityStatus === 'review'
          ? (req.body.qualityStatus as 'passed' | 'rejected' | 'review')
          : undefined;
      const datasetVersion =
        typeof req.body?.datasetVersion === 'string' && req.body.datasetVersion.trim()
          ? req.body.datasetVersion.trim()
          : undefined;

      if (!pipelineId || !['status', 'version', 'all'].includes(mode)) {
        res.status(400).json({ error: 'pipelineId and valid deletion mode are required.' });
        return;
      }
      if (mode === 'status' && !qualityStatus) {
        res.status(400).json({
          error: 'qualityStatus (passed/review/rejected) is required for status deletion.',
        });
        return;
      }
      if (mode === 'version' && !datasetVersion) {
        res.status(400).json({ error: 'datasetVersion is required for version deletion.' });
        return;
      }

      const { deletedCount, objectKeys } = await repo.deleteDatasetItems(req.user!.id, {
        pipelineId,
        qualityStatus: mode === 'status' ? qualityStatus : undefined,
        datasetVersion: mode === 'all' ? undefined : datasetVersion,
        all: mode === 'all',
      });

      let rustfsCleaned = 0;
      if (deletedCount > 0 && objectKeys.length > 0) {
        const proj = await repo.getPipeline(req.user!.id, pipelineId);
        const rustfsConn = await resolveRustfsConnection(req.user!.id, proj?.rustfsConfigId, {
          searchQuery: '',
          targetClass: proj?.targetClass || '',
          targetCount: proj?.targetCount || 1,
          batchSize: 1,
          maxIterations: 1,
          resizeWidth: 640,
          resizeHeight: 640,
          cropMode: 'letterbox',
          blurThreshold: 110,
          samModel: 'sam3.1_hiera_large',
          samConfidenceThreshold: 0.82,
          minAreaRatio: 0.08,
          maxAreaRatio: 0.88,
          strategyMode: 'multi_angle_industrial',
        });
        if (rustfsConn) {
          const s3Res = await deleteObjectsFromRustfs(rustfsConn, objectKeys);
          rustfsCleaned = s3Res.deletedCount;
        }
      }

      res.json({ deletedCount, rustfsCleaned });
    } catch (err) {
      console.error('Bulk delete dataset items failed:', err);
      res.status(500).json({ error: 'Failed to bulk delete dataset items.' });
    }
  });

  // ==========================================
  // 5. Google Colab CUDA Export & AI Strategy Helper
  // ==========================================
  app.post('/api/colab/export', (req, res) => {
    const params = req.body as ColabExportParams;
    const py = generateColabPythonScript(params);
    const ipynb = generateColabNotebookJson(params);
    res.json({ pythonScript: py, notebookJson: ipynb });
  });

  const AI_ALLOWED_NODE_KINDS = new Set([
    'image_search',
    'extract_fetch',
    'watermark_filter',
    'opencv_preprocess',
    'sam_detect',
    'quality_gate',
    'active_learning_gate',
    'data_augmentation',
    'loop_strategy',
    'yolo_pack',
    'dataset_split',
    'rustfs_upload',
    'archive_export',
  ]);

  function sanitizeAiSuggestedChanges(raw: unknown): Array<{
    nodeId?: string;
    nodeKind: string;
    action: 'update' | 'add';
    subtitle?: string;
    reason: string;
    configPatch: Record<string, string | number | boolean>;
  }> {
    if (!Array.isArray(raw)) return [];
    const results: Array<{
      nodeId?: string;
      nodeKind: string;
      action: 'update' | 'add';
      subtitle?: string;
      reason: string;
      configPatch: Record<string, string | number | boolean>;
    }> = [];

    for (const item of raw.slice(0, 8)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const nodeKind = typeof obj.nodeKind === 'string' ? obj.nodeKind.trim() : '';
      if (!AI_ALLOWED_NODE_KINDS.has(nodeKind)) continue;
      const action = obj.action === 'add' ? 'add' : 'update';
      const rawPatch =
        obj.configPatch && typeof obj.configPatch === 'object'
          ? (obj.configPatch as Record<string, unknown>)
          : {};
      const patch: Record<string, string | number | boolean> = {};

      if (typeof rawPatch.searchQuery === 'string' && rawPatch.searchQuery.trim()) {
        patch.searchQuery = rawPatch.searchQuery.trim().slice(0, 120);
      }
      if (typeof rawPatch.targetClass === 'string' && rawPatch.targetClass.trim()) {
        patch.targetClass = rawPatch.targetClass.trim().slice(0, 80);
      }
      if (
        typeof rawPatch.crawlMode === 'string' &&
        [
          'searxng',
          'multi_source_web',
          'wikimedia_only',
          'openverse_only',
          'seed_urls',
          'local_folder_colab',
        ].includes(rawPatch.crawlMode)
      ) {
        patch.crawlMode = rawPatch.crawlMode;
      }
      if (typeof rawPatch.searxngEngines === 'string' && rawPatch.searxngEngines.trim()) {
        patch.searxngEngines = rawPatch.searxngEngines.trim().slice(0, 160);
      }
      if (typeof rawPatch.batchSize === 'number' && Number.isFinite(rawPatch.batchSize)) {
        patch.batchSize = Math.max(1, Math.min(500, Math.round(rawPatch.batchSize)));
      }
      if (typeof rawPatch.blockedDomains === 'string' && rawPatch.blockedDomains.trim()) {
        patch.blockedDomains = rawPatch.blockedDomains.trim().slice(0, 600);
      }
      if (typeof rawPatch.blockStockKeywords === 'boolean') {
        patch.blockStockKeywords = rawPatch.blockStockKeywords;
      }
      if (typeof rawPatch.detectWatermarkOverlay === 'boolean') {
        patch.detectWatermarkOverlay = rawPatch.detectWatermarkOverlay;
      }
      if (
        typeof rawPatch.resizeWidth === 'number' &&
        [512, 640, 1024].includes(Math.round(rawPatch.resizeWidth))
      ) {
        patch.resizeWidth = Math.round(rawPatch.resizeWidth);
      }
      if (
        typeof rawPatch.resizeHeight === 'number' &&
        [512, 640, 1024].includes(Math.round(rawPatch.resizeHeight))
      ) {
        patch.resizeHeight = Math.round(rawPatch.resizeHeight);
      }
      if (
        typeof rawPatch.cropMode === 'string' &&
        ['letterbox', 'sam_bbox_crop', 'center_crop'].includes(rawPatch.cropMode)
      ) {
        patch.cropMode = rawPatch.cropMode;
      }
      if (typeof rawPatch.blurThreshold === 'number' && Number.isFinite(rawPatch.blurThreshold)) {
        patch.blurThreshold = Math.max(20, Math.min(400, Math.round(rawPatch.blurThreshold)));
      }
      if (
        typeof rawPatch.samConfidenceThreshold === 'number' &&
        Number.isFinite(rawPatch.samConfidenceThreshold)
      ) {
        patch.samConfidenceThreshold = Number(
          Math.max(0.2, Math.min(0.98, rawPatch.samConfidenceThreshold)).toFixed(2)
        );
      }
      if (typeof rawPatch.minAreaRatio === 'number' && Number.isFinite(rawPatch.minAreaRatio)) {
        patch.minAreaRatio = Number(Math.max(0.01, Math.min(0.5, rawPatch.minAreaRatio)).toFixed(2));
      }
      if (typeof rawPatch.maxAreaRatio === 'number' && Number.isFinite(rawPatch.maxAreaRatio)) {
        patch.maxAreaRatio = Number(Math.max(0.3, Math.min(0.99, rawPatch.maxAreaRatio)).toFixed(2));
      }
      if (
        typeof rawPatch.reviewMinConfidence === 'number' &&
        Number.isFinite(rawPatch.reviewMinConfidence)
      ) {
        patch.reviewMinConfidence = Number(
          Math.max(0.1, Math.min(0.85, rawPatch.reviewMinConfidence)).toFixed(2)
        );
      }
      if (typeof rawPatch.secondaryVerifyGemini === 'boolean') {
        patch.secondaryVerifyGemini = rawPatch.secondaryVerifyGemini;
      }
      if (typeof rawPatch.queueBorderlineForReview === 'boolean') {
        patch.queueBorderlineForReview = rawPatch.queueBorderlineForReview;
      }
      if (typeof rawPatch.augmentFlip === 'boolean') patch.augmentFlip = rawPatch.augmentFlip;
      if (typeof rawPatch.augmentBrightness === 'boolean') {
        patch.augmentBrightness = rawPatch.augmentBrightness;
      }
      if (typeof rawPatch.augmentRotate === 'boolean') patch.augmentRotate = rawPatch.augmentRotate;
      if (
        typeof rawPatch.augmentMultiplier === 'number' &&
        Number.isFinite(rawPatch.augmentMultiplier)
      ) {
        patch.augmentMultiplier = Math.max(1, Math.min(3, Math.round(rawPatch.augmentMultiplier)));
      }
      if (typeof rawPatch.targetCount === 'number' && Number.isFinite(rawPatch.targetCount)) {
        patch.targetCount = Math.max(1, Math.min(10000, Math.round(rawPatch.targetCount)));
      }
      if (typeof rawPatch.maxIterations === 'number' && Number.isFinite(rawPatch.maxIterations)) {
        patch.maxIterations = Math.max(1, Math.min(100, Math.round(rawPatch.maxIterations)));
      }
      if (
        typeof rawPatch.strategyMode === 'string' &&
        ['multi_angle_industrial', 'diverse_context', 'strict_single_query'].includes(
          rawPatch.strategyMode
        )
      ) {
        patch.strategyMode = rawPatch.strategyMode;
      }
      if (
        typeof rawPatch.annotationFormat === 'string' &&
        ['yolo_txt', 'coco_json', 'both'].includes(rawPatch.annotationFormat)
      ) {
        patch.annotationFormat = rawPatch.annotationFormat;
      }
      if (typeof rawPatch.trainRatio === 'number' && Number.isFinite(rawPatch.trainRatio)) {
        patch.trainRatio = Math.max(10, Math.min(95, Math.round(rawPatch.trainRatio)));
      }
      if (typeof rawPatch.valRatio === 'number' && Number.isFinite(rawPatch.valRatio)) {
        patch.valRatio = Math.max(0, Math.min(60, Math.round(rawPatch.valRatio)));
      }
      if (typeof rawPatch.testRatio === 'number' && Number.isFinite(rawPatch.testRatio)) {
        patch.testRatio = Math.max(0, Math.min(60, Math.round(rawPatch.testRatio)));
      }
      if (typeof rawPatch.generateDataYaml === 'boolean') {
        patch.generateDataYaml = rawPatch.generateDataYaml;
      }
      if (typeof rawPatch.exportZip === 'boolean') {
        patch.exportZip = rawPatch.exportZip;
      }

      results.push({
        ...(typeof obj.nodeId === 'string' && obj.nodeId.trim()
          ? { nodeId: obj.nodeId.trim().slice(0, 64) }
          : {}),
        nodeKind,
        action,
        ...(typeof obj.subtitle === 'string' && obj.subtitle.trim()
          ? { subtitle: obj.subtitle.trim().slice(0, 60) }
          : {}),
        reason:
          typeof obj.reason === 'string' && obj.reason.trim()
            ? obj.reason.trim().slice(0, 220)
            : `Configure ${nodeKind}`,
        configPatch: patch,
      });
    }
    return results;
  }

  app.post('/api/ai-help', requireAuth, async (req: AuthenticatedRequest, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets.',
      });
      return;
    }

    const projectName = String(req.body?.projectName || 'Scrapedia Project').trim().slice(0, 120);
    const activeVersion = String(req.body?.activeVersion || 'v1').trim().slice(0, 32);
    const targetClass = String(req.body?.targetClass || 'object').trim().slice(0, 80);
    const goal = String(req.body?.prompt || '').trim().slice(0, 1200);

    const rawNodes = Array.isArray(req.body?.nodes) ? req.body.nodes.slice(0, 32) : [];
    const sanitizedNodesContext = rawNodes.map((n: unknown) => {
      const node = (n && typeof n === 'object' ? n : {}) as Record<string, unknown>;
      const rawCfg =
        node.config && typeof node.config === 'object'
          ? { ...(node.config as Record<string, unknown>) }
          : {};
      const hasHfToken = Boolean(rawCfg.hfToken);
      const hasRoboflowApiKey = Boolean(rawCfg.roboflowApiKey);
      delete rawCfg.hfToken;
      delete rawCfg.roboflowApiKey;
      return {
        id: String(node.id || ''),
        kind: String(node.kind || ''),
        title: String(node.title || ''),
        subtitle: String(node.subtitle || ''),
        config: {
          ...rawCfg,
          ...(hasHfToken ? { hfTokenConfigured: true } : {}),
          ...(hasRoboflowApiKey ? { roboflowApiKeyConfigured: true } : {}),
        },
      };
    });

    const rawEdges = Array.isArray(req.body?.edges) ? req.body.edges.slice(0, 64) : [];
    const sanitizedEdgesContext = rawEdges.map((e: unknown) => {
      const edge = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
      return {
        source: String(edge.source || ''),
        target: String(edge.target || ''),
        label: edge.label ? String(edge.label) : undefined,
      };
    });

    const metricsContext =
      req.body?.metrics && typeof req.body.metrics === 'object' ? req.body.metrics : null;

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
    const formattedHistory = rawHistory
      .map((m: unknown) => {
        const msg = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
        const role = msg.role === 'assistant' ? 'Assistant' : 'User';
        const text = typeof msg.text === 'string' ? msg.text.slice(0, 600) : '';
        return text ? `${role}: ${text}` : '';
      })
      .filter(Boolean)
      .join('\n');

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = `You are Scrapedia's senior computer vision dataset pipeline architect.
You receive the user's FULL active visual pipeline graph (all nodes, configs, edges, project metadata, and latest run metrics).
Available Scrapedia node kinds: image_search, extract_fetch, watermark_filter, opencv_preprocess, sam_detect, quality_gate, active_learning_gate, data_augmentation, loop_strategy, yolo_pack, dataset_split, rustfs_upload, archive_export.
Note: SAM 3.1 (sam3.1_multiplex.pt) strictly requires HF_TOKEN when sam_detect uses auto/sam3.1.
Respond in the user's language (Indonesian if the prompt is Indonesian or empty default, English if English).
Keep "reply" concise, actionable, and grounded in the actual nodes/metrics provided.
When parameter improvements or missing helpful nodes (e.g. watermark_filter, active_learning_gate, data_augmentation, dataset_split, archive_export) are appropriate, include concrete entries in "suggestedChanges" so the user can click Apply to Canvas.
Only set keys inside configPatch that belong to the target nodeKind. Use "action": "update" with the exact existing "nodeId" when modifying an active node, or "action": "add" when recommending a new node not yet in the graph.`;

      const promptText = [
        `Project: ${projectName} (version ${activeVersion}, targetClass="${targetClass}")`,
        `Active Nodes JSON:\n${JSON.stringify(sanitizedNodesContext, null, 2)}`,
        `Active Edges JSON:\n${JSON.stringify(sanitizedEdgesContext)}`,
        metricsContext ? `Latest Run Metrics:\n${JSON.stringify(metricsContext)}` : '',
        formattedHistory ? `Recent Conversation:\n${formattedHistory}` : '',
        `User Request: ${
          goal ||
          'Audit seluruh pipeline aktif ini, identifikasi bottleneck atau node penting yang belum ada, dan sarankan optimasi parameter yang bisa langsung di-Apply ke kanvas.'
        }`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const result = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptText,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description:
                  'Concise analysis and actionable recommendation tailored to the active pipeline graph.',
              },
              suggestedChanges: {
                type: Type.ARRAY,
                description: 'Concrete node updates or additions that can be applied to the canvas.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    nodeId: {
                      type: Type.STRING,
                      description: 'Existing node ID to update when action is "update".',
                    },
                    nodeKind: {
                      type: Type.STRING,
                      description: 'Valid Scrapedia NodeKind.',
                    },
                    action: {
                      type: Type.STRING,
                      description: '"update" or "add".',
                    },
                    subtitle: {
                      type: Type.STRING,
                      description: 'Optional concise node subtitle (<= 40 chars).',
                    },
                    reason: {
                      type: Type.STRING,
                      description: 'Short explanation of this change.',
                    },
                    configPatch: {
                      type: Type.OBJECT,
                      description: 'Typed config properties to apply to the node.',
                      properties: {
                        searchQuery: { type: Type.STRING },
                        targetClass: { type: Type.STRING },
                        crawlMode: { type: Type.STRING },
                        searxngEngines: { type: Type.STRING },
                        batchSize: { type: Type.INTEGER },
                        blockedDomains: { type: Type.STRING },
                        blockStockKeywords: { type: Type.BOOLEAN },
                        detectWatermarkOverlay: { type: Type.BOOLEAN },
                        resizeWidth: { type: Type.INTEGER },
                        resizeHeight: { type: Type.INTEGER },
                        cropMode: { type: Type.STRING },
                        blurThreshold: { type: Type.NUMBER },
                        samConfidenceThreshold: { type: Type.NUMBER },
                        minAreaRatio: { type: Type.NUMBER },
                        maxAreaRatio: { type: Type.NUMBER },
                        reviewMinConfidence: { type: Type.NUMBER },
                        secondaryVerifyGemini: { type: Type.BOOLEAN },
                        queueBorderlineForReview: { type: Type.BOOLEAN },
                        augmentFlip: { type: Type.BOOLEAN },
                        augmentBrightness: { type: Type.BOOLEAN },
                        augmentRotate: { type: Type.BOOLEAN },
                        augmentMultiplier: { type: Type.INTEGER },
                        targetCount: { type: Type.INTEGER },
                        maxIterations: { type: Type.INTEGER },
                        strategyMode: { type: Type.STRING },
                        annotationFormat: { type: Type.STRING },
                        trainRatio: { type: Type.INTEGER },
                        valRatio: { type: Type.INTEGER },
                        testRatio: { type: Type.INTEGER },
                        generateDataYaml: { type: Type.BOOLEAN },
                        exportZip: { type: Type.BOOLEAN },
                      },
                    },
                  },
                  required: ['nodeKind', 'action', 'reason', 'configPatch'],
                },
              },
            },
            required: ['reply', 'suggestedChanges'],
          },
        },
      });

      const rawText = (result.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        reply?: string;
        suggestedChanges?: unknown;
      };
      const reply =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : 'Tidak ada ringkasan yang dikembalikan.';
      const suggestedChanges = sanitizeAiSuggestedChanges(parsed.suggestedChanges);

      res.json({
        reply,
        suggestion: reply,
        suggestedChanges,
      });
    } catch (err) {
      console.error('AI Help Gemini request failed:', err);
      const errMsg =
        err instanceof Error ? err.message : 'Failed to generate AI Help recommendation.';
      res.status(502).json({
        error: `AI Help request failed: ${errMsg}`,
      });
    }
  });

  // ==========================================
  // 5b. Resource Monitoring, Logs & Cross-Project RustFS Dataset Browser
  // ==========================================
  app.get('/api/monitoring/overview', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const [localPython, localSearxng, userPipelines, userRuns] = await Promise.all([
        checkLocalPythonEnvironment('auto'),
        getLocalSearxngStatus(),
        repo.listPipelines(req.user!.id),
        repo.listScrapeRuns(req.user!.id),
      ]);

      const cpus = os.cpus();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const memUsage = process.memoryUsage();
      const loadAvg = os.loadavg();

      let diskTotalBytes: number | null = null;
      let diskFreeBytes: number | null = null;
      try {
        const stats = fs.statfsSync(process.cwd());
        diskTotalBytes = Number(stats.blocks) * Number(stats.bsize);
        diskFreeBytes = Number(stats.bavail) * Number(stats.bsize);
      } catch {
        diskTotalBytes = null;
        diskFreeBytes = null;
      }

      const pipelineById = new Map(userPipelines.map((p) => [p.id, p]));
      const activeRuns: Array<{ runId: number; detectorMode: string }> = [];
      for (const [runId, entry] of activePipelineRuns.entries()) {
        if (entry.userId === req.user!.id) {
          activeRuns.push({ runId, detectorMode: entry.detectorMode });
        }
      }

      const recentRuns = userRuns.map((r) => {
        const proj = pipelineById.get(r.pipelineId);
        return {
          id: r.id,
          pipelineId: r.pipelineId,
          projectName: proj?.name || `Project #${r.pipelineId}`,
          targetClass: proj?.targetClass || 'object',
          datasetVersion: r.datasetVersion || 'v1',
          status: r.status,
          searchQuery: r.searchQuery,
          targetCount: r.targetCount,
          searchedCount: r.searchedCount,
          downloadedCount: r.downloadedCount,
          preprocessedCount: r.preprocessedCount,
          passedSamCount: r.passedSamCount,
          uploadedCount: r.uploadedCount,
          rejectedCount: r.rejectedCount,
          iterations: r.iterations,
          cudaDevice: r.cudaDevice,
          logs: Array.isArray(r.logsJson)
            ? (r.logsJson as unknown[]).map((line) => String(line))
            : [],
          startedAt: r.startedAt,
          completedAt: r.completedAt,
        };
      });

      res.json({
        capturedAt: new Date().toISOString(),
        host: {
          hostname: os.hostname(),
          platform: `${os.platform()} ${os.release()}`,
          arch: os.arch(),
          nodeVersion: process.version,
          uptimeSec: Math.round(process.uptime()),
          cpuCount: cpus.length || 1,
          cpuModel: cpus[0]?.model?.trim() || 'CPU',
          loadAvg1m: Number((loadAvg[0] || 0).toFixed(2)),
          loadAvg5m: Number((loadAvg[1] || 0).toFixed(2)),
          loadAvg15m: Number((loadAvg[2] || 0).toFixed(2)),
          memTotalBytes: totalMem,
          memFreeBytes: freeMem,
          memUsedBytes: Math.max(0, totalMem - freeMem),
          processRssBytes: memUsage.rss,
          heapUsedBytes: memUsage.heapUsed,
          heapTotalBytes: memUsage.heapTotal,
          diskTotalBytes,
          diskFreeBytes,
        },
        gpu: {
          ok: localPython.ok,
          message: localPython.message,
          device: localPython.device ?? null,
          gpuName: localPython.gpuName ?? null,
          vramGb: localPython.vramGb ?? null,
          resolvedModel: localPython.resolvedModel ?? null,
          torchInstalled: Boolean(localPython.torchInstalled),
          ultralyticsInstalled: Boolean(localPython.ultralyticsInstalled),
          sam3PackageInstalled: Boolean(localPython.sam3PackageInstalled),
          weightsCached: Boolean(localPython.weightsCached),
          hfTokenEnvConfigured: Boolean((process.env.HF_TOKEN || '').trim()),
          geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        },
        searxng: {
          installed: localSearxng.installed,
          running: localSearxng.running,
          url: localSearxng.url,
          externalConfigured: Boolean((process.env.SEARXNG_URL || '').trim()),
        },
        activeRuns,
        recentRuns,
        serverLogs: [...serverEventLogs].reverse(),
      });
    } catch (err) {
      console.error('Monitoring overview error:', err);
      res.status(500).json({ error: 'Failed to collect monitoring overview.' });
    }
  });

  const rustfsBrowseIndexCache = new Map<
    string,
    {
      expiresAt: number;
      listRes: { ok: boolean; objects: ParsedRustfsObject[]; truncated: boolean; error?: string };
    }
  >();

  interface RustfsBrowseQueryOptions {
    configId?: number | null;
    projectKey?: string;
    q?: string;
    version?: string;
    type?: string;
    split?: string;
    analysis?: string;
    sort?: string;
    offset?: number;
    limit?: number;
    refresh?: boolean;
  }

  async function queryRustfsDatasetGroups(
    userId: number,
    opts: RustfsBrowseQueryOptions
  ) {
    const requestedConfigId = opts.configId ?? null;
    const [userPipelines, allConfigs, allDatasetItems] = await Promise.all([
      repo.listPipelines(userId),
      repo.listRustfsConfigs(userId),
      repo.listDatasetItems(userId, { limit: 3000 }),
    ]);

    const selectedStored = requestedConfigId
      ? allConfigs.find((c) => c.id === requestedConfigId) || allConfigs[0] || null
      : allConfigs[0] || null;

    const rustfsConn = await resolveRustfsConnection(
      userId,
      selectedStored?.id ?? null,
      {
        searchQuery: '',
        targetClass: '',
        targetCount: 1,
        batchSize: 1,
        maxIterations: 1,
        resizeWidth: 640,
        resizeHeight: 640,
        cropMode: 'letterbox',
        blurThreshold: 110,
        samModel: 'auto',
        samConfidenceThreshold: 0.8,
        minAreaRatio: 0.08,
        maxAreaRatio: 0.88,
        strategyMode: 'multi_angle_industrial',
      }
    );

    const slugifyName = (val: string) =>
      val
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'project';

    const pipelineBySlug = new Map<string, (typeof userPipelines)[number]>();
    const pipelineById = new Map<number, (typeof userPipelines)[number]>();
    for (const p of userPipelines) {
      pipelineById.set(p.id, p);
      pipelineBySlug.set(slugifyName(p.name), p);
      pipelineBySlug.set(slugifyName(p.targetClass), p);
    }

    const dbItemByKey = new Map<string, (typeof allDatasetItems)[number]>();
    const dbItemByFilename = new Map<string, (typeof allDatasetItems)[number]>();
    for (const item of allDatasetItems) {
      if (item.rustfsObjectKey) {
        dbItemByKey.set(item.rustfsObjectKey, item);
      }
      dbItemByFilename.set(`${item.pipelineId}::${item.filename}`, item);
    }

    let listRes: {
      ok: boolean;
      objects: ParsedRustfsObject[];
      truncated: boolean;
      error?: string;
    };

    if (!rustfsConn) {
      listRes = {
        ok: false,
        objects: [],
        truncated: false,
        error:
          'No RustFS storage configuration saved yet. Click "Storage Settings" to add an endpoint or set RUSTFS_ENDPOINT.',
      };
    } else {
      const cacheKey = `${userId}::${rustfsConn.endpoint}::${rustfsConn.bucket}`;
      const cached = !opts.refresh ? rustfsBrowseIndexCache.get(cacheKey) : undefined;
      if (cached && cached.expiresAt > Date.now()) {
        listRes = cached.listRes;
      } else {
        listRes = await listRustfsDatasetObjects(rustfsConn, { maxObjects: 5000 });
        if (listRes.ok) {
          rustfsBrowseIndexCache.set(cacheKey, {
            expiresAt: Date.now() + 25000,
            listRes,
          });
        }
      }
    }

    const labelKeySet = new Set<string>();
    for (const obj of listRes.objects) {
      if (obj.kind === 'label') {
        labelKeySet.add(obj.key);
      }
    }

    type EnrichedItem = {
      key: string;
      filename: string;
      kind: 'image' | 'label' | 'yaml' | 'archive' | 'other';
      version: string;
      splitGroup: 'train' | 'val' | 'test' | null;
      size: number;
      lastModified: string | null;
      hasLabel: boolean;
      labelKey: string | null;
      source: 'rustfs' | 'db_fallback';
      datasetItem: {
        id: number | string;
        pipelineId: number;
        runId: number;
        samScore: number;
        blurScore: number;
        samMaskAreaRatio: number;
        bboxJson: [number, number, number, number];
        labelClass: string;
        qualityStatus: 'passed' | 'rejected' | 'review';
        sourceDomain: string;
        sourceUrl: string;
        previewUrl: string;
      } | null;
    };

    const groupMap = new Map<
      string,
      {
        projectKey: string;
        projectName: string;
        pipelineId: number | null;
        targetClass: string;
        versionsSet: Set<string>;
        imageCount: number;
        labelCount: number;
        archiveCount: number;
        totalBytes: number;
        rustfsPrefix: string;
        allItems: EnrichedItem[];
        archives: Array<{
          key: string;
          filename: string;
          size: number;
          lastModified: string | null;
          kind: 'yaml' | 'archive' | 'other';
        }>;
      }
    >();

    const getOrCreateGroup = (
      projectSlug: string,
      matchedPipeline?: (typeof userPipelines)[number]
    ) => {
      const groupKey = matchedPipeline ? `pipeline:${matchedPipeline.id}` : `slug:${projectSlug}`;
      let group = groupMap.get(groupKey);
      if (!group) {
        const prettyName = matchedPipeline
          ? matchedPipeline.name
          : projectSlug
              .split(/[_-]+/)
              .filter(Boolean)
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(' ') || 'Bucket Root';
        group = {
          projectKey: groupKey,
          projectName: prettyName,
          pipelineId: matchedPipeline?.id ?? null,
          targetClass: matchedPipeline?.targetClass || projectSlug.replace(/[_-]+/g, ' '),
          versionsSet: new Set<string>(),
          imageCount: 0,
          labelCount: 0,
          archiveCount: 0,
          totalBytes: 0,
          rustfsPrefix: matchedPipeline
            ? `datasets/projects/${slugifyName(matchedPipeline.name)}`
            : `datasets/${projectSlug}`,
          allItems: [],
          archives: [],
        };
        groupMap.set(groupKey, group);
      }
      return group;
    };

    for (const obj of listRes.objects) {
      const matchedItemByKey = dbItemByKey.get(obj.key);
      const matchedPipeline = matchedItemByKey
        ? pipelineById.get(matchedItemByKey.pipelineId)
        : pipelineBySlug.get(obj.projectSlug);

      const group = getOrCreateGroup(obj.projectSlug, matchedPipeline);
      group.versionsSet.add(obj.version || 'v1');
      group.totalBytes += obj.size;

      const candidateLabelKey =
        obj.kind === 'image'
          ? obj.key
              .replace('/images/', '/labels/')
              .replace(/\.(jpe?g|png|webp|bmp)$/i, '.txt')
          : obj.kind === 'label'
            ? obj.key
            : null;
      const hasLabel =
        obj.kind === 'image' && candidateLabelKey ? labelKeySet.has(candidateLabelKey) : false;

      const baseImgName = obj.filename.replace(/\.txt$/i, '');
      const dbItem =
        matchedItemByKey ||
        (matchedPipeline
          ? dbItemByFilename.get(`${matchedPipeline.id}::${obj.filename}`) ||
            dbItemByFilename.get(`${matchedPipeline.id}::${baseImgName}.jpg`) ||
            dbItemByFilename.get(`${matchedPipeline.id}::${baseImgName}.png`)
          : undefined);

      const rawBbox =
        dbItem && Array.isArray(dbItem.bboxJson) && dbItem.bboxJson.length === 4
          ? ([
              Number(dbItem.bboxJson[0]) || 0,
              Number(dbItem.bboxJson[1]) || 0,
              Number(dbItem.bboxJson[2]) || 0,
              Number(dbItem.bboxJson[3]) || 0,
            ] as [number, number, number, number])
          : ([0, 0, 0, 0] as [number, number, number, number]);

      if (obj.kind === 'image') {
        group.imageCount += 1;
      } else if (obj.kind === 'label') {
        group.labelCount += 1;
      } else {
        group.archiveCount += 1;
        group.archives.push({
          key: obj.key,
          filename: obj.filename,
          size: obj.size,
          lastModified: obj.lastModified,
          kind: obj.kind,
        });
      }

      group.allItems.push({
        key: obj.key,
        filename: obj.filename,
        kind: obj.kind,
        version: obj.version || dbItem?.datasetVersion || 'v1',
        splitGroup:
          obj.splitGroup ||
          (dbItem?.splitGroup === 'train' ||
          dbItem?.splitGroup === 'val' ||
          dbItem?.splitGroup === 'test'
            ? dbItem.splitGroup
            : null),
        size: obj.size,
        lastModified: obj.lastModified,
        hasLabel,
        labelKey: hasLabel ? candidateLabelKey : obj.kind === 'label' ? obj.key : null,
        source: 'rustfs',
        datasetItem: dbItem
          ? {
              id: dbItem.id,
              pipelineId: dbItem.pipelineId,
              runId: dbItem.runId,
              samScore: dbItem.samScore,
              blurScore: dbItem.blurScore,
              samMaskAreaRatio: dbItem.samMaskAreaRatio,
              bboxJson: rawBbox,
              labelClass: dbItem.labelClass,
              qualityStatus:
                dbItem.qualityStatus === 'passed' ||
                dbItem.qualityStatus === 'review' ||
                dbItem.qualityStatus === 'rejected'
                  ? dbItem.qualityStatus
                  : 'passed',
              sourceDomain: dbItem.sourceDomain,
              sourceUrl: dbItem.sourceUrl,
              previewUrl: dbItem.previewUrl,
            }
          : null,
      });
    }

    const allGroupsList = Array.from(groupMap.values()).sort(
      (a, b) => b.imageCount - a.imageCount || a.projectName.localeCompare(b.projectName)
    );

    const availableProjects = allGroupsList.map((g) => ({
      projectKey: g.projectKey,
      projectName: g.projectName,
      imageCount: g.imageCount,
      totalObjects: g.allItems.length,
    }));

    const availableVersionsSet = new Set<string>();
    for (const g of allGroupsList) {
      for (const v of g.versionsSet) availableVersionsSet.add(v);
    }

    const filterProjectKey = (opts.projectKey || 'all').trim();
    const filterVersion = (opts.version || 'all').trim();
    const filterType = (opts.type || 'image').trim();
    const filterSplit = (opts.split || 'all').trim();
    const filterAnalysis = (opts.analysis || 'all').trim();
    const filterQ = (opts.q || '').trim().toLowerCase();
    const sortBy = (opts.sort || 'newest').trim();
    const offset = Math.max(0, Number.isFinite(opts.offset) ? Number(opts.offset) : 0);
    const limit = Math.min(120, Math.max(6, Number.isFinite(opts.limit) ? Number(opts.limit) : 18));

    const groups = allGroupsList
      .filter((g) => filterProjectKey === 'all' || g.projectKey === filterProjectKey)
      .map((g) => {
        const groupMatchesSearch =
          !filterQ ||
          g.projectName.toLowerCase().includes(filterQ) ||
          g.targetClass.toLowerCase().includes(filterQ) ||
          g.rustfsPrefix.toLowerCase().includes(filterQ);

        const matched = g.allItems.filter((item) => {
          if (filterType !== 'all' && item.kind !== filterType) return false;
          if (filterVersion !== 'all' && item.version !== filterVersion) return false;
          if (filterSplit === 'unsplit') {
            if (item.splitGroup !== null) return false;
          } else if (filterSplit !== 'all' && item.splitGroup !== filterSplit) {
            return false;
          }

          if (filterAnalysis !== 'all') {
            const ds = item.datasetItem;
            if (filterAnalysis === 'passed' && ds?.qualityStatus !== 'passed') return false;
            if (filterAnalysis === 'review' && ds?.qualityStatus !== 'review') return false;
            if (filterAnalysis === 'rejected' && ds?.qualityStatus !== 'rejected') return false;
            if (filterAnalysis === 'high_sam' && (!ds || ds.samScore < 0.85)) return false;
            if (
              filterAnalysis === 'mid_sam' &&
              (!ds || ds.samScore < 0.5 || ds.samScore >= 0.85)
            ) {
              return false;
            }
            if (filterAnalysis === 'sharp' && (!ds || ds.blurScore < 110)) return false;
            if (filterAnalysis === 'labeled' && !item.hasLabel) return false;
            if (filterAnalysis === 'unlabeled' && (item.kind !== 'image' || item.hasLabel)) {
              return false;
            }
          }

          if (filterQ && !groupMatchesSearch) {
            const haystack = [
              item.filename,
              item.key,
              item.datasetItem?.labelClass || '',
              item.datasetItem?.sourceDomain || '',
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(filterQ)) return false;
          }

          return true;
        });

        matched.sort((a, b) => {
          if (sortBy === 'oldest') {
            return (a.lastModified || '').localeCompare(b.lastModified || '');
          }
          if (sortBy === 'sam_desc') {
            return (b.datasetItem?.samScore ?? -1) - (a.datasetItem?.samScore ?? -1);
          }
          if (sortBy === 'blur_desc') {
            return (b.datasetItem?.blurScore ?? -1) - (a.datasetItem?.blurScore ?? -1);
          }
          if (sortBy === 'size_desc') {
            return b.size - a.size;
          }
          if (sortBy === 'name_asc') {
            return a.filename.localeCompare(b.filename);
          }
          return (b.lastModified || '').localeCompare(a.lastModified || '');
        });

        const pagedItems = matched.slice(offset, offset + limit);
        const nextOffset = offset + pagedItems.length;

        return {
          projectKey: g.projectKey,
          projectName: g.projectName,
          pipelineId: g.pipelineId,
          targetClass: g.targetClass,
          versions: Array.from(g.versionsSet).sort(),
          imageCount: g.imageCount,
          labelCount: g.labelCount,
          archiveCount: g.archiveCount,
          totalBytes: g.totalBytes,
          matchedCount: matched.length,
          hasMore: nextOffset < matched.length,
          nextOffset,
          rustfsPrefix: g.rustfsPrefix,
          images: pagedItems,
          allMatchedForExport: matched,
          archives: g.archives,
        };
      })
      .filter((g) => g.matchedCount > 0);

    return {
      rustfsConn,
      rustfsConnected: listRes.ok,
      error: listRes.ok ? undefined : listRes.error,
      configId: selectedStored?.id ?? null,
      configName: selectedStored?.name ?? (rustfsConn ? 'Environment RustFS' : null),
      endpoint: rustfsConn?.endpoint ?? null,
      bucket: rustfsConn?.bucket ?? null,
      totalProjects: allGroupsList.length,
      totalImages: allGroupsList.reduce((acc, g) => acc + g.imageCount, 0),
      totalLabels: allGroupsList.reduce((acc, g) => acc + g.labelCount, 0),
      totalArchives: allGroupsList.reduce((acc, g) => acc + g.archiveCount, 0),
      totalBytes: allGroupsList.reduce((acc, g) => acc + g.totalBytes, 0),
      totalMatchedItems: groups.reduce((acc, g) => acc + g.matchedCount, 0),
      truncated: listRes.truncated,
      availableProjects,
      availableVersions: Array.from(availableVersionsSet).sort(),
      groups,
    };
  }

  app.get('/api/rustfs/browse', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await queryRustfsDatasetGroups(req.user!.id, {
        configId: req.query.configId ? Number(req.query.configId) : null,
        projectKey: typeof req.query.projectKey === 'string' ? req.query.projectKey : 'all',
        q: typeof req.query.q === 'string' ? req.query.q : '',
        version: typeof req.query.version === 'string' ? req.query.version : 'all',
        type: typeof req.query.type === 'string' ? req.query.type : 'image',
        split: typeof req.query.split === 'string' ? req.query.split : 'all',
        analysis: typeof req.query.analysis === 'string' ? req.query.analysis : 'all',
        sort: typeof req.query.sort === 'string' ? req.query.sort : 'newest',
        offset: req.query.offset ? Number(req.query.offset) : 0,
        limit: req.query.limit ? Number(req.query.limit) : 18,
        refresh: req.query.refresh === '1' || req.query.refresh === 'true',
      });

      res.json({
        rustfsConnected: result.rustfsConnected,
        error: result.error,
        configId: result.configId,
        configName: result.configName,
        endpoint: result.endpoint,
        bucket: result.bucket,
        totalProjects: result.totalProjects,
        totalImages: result.totalImages,
        totalLabels: result.totalLabels,
        totalArchives: result.totalArchives,
        totalBytes: result.totalBytes,
        totalMatchedItems: result.totalMatchedItems,
        truncated: result.truncated,
        availableProjects: result.availableProjects,
        availableVersions: result.availableVersions,
        groups: result.groups.map(({ allMatchedForExport: _omit, ...g }) => g),
      });
    } catch (err) {
      console.error('RustFS browse error:', err);
      res.status(500).json({ error: 'Failed to browse RustFS datasets.' });
    }
  });

  app.post('/api/rustfs/export-zip', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await queryRustfsDatasetGroups(req.user!.id, {
        configId: req.body?.configId ? Number(req.body.configId) : null,
        projectKey: typeof req.body?.projectKey === 'string' ? req.body.projectKey : 'all',
        q: typeof req.body?.q === 'string' ? req.body.q : '',
        version: typeof req.body?.version === 'string' ? req.body.version : 'all',
        type: typeof req.body?.type === 'string' ? req.body.type : 'all',
        split: typeof req.body?.split === 'string' ? req.body.split : 'all',
        analysis: typeof req.body?.analysis === 'string' ? req.body.analysis : 'all',
        sort: typeof req.body?.sort === 'string' ? req.body.sort : 'newest',
        offset: 0,
        limit: 120,
      });

      if (!result.rustfsConnected || !result.rustfsConn) {
        res.status(400).json({
          error: result.error || 'RustFS S3 storage is not configured or reachable.',
        });
        return;
      }

      const maxObjects = Math.min(500, Math.max(10, Number(req.body?.maxFiles || 350)));
      const keysToPack = new Set<string>();
      const manifestItems: Array<{
        project: string;
        key: string;
        kind: string;
        version: string;
        splitGroup: string | null;
        samScore: number | null;
        blurScore: number | null;
      }> = [];

      for (const group of result.groups) {
        for (const arc of group.archives) {
          if (arc.kind === 'yaml' && keysToPack.size < maxObjects) {
            keysToPack.add(arc.key);
          }
        }
        for (const item of group.allMatchedForExport) {
          if (keysToPack.size >= maxObjects) break;
          keysToPack.add(item.key);
          if (item.labelKey && keysToPack.size < maxObjects) {
            keysToPack.add(item.labelKey);
          }
          manifestItems.push({
            project: group.projectName,
            key: item.key,
            kind: item.kind,
            version: item.version,
            splitGroup: item.splitGroup,
            samScore: item.datasetItem ? item.datasetItem.samScore : null,
            blurScore: item.datasetItem ? item.datasetItem.blurScore : null,
          });
        }
      }

      if (keysToPack.size === 0) {
        res.status(404).json({ error: 'No matching objects found in RustFS for ZIP export.' });
        return;
      }

      const zip = new JSZip();
      let totalBytesPacked = 0;
      const maxTotalBytes = 160 * 1024 * 1024;
      const keyList = Array.from(keysToPack);

      for (let i = 0; i < keyList.length; i += 8) {
        const chunk = keyList.slice(i, i + 8);
        const fetched = await Promise.all(
          chunk.map(async (k) => ({ key: k, res: await getRustfsObjectBytes(result.rustfsConn!, k) }))
        );
        for (const entry of fetched) {
          if (!entry.res.ok) continue;
          if (totalBytesPacked + entry.res.buffer.byteLength > maxTotalBytes) break;
          totalBytesPacked += entry.res.buffer.byteLength;
          const relPath = entry.key.replace(/^datasets\/projects\//i, '').replace(/^\/+/, '');
          zip.file(relPath || entry.key, entry.res.buffer);
        }
        if (totalBytesPacked >= maxTotalBytes) break;
      }

      zip.file(
        'export_manifest.json',
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            bucket: result.bucket,
            projectKey: req.body?.projectKey || 'all',
            filters: {
              version: req.body?.version || 'all',
              type: req.body?.type || 'all',
              split: req.body?.split || 'all',
              analysis: req.body?.analysis || 'all',
              q: req.body?.q || '',
            },
            packedObjects: manifestItems.length,
            items: manifestItems,
          },
          null,
          2
        )
      );

      const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const slug =
        result.groups.length === 1
          ? result.groups[0].projectName.toLowerCase().replace(/[^a-z0-9]+/g, '_')
          : 'rustfs_datasets';

      recordServerLog(
        'rustfs-export',
        'info',
        `Exported ${manifestItems.length} item(s) as ZIP (${Math.max(1, Math.round(zipBuffer.byteLength / 1024))} KB)`
      );

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="scrapedia_${slug}_${new Date().toISOString().slice(0, 10)}.zip"`
      );
      res.send(zipBuffer);
    } catch (err) {
      console.error('RustFS export ZIP error:', err);
      res.status(500).json({ error: 'Failed to package RustFS dataset ZIP.' });
    }
  });

  app.get('/api/rustfs/object', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const key = typeof req.query.key === 'string' ? req.query.key : '';
      const requestedConfigId = req.query.configId ? Number(req.query.configId) : null;
      if (!key.trim()) {
        res.status(400).json({ error: 'Object key is required.' });
        return;
      }

      const rustfsConn = await resolveRustfsConnection(req.user!.id, requestedConfigId, {
        searchQuery: '',
        targetClass: '',
        targetCount: 1,
        batchSize: 1,
        maxIterations: 1,
        resizeWidth: 640,
        resizeHeight: 640,
        cropMode: 'letterbox',
        blurThreshold: 110,
        samModel: 'auto',
        samConfidenceThreshold: 0.8,
        minAreaRatio: 0.08,
        maxAreaRatio: 0.88,
        strategyMode: 'multi_angle_industrial',
      });

      if (!rustfsConn) {
        res.status(404).json({ error: 'No RustFS storage configuration is available.' });
        return;
      }

      const objRes = await getRustfsObjectBytes(rustfsConn, key);
      if (!objRes.ok) {
        res.status(objRes.status).json({ error: objRes.error });
        return;
      }

      res.setHeader('Content-Type', objRes.contentType);
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(objRes.buffer);
    } catch (err) {
      console.error('RustFS object proxy error:', err);
      res.status(500).json({ error: 'Failed to load object from RustFS.' });
    }
  });

  // ==========================================
  // 6. Vite Dev Middleware / Static Prod Serving
  // ==========================================
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Scrapedia server listening on http://0.0.0.0:${PORT}`);
    recordServerLog('server', 'info', `Listening on http://0.0.0.0:${PORT}`);
    if (isLocalSearxngInstalled() && !(process.env.SEARXNG_URL || '').trim()) {
      void ensureLocalSearxngRunning().then((res) => {
        if (res.ok) {
          console.log(`[local-searxng] ${res.message}`);
          recordServerLog('local-searxng', 'info', res.message);
        } else {
          console.warn(`[local-searxng] ${res.message}`);
          recordServerLog('local-searxng', 'warn', res.message);
        }
      });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start Scrapedia server:', err);
  process.exit(1);
});
