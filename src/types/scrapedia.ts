export type NodeKind =
  | 'image_search'
  | 'extract_fetch'
  | 'watermark_filter'
  | 'opencv_preprocess'
  | 'sam_detect'
  | 'quality_gate'
  | 'active_learning_gate'
  | 'data_augmentation'
  | 'loop_strategy'
  | 'yolo_pack'
  | 'dataset_split'
  | 'rustfs_upload'
  | 'archive_export';

export type NodePalette = 'blush' | 'sky' | 'neutral' | 'sage' | 'lavender' | 'charcoal';

export type EdgeColor = 'sky' | 'charcoal' | 'sage' | 'rose';

export type CrawlMode =
  | 'multi_source_web'
  | 'searxng'
  | 'wikimedia_only'
  | 'openverse_only'
  | 'seed_urls'
  | 'local_folder_colab';

export type SamModelOption =
  | 'auto'
  | 'sam3.1_multiplex.pt'
  | 'sam3.pt'
  | 'sam2.1_l.pt'
  | 'sam2.1_b.pt'
  | 'sam2.1_t.pt'
  | 'sam3.1_hiera_large'
  | 'sam3.1_hiera_base_plus'
  | 'sam3.1_hiera_tiny';

export type DetectorMode = 'local_python_worker' | 'colab_sam3_cuda' | 'gemini_vision';

export interface NodeConfig {
  crawlMode?: CrawlMode;
  searxngUrl?: string;
  searxngEngines?: string;
  searchQuery?: string;
  targetClass?: string;
  seedUrlsText?: string;
  localFolderPath?: string;
  batchSize?: number;
  targetCount?: number;
  maxIterations?: number;
  strategyMode?: 'multi_angle_industrial' | 'diverse_context' | 'strict_single_query';
  resizeWidth?: number;
  resizeHeight?: number;
  cropMode?: 'letterbox' | 'sam_bbox_crop' | 'center_crop';
  blurThreshold?: number;
  samModel?: SamModelOption;
  detectorMode?: DetectorMode;
  hfToken?: string;
  samConfidenceThreshold?: number;
  minAreaRatio?: number;
  maxAreaRatio?: number;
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

export interface FlowNode {
  id: string;
  kind: NodeKind;
  title: string;
  subtitle: string;
  palette: NodePalette;
  x: number;
  y: number;
  config: NodeConfig;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourcePort: 'top' | 'right' | 'bottom' | 'left';
  targetPort: 'top' | 'right' | 'bottom' | 'left';
  color: EdgeColor;
  label?: string;
}

export interface DatasetItem {
  id: string | number;
  pipelineId?: number;
  runId?: number;
  datasetVersion?: string;
  sourceUrl: string;
  sourceDomain: string;
  filename: string;
  width: number;
  height: number;
  blurScore: number;
  samScore: number;
  samMaskAreaRatio: number;
  bboxJson: [number, number, number, number];
  labelClass: string;
  qualityStatus: 'passed' | 'rejected' | 'review';
  rejectReason: string | null;
  verifierMode?: DetectorMode | 'none';
  splitGroup?: 'train' | 'val' | 'test' | null;
  rustfsObjectKey: string | null;
  previewUrl: string;
  createdAt: string;
}

export interface RunMetrics {
  searchedCount: number;
  downloadedCount: number;
  preprocessedCount: number;
  passedSamCount: number;
  uploadedCount: number;
  rejectedCount: number;
  iterations: number;
}

export interface AuthUser {
  id: number;
  name?: string;
  username: string;
  role: string;
}

export interface RustfsConfigSummary {
  id: number;
  name: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyMasked: string;
  prefix: string;
  useSsl: boolean;
  needsKeyReentry?: boolean;
  createdAt: string;
}

export interface PipelineSummary {
  id: number;
  name: string;
  targetClass: string;
  targetCount: number;
  activeVersion: string;
  versionsJson: string[];
  nodesJson: FlowNode[];
  edgesJson: FlowEdge[];
  strategyConfigJson?: Record<string, unknown>;
  rustfsConfigId: number | null;
  itemCounts?: {
    total: number;
    passed: number;
    rejected: number;
    review?: number;
    uploaded: number;
  };
  createdAt?: string;
  updatedAt: string;
}

export interface AiHelpSuggestedChange {
  nodeId?: string;
  nodeKind: NodeKind;
  action: 'update' | 'add';
  subtitle?: string;
  reason: string;
  configPatch: Partial<NodeConfig>;
}

export interface AiHelpChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  suggestedChanges?: AiHelpSuggestedChange[];
  applied?: boolean;
  isError?: boolean;
}

export interface MonitoringServerLogEntry {
  id: number;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
}

export interface MonitoringRunSummary {
  id: number;
  pipelineId: number;
  projectName: string;
  targetClass: string;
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
  logs: string[];
  startedAt: string;
  completedAt: string | null;
}

export interface MonitoringOverviewResponse {
  capturedAt: string;
  host: {
    hostname: string;
    platform: string;
    arch: string;
    nodeVersion: string;
    uptimeSec: number;
    cpuCount: number;
    cpuModel: string;
    loadAvg1m: number;
    loadAvg5m: number;
    loadAvg15m: number;
    memTotalBytes: number;
    memFreeBytes: number;
    memUsedBytes: number;
    processRssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    diskTotalBytes: number | null;
    diskFreeBytes: number | null;
  };
  gpu: {
    ok: boolean;
    message: string;
    device: string | null;
    gpuName: string | null;
    vramGb: number | null;
    resolvedModel: string | null;
    torchInstalled: boolean;
    ultralyticsInstalled: boolean;
    sam3PackageInstalled: boolean;
    weightsCached: boolean;
    hfTokenEnvConfigured: boolean;
    geminiConfigured: boolean;
  };
  searxng: {
    installed: boolean;
    running: boolean;
    url: string;
    externalConfigured: boolean;
  };
  activeRuns: Array<{
    runId: number;
    detectorMode: string;
  }>;
  recentRuns: MonitoringRunSummary[];
  serverLogs: MonitoringServerLogEntry[];
}

export type RustfsArtifactTypeFilter = 'all' | 'image' | 'label' | 'yaml' | 'archive' | 'other';
export type RustfsAnalysisFilter =
  | 'all'
  | 'passed'
  | 'review'
  | 'rejected'
  | 'high_sam'
  | 'mid_sam'
  | 'sharp'
  | 'labeled'
  | 'unlabeled';
export type RustfsSortOption =
  | 'newest'
  | 'oldest'
  | 'sam_desc'
  | 'blur_desc'
  | 'size_desc'
  | 'name_asc';

export interface RustfsBrowserImageItem {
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
  datasetItem?: {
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
}

export interface RustfsProjectGroup {
  projectKey: string;
  projectName: string;
  pipelineId: number | null;
  targetClass: string;
  versions: string[];
  imageCount: number;
  labelCount: number;
  archiveCount: number;
  totalBytes: number;
  matchedCount: number;
  hasMore: boolean;
  nextOffset: number;
  rustfsPrefix: string;
  images: RustfsBrowserImageItem[];
  archives: Array<{
    key: string;
    filename: string;
    size: number;
    lastModified: string | null;
    kind: 'yaml' | 'archive' | 'other';
  }>;
}

export interface RustfsBrowseResponse {
  rustfsConnected: boolean;
  error?: string;
  configId: number | null;
  configName: string | null;
  endpoint: string | null;
  bucket: string | null;
  totalProjects: number;
  totalImages: number;
  totalLabels: number;
  totalArchives: number;
  totalBytes: number;
  totalMatchedItems: number;
  truncated: boolean;
  availableProjects: Array<{
    projectKey: string;
    projectName: string;
    imageCount: number;
    totalObjects: number;
  }>;
  availableVersions: string[];
  groups: RustfsProjectGroup[];
}

