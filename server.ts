import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { isPostgresConfigured } from './src/db/index.ts';
import { decryptSecret, maskAccessKey, repo } from './src/db/repository.ts';
import {
  AuthenticatedRequest,
  createSessionToken,
  hashPassword,
  requireAuth,
  verifyPassword,
} from './src/server/auth.ts';
import {
  ColabExportParams,
  generateColabNotebookJson,
  generateColabPythonScript,
} from './src/server/colabTemplate.ts';
import {
  RustfsConnection,
  testRustfsConnection,
  uploadDatasetArtifactToRustfs,
} from './src/server/rustfs.ts';
import {
  evaluateCandidate,
  PipelineStrategyParams,
  searchImagesBatch,
} from './src/server/scraper.ts';
import { validateServiceEndpointUrl } from './src/server/ssrf.ts';

const PORT = 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // ==========================================
  // 1. Authentication (Username & Password)
  // ==========================================
  app.post('/api/auth/register', async (req, res) => {
    try {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');

      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
        res.status(400).json({
          error: 'Username must be 3-32 characters using letters, numbers, underscores, or dots.',
        });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }

      const existing = await repo.findUserByUsername(username);
      if (existing) {
        res.status(409).json({ error: 'Username is already registered.' });
        return;
      }

      const passwordHash = hashPassword(password);
      const user = await repo.createUser(username, passwordHash);
      const token = createSessionToken({
        uid: user.id,
        username: user.username,
        role: user.role,
      });

      res.status(201).json({
        token,
        user: { id: user.id, username: user.username, role: user.role },
      });
    } catch (err) {
      console.error('Register error:', err);
      res.status(500).json({ error: 'Failed to create account.' });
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
        user: { id: user.id, username: user.username, role: user.role },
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
      const name = String(req.body?.name || 'Untitled Pipeline').slice(0, 120);
      const targetClass = String(req.body?.targetClass || 'object').slice(0, 80);
      const targetCount = Math.min(10000, Math.max(1, Number(req.body?.targetCount || 500)));
      const saved = await repo.savePipeline(req.user!.id, {
        id: req.body?.id ? Number(req.body.id) : undefined,
        name,
        targetClass,
        targetCount,
        nodesJson: req.body?.nodesJson || [],
        edgesJson: req.body?.edgesJson || [],
        strategyConfigJson: req.body?.strategyConfigJson || {},
        rustfsConfigId: req.body?.rustfsConfigId ? Number(req.body.rustfsConfigId) : null,
      });
      res.json({ pipeline: saved });
    } catch (err) {
      console.error('Save pipeline failed:', err);
      res.status(500).json({ error: 'Could not save pipeline.' });
    }
  });

  // ==========================================
  // 3. RustFS Storage Configurations (Protected)
  // ==========================================
  app.get('/api/rustfs-configs', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const rows = await repo.listRustfsConfigs(req.user!.id);
      res.json({
        configs: rows.map((c) => ({
          id: c.id,
          name: c.name,
          endpoint: c.endpoint,
          region: c.region,
          bucket: c.bucket,
          accessKeyMasked: maskAccessKey(c.accessKey),
          prefix: c.prefix,
          useSsl: c.useSsl,
          createdAt: c.createdAt,
        })),
      });
    } catch (err) {
      console.error('List RustFS configs error:', err);
      res.status(500).json({ error: 'Failed to list RustFS storage configurations.' });
    }
  });

  app.post('/api/rustfs-configs', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.body?.name || 'Primary RustFS').slice(0, 80);
      const endpoint = String(req.body?.endpoint || '').trim();
      const region = String(req.body?.region || 'us-east-1').trim();
      const bucket = String(req.body?.bucket || '').trim();
      const accessKey = String(req.body?.accessKey || '').trim();
      const secretKey = String(req.body?.secretKey || '').trim();
      const prefix = String(req.body?.prefix || 'datasets/').trim();
      const useSsl = Boolean(req.body?.useSsl ?? endpoint.startsWith('https://'));

      if (!endpoint || !bucket || !accessKey || !secretKey) {
        res.status(400).json({
          error: 'Endpoint, bucket, access key, and secret key are required.',
        });
        return;
      }

      validateServiceEndpointUrl(endpoint);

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
          createdAt: saved.createdAt,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save RustFS configuration.';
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

  app.post('/api/rustfs-configs/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      let conn: RustfsConnection;
      if (req.body?.configId) {
        const stored = await repo.getRustfsConfig(req.user!.id, Number(req.body.configId));
        if (!stored) {
          res.status(404).json({ error: 'RustFS configuration not found.' });
          return;
        }
        conn = {
          endpoint: stored.endpoint,
          region: stored.region,
          bucket: stored.bucket,
          accessKey: stored.accessKey,
          secretKey: decryptSecret(stored.secretKeyEncrypted),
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
      res.status(400).json({ ok: false, message });
    }
  });

  // ==========================================
  // 4. Pipeline Execution Engine (SSE Streaming)
  // ==========================================
  async function streamPipelineExecution(
    res: express.Response,
    params: PipelineStrategyParams,
    options: {
      userId: number | null;
      pipelineId: number | null;
      rustfsConn: RustfsConnection | null;
    }
  ) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const previewCap = Math.min(params.targetCount, Number(params.batchSize || 12), 24);
    let runId: number | null = null;

    if (options.userId && options.pipelineId) {
      const run = await repo.createScrapeRun(options.userId, {
        pipelineId: options.pipelineId,
        searchQuery: params.searchQuery,
        targetCount: params.targetCount,
        cudaDevice: params.colabWorkerUrl ? 'colab-remote-cuda' : 'cpu-preview-gate',
      });
      runId = run.id;
    }

    const seenHashes = new Set<string>();
    const logs: string[] = [];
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
        `Starting Scrapedia pipeline for "${params.targetClass}" (batch target: ${previewCap} / dataset goal: ${params.targetCount})`
      );

      for (let iter = 0; iter < Math.min(params.maxIterations, 4); iter++) {
        if (passedSamCount >= previewCap) break;
        iterations = iter + 1;

        sendEvent('stage', { stage: 'search', iteration: iterations });
        pushLog(`Loop ${iterations}: Querying image sources for "${params.searchQuery}"...`);
        const candidates = await searchImagesBatch(
          params.searchQuery,
          iter,
          params.strategyMode
        );
        searchedCount += candidates.length;
        sendEvent('metrics', {
          searchedCount,
          downloadedCount,
          preprocessedCount,
          passedSamCount,
          uploadedCount,
          rejectedCount,
          iterations,
        });
        pushLog(`Found ${candidates.length} candidate URLs in loop ${iterations}.`);

        const batchSlice = candidates.slice(0, 12);
        let geminiBudget = 4;

        for (const candidate of batchSlice) {
          if (passedSamCount >= previewCap) break;

          sendEvent('stage', { stage: 'extract', iteration: iterations });
          const useGemini = geminiBudget > 0 && !params.colabWorkerUrl;
          if (useGemini) geminiBudget--;

          sendEvent('stage', { stage: 'preprocess', iteration: iterations });
          sendEvent('stage', { stage: 'sam_detect', iteration: iterations });

          const evaluated = await evaluateCandidate(candidate, params, seenHashes, useGemini);
          if (evaluated.buffer) {
            downloadedCount++;
            preprocessedCount++;
          }

          sendEvent('stage', { stage: 'quality_gate', iteration: iterations });

          let rustfsObjectKey: string | null = null;
          if (evaluated.qualityStatus === 'passed') {
            passedSamCount++;
            sendEvent('stage', { stage: 'rustfs_upload', iteration: iterations });

            if (options.rustfsConn && evaluated.buffer) {
              const imgUpload = await uploadDatasetArtifactToRustfs(
                options.rustfsConn,
                `images/${evaluated.filename}`,
                evaluated.buffer,
                'image/jpeg'
              );
              await uploadDatasetArtifactToRustfs(
                options.rustfsConn,
                `labels/${evaluated.filename.replace(/\.jpg$/, '.txt')}`,
                evaluated.yoloLabel,
                'text/plain'
              );
              rustfsObjectKey = imgUpload.objectKey;
              if (imgUpload.uploaded) uploadedCount++;
            } else {
              rustfsObjectKey = `staged/${params.targetClass.toLowerCase().replace(/\s+/g, '_')}/${evaluated.filename}`;
              uploadedCount++;
            }

            pushLog(
              `PASS ${evaluated.filename} | SAM=${evaluated.samScore.toFixed(2)} | Blur=${evaluated.blurScore} -> ${rustfsObjectKey}`
            );
          } else {
            rejectedCount++;
            pushLog(`REJECT ${evaluated.filename} | Reason: ${evaluated.rejectReason}`);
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
            rustfsObjectKey,
            previewUrl: evaluated.previewUrl,
          };

          if (options.userId && options.pipelineId && runId) {
            await repo.insertDatasetItems([
              {
                runId,
                pipelineId: options.pipelineId,
                userId: options.userId,
                ...itemPayload,
              },
            ]);
          }

          sendEvent('item', {
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            ...itemPayload,
            createdAt: new Date().toISOString(),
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

        if (passedSamCount < previewCap) {
          sendEvent('stage', { stage: 'loop_strategy', iteration: iterations });
          pushLog(
            `Loop Strategy: ${passedSamCount}/${previewCap} batch verified. Expanding query strategy for next iteration.`
          );
        }
      }

      if (options.userId && runId) {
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
      }

      pushLog(
        `Pipeline finished: ${passedSamCount} verified images, ${rejectedCount} rejected across ${iterations} loop(s).`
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
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Execution interrupted';
      pushLog(`Error: ${msg}`);
      if (options.userId && runId) {
        await repo.updateScrapeRun(options.userId, runId, {
          status: 'failed',
          logsJson: logs,
          completedAt: new Date().toISOString(),
        });
      }
      sendEvent('error', { message: msg });
      res.end();
    }
  }

  app.post('/api/pipeline/execute', requireAuth, async (req: AuthenticatedRequest, res) => {
    const params = req.body?.params as PipelineStrategyParams;
    if (!params?.searchQuery || !params?.targetClass) {
      res.status(400).json({ error: 'Search query and target class are required.' });
      return;
    }

    const savedPipeline = await repo.savePipeline(req.user!.id, {
      id: req.body?.pipelineId ? Number(req.body.pipelineId) : undefined,
      name: String(req.body?.pipelineName || `${params.targetClass} Dataset Flow`),
      targetClass: params.targetClass,
      targetCount: params.targetCount,
      nodesJson: req.body?.nodesJson || [],
      edgesJson: req.body?.edgesJson || [],
      strategyConfigJson: params,
      rustfsConfigId: req.body?.rustfsConfigId ? Number(req.body.rustfsConfigId) : null,
    });

    let rustfsConn: RustfsConnection | null = null;
    if (req.body?.rustfsConfigId) {
      const stored = await repo.getRustfsConfig(req.user!.id, Number(req.body.rustfsConfigId));
      if (stored) {
        rustfsConn = {
          endpoint: stored.endpoint,
          region: stored.region,
          bucket: stored.bucket,
          accessKey: stored.accessKey,
          secretKey: decryptSecret(stored.secretKeyEncrypted),
          prefix: stored.prefix,
        };
      }
    }

    await streamPipelineExecution(res, params, {
      userId: req.user!.id,
      pipelineId: savedPipeline.id,
      rustfsConn,
    });
  });

  // Preview-mode stateless run for unauthenticated workspace exploration (no DB or credentials used)
  app.post('/api/pipeline/preview-execute', async (req, res) => {
    const params = req.body?.params as PipelineStrategyParams;
    if (!params?.searchQuery || !params?.targetClass) {
      res.status(400).json({ error: 'Search query and target class are required.' });
      return;
    }
    await streamPipelineExecution(res, params, {
      userId: null,
      pipelineId: null,
      rustfsConn: null,
    });
  });

  app.get('/api/runs', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const runs = await repo.listScrapeRuns(req.user!.id);
      res.json({ runs });
    } catch {
      res.status(500).json({ error: 'Failed to load run history.' });
    }
  });

  app.get('/api/dataset-items', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const runId = req.query.runId ? Number(req.query.runId) : undefined;
      const items = await repo.listDatasetItems(req.user!.id, runId);
      res.json({ items });
    } catch {
      res.status(500).json({ error: 'Failed to load dataset items.' });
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
  });
}

startServer().catch((err) => {
  console.error('Failed to start Scrapedia server:', err);
  process.exit(1);
});
