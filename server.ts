import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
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
  normalizeRustfsEndpoint,
  type RustfsConnection,
  testRustfsConnection,
  uploadDatasetArtifactToRustfs,
} from './src/server/rustfs.ts';
import {
  evaluateCandidate,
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

function sanitizeNodesForStorage(nodesRaw: unknown) {
  if (!Array.isArray(nodesRaw)) return [];
  return nodesRaw.map((node) => {
    if (!node || typeof node !== 'object') return node;
    const n = node as { config?: Record<string, unknown> };
    if (!n.config || typeof n.config !== 'object' || !('hfToken' in n.config)) {
      return node;
    }
    const { hfToken: _omit, ...cleanConfig } = n.config;
    return { ...node, config: cleanConfig };
  });
}

function sanitizeStrategyForStorage(strategyRaw: unknown) {
  if (!strategyRaw || typeof strategyRaw !== 'object') return {};
  const { hfToken: _omit, ...clean } = strategyRaw as Record<string, unknown>;
  return clean;
}

const PORT = 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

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
        preprocessEnabled: reachableKinds.has('opencv_preprocess'),
        samEnabled: reachableKinds.has('sam_detect'),
        qualityGateEnabled: reachableKinds.has('quality_gate'),
        loopEnabled: reachableKinds.has('loop_strategy'),
        packEnabled: reachableKinds.has('yolo_pack'),
        uploadEnabled: reachableKinds.has('rustfs_upload'),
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
    let iterations = 0;

    const pushLog = (msg: string) => {
      const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
      logs.push(line);
      sendEvent('log', { line });
    };

    try {
      pushLog(
        `Starting Scrapedia pipeline for "${params.targetClass}" (run target: ${runTargetCap} / dataset goal: ${params.targetCount} · max loops: ${maxLoopIterations} · stream batch: ${extractConcurrency})`
      );
      pushLog(
        `Active graph stages: Search -> Extract${stageFlags.preprocessEnabled ? ' -> Preprocess(Sharp)' : ''}${stageFlags.samEnabled ? ' -> SAM/Vision Detect' : ''}${stageFlags.qualityGateEnabled ? ' -> Quality Gate' : ''}${stageFlags.packEnabled ? ` -> Pack(${params.annotationFormat || 'yolo_txt'})` : ''}${stageFlags.uploadEnabled ? ' -> RustFS Store' : ''}`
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

          let rustfsObjectKey: string | null = null;
          if (evaluated.qualityStatus === 'passed') {
            passedSamCount++;

            if (stageFlags.uploadEnabled && options.rustfsConn && evaluated.buffer) {
              sendEvent('stage', { stage: 'rustfs_upload', iteration: iterations });
              const imgUpload = await uploadDatasetArtifactToRustfs(
                options.rustfsConn,
                `images/${evaluated.filename}`,
                evaluated.buffer,
                'image/jpeg'
              );

              const format = params.annotationFormat || 'yolo_txt';
              let lblWarn = '';
              if (
                stageFlags.packEnabled &&
                (format === 'yolo_txt' || format === 'both') &&
                evaluated.yoloLabel
              ) {
                const lblUpload = await uploadDatasetArtifactToRustfs(
                  options.rustfsConn,
                  `labels/${evaluated.filename.replace(/\.jpg$/, '.txt')}`,
                  evaluated.yoloLabel,
                  'text/plain'
                );
                if (!lblUpload.uploaded) {
                  lblWarn = ` (label upload failed: ${lblUpload.error || 'unknown error'})`;
                }
              }

              if (
                stageFlags.packEnabled &&
                (format === 'coco_json' || format === 'both') &&
                evaluated.verifierMode !== 'none' &&
                evaluated.bbox[2] > 0 &&
                evaluated.bbox[3] > 0
              ) {
                const imgIdx = cocoImages.length + 1;
                cocoImages.push({
                  id: imgIdx,
                  file_name: evaluated.filename,
                  width: evaluated.width,
                  height: evaluated.height,
                });
                const [cx, cy, bw, bh] = evaluated.bbox;
                const bx = Math.max(0, (cx - bw / 2) * evaluated.width);
                const by = Math.max(0, (cy - bh / 2) * evaluated.height);
                const bwPx = bw * evaluated.width;
                const bhPx = bh * evaluated.height;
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

              if (imgUpload.uploaded) {
                rustfsObjectKey = imgUpload.objectKey;
                uploadedCount++;
                pushLog(
                  `PASS ${evaluated.filename} | Score=${evaluated.samScore.toFixed(2)} [${modeTag}] | Blur=${evaluated.blurScore} | UPLOADED -> s3://${options.rustfsConn.bucket}/${imgUpload.objectKey}${lblWarn}`
                );
              } else {
                rustfsObjectKey = null;
                pushLog(
                  `PASS ${evaluated.filename} | Score=${evaluated.samScore.toFixed(2)} [${modeTag}] | Blur=${evaluated.blurScore} | RUSTFS UPLOAD FAILED (${imgUpload.error || 'unknown error'})`
                );
              }
            } else {
              pushLog(
                `PASS ${evaluated.filename} | Score=${evaluated.samScore.toFixed(2)} [${modeTag}] | Blur=${evaluated.blurScore} | ${evaluated.width}x${evaluated.height}`
              );
            }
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
            rustfsObjectKey,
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

      if (
        stageFlags.uploadEnabled &&
        stageFlags.packEnabled &&
        options.rustfsConn &&
        cocoImages.length > 0 &&
        (params.annotationFormat === 'coco_json' || params.annotationFormat === 'both')
      ) {
        const cocoPayload = JSON.stringify(
          {
            images: cocoImages,
            annotations: cocoAnnotations,
            categories: [{ id: 1, name: params.targetClass }],
          },
          null,
          2
        );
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

      pushLog(
        `Pipeline finished: ${passedSamCount} verified images, ${uploadedCount} uploaded to RustFS, ${rejectedCount} rejected across ${iterations} loop(s).`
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
        req.body?.qualityStatus === 'passed' || req.body?.qualityStatus === 'rejected'
          ? (req.body.qualityStatus as 'passed' | 'rejected')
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
        res.status(400).json({ error: 'qualityStatus (passed/rejected) is required for status deletion.' });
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

  app.post('/api/ai-help', async (req, res) => {
    const targetClass = String(req.body?.targetClass || 'object').trim();
    const goal = String(req.body?.prompt || '').trim();
    const apiKey = process.env.GEMINI_API_KEY;

    if (apiKey) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const result = await ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: `You are an object detection dataset architect for Scrapedia (OpenCV + SAM 3.1 CUDA + RustFS).
Target class: "${targetClass}". User question: "${goal || 'Suggest optimal search query strategy and SAM 3.1 thresholds'}".
Provide a concise, practical 3-bullet recommendation covering:
1) Search query variations to scrape hundreds of diverse images
2) Recommended OpenCV blur threshold & crop mode
3) Recommended SAM 3.1 confidence & area ratio bounds.`,
        });
        res.json({ suggestion: result.text || '' });
        return;
      } catch {
        // Fall through to deterministic recommendation
      }
    }

    res.json({
      suggestion: [
        `Search Queries: Combine "${targetClass}", "${targetClass} outdoor", "${targetClass} close up", and "${targetClass} industrial" with Multi-Angle Loop Strategy to prevent yield exhaustion.`,
        `OpenCV Preprocess: Use 640×640 letterbox resize and Laplacian variance >= 110 to filter motion blur before GPU inference.`,
        `SAM 3.1 Gate: Set confidence >= 0.84 and mask area ratio between 0.08 and 0.85 to reject tiny background clutter and extreme crops.`,
      ].join('\n\n'),
    });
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
    if (isLocalSearxngInstalled() && !(process.env.SEARXNG_URL || '').trim()) {
      void ensureLocalSearxngRunning().then((res) => {
        if (res.ok) {
          console.log(`[local-searxng] ${res.message}`);
        } else {
          console.warn(`[local-searxng] ${res.message}`);
        }
      });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start Scrapedia server:', err);
  process.exit(1);
});
