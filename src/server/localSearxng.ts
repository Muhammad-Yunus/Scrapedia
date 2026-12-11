import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_PORT = Number(process.env.SEARXNG_PORT || 8888) || 8888;
const BIND_HOST = '127.0.0.1';
const LOCAL_SEARXNG_URL = `http://${BIND_HOST}:${DEFAULT_PORT}`;

const SEARXNG_DIR = path.resolve(process.cwd(), '.searxng');
const VENV_PYTHON = path.join(SEARXNG_DIR, 'venv', 'bin', 'python');
const REPO_DIR = path.join(SEARXNG_DIR, 'repo');
const SETTINGS_FILE = path.join(SEARXNG_DIR, 'settings.yml');
const WEBAPP_ENTRY = path.join(REPO_DIR, 'searx', 'webapp.py');

const DEFAULT_SETTINGS_YML = `use_default_settings: true

server:
  port: 8888
  bind_address: "127.0.0.1"
  secret_key: "scrapedia-runtime-replaced"
  limiter: false
  image_proxy: false
  method: "GET"

search:
  safe_search: 0
  autocomplete: ""
  default_lang: "en"
  formats:
    - html
    - json

engines:
  - name: google images
    disabled: false
  - name: bing images
    disabled: false
  - name: duckduckgo images
    disabled: false
  - name: qwant images
    disabled: false
`;

function ensureSettingsFile(): void {
  if (!fs.existsSync(SETTINGS_FILE) && fs.existsSync(SEARXNG_DIR)) {
    const content = DEFAULT_SETTINGS_YML.replace(
      'scrapedia-runtime-replaced',
      getRuntimeSecret()
    );
    fs.writeFileSync(SETTINGS_FILE, content, 'utf8');
  }
}

let childProc: ChildProcess | null = null;
let startingPromise: Promise<{ ok: boolean; url: string; message: string }> | null = null;
let runtimeSecret: string | null = null;

function getRuntimeSecret(): string {
  const envSecret = (process.env.SEARXNG_SECRET || '').trim();
  if (envSecret && envSecret !== 'ultrasecretkey') return envSecret;
  if (!runtimeSecret) {
    runtimeSecret = crypto.randomBytes(32).toString('hex');
  }
  return runtimeSecret;
}

export function isLocalSearxngInstalled(): boolean {
  ensureSettingsFile();
  return fs.existsSync(VENV_PYTHON) && fs.existsSync(WEBAPP_ENTRY) && fs.existsSync(SETTINGS_FILE);
}

export function getLocalSearxngBaseUrl(): string {
  return LOCAL_SEARXNG_URL;
}

async function probeHttpAlive(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const headers = {
      'X-Forwarded-For': '127.0.0.1',
      'X-Real-IP': '127.0.0.1',
    };
    const resp = await fetch(`${LOCAL_SEARXNG_URL}/healthz`, {
      headers,
      signal: controller.signal,
    }).catch(() =>
      fetch(`${LOCAL_SEARXNG_URL}/`, {
        headers,
        signal: controller.signal,
      })
    );
    clearTimeout(timer);
    return resp.status >= 200 && resp.status < 500;
  } catch {
    return false;
  }
}

export async function getLocalSearxngStatus(): Promise<{
  installed: boolean;
  running: boolean;
  url: string;
}> {
  const installed = isLocalSearxngInstalled();
  const running = installed ? await probeHttpAlive() : false;
  return {
    installed,
    running,
    url: LOCAL_SEARXNG_URL,
  };
}

export async function ensureLocalSearxngRunning(): Promise<{
  ok: boolean;
  url: string;
  message: string;
}> {
  if (!isLocalSearxngInstalled()) {
    return {
      ok: false,
      url: LOCAL_SEARXNG_URL,
      message:
        'Local sandbox SearXNG is not installed (.searxng/venv missing). Provide an external SEARXNG_URL or run setup.',
    };
  }

  if (await probeHttpAlive()) {
    return {
      ok: true,
      url: LOCAL_SEARXNG_URL,
      message: `Local sandbox SearXNG online at ${LOCAL_SEARXNG_URL}`,
    };
  }

  if (startingPromise) {
    return startingPromise;
  }

  startingPromise = (async () => {
    const recentLogs: string[] = [];
    const pushLog = (chunk: Buffer) => {
      const lines = chunk
        .toString('utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        if (line.includes('not a git repository')) continue;
        recentLogs.push(line);
        if (recentLogs.length > 25) recentLogs.shift();
        if (
          line.includes('ERROR:') ||
          line.includes('Traceback') ||
          line.includes('Error:') ||
          line.includes('Exception')
        ) {
          console.warn('[local-searxng]', line);
        }
      }
    };

    try {
      if (!childProc || childProc.killed || childProc.exitCode !== null) {
        childProc = spawn(VENV_PYTHON, ['-m', 'searx.webapp'], {
          cwd: REPO_DIR,
          env: {
            ...process.env,
            PYTHONUNBUFFERED: '1',
            PYTHONPATH: REPO_DIR,
            SEARXNG_SETTINGS_PATH: SETTINGS_FILE,
            SEARXNG_SECRET: getRuntimeSecret(),
            SEARXNG_BIND_ADDRESS: BIND_HOST,
            SEARXNG_PORT: String(DEFAULT_PORT),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        childProc.stdout?.on('data', pushLog);
        childProc.stderr?.on('data', pushLog);

        childProc.on('exit', (code) => {
          if (code !== null && code !== 0 && recentLogs.length > 0) {
            console.warn(
              `[local-searxng] exited with code ${code}: ${recentLogs.slice(-5).join(' | ')}`
            );
          }
          childProc = null;
        });
      }

      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        if (await probeHttpAlive()) {
          return {
            ok: true,
            url: LOCAL_SEARXNG_URL,
            message: `Local sandbox SearXNG booted at ${LOCAL_SEARXNG_URL}`,
          };
        }
        if (!childProc || childProc.exitCode !== null) {
          break;
        }
        await new Promise((r) => setTimeout(r, 400));
      }

      const tail = recentLogs.slice(-4).join(' | ');
      return {
        ok: false,
        url: LOCAL_SEARXNG_URL,
        message: tail
          ? `Local SearXNG failed to start: ${tail}`
          : 'Timed out waiting for local sandbox SearXNG to listen on 127.0.0.1:8888.',
      };
    } finally {
      startingPromise = null;
    }
  })();

  return startingPromise;
}

export function stopLocalSearxng(): void {
  if (childProc && !childProc.killed) {
    try {
      childProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    childProc = null;
  }
}

process.once('exit', stopLocalSearxng);
