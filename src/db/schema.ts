import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgSchema,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const scrapediaSchema = pgSchema('scrapedia');

export const users = scrapediaSchema.table('users', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().default(''),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('engineer'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const rustfsConfigs = scrapediaSchema.table('rustfs_configs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  endpoint: text('endpoint').notNull(),
  region: text('region').notNull().default('us-east-1'),
  bucket: text('bucket').notNull(),
  accessKey: text('access_key').notNull(),
  secretKeyEncrypted: text('secret_key_encrypted').notNull(),
  prefix: text('prefix').notNull().default('datasets/'),
  useSsl: boolean('use_ssl').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const pipelines = scrapediaSchema.table('pipelines', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  targetClass: text('target_class').notNull(),
  targetCount: integer('target_count').notNull().default(500),
  activeVersion: text('active_version').notNull().default('v1'),
  versionsJson: jsonb('versions_json').notNull().default(['v1']),
  nodesJson: jsonb('nodes_json').notNull(),
  edgesJson: jsonb('edges_json').notNull(),
  strategyConfigJson: jsonb('strategy_config_json').notNull(),
  rustfsConfigId: integer('rustfs_config_id').references(() => rustfsConfigs.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const scrapeRuns = scrapediaSchema.table('scrape_runs', {
  id: serial('id').primaryKey(),
  pipelineId: integer('pipeline_id')
    .references(() => pipelines.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  datasetVersion: text('dataset_version').notNull().default('v1'),
  status: text('status').notNull().default('queued'),
  searchQuery: text('search_query').notNull(),
  targetCount: integer('target_count').notNull(),
  searchedCount: integer('searched_count').notNull().default(0),
  downloadedCount: integer('downloaded_count').notNull().default(0),
  preprocessedCount: integer('preprocessed_count').notNull().default(0),
  passedSamCount: integer('passed_sam_count').notNull().default(0),
  uploadedCount: integer('uploaded_count').notNull().default(0),
  rejectedCount: integer('rejected_count').notNull().default(0),
  iterations: integer('iterations').notNull().default(0),
  cudaDevice: text('cuda_device').notNull().default('colab-remote-cuda'),
  logsJson: jsonb('logs_json').notNull(),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const datasetItems = scrapediaSchema.table('dataset_items', {
  id: serial('id').primaryKey(),
  runId: integer('run_id')
    .references(() => scrapeRuns.id, { onDelete: 'cascade' })
    .notNull(),
  pipelineId: integer('pipeline_id')
    .references(() => pipelines.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  datasetVersion: text('dataset_version').notNull().default('v1'),
  sourceUrl: text('source_url').notNull(),
  sourceDomain: text('source_domain').notNull(),
  filename: text('filename').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  blurScore: doublePrecision('blur_score').notNull(),
  samScore: doublePrecision('sam_score').notNull(),
  samMaskAreaRatio: doublePrecision('sam_mask_area_ratio').notNull(),
  bboxJson: jsonb('bbox_json').notNull(),
  labelClass: text('label_class').notNull(),
  qualityStatus: text('quality_status').notNull(),
  rejectReason: text('reject_reason'),
  verifierMode: text('verifier_mode').notNull().default('none'),
  splitGroup: text('split_group'),
  rustfsObjectKey: text('rustfs_object_key'),
  previewUrl: text('preview_url').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  pipelines: many(pipelines),
  rustfsConfigs: many(rustfsConfigs),
  scrapeRuns: many(scrapeRuns),
}));

export const pipelinesRelations = relations(pipelines, ({ one, many }) => ({
  owner: one(users, {
    fields: [pipelines.userId],
    references: [users.id],
  }),
  rustfsConfig: one(rustfsConfigs, {
    fields: [pipelines.rustfsConfigId],
    references: [rustfsConfigs.id],
  }),
  runs: many(scrapeRuns),
}));

export const scrapeRunsRelations = relations(scrapeRuns, ({ one, many }) => ({
  pipeline: one(pipelines, {
    fields: [scrapeRuns.pipelineId],
    references: [pipelines.id],
  }),
  items: many(datasetItems),
}));

export const datasetItemsRelations = relations(datasetItems, ({ one }) => ({
  run: one(scrapeRuns, {
    fields: [datasetItems.runId],
    references: [scrapeRuns.id],
  }),
}));
