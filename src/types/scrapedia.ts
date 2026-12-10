export type NodeKind =
  | 'image_search'
  | 'extract_fetch'
  | 'opencv_preprocess'
  | 'sam_detect'
  | 'quality_gate'
  | 'loop_strategy'
  | 'yolo_pack'
  | 'rustfs_upload';

export type NodePalette = 'blush' | 'sky' | 'neutral' | 'sage' | 'lavender' | 'charcoal';

export type EdgeColor = 'sky' | 'charcoal' | 'sage' | 'rose';

export type CrawlMode =
  | 'multi_source_web'
  | 'wikimedia_only'
  | 'openverse_only'
  | 'seed_urls'
  | 'local_folder_colab';

export interface NodeConfig {
  crawlMode?: CrawlMode;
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
  samModel?: 'sam3.1_hiera_large' | 'sam3.1_hiera_base_plus' | 'sam3.1_hiera_tiny';
  detectorMode?: 'colab_sam3_cuda' | 'gemini_vision';
  samConfidenceThreshold?: number;
  minAreaRatio?: number;
  maxAreaRatio?: number;
  colabWorkerUrl?: string;
  annotationFormat?: 'yolo_txt' | 'coco_json' | 'both';
  rustfsBucket?: string;
  rustfsPrefix?: string;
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
  qualityStatus: 'passed' | 'rejected';
  rejectReason: string | null;
  verifierMode?: 'colab_sam3_cuda' | 'gemini_vision' | 'none';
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
    uploaded: number;
  };
  createdAt?: string;
  updatedAt: string;
}
