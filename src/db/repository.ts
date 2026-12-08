import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { getDrizzleDb } from './index.ts';
import {
  datasetItems,
  pipelines,
  rustfsConfigs,
  scrapeRuns,
  users,
} from './schema.ts';

export interface UserRecord {
  id: number;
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
  nodesJson: unknown;
  edgesJson: unknown;
  strategyConfigJson: unknown;
  rustfsConfigId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScrapeRunRecord {
  id: number;
  pipelineId: number;
  userId: number;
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

const FALLBACK_KEY = crypto.randomBytes(32);

function getEncryptionKey(): Buffer {
  const envKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (envKey && envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  return FALLBACK_KEY;
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string): string {
  try {
    const [ivHex, tagHex, encHex] = payload.split(':');
    if (!ivHex || !tagHex || !encHex) return '';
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
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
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

export const repo = {
  async findUserByUsername(username: string): Promise<UserRecord | null> {
    const db = getDrizzleDb();
    if (db) {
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
      const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!rows[0]) return null;
      return { ...rows[0], createdAt: rows[0].createdAt.toISOString() };
    }
    const store = readLocalStore();
    return store.users.find((u) => u.id === id) || null;
  },

  async createUser(username: string, passwordHash: string): Promise<UserRecord> {
    const db = getDrizzleDb();
    if (db) {
      const rows = await db
        .insert(users)
        .values({ username, passwordHash, role: 'engineer' })
        .returning();
      return { ...rows[0], createdAt: rows[0].createdAt.toISOString() };
    }
    const store = readLocalStore();
    const record: UserRecord = {
      id: store.nextId.users++,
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
      const rows = await db
        .select()
        .from(pipelines)
        .where(eq(pipelines.userId, userId))
        .orderBy(desc(pipelines.updatedAt));
      return rows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }));
    }
    const store = readLocalStore();
    return store.pipelines
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async savePipeline(
    userId: number,
    input: {
      id?: number;
      name: string;
      targetClass: string;
      targetCount: number;
      nodesJson: unknown;
      edgesJson: unknown;
      strategyConfigJson: unknown;
      rustfsConfigId?: number | null;
    }
  ): Promise<PipelineRecord> {
    const db = getDrizzleDb();
    if (db) {
      if (input.id) {
        const updated = await db
          .update(pipelines)
          .set({
            name: input.name,
            targetClass: input.targetClass,
            targetCount: input.targetCount,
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
          nodesJson: input.nodesJson,
          edgesJson: input.edgesJson,
          strategyConfigJson: input.strategyConfigJson,
          rustfsConfigId: input.rustfsConfigId ?? null,
        })
        .returning();
      return {
        ...inserted[0],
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

  async listRustfsConfigs(userId: number): Promise<RustfsConfigRecord[]> {
    const db = getDrizzleDb();
    if (db) {
      const rows = await db
        .select()
        .from(rustfsConfigs)
        .where(eq(rustfsConfigs.userId, userId))
        .orderBy(desc(rustfsConfigs.createdAt));
      return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
    }
    const store = readLocalStore();
    return store.rustfsConfigs.filter((c) => c.userId === userId);
  },

  async getRustfsConfig(userId: number, id: number): Promise<RustfsConfigRecord | null> {
    const db = getDrizzleDb();
    if (db) {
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

  async deleteRustfsConfig(userId: number, id: number): Promise<boolean> {
    const db = getDrizzleDb();
    if (db) {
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
      searchQuery: string;
      targetCount: number;
      cudaDevice: string;
    }
  ): Promise<ScrapeRunRecord> {
    const db = getDrizzleDb();
    if (db) {
      const inserted = await db
        .insert(scrapeRuns)
        .values({
          pipelineId: input.pipelineId,
          userId,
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

  async listScrapeRuns(userId: number): Promise<ScrapeRunRecord[]> {
    const db = getDrizzleDb();
    if (db) {
      const rows = await db
        .select()
        .from(scrapeRuns)
        .where(eq(scrapeRuns.userId, userId))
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
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, 30);
  },

  async insertDatasetItems(
    items: Array<Omit<DatasetItemRecord, 'id' | 'createdAt'>>
  ): Promise<DatasetItemRecord[]> {
    if (items.length === 0) return [];
    const db = getDrizzleDb();
    if (db) {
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

  async listDatasetItems(userId: number, runId?: number): Promise<DatasetItemRecord[]> {
    const db = getDrizzleDb();
    if (db) {
      const whereClause = runId
        ? and(eq(datasetItems.userId, userId), eq(datasetItems.runId, runId))
        : eq(datasetItems.userId, userId);
      const rows = await db
        .select()
        .from(datasetItems)
        .where(whereClause)
        .orderBy(desc(datasetItems.createdAt))
        .limit(200);
      return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
    }
    const store = readLocalStore();
    return store.datasetItems
      .filter((item) => item.userId === userId && (!runId || item.runId === runId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200);
  },
};
