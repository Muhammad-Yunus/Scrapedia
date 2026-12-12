import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { getDrizzleDb, getPgPool } from './index.ts';
import {
  datasetItems,
  pipelines,
  rustfsConfigs,
  scrapeRuns,
  users,
} from './schema.ts';

export interface UserRecord {
  id: number;
  name?: string;
  username: string;
  passwordHash: string;
  role: string;
  createdAt: string;
}

export interface RustfsConfigRecord {
  id: number;
  userId: number;
  name: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKeyEncrypted: string;
  prefix: string;
  useSsl: boolean;
  createdAt: string;
}

export interface PipelineRecord {
  id: number;
  userId: number;
  name: string;
  targetClass: string;
  targetCount: number;
  activeVersion: string;
  versionsJson: string[];
  nodesJson: unknown;
  edgesJson: unknown;
  strategyConfigJson: unknown;
  rustfsConfigId: number | null;
  itemCounts?: {
    total: number;
    passed: number;
    rejected: number;
    review?: number;
    uploaded: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ScrapeRunRecord {
  id: number;
  pipelineId: number;
  userId: number;
  datasetVersion: string;
  status: string;
  searchQuery: string;
  targetCount: number;
  searchedCount: number;
  downloadedCount: number;
  preprocessedCount: number;
  passedSamCount: number;
  uploadedCount: number;
  rejectedCount: number;
  iterations: number;
  cudaDevice: string;
  logsJson: unknown;
  startedAt: string;
  completedAt: string | null;
}

export interface DatasetItemRecord {
  id: number;
  runId: number;
  pipelineId: number;
  userId: number;
  datasetVersion: string;
  sourceUrl: string;
  sourceDomain: string;
  filename: string;
  width: number;
  height: number;
  blurScore: number;
  samScore: number;
  samMaskAreaRatio: number;
  bboxJson: unknown;
  labelClass: string;
  qualityStatus: string;
  rejectReason: string | null;
  verifierMode?: string;
  splitGroup?: string | null;
  rustfsObjectKey: string | null;
  previewUrl: string;
  createdAt: string;
}

interface LocalStoreData {
  nextId: {
    users: number;
    rustfsConfigs: number;
    pipelines: number;
    scrapeRuns: number;
    datasetItems: number;
  };
  users: UserRecord[];
  rustfsConfigs: RustfsConfigRecord[];
  pipelines: PipelineRecord[];
  scrapeRuns: ScrapeRunRecord[];
  datasetItems: DatasetItemRecord[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'scrapedia-store.json');

const CREDENTIAL_KEY_PATH = path.join(DATA_DIR, '.credential-key');
let cachedFallbackKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const envKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (envKey && envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (cachedFallbackKey) return cachedFallbackKey;
  try {
    if (fs.existsSync(CREDENTIAL_KEY_PATH)) {
      const raw = fs.readFileSync(CREDENTIAL_KEY_PATH, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(raw)) {
        cachedFallbackKey = Buffer.from(raw, 'hex');
        return cachedFallbackKey;
      }
    }
  } catch {
    // fall through to create new local key
  }
  const generated = crypto.randomBytes(32);
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(CREDENTIAL_KEY_PATH, generated.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // ignore read-only fs
  }
  cachedFallbackKey = generated;
  return generated;
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function tryDecryptSecret(payload: string): { ok: boolean; value: string } {
  try {
    const [ivHex, tagHex, encHex] = payload.split(':');
    if (!ivHex || !tagHex || !encHex) return { ok: false, value: '' };
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encHex, 'hex')),
      decipher.final(),
    ]);
    const value = decrypted.toString('utf8');
    return { ok: value.length > 0, value };
  } catch {
    return { ok: false, value: '' };
  }
}

export function decryptSecret(payload: string): string {
  return tryDecryptSecret(payload).value;
}

export function maskAccessKey(val: string): string {
  if (!val) return '';
  if (val.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, val.length - 4))}${val.slice(-4)}`;
}

function readLocalStore(): LocalStoreData {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return {
        nextId: { users: 1, rustfsConfigs: 1, pipelines: 1, scrapeRuns: 1, datasetItems: 1 },
        users: [],
        rustfsConfigs: [],
        pipelines: [],
        scrapeRuns: [],
        datasetItems: [],
      };
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    return JSON.parse(raw) as LocalStoreData;
  } catch {
    return {
      nextId: { users: 1, rustfsConfigs: 1, pipelines: 1, scrapeRuns: 1, datasetItems: 1 },
      users: [],
      rustfsConfigs: [],
      pipelines: [],
      scrapeRuns: [],
      datasetItems: [],
    };
  }
}

function writeLocalStore(data: LocalStoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

let schemaInitPromise: Promise<void> | null = null;
async function ensurePostgresSchema(): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      await pool.query(`
        CREATE SCHEMA IF NOT EXISTS scrapedia;

        CREATE TABLE IF NOT EXISTS scrapedia.users (
          id serial PRIMARY KEY,
          name text NOT NULL DEFAULT '',
          username text NOT NULL UNIQUE,
          password_hash text NOT NULL,
          role text NOT NULL DEFAULT 'engineer',
          created_at timestamp NOT NULL DEFAULT now()
        );

        ALTER TABLE scrapedia.users
          ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT '';

        CREATE TABLE IF NOT EXISTS scrapedia.rustfs_configs (
          id serial PRIMARY KEY,
          user_id integer NOT NULL REFERENCES scrapedia.users(id) ON DELETE CASCADE,
          name text NOT NULL,
          endpoint text NOT NULL,
          region text NOT NULL DEFAULT 'us-east-1',
          bucket text NOT NULL,
          access_key text NOT NULL,
          secret_key_encrypted text NOT NULL,
          prefix text NOT NULL DEFAULT 'datasets/',
          use_ssl boolean NOT NULL DEFAULT true,
          created_at timestamp NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS scrapedia.pipelines (
          id serial PRIMARY KEY,
          user_id integer NOT NULL REFERENCES scrapedia.users(id) ON DELETE CASCADE,
          name text NOT NULL,
          target_class text NOT NULL,
          target_count integer NOT NULL DEFAULT 500,
          active_version text NOT NULL DEFAULT 'v1',
          versions_json jsonb NOT NULL DEFAULT '["v1"]'::jsonb,
          nodes_json jsonb NOT NULL,
          edges_json jsonb NOT NULL,
          strategy_config_json jsonb NOT NULL,
          rustfs_config_id integer REFERENCES scrapedia.rustfs_configs(id) ON DELETE SET NULL,
          created_at timestamp NOT NULL DEFAULT now(),
          updated_at timestamp NOT NULL DEFAULT now()
        );

        ALTER TABLE scrapedia.pipelines
          ADD COLUMN IF NOT EXISTS active_version text NOT NULL DEFAULT 'v1';
        ALTER TABLE scrapedia.pipelines
          ADD COLUMN IF NOT EXISTS versions_json jsonb NOT NULL DEFAULT '["v1"]'::jsonb;

        CREATE TABLE IF NOT EXISTS scrapedia.scrape_runs (
          id serial PRIMARY KEY,
          pipeline_id integer NOT NULL REFERENCES scrapedia.pipelines(id) ON DELETE CASCADE,
          user_id integer NOT NULL REFERENCES scrapedia.users(id) ON DELETE CASCADE,
          dataset_version text NOT NULL DEFAULT 'v1',
          status text NOT NULL DEFAULT 'queued',
          search_query text NOT NULL,
          target_count integer NOT NULL,
          searched_count integer NOT NULL DEFAULT 0,
          downloaded_count integer NOT NULL DEFAULT 0,
          preprocessed_count integer NOT NULL DEFAULT 0,
          passed_sam_count integer NOT NULL DEFAULT 0,
          uploaded_count integer NOT NULL DEFAULT 0,
          rejected_count integer NOT NULL DEFAULT 0,
          iterations integer NOT NULL DEFAULT 0,
          cuda_device text NOT NULL DEFAULT 'colab-remote-cuda',
          logs_json jsonb NOT NULL,
          started_at timestamp NOT NULL DEFAULT now(),
          completed_at timestamp
        );

        ALTER TABLE scrapedia.scrape_runs
          ADD COLUMN IF NOT EXISTS dataset_version text NOT NULL DEFAULT 'v1';

        CREATE TABLE IF NOT EXISTS scrapedia.dataset_items (
          id serial PRIMARY KEY,
          run_id integer NOT NULL REFERENCES scrapedia.scrape_runs(id) ON DELETE CASCADE,
          pipeline_id integer NOT NULL REFERENCES scrapedia.pipelines(id) ON DELETE CASCADE,
          user_id integer NOT NULL REFERENCES scrapedia.users(id) ON DELETE CASCADE,
          dataset_version text NOT NULL DEFAULT 'v1',
          source_url text NOT NULL,
          source_domain text NOT NULL,
          filename text NOT NULL,
          width integer NOT NULL,
          height integer NOT NULL,
          blur_score double precision NOT NULL,
          sam_score double precision NOT NULL,
          sam_mask_area_ratio double precision NOT NULL,
          bbox_json jsonb NOT NULL,
          label_class text NOT NULL,
          quality_status text NOT NULL,
          reject_reason text,
          rustfs_object_key text,
          preview_url text NOT NULL,
          created_at timestamp NOT NULL DEFAULT now()
        );

        ALTER TABLE scrapedia.dataset_items
          ADD COLUMN IF NOT EXISTS dataset_version text NOT NULL DEFAULT 'v1';
        ALTER TABLE scrapedia.dataset_items
          ADD COLUMN IF NOT EXISTS verifier_mode text NOT NULL DEFAULT 'none';
        ALTER TABLE scrapedia.dataset_items
          ADD COLUMN IF NOT EXISTS split_group text;
      `);
    })().catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }
  await schemaInitPromise;
}

export const repo = {
  async findUserByUsername(username: string): Promise<UserRecord | null> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.username, username))
        .limit(1);
      if (!rows[0]) return null;
      return {
        ...rows[0],
        createdAt: rows[0].createdAt.toISOString(),
      };
    }
    const store = readLocalStore();
    return store.users.find((u) => u.username.toLowerCase() === username.toLowerCase()) || null;
  },

  async findUserById(id: number): Promise<UserRecord | null> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!rows[0]) return null;
      return { ...rows[0], createdAt: rows[0].createdAt.toISOString() };
    }
    const store = readLocalStore();
    return store.users.find((u) => u.id === id) || null;
  },

  async createUser(username: string, passwordHash: string, name = ''): Promise<UserRecord> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .insert(users)
        .values({ name, username, passwordHash, role: 'engineer' })
        .returning();
      return { ...rows[0], createdAt: rows[0].createdAt.toISOString() };
    }
    const store = readLocalStore();
    const record: UserRecord = {
      id: store.nextId.users++,
      name,
      username,
      passwordHash,
      role: 'engineer',
      createdAt: new Date().toISOString(),
    };
    store.users.push(record);
    writeLocalStore(store);
    return record;
  },

  async listPipelines(userId: number): Promise<PipelineRecord[]> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .select()
        .from(pipelines)
        .where(eq(pipelines.userId, userId))
        .orderBy(desc(pipelines.updatedAt));
      const allItems = await db
        .select({
          pipelineId: datasetItems.pipelineId,
          qualityStatus: datasetItems.qualityStatus,
          rustfsObjectKey: datasetItems.rustfsObjectKey,
        })
        .from(datasetItems)
        .where(eq(datasetItems.userId, userId));

      const countMap = new Map<
        number,
        { total: number; passed: number; rejected: number; review: number; uploaded: number }
      >();
      for (const item of allItems) {
        const entry = countMap.get(item.pipelineId) || {
          total: 0,
          passed: 0,
          rejected: 0,
          review: 0,
          uploaded: 0,
        };
        entry.total++;
        if (item.qualityStatus === 'passed') entry.passed++;
        else if (item.qualityStatus === 'review') entry.review++;
        else entry.rejected++;
        if (item.rustfsObjectKey) entry.uploaded++;
        countMap.set(item.pipelineId, entry);
      }

      return rows.map((r) => ({
        ...r,
        activeVersion: r.activeVersion || 'v1',
        versionsJson: Array.isArray(r.versionsJson) && r.versionsJson.length > 0 ? (r.versionsJson as string[]) : ['v1'],
        itemCounts: countMap.get(r.id) || { total: 0, passed: 0, rejected: 0, review: 0, uploaded: 0 },
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }));
    }
    const store = readLocalStore();
    return store.pipelines
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((p) => {
        const items = store.datasetItems.filter(
          (i) => i.userId === userId && i.pipelineId === p.id
        );
        return {
          ...p,
          activeVersion: p.activeVersion || 'v1',
          versionsJson:
            Array.isArray(p.versionsJson) && p.versionsJson.length > 0 ? p.versionsJson : ['v1'],
          itemCounts: {
            total: items.length,
            passed: items.filter((i) => i.qualityStatus === 'passed').length,
            rejected: items.filter((i) => i.qualityStatus === 'rejected').length,
            review: items.filter((i) => i.qualityStatus === 'review').length,
            uploaded: items.filter((i) => Boolean(i.rustfsObjectKey)).length,
          },
        };
      });
  },

  async getPipeline(userId: number, pipelineId: number): Promise<PipelineRecord | null> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .select()
        .from(pipelines)
        .where(and(eq(pipelines.id, pipelineId), eq(pipelines.userId, userId)))
        .limit(1);
      if (!rows[0]) return null;
      return {
        ...rows[0],
        activeVersion: rows[0].activeVersion || 'v1',
        versionsJson:
          Array.isArray(rows[0].versionsJson) && rows[0].versionsJson.length > 0
            ? (rows[0].versionsJson as string[])
            : ['v1'],
        createdAt: rows[0].createdAt.toISOString(),
        updatedAt: rows[0].updatedAt.toISOString(),
      };
    }
    const store = readLocalStore();
    const p = store.pipelines.find((row) => row.id === pipelineId && row.userId === userId);
    if (!p) return null;
    return {
      ...p,
      activeVersion: p.activeVersion || 'v1',
      versionsJson:
        Array.isArray(p.versionsJson) && p.versionsJson.length > 0 ? p.versionsJson : ['v1'],
    };
  },

  async savePipeline(
    userId: number,
    input: {
      id?: number;
      name: string;
      targetClass: string;
      targetCount: number;
      activeVersion?: string;
      versionsJson?: string[];
      nodesJson: unknown;
      edgesJson: unknown;
      strategyConfigJson: unknown;
      rustfsConfigId?: number | null;
    }
  ): Promise<PipelineRecord> {
    const db = getDrizzleDb();
    const activeVersion = input.activeVersion || 'v1';
    const versionsList =
      input.versionsJson && input.versionsJson.length > 0
        ? Array.from(new Set([...input.versionsJson, activeVersion]))
        : [activeVersion];

    if (db) {
      await ensurePostgresSchema();
      if (input.id) {
        const existingRows = await db
          .select()
          .from(pipelines)
          .where(and(eq(pipelines.id, input.id), eq(pipelines.userId, userId)))
          .limit(1);
        const mergedVersions = existingRows[0]
          ? Array.from(
              new Set([
                ...(Array.isArray(existingRows[0].versionsJson)
                  ? (existingRows[0].versionsJson as string[])
                  : ['v1']),
                activeVersion,
              ])
            )
          : versionsList;
        const updated = await db
          .update(pipelines)
          .set({
            name: input.name,
            targetClass: input.targetClass,
            targetCount: input.targetCount,
            activeVersion,
            versionsJson: input.versionsJson ? versionsList : mergedVersions,
            nodesJson: input.nodesJson,
            edgesJson: input.edgesJson,
            strategyConfigJson: input.strategyConfigJson,
            rustfsConfigId: input.rustfsConfigId ?? null,
            updatedAt: new Date(),
          })
          .where(and(eq(pipelines.id, input.id), eq(pipelines.userId, userId)))
          .returning();
        if (updated[0]) {
          return {
            ...updated[0],
            activeVersion: updated[0].activeVersion || 'v1',
            versionsJson: (updated[0].versionsJson as string[]) || ['v1'],
            createdAt: updated[0].createdAt.toISOString(),
            updatedAt: updated[0].updatedAt.toISOString(),
          };
        }
      }
      const inserted = await db
        .insert(pipelines)
        .values({
          userId,
          name: input.name,
          targetClass: input.targetClass,
          targetCount: input.targetCount,
          activeVersion,
          versionsJson: versionsList,
          nodesJson: input.nodesJson,
          edgesJson: input.edgesJson,
          strategyConfigJson: input.strategyConfigJson,
          rustfsConfigId: input.rustfsConfigId ?? null,
        })
        .returning();
      return {
        ...inserted[0],
        activeVersion: inserted[0].activeVersion || 'v1',
        versionsJson: (inserted[0].versionsJson as string[]) || ['v1'],
        createdAt: inserted[0].createdAt.toISOString(),
        updatedAt: inserted[0].updatedAt.toISOString(),
      };
    }

    const store = readLocalStore();
    const now = new Date().toISOString();
    if (input.id) {
      const existing = store.pipelines.find((p) => p.id === input.id && p.userId === userId);
      if (existing) {
        existing.name = input.name;
        existing.targetClass = input.targetClass;
        existing.targetCount = input.targetCount;
        existing.activeVersion = activeVersion;
        existing.versionsJson = Array.from(
          new Set([...(existing.versionsJson || ['v1']), activeVersion])
        );
        existing.nodesJson = input.nodesJson;
        existing.edgesJson = input.edgesJson;
        existing.strategyConfigJson = input.strategyConfigJson;
        existing.rustfsConfigId = input.rustfsConfigId ?? null;
        existing.updatedAt = now;
        writeLocalStore(store);
        return existing;
      }
    }
    const created: PipelineRecord = {
      id: store.nextId.pipelines++,
      userId,
      name: input.name,
      targetClass: input.targetClass,
      targetCount: input.targetCount,
      activeVersion,
      versionsJson: versionsList,
      nodesJson: input.nodesJson,
      edgesJson: input.edgesJson,
      strategyConfigJson: input.strategyConfigJson,
      rustfsConfigId: input.rustfsConfigId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    store.pipelines.push(created);
    writeLocalStore(store);
    return created;
  },

  async setPipelineVersion(
    userId: number,
    pipelineId: number,
    version: string,
    addIfMissing = true
  ): Promise<PipelineRecord | null> {
    const cleanVer = version.trim() || 'v1';
    const current = await this.getPipeline(userId, pipelineId);
    if (!current) return null;
    const versions = addIfMissing
      ? Array.from(new Set([...(current.versionsJson || ['v1']), cleanVer]))
      : current.versionsJson || ['v1'];
    return this.savePipeline(userId, {
      id: current.id,
      name: current.name,
      targetClass: current.targetClass,
      targetCount: current.targetCount,
      activeVersion: cleanVer,
      versionsJson: versions,
      nodesJson: current.nodesJson,
      edgesJson: current.edgesJson,
      strategyConfigJson: current.strategyConfigJson,
      rustfsConfigId: current.rustfsConfigId,
    });
  },

  async deletePipeline(
    userId: number,
    pipelineId: number
  ): Promise<{ deleted: boolean; objectKeys: string[] }> {
    const items = await this.listDatasetItems(userId, { pipelineId, limit: 5000 });
    const objectKeys = items
      .map((i) => i.rustfsObjectKey)
      .filter((k): k is string => Boolean(k));

    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const deleted = await db
        .delete(pipelines)
        .where(and(eq(pipelines.id, pipelineId), eq(pipelines.userId, userId)))
        .returning();
      return { deleted: deleted.length > 0, objectKeys };
    }
    const store = readLocalStore();
    const idx = store.pipelines.findIndex((p) => p.id === pipelineId && p.userId === userId);
    if (idx === -1) return { deleted: false, objectKeys: [] };
    store.pipelines.splice(idx, 1);
    store.scrapeRuns = store.scrapeRuns.filter(
      (r) => !(r.pipelineId === pipelineId && r.userId === userId)
    );
    store.datasetItems = store.datasetItems.filter(
      (i) => !(i.pipelineId === pipelineId && i.userId === userId)
    );
    writeLocalStore(store);
    return { deleted: true, objectKeys };
  },

  async listRustfsConfigs(userId: number): Promise<RustfsConfigRecord[]> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .select()
        .from(rustfsConfigs)
        .where(eq(rustfsConfigs.userId, userId))
        .orderBy(desc(rustfsConfigs.createdAt));
      return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
    }
    const store = readLocalStore();
    return store.rustfsConfigs
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async getRustfsConfig(userId: number, id: number): Promise<RustfsConfigRecord | null> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .select()
        .from(rustfsConfigs)
        .where(and(eq(rustfsConfigs.id, id), eq(rustfsConfigs.userId, userId)))
        .limit(1);
      if (!rows[0]) return null;
      return { ...rows[0], createdAt: rows[0].createdAt.toISOString() };
    }
    const store = readLocalStore();
    return store.rustfsConfigs.find((c) => c.id === id && c.userId === userId) || null;
  },

  async saveRustfsConfig(
    userId: number,
    input: {
      name: string;
      endpoint: string;
      region: string;
      bucket: string;
      accessKey: string;
      secretKey: string;
      prefix: string;
      useSsl: boolean;
    }
  ): Promise<RustfsConfigRecord> {
    const secretKeyEncrypted = encryptSecret(input.secretKey);
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const inserted = await db
        .insert(rustfsConfigs)
        .values({
          userId,
          name: input.name,
          endpoint: input.endpoint,
          region: input.region,
          bucket: input.bucket,
          accessKey: input.accessKey,
          secretKeyEncrypted,
          prefix: input.prefix,
          useSsl: input.useSsl,
        })
        .returning();
      return { ...inserted[0], createdAt: inserted[0].createdAt.toISOString() };
    }
    const store = readLocalStore();
    const record: RustfsConfigRecord = {
      id: store.nextId.rustfsConfigs++,
      userId,
      name: input.name,
      endpoint: input.endpoint,
      region: input.region,
      bucket: input.bucket,
      accessKey: input.accessKey,
      secretKeyEncrypted,
      prefix: input.prefix,
      useSsl: input.useSsl,
      createdAt: new Date().toISOString(),
    };
    store.rustfsConfigs.push(record);
    writeLocalStore(store);
    return record;
  },

  async updateRustfsConfig(
    userId: number,
    id: number,
    input: {
      name?: string;
      endpoint?: string;
      region?: string;
      bucket?: string;
      accessKey?: string;
      secretKey?: string;
      prefix?: string;
      useSsl?: boolean;
    }
  ): Promise<RustfsConfigRecord | null> {
    const existing = await this.getRustfsConfig(userId, id);
    if (!existing) return null;

    const nextEndpoint = input.endpoint !== undefined ? input.endpoint : existing.endpoint;
    const nextSecretEnc =
      input.secretKey && input.secretKey.trim().length > 0
        ? encryptSecret(input.secretKey.trim())
        : existing.secretKeyEncrypted;

    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const updated = await db
        .update(rustfsConfigs)
        .set({
          name: input.name !== undefined ? input.name : existing.name,
          endpoint: nextEndpoint,
          region: input.region !== undefined ? input.region : existing.region,
          bucket: input.bucket !== undefined ? input.bucket : existing.bucket,
          accessKey: input.accessKey !== undefined ? input.accessKey : existing.accessKey,
          secretKeyEncrypted: nextSecretEnc,
          prefix: input.prefix !== undefined ? input.prefix : existing.prefix,
          useSsl: input.useSsl !== undefined ? input.useSsl : nextEndpoint.startsWith('https://'),
        })
        .where(and(eq(rustfsConfigs.id, id), eq(rustfsConfigs.userId, userId)))
        .returning();
      if (!updated[0]) return null;
      return { ...updated[0], createdAt: updated[0].createdAt.toISOString() };
    }

    const store = readLocalStore();
    const idx = store.rustfsConfigs.findIndex((c) => c.id === id && c.userId === userId);
    if (idx === -1) return null;
    store.rustfsConfigs[idx] = {
      ...store.rustfsConfigs[idx],
      name: input.name !== undefined ? input.name : existing.name,
      endpoint: nextEndpoint,
      region: input.region !== undefined ? input.region : existing.region,
      bucket: input.bucket !== undefined ? input.bucket : existing.bucket,
      accessKey: input.accessKey !== undefined ? input.accessKey : existing.accessKey,
      secretKeyEncrypted: nextSecretEnc,
      prefix: input.prefix !== undefined ? input.prefix : existing.prefix,
      useSsl: input.useSsl !== undefined ? input.useSsl : nextEndpoint.startsWith('https://'),
    };
    writeLocalStore(store);
    return store.rustfsConfigs[idx];
  },

  async deleteRustfsConfig(userId: number, id: number): Promise<boolean> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const deleted = await db
        .delete(rustfsConfigs)
        .where(and(eq(rustfsConfigs.id, id), eq(rustfsConfigs.userId, userId)))
        .returning();
      return deleted.length > 0;
    }
    const store = readLocalStore();
    const idx = store.rustfsConfigs.findIndex((c) => c.id === id && c.userId === userId);
    if (idx === -1) return false;
    store.rustfsConfigs.splice(idx, 1);
    writeLocalStore(store);
    return true;
  },

  async createScrapeRun(
    userId: number,
    input: {
      pipelineId: number;
      datasetVersion?: string;
      searchQuery: string;
      targetCount: number;
      cudaDevice: string;
    }
  ): Promise<ScrapeRunRecord> {
    const datasetVersion = input.datasetVersion || 'v1';
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const inserted = await db
        .insert(scrapeRuns)
        .values({
          pipelineId: input.pipelineId,
          userId,
          datasetVersion,
          status: 'running',
          searchQuery: input.searchQuery,
          targetCount: input.targetCount,
          cudaDevice: input.cudaDevice,
          logsJson: [],
        })
        .returning();
      return {
        ...inserted[0],
        startedAt: inserted[0].startedAt.toISOString(),
        completedAt: inserted[0].completedAt ? inserted[0].completedAt.toISOString() : null,
      };
    }
    const store = readLocalStore();
    const record: ScrapeRunRecord = {
      id: store.nextId.scrapeRuns++,
      pipelineId: input.pipelineId,
      userId,
      datasetVersion,
      status: 'running',
      searchQuery: input.searchQuery,
      targetCount: input.targetCount,
      searchedCount: 0,
      downloadedCount: 0,
      preprocessedCount: 0,
      passedSamCount: 0,
      uploadedCount: 0,
      rejectedCount: 0,
      iterations: 0,
      cudaDevice: input.cudaDevice,
      logsJson: [],
      startedAt: new Date().toISOString(),
      completedAt: null,
    };
    store.scrapeRuns.push(record);
    writeLocalStore(store);
    return record;
  },

  async updateScrapeRun(
    userId: number,
    runId: number,
    patch: Partial<Omit<ScrapeRunRecord, 'id' | 'userId' | 'pipelineId' | 'startedAt'>>
  ): Promise<void> {
    const db = getDrizzleDb();
    if (db) {
      await db
        .update(scrapeRuns)
        .set({
          ...patch,
          completedAt: patch.completedAt ? new Date(patch.completedAt) : undefined,
        })
        .where(and(eq(scrapeRuns.id, runId), eq(scrapeRuns.userId, userId)));
      return;
    }
    const store = readLocalStore();
    const run = store.scrapeRuns.find((r) => r.id === runId && r.userId === userId);
    if (run) {
      Object.assign(run, patch);
      writeLocalStore(store);
    }
  },

  async listScrapeRuns(userId: number, pipelineId?: number): Promise<ScrapeRunRecord[]> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const whereClause = pipelineId
        ? and(eq(scrapeRuns.userId, userId), eq(scrapeRuns.pipelineId, pipelineId))
        : eq(scrapeRuns.userId, userId);
      const rows = await db
        .select()
        .from(scrapeRuns)
        .where(whereClause)
        .orderBy(desc(scrapeRuns.startedAt))
        .limit(30);
      return rows.map((r) => ({
        ...r,
        startedAt: r.startedAt.toISOString(),
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      }));
    }
    const store = readLocalStore();
    return store.scrapeRuns
      .filter((r) => r.userId === userId && (!pipelineId || r.pipelineId === pipelineId))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, 30);
  },

  async getScrapeRun(userId: number, runId: number): Promise<ScrapeRunRecord | null> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .select()
        .from(scrapeRuns)
        .where(and(eq(scrapeRuns.id, runId), eq(scrapeRuns.userId, userId)))
        .limit(1);
      if (!rows[0]) return null;
      return {
        ...rows[0],
        startedAt: rows[0].startedAt.toISOString(),
        completedAt: rows[0].completedAt ? rows[0].completedAt.toISOString() : null,
      };
    }
    const store = readLocalStore();
    return store.scrapeRuns.find((r) => r.id === runId && r.userId === userId) || null;
  },

  async insertDatasetItems(
    items: Array<Omit<DatasetItemRecord, 'id' | 'createdAt'>>
  ): Promise<DatasetItemRecord[]> {
    if (items.length === 0) return [];
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db.insert(datasetItems).values(items).returning();
      return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
    }
    const store = readLocalStore();
    const now = new Date().toISOString();
    const created: DatasetItemRecord[] = items.map((item) => ({
      ...item,
      id: store.nextId.datasetItems++,
      createdAt: now,
    }));
    store.datasetItems.push(...created);
    writeLocalStore(store);
    return created;
  },

  async listDatasetItems(
    userId: number,
    filters?: {
      pipelineId?: number;
      runId?: number;
      datasetVersion?: string;
      qualityStatus?: 'passed' | 'rejected' | 'review';
      limit?: number;
    }
  ): Promise<DatasetItemRecord[]> {
    const maxLimit = filters?.limit ?? 300;
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const conditions = [eq(datasetItems.userId, userId)];
      if (filters?.pipelineId) conditions.push(eq(datasetItems.pipelineId, filters.pipelineId));
      if (filters?.runId) conditions.push(eq(datasetItems.runId, filters.runId));
      if (filters?.datasetVersion) {
        conditions.push(eq(datasetItems.datasetVersion, filters.datasetVersion));
      }
      if (filters?.qualityStatus) {
        conditions.push(eq(datasetItems.qualityStatus, filters.qualityStatus));
      }
      const rows = await db
        .select()
        .from(datasetItems)
        .where(and(...conditions))
        .orderBy(desc(datasetItems.createdAt))
        .limit(maxLimit);
      return rows.map((r) => ({
        ...r,
        verifierMode: r.verifierMode || 'none',
        splitGroup: r.splitGroup ?? null,
        createdAt: r.createdAt.toISOString(),
      }));
    }
    const store = readLocalStore();
    return store.datasetItems
      .filter((item) => {
        if (item.userId !== userId) return false;
        if (filters?.pipelineId && item.pipelineId !== filters.pipelineId) return false;
        if (filters?.runId && item.runId !== filters.runId) return false;
        if (filters?.datasetVersion && item.datasetVersion !== filters.datasetVersion) {
          return false;
        }
        if (filters?.qualityStatus && item.qualityStatus !== filters.qualityStatus) {
          return false;
        }
        return true;
      })
      .map((item) => ({
        ...item,
        verifierMode: item.verifierMode || 'none',
        splitGroup: item.splitGroup ?? null,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, maxLimit);
  },

  async getDatasetItem(userId: number, itemId: number): Promise<DatasetItemRecord | null> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const rows = await db
        .select()
        .from(datasetItems)
        .where(and(eq(datasetItems.id, itemId), eq(datasetItems.userId, userId)))
        .limit(1);
      if (!rows[0]) return null;
      return {
        ...rows[0],
        verifierMode: rows[0].verifierMode || 'none',
        splitGroup: rows[0].splitGroup ?? null,
        createdAt: rows[0].createdAt.toISOString(),
      };
    }
    const store = readLocalStore();
    const found = store.datasetItems.find((i) => i.id === itemId && i.userId === userId);
    return found ? { ...found, verifierMode: found.verifierMode || 'none', splitGroup: found.splitGroup ?? null } : null;
  },

  async updateDatasetItem(
    userId: number,
    itemId: number,
    patch: {
      qualityStatus?: 'passed' | 'rejected' | 'review';
      rejectReason?: string | null;
      rustfsObjectKey?: string | null;
      splitGroup?: string | null;
      verifierMode?: string;
    }
  ): Promise<DatasetItemRecord | null> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const updated = await db
        .update(datasetItems)
        .set(patch)
        .where(and(eq(datasetItems.id, itemId), eq(datasetItems.userId, userId)))
        .returning();
      if (!updated[0]) return null;
      return {
        ...updated[0],
        verifierMode: updated[0].verifierMode || 'none',
        splitGroup: updated[0].splitGroup ?? null,
        createdAt: updated[0].createdAt.toISOString(),
      };
    }
    const store = readLocalStore();
    const item = store.datasetItems.find((i) => i.id === itemId && i.userId === userId);
    if (!item) return null;
    Object.assign(item, patch);
    writeLocalStore(store);
    return {
      ...item,
      verifierMode: item.verifierMode || 'none',
      splitGroup: item.splitGroup ?? null,
    };
  },

  async deleteDatasetItems(
    userId: number,
    criteria: {
      pipelineId: number;
      itemId?: number;
      qualityStatus?: 'passed' | 'rejected' | 'review';
      datasetVersion?: string;
      all?: boolean;
    }
  ): Promise<{ deletedCount: number; objectKeys: string[] }> {
    const db = getDrizzleDb();
    if (db) {
      await ensurePostgresSchema();
      const conditions = [
        eq(datasetItems.userId, userId),
        eq(datasetItems.pipelineId, criteria.pipelineId),
      ];
      if (criteria.itemId !== undefined) {
        conditions.push(eq(datasetItems.id, criteria.itemId));
      } else if (!criteria.all) {
        if (criteria.qualityStatus) {
          conditions.push(eq(datasetItems.qualityStatus, criteria.qualityStatus));
        }
        if (criteria.datasetVersion) {
          conditions.push(eq(datasetItems.datasetVersion, criteria.datasetVersion));
        }
      }
      const deleted = await db
        .delete(datasetItems)
        .where(and(...conditions))
        .returning({ rustfsObjectKey: datasetItems.rustfsObjectKey });

      const objectKeys = deleted
        .map((r) => r.rustfsObjectKey)
        .filter((k): k is string => Boolean(k));
      return { deletedCount: deleted.length, objectKeys };
    }

    const store = readLocalStore();
    const objectKeys: string[] = [];
    let deletedCount = 0;
    store.datasetItems = store.datasetItems.filter((item) => {
      const matchUserAndProject =
        item.userId === userId && item.pipelineId === criteria.pipelineId;
      if (!matchUserAndProject) return true;

      let shouldDelete = false;
      if (criteria.itemId !== undefined) {
        shouldDelete = item.id === criteria.itemId;
      } else if (criteria.all) {
        shouldDelete = true;
      } else {
        const statusOk = !criteria.qualityStatus || item.qualityStatus === criteria.qualityStatus;
        const versionOk =
          !criteria.datasetVersion || item.datasetVersion === criteria.datasetVersion;
        shouldDelete = statusOk && versionOk && Boolean(criteria.qualityStatus || criteria.datasetVersion);
      }

      if (shouldDelete) {
        deletedCount++;
        if (item.rustfsObjectKey) objectKeys.push(item.rustfsObjectKey);
        return false;
      }
      return true;
    });
    if (deletedCount > 0) writeLocalStore(store);
    return { deletedCount, objectKeys };
  },
};
