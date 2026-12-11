import { ChildProcess, spawn } from 'node:child_process';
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
    fs.writeFileSync(SETTINGS_FILE, DEFAULT_SETTINGS_YML, 'utf8');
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
    const resp = await fetch(`${LOCAL_SEARXNG_URL}/healthz`, {
      signal: controller.signal,
    }).catch(() =>
      fetch(`${LOCAL_SEARXNG_URL}/`, {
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

        childProc.on('exit', () => {
          childProc = null;
        });

        childProc.stderr?.on('data', (chunk: Buffer) => {
          const line = chunk.toString('utf8').trim();
          if (line && line.includes('ERROR:searx:') && !line.includes('not a git repository')) {
            console.warn('[local-searxng]', line);
          }
        });
      }

      const deadline = Date.now() + 18_000;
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
        await new Promise((r) => setTimeout(r, 350));
      }

      return {
        ok: false,
        url: LOCAL_SEARXNG_URL,
        message: 'Timed out waiting for local sandbox SearXNG to listen on 127.0.0.1:8888.',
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
