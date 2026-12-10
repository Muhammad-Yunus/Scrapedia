import { FlowEdge, FlowNode, NodeKind, NodePalette } from '../types/scrapedia';

export interface CatalogModuleDef {
  kind: NodeKind;
  section: 'flow_control' | 'triggers' | 'actions' | 'opencv' | 'sam' | 'storage';
  title: string;
  description: string;
  defaultSubtitle: string;
  palette: NodePalette;
}

export const MODULE_CATALOG: CatalogModuleDef[] = [
  {
    kind: 'image_search',
    section: 'triggers',
    title: 'Image Search',
    description: 'Queries hundreds of images by keyword and object class.',
    defaultSubtitle: 'Query 500 imgs',
    palette: 'blush',
  },
  {
    kind: 'extract_fetch',
    section: 'actions',
    title: 'Extract & Fetch',
    description: 'Downloads streams and verifies image MIME headers.',
    defaultSubtitle: 'Batch extractor',
    palette: 'sky',
  },
  {
    kind: 'opencv_preprocess',
    section: 'actions',
    title: 'OpenCV Preprocess',
    description: 'Resize, letterbox pad, dedup & Laplacian blur check.',
    defaultSubtitle: '640px · Blur gate',
    palette: 'neutral',
  },
  {
    kind: 'sam_detect',
    section: 'actions',
    title: 'SAM 3.1 Detect',
    description: 'CUDA object segmentation & confidence scoring.',
    defaultSubtitle: 'CUDA mask verify',
    palette: 'sage',
  },
  {
    kind: 'quality_gate',
    section: 'actions',
    title: 'Quality Gate',
    description: 'Filters occlusion, low sharpness & out-of-bounds crops.',
    defaultSubtitle: 'Min score 0.84',
    palette: 'blush',
  },
  {
    kind: 'loop_strategy',
    section: 'flow_control',
    title: 'Loop & Strategy',
    description: 'Loops query expansion until target dataset count is met.',
    defaultSubtitle: 'Target 500 imgs',
    palette: 'lavender',
  },
  {
    kind: 'yolo_pack',
    section: 'actions',
    title: 'YOLO / COCO Pack',
    description: 'Exports normalized bounding boxes & class labels.',
    defaultSubtitle: 'Format labels',
    palette: 'lavender',
  },
  {
    kind: 'rustfs_upload',
    section: 'storage',
    title: 'RustFS Upload',
    description: 'Streams verified images & labels to RustFS S3 bucket.',
    defaultSubtitle: 'Stream to S3',
    palette: 'charcoal',
  },
];

export const DEFAULT_NODES: FlowNode[] = [
  {
    id: 'node_search',
    kind: 'image_search',
    title: 'Image Search',
    subtitle: 'Query forklift',
    palette: 'blush',
    x: 195,
    y: 72,
    config: {
      searchQuery: 'forklift',
      targetClass: 'forklift',
      batchSize: 12,
    },
  },
  {
    id: 'node_extract',
    kind: 'extract_fetch',
    title: 'Extract & Fetch',
    subtitle: 'Batch downloader',
    palette: 'sky',
    x: 410,
    y: 72,
    config: {
      batchSize: 12,
    },
  },
  {
    id: 'node_preprocess',
    kind: 'opencv_preprocess',
    title: 'OpenCV Crop',
    subtitle: '640px · Blur check',
    palette: 'neutral',
    x: 410,
    y: 238,
    config: {
      resizeWidth: 640,
      resizeHeight: 640,
      cropMode: 'letterbox',
      blurThreshold: 110,
    },
  },
  {
    id: 'node_sam',
    kind: 'sam_detect',
    title: 'SAM 3.1 Detect',
    subtitle: 'CUDA mask verify',
    palette: 'sage',
    x: 245,
    y: 368,
    config: {
      samModel: 'sam3.1_hiera_large',
      detectorMode: 'colab_sam3_cuda',
      samConfidenceThreshold: 0.82,
      minAreaRatio: 0.08,
      maxAreaRatio: 0.88,
      colabWorkerUrl: '',
    },
  },
  {
    id: 'node_loop',
    kind: 'loop_strategy',
    title: 'Loop Strategy',
    subtitle: 'Target 500 imgs',
    palette: 'lavender',
    x: 530,
    y: 368,
    config: {
      targetCount: 500,
      maxIterations: 8,
      strategyMode: 'multi_angle_industrial',
    },
  },
  {
    id: 'node_gate',
    kind: 'quality_gate',
    title: 'Quality Gate',
    subtitle: 'Min score 0.82',
    palette: 'blush',
    x: 410,
    y: 498,
    config: {
      samConfidenceThreshold: 0.82,
      blurThreshold: 110,
    },
  },
  {
    id: 'node_pack',
    kind: 'yolo_pack',
    title: 'YOLO Labels',
    subtitle: 'Export bbox txt',
    palette: 'lavender',
    x: 245,
    y: 625,
    config: {
      annotationFormat: 'yolo_txt',
    },
  },
  {
    id: 'node_rustfs',
    kind: 'rustfs_upload',
    title: 'RustFS Store',
    subtitle: 'Upload dataset',
    palette: 'charcoal',
    x: 660,
    y: 575,
    config: {
      rustfsBucket: 'scrapedia-datasets',
      rustfsPrefix: 'datasets/forklift_v1/',
    },
  },
];

export const DEFAULT_EDGES: FlowEdge[] = [
  {
    id: 'edge_search_extract',
    source: 'node_search',
    target: 'node_extract',
    sourcePort: 'right',
    targetPort: 'left',
    color: 'sky',
    label: 'Candidate URLs',
  },
  {
    id: 'edge_extract_preprocess',
    source: 'node_extract',
    target: 'node_preprocess',
    sourcePort: 'bottom',
    targetPort: 'top',
    color: 'charcoal',
    label: 'Raw MIME stream',
  },
  {
    id: 'edge_preprocess_sam',
    source: 'node_preprocess',
    target: 'node_sam',
    sourcePort: 'left',
    targetPort: 'top',
    color: 'sage',
    label: 'Sharp 640×640 tensor',
  },
  {
    id: 'edge_sam_gate',
    source: 'node_sam',
    target: 'node_gate',
    sourcePort: 'bottom',
    targetPort: 'left',
    color: 'sage',
    label: 'Mask + IoU score',
  },
  {
    id: 'edge_gate_loop',
    source: 'node_gate',
    target: 'node_loop',
    sourcePort: 'right',
    targetPort: 'bottom',
    color: 'charcoal',
    label: 'Yield feedback',
  },
  {
    id: 'edge_gate_pack',
    source: 'node_gate',
    target: 'node_pack',
    sourcePort: 'bottom',
    targetPort: 'right',
    color: 'rose',
    label: 'Verified detections',
  },
  {
    id: 'edge_pack_rustfs',
    source: 'node_pack',
    target: 'node_rustfs',
    sourcePort: 'right',
    targetPort: 'bottom',
    color: 'charcoal',
    label: 'Upload to RustFS',
  },
];

export interface PipelinePreset {
  id: string;
  name: string;
  targetClass: string;
  searchQuery: string;
  targetCount: number;
  strategyMode: 'multi_angle_industrial' | 'diverse_context' | 'strict_single_query';
}

export const PIPELINE_PRESETS: PipelinePreset[] = [
  {
    id: 'preset_forklift',
    name: 'Industrial Forklift Detection',
    targetClass: 'forklift',
    searchQuery: 'forklift',
    targetCount: 500,
    strategyMode: 'multi_angle_industrial',
  },
  {
    id: 'preset_helmet',
    name: 'Safety Hardhat PPE',
    targetClass: 'hard hat',
    searchQuery: 'construction worker hard hat',
    targetCount: 800,
    strategyMode: 'diverse_context',
  },
  {
    id: 'preset_solar',
    name: 'Solar Panel Aerial & Ground',
    targetClass: 'solar panel',
    searchQuery: 'solar panel array',
    targetCount: 600,
    strategyMode: 'diverse_context',
  },
  {
    id: 'preset_traffic_cone',
    name: 'Traffic Cone Roadwork',
    targetClass: 'traffic cone',
    searchQuery: 'orange traffic cone road',
    targetCount: 400,
    strategyMode: 'strict_single_query',
  },
];
