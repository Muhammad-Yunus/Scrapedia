import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

const JSON_PREFIX = '@@SCRAPEDIA_JSON@@';
const WORKER_SCRIPT_PATH = path.resolve(process.cwd(), 'python', 'sam_worker.py');

export interface LocalPythonHealthResult {
  ok: boolean;
  message: string;
  device?: string;
  gpuName?: string | null;
  vramGb?: number;
  resolvedModel?: string;
  torchInstalled?: boolean;
  ultralyticsInstalled?: boolean;
  sam3PackageInstalled?: boolean;
  hfTokenEnvPresent?: boolean;
  weightsCached?: boolean;
}

export interface LocalPythonVerifyResult {
  ok: boolean;
  passed: boolean;
  samScore: number;
  areaRatio: number;
  bbox: [number, number, number, number];
  rejectReason: string | null;
  device?: string;
  modelUsed?: string;
  error?: string;
}

function buildWorkerEnv(hfToken?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1' };
  const tok = hfToken?.trim();
  if (tok) {
    env.HF_TOKEN = tok;
    env.HUGGING_FACE_HUB_TOKEN = tok;
  }
  return env;
}

function resolvePythonBin(): string {
  return process.env.SCRAPEDIA_PYTHON_BIN?.trim() || 'python3';
}

const inflightHealthChecks = new Map<string, Promise<LocalPythonHealthResult>>();
const cachedHealthChecks = new Map<
  string,
  { expiresAt: number; result: LocalPythonHealthResult }
>();

export async function checkLocalPythonEnvironment(
  samModel = 'auto',
  hfToken?: string
): Promise<LocalPythonHealthResult> {
  const tokenSig = hfToken?.trim()
    ? `custom:${hfToken.trim().slice(0, 8)}:${hfToken.trim().length}`
    : 'env';
  const cacheKey = `${resolvePythonBin()}::${samModel}::${tokenSig}`;
  const cached = cachedHealthChecks.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const inflight = inflightHealthChecks.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const promise = new Promise<LocalPythonHealthResult>((resolve) => {
    const pyBin = resolvePythonBin();
    const child = spawn(pyBin, [WORKER_SCRIPT_PATH, '--health', '--model', samModel], {
      env: buildWorkerEnv(hfToken),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      resolve({
        ok: false,
        message: 'Timed out while probing local Python GPU environment.',
      });
    }, 15000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        message: `Cannot launch "${pyBin}": ${err.message}`,
      });
    });

    child.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const lines = stdoutBuf.split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (line.startsWith(JSON_PREFIX)) {
          try {
            const parsed = JSON.parse(line.slice(JSON_PREFIX.length)) as {
              ok?: boolean;
              message?: string;
              resolvedModel?: string;
              hfTokenEnvPresent?: boolean;
              weightsCached?: boolean;
              hardware?: {
                device?: string;
                gpuName?: string | null;
                vramGb?: number;
                torchInstalled?: boolean;
                ultralyticsInstalled?: boolean;
                sam3PackageInstalled?: boolean;
              };
            };
            resolve({
              ok: Boolean(parsed.ok),
              message: parsed.message || 'Checked local Python GPU environment.',
              device: parsed.hardware?.device,
              gpuName: parsed.hardware?.gpuName ?? null,
              vramGb: parsed.hardware?.vramGb,
              resolvedModel: parsed.resolvedModel,
              torchInstalled: parsed.hardware?.torchInstalled,
              ultralyticsInstalled: parsed.hardware?.ultralyticsInstalled,
              sam3PackageInstalled: parsed.hardware?.sam3PackageInstalled,
              hfTokenEnvPresent: parsed.hfTokenEnvPresent,
              weightsCached: parsed.weightsCached,
            });
            return;
          } catch {
            // fall through
          }
        }
      }
      resolve({
        ok: false,
        message: stderrBuf.trim() || 'Local Python worker did not return valid health status.',
      });
    });
  });

  inflightHealthChecks.set(cacheKey, promise);
  return promise.then((result) => {
    inflightHealthChecks.delete(cacheKey);
    cachedHealthChecks.set(cacheKey, {
      expiresAt: Date.now() + 15_000,
      result,
    });
    return result;
  });
}

class PersistentLocalPythonWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private waiterQueue: Array<(payload: Record<string, unknown>) => void> = [];
  private activeTokenSignature = '';
  private bootPromise: Promise<void> | null = null;

  public terminate() {
    this.reset();
  }

  private reset() {
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
    if (this.proc) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.proc = null;
    }
    while (this.waiterQueue.length > 0) {
      const rejector = this.waiterQueue.shift()!;
      rejector({ ok: false, error: 'Local Python GPU worker terminated.' });
    }
    this.bootPromise = null;
  }

  private async ensureStarted(hfToken?: string): Promise<void> {
    const tokenSig = hfToken?.trim() ? `custom:${hfToken.trim().slice(0, 8)}:${hfToken.trim().length}` : 'env';
    if (this.proc && !this.proc.killed && this.activeTokenSignature === tokenSig) {
      return;
    }
    if (this.bootPromise && this.activeTokenSignature === tokenSig) {
      return this.bootPromise;
    }

    this.reset();
    this.activeTokenSignature = tokenSig;

    this.bootPromise = new Promise<void>((resolve, reject) => {
      const pyBin = resolvePythonBin();
      const proc = spawn(pyBin, [WORKER_SCRIPT_PATH, '--stdio'], {
        env: buildWorkerEnv(hfToken),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.proc = proc;

      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.reset();
          reject(new Error('Local Python GPU worker startup timed out.'));
        }
      }, 20000);

      const rl = readline.createInterface({ input: proc.stdout });
      this.rl = rl;

      rl.on('line', (rawLine) => {
        const line = rawLine.trim();
        if (!line.startsWith(JSON_PREFIX)) return;
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(line.slice(JSON_PREFIX.length)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (!settled && payload.ready) {
          settled = true;
          clearTimeout(timer);
          resolve();
          return;
        }
        const next = this.waiterQueue.shift();
        if (next) next(payload);
      });

      proc.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.reset();
          reject(new Error(`Failed to spawn Python worker (${pyBin}): ${err.message}`));
        }
      });

      proc.on('exit', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('Local Python GPU worker exited during startup.'));
        }
        this.reset();
      });
    });

    return this.bootPromise;
  }

  async verify(input: {
    imageBytes: Buffer;
    targetClass: string;
    samModel: string;
    confidenceThreshold: number;
    minAreaRatio: number;
    maxAreaRatio: number;
    hfToken?: string;
    abortSignal?: AbortSignal;
  }): Promise<LocalPythonVerifyResult> {
    if (input.abortSignal?.aborted) {
      throw new Error('Pipeline terminated by user.');
    }
    await this.ensureStarted(input.hfToken);
    if (input.abortSignal?.aborted) {
      this.reset();
      throw new Error('Pipeline terminated by user.');
    }
    if (!this.proc || !this.proc.stdin.writable) {
      throw new Error('Local Python GPU worker stdin is not writable.');
    }

    return new Promise<LocalPythonVerifyResult>((resolve, reject) => {
      const timeoutMs = 120000; // allow first-time checkpoint download in Colab
      const onAbort = () => {
        clearTimeout(timer);
        this.reset();
        reject(new Error('Pipeline terminated by user.'));
      };
      input.abortSignal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        input.abortSignal?.removeEventListener('abort', onAbort);
        this.reset();
        reject(new Error('Local Python GPU worker inference timed out.'));
      }, timeoutMs);

      this.waiterQueue.push((payload) => {
        clearTimeout(timer);
        input.abortSignal?.removeEventListener('abort', onAbort);
        if (!payload.ok) {
          resolve({
            ok: false,
            passed: false,
            samScore: 0,
            areaRatio: 0,
            bbox: [0, 0, 0, 0],
            rejectReason: null,
            error: String(payload.error || 'Local Python SAM inference failed'),
          });
          return;
        }
        const bboxRaw = Array.isArray(payload.bbox) ? payload.bbox : [0, 0, 0, 0];
        resolve({
          ok: true,
          passed: Boolean(payload.passed),
          samScore: Number(payload.samScore ?? 0),
          areaRatio: Number(payload.areaRatio ?? 0),
          bbox: [
            Number(bboxRaw[0] ?? 0),
            Number(bboxRaw[1] ?? 0),
            Number(bboxRaw[2] ?? 0),
            Number(bboxRaw[3] ?? 0),
          ],
          rejectReason: payload.rejectReason ? String(payload.rejectReason) : null,
          device: payload.device ? String(payload.device) : undefined,
          modelUsed: payload.modelUsed ? String(payload.modelUsed) : undefined,
        });
      });

      const line = JSON.stringify({
        cmd: 'verify',
        imageBase64: input.imageBytes.toString('base64'),
        targetClass: input.targetClass,
        samModel: input.samModel,
        confidenceThreshold: input.confidenceThreshold,
        minAreaRatio: input.minAreaRatio,
        maxAreaRatio: input.maxAreaRatio,
        hfToken: input.hfToken,
      });

      this.proc!.stdin.write(`${line}\n`);
    });
  }
}

export const sharedLocalPythonWorker = new PersistentLocalPythonWorker();

export interface HfRepoStatus {
  repo: string;
  reachable: boolean;
  gated: boolean | string;
  accessGranted: boolean;
  statusCode: number;
  note: string;
}

export async function checkHuggingFaceSamStatus(hfToken?: string): Promise<{
  ok: boolean;
  tokenProvided: boolean;
  tokenValid: boolean;
  username?: string;
  repos: HfRepoStatus[];
  summary: string;
}> {
  const token = (hfToken || process.env.HF_TOKEN || '').trim();
  const headers: Record<string, string> = {
    'User-Agent': 'Scrapedia/1.0',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let tokenValid = false;
  let username: string | undefined;
  if (token) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const whoResp = await fetch('https://huggingface.co/api/whoami-v2', {
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (whoResp.ok) {
        const whoJson = (await whoResp.json()) as { name?: string };
        tokenValid = true;
        username = whoJson.name;
      }
    } catch {
      tokenValid = false;
    }
  }

  const targetRepos = ['facebook/sam3', 'facebook/sam3.1'];
  const repos: HfRepoStatus[] = [];

  for (const repo of targetRepos) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const metaResp = await fetch(`https://huggingface.co/api/models/${repo}`, {
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);

      let gated: boolean | string = true;
      if (metaResp.ok) {
        const meta = (await metaResp.json()) as { gated?: boolean | string };
        gated = meta.gated ?? false;
      }

      // Check gated file access on actual checkpoint weight file
      const targetWeightFile =
        repo === 'facebook/sam3.1' ? 'sam3.1_multiplex.pt' : 'sam3.pt';
      const fCtrl = new AbortController();
      const fTimer = setTimeout(() => fCtrl.abort(), 7000);
      let fileResp = await fetch(
        `https://huggingface.co/${repo}/resolve/main/${targetWeightFile}`,
        {
          method: 'HEAD',
          headers,
          redirect: 'manual',
          signal: fCtrl.signal,
        }
      );
      if (fileResp.status === 404) {
        fileResp = await fetch(`https://huggingface.co/${repo}/resolve/main/config.json`, {
          method: 'HEAD',
          headers,
          redirect: 'manual',
          signal: fCtrl.signal,
        });
      }
      clearTimeout(fTimer);

      const statusCode = fileResp.status;
      const accessGranted = statusCode === 200 || statusCode === 301 || statusCode === 302 || statusCode === 307;

      let note = '';
      if (accessGranted) {
        note = 'Approved & accessible';
      } else if (statusCode === 401) {
        note = token ? 'HF_TOKEN unauthorized / invalid' : 'Gated repo — HF_TOKEN required';
      } else if (statusCode === 403) {
        note = 'Token valid, awaiting Meta gated access approval';
      } else if (statusCode === 404) {
        note = metaResp.ok ? 'Repo exists (weights filename differs)' : 'Repo not publicly listed';
      } else {
        note = `HTTP ${statusCode}`;
      }

      repos.push({
        repo,
        reachable: metaResp.ok || statusCode > 0,
        gated,
        accessGranted,
        statusCode,
        note,
      });
    } catch (err) {
      repos.push({
        repo,
        reachable: false,
        gated: true,
        accessGranted: false,
        statusCode: 0,
        note: err instanceof Error ? err.message : 'Network error',
      });
    }
  }

  const anyGranted = repos.some((r) => r.accessGranted);
  let summary = '';
  if (!token) {
    summary = 'No HF_TOKEN provided. SAM 2.1 (sam2.1_l.pt / auto) runs without HF_TOKEN; gated SAM 3 / 3.1 requires a Read token.';
  } else if (!tokenValid) {
    summary = 'HF_TOKEN appears invalid or expired on Hugging Face.';
  } else if (anyGranted) {
    summary = `HF_TOKEN verified (${username || 'authenticated'}). Gated SAM 3 access granted.`;
  } else {
    summary = `HF_TOKEN valid (${username || 'authenticated'}), but facebook/sam3 & facebook/sam3.1 gated approval is still pending.`;
  }

  return {
    ok: !token || tokenValid,
    tokenProvided: Boolean(token),
    tokenValid,
    username,
    repos,
    summary,
  };
}
