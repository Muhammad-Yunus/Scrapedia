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

