import {
  CrawlMode,
  DetectorMode,
  FlowEdge,
  FlowNode,
  NodeKind,
  NodePalette,
  SamModelOption,
} from '../types/scrapedia';

export interface CatalogModuleDef {
  kind: NodeKind;
  section: 'flow_control' | 'triggers' | 'actions' | 'storage';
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
    description: 'Crawls local SearXNG, web sources, seed URLs, or Colab folder.',
    defaultSubtitle: 'SearXNG local',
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
    defaultSubtitle: 'Local Python GPU',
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
    description: 'Streams versioned images & labels to RustFS S3 bucket.',
    defaultSubtitle: 'Stream to S3',
    palette: 'charcoal',
  },
];

export function slugifyProjectName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'dataset-project'
  );
}

export function buildProjectRustfsPrefix(projectName: string, version: string): string {
  const slug = slugifyProjectName(projectName);
  const ver = version.trim().replace(/[^a-zA-Z0-9._-]+/g, '') || 'v1';
  return `projects/${slug}/${ver}/`;
}

export interface ProjectGeneratorInput {
  name: string;
  targetClass: string;
  searchQuery: string;
  crawlMode: CrawlMode;
  searxngUrl?: string;
  searxngEngines?: string;
  seedUrlsText?: string;
  localFolderPath?: string;
  targetCount: number;
  batchSize: number;
  maxIterations: number;
  strategyMode: 'multi_angle_industrial' | 'diverse_context' | 'strict_single_query';
  resizeWidth: number;
  resizeHeight: number;
  cropMode: 'letterbox' | 'sam_bbox_crop' | 'center_crop';
  blurThreshold: number;
  detectorMode: DetectorMode;
  samModel: SamModelOption;
  samConfidenceThreshold: number;
  colabWorkerUrl?: string;
  annotationFormat: 'yolo_txt' | 'coco_json' | 'both';
  rustfsBucket: string;
  version: string;
  includePreprocess?: boolean;
  includeSam?: boolean;
  includeQualityGate?: boolean;
  includeLoop?: boolean;
  includeYoloPack?: boolean;
  includeRustfsUpload?: boolean;
}

export function buildProjectFlowGraph(input: ProjectGeneratorInput): {
  nodes: FlowNode[];
  edges: FlowEdge[];
} {
  const includePreprocess = input.includePreprocess !== false;
  const includeSam = input.includeSam !== false;
  const includeQualityGate = input.includeQualityGate !== false;
  const includeLoop = input.includeLoop !== false;
  const includeYoloPack = input.includeYoloPack !== false;
  const includeRustfsUpload = input.includeRustfsUpload !== false;

  const prefix = buildProjectRustfsPrefix(input.name || input.targetClass, input.version || 'v1');
  const searchSub =
    input.crawlMode === 'seed_urls'
      ? 'Seed URLs'
      : input.crawlMode === 'local_folder_colab'
        ? 'Colab folder'
        : input.crawlMode === 'searxng'
          ? `SearXNG ${input.targetClass}`
          : `Query ${input.targetClass}`;

  const samSubtitle =
    input.detectorMode === 'gemini_vision'
      ? 'Vision bbox gate'
      : input.detectorMode === 'colab_sam3_cuda'
        ? 'Remote CUDA URL'
        : `Local Python (${input.samModel || 'auto'})`;

  const searchNode: FlowNode = {
    id: 'node_search',
    kind: 'image_search',
    title: 'Image Search',
    subtitle: searchSub,
    palette: 'blush',
    x: 195,
    y: 72,
    config: {
      crawlMode: input.crawlMode,
      searxngUrl: input.searxngUrl || '',
      searxngEngines: input.searxngEngines || '',
      searchQuery: input.searchQuery,
      targetClass: input.targetClass,
      seedUrlsText: input.seedUrlsText || '',
      localFolderPath: input.localFolderPath || '',
      batchSize: input.batchSize,
    },
  };

  const extractNode: FlowNode = {
    id: 'node_extract',
    kind: 'extract_fetch',
    title: 'Extract & Fetch',
    subtitle: `Batch ${input.batchSize} streams`,
    palette: 'sky',
    x: 410,
    y: 72,
    config: {
      batchSize: input.batchSize,
    },
  };

  const preprocessNode: FlowNode = {
    id: 'node_preprocess',
    kind: 'opencv_preprocess',
    title: 'OpenCV Crop',
    subtitle: `${input.resizeWidth}px · Blur ${input.blurThreshold}`,
    palette: 'neutral',
    x: 410,
    y: 238,
    config: {
      resizeWidth: input.resizeWidth,
      resizeHeight: input.resizeHeight,
      cropMode: input.cropMode,
      blurThreshold: input.blurThreshold,
    },
  };

  const samNode: FlowNode = {
    id: 'node_sam',
    kind: 'sam_detect',
    title: 'SAM 3.1 Detect',
    subtitle: samSubtitle,
    palette: 'sage',
    x: 245,
    y: 368,
    config: {
      samModel: input.samModel,
      detectorMode: input.detectorMode,
      samConfidenceThreshold: input.samConfidenceThreshold,
      minAreaRatio: 0.08,
      maxAreaRatio: 0.88,
      colabWorkerUrl: input.colabWorkerUrl || '',
    },
  };

  const loopNode: FlowNode = {
    id: 'node_loop',
    kind: 'loop_strategy',
    title: 'Loop Strategy',
    subtitle: `Target ${input.targetCount} imgs`,
    palette: 'lavender',
    x: 530,
    y: 368,
    config: {
      targetCount: input.targetCount,
      maxIterations: input.maxIterations,
      strategyMode: input.strategyMode,
    },
  };

  const gateNode: FlowNode = {
    id: 'node_gate',
    kind: 'quality_gate',
    title: 'Quality Gate',
    subtitle: `Min score ${input.samConfidenceThreshold.toFixed(2)}`,
    palette: 'blush',
    x: 410,
    y: 498,
    config: {
      samConfidenceThreshold: input.samConfidenceThreshold,
      blurThreshold: input.blurThreshold,
    },
  };

  const packNode: FlowNode = {
    id: 'node_pack',
    kind: 'yolo_pack',
    title: 'YOLO Labels',
    subtitle:
      input.annotationFormat === 'coco_json'
        ? 'Export COCO JSON'
        : input.annotationFormat === 'both'
          ? 'YOLO + COCO'
          : 'Export bbox txt',
    palette: 'lavender',
    x: 245,
    y: 625,
    config: {
      annotationFormat: input.annotationFormat,
    },
  };

  const rustfsNode: FlowNode = {
    id: 'node_rustfs',
    kind: 'rustfs_upload',
    title: 'RustFS Store',
    subtitle: `${input.version || 'v1'} · Upload S3`,
    palette: 'charcoal',
    x: 660,
    y: 575,
    config: {
      rustfsBucket: input.rustfsBucket || 'scrapedia-datasets',
      rustfsPrefix: prefix,
    },
  };

  const allEnabled =
    includePreprocess &&
    includeSam &&
    includeQualityGate &&
    includeLoop &&
    includeYoloPack &&
    includeRustfsUpload;

  if (allEnabled) {
    return {
      nodes: [
        searchNode,
        extractNode,
        preprocessNode,
        samNode,
        loopNode,
        gateNode,
        packNode,
        rustfsNode,
      ],
      edges: DEFAULT_EDGES.map((e) => ({ ...e })),
    };
  }

  const nodes: FlowNode[] = [searchNode, extractNode];
  const chain: FlowNode[] = [extractNode];
  if (includePreprocess) {
    nodes.push(preprocessNode);
    chain.push(preprocessNode);
  }
  if (includeSam) {
    nodes.push(samNode);
    chain.push(samNode);
  }
  if (includeQualityGate) {
    nodes.push(gateNode);
    chain.push(gateNode);
  }
  if (includeLoop) {
    nodes.push(loopNode);
  }
  if (includeYoloPack) {
    nodes.push(packNode);
    chain.push(packNode);
  }
  if (includeRustfsUpload) {
    nodes.push(rustfsNode);
    chain.push(rustfsNode);
  }

  const edges: FlowEdge[] = [
    {
      id: 'edge_search_extract',
      source: searchNode.id,
      target: extractNode.id,
      sourcePort: 'right',
      targetPort: 'left',
      color: 'sky',
      label: 'Candidate URLs',
    },
  ];

  for (let i = 0; i < chain.length - 1; i++) {
    const src = chain[i];
    const tgt = chain[i + 1];
    const isRightward = tgt.x > src.x + 60;
    const isLeftward = tgt.x < src.x - 60;
    edges.push({
      id: `edge_${src.id}_${tgt.id}`,
      source: src.id,
      target: tgt.id,
      sourcePort: isRightward ? 'right' : isLeftward ? 'left' : 'bottom',
      targetPort: isRightward ? 'left' : 'top',
      color:
        tgt.kind === 'sam_detect' || tgt.kind === 'quality_gate'
          ? 'sage'
          : tgt.kind === 'yolo_pack'
            ? 'rose'
            : 'charcoal',
      label: 'Flow route',
    });
  }

  if (includeLoop) {
    const loopAnchor = includeQualityGate
      ? gateNode
      : includeSam
        ? samNode
        : includePreprocess
          ? preprocessNode
          : extractNode;
    edges.push({
      id: `edge_${loopAnchor.id}_loop`,
      source: loopAnchor.id,
      target: loopNode.id,
      sourcePort: 'right',
      targetPort: loopAnchor.y > loopNode.y ? 'bottom' : 'left',
      color: 'charcoal',
      label: 'Yield feedback',
    });
  }

  return { nodes, edges };
}

export const DEFAULT_NODES: FlowNode[] = [
  {
    id: 'node_search',
    kind: 'image_search',
    title: 'Image Search',
    subtitle: 'SearXNG forklift',
    palette: 'blush',
    x: 195,
    y: 72,
    config: {
      crawlMode: 'searxng',
      searxngUrl: '',
      searxngEngines: '',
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
    subtitle: 'Local Python (auto)',
    palette: 'sage',
    x: 245,
    y: 368,
    config: {
      samModel: 'auto',
      detectorMode: 'local_python_worker',
      samConfidenceThreshold: 0.50,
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
    subtitle: 'v1 · Upload S3',
    palette: 'charcoal',
    x: 660,
    y: 575,
    config: {
      rustfsBucket: 'scrapedia-datasets',
      rustfsPrefix: 'projects/industrial-forklift/v1/',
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
