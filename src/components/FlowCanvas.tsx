import React, { useMemo, useRef, useState } from 'react';
import {
  Crop,
  Download,
  FileText,
  HardDriveUpload,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Scan,
  Search,
  Settings,
  ShieldCheck,
  Square,
  Tag,
  Wand2,
  Minus,
} from 'lucide-react';
import { MODULE_CATALOG } from '../data/defaultPipeline';
import {
  EdgeColor,
  FlowEdge,
  FlowNode,
  NodeKind,
  NodePalette,
} from '../types/scrapedia';

interface FlowCanvasProps {
  nodes: FlowNode[];
  edges: FlowEdge[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  isRunning: boolean;
  activeStage: string | null;
  progressText: string | null;
  onSelectNode: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onAddNode: (kind: NodeKind, x?: number, y?: number) => void;
  onRunPipeline: () => void;
  onStopPipeline: () => void;
  onSavePipeline: () => void;
  onOpenTemplates: () => void;
  onOpenColabExport: () => void;
  onOpenStrategySettings: () => void;
  onResetLayout: () => void;
  onAutoOptimize: () => void;
  onToggleLogs: () => void;
}

const NODE_SIZE = 114;

const PALETTE_STYLES: Record<
  NodePalette,
  { bg: string; title: string; subtitle: string; iconColor: string; ring: string }
> = {
  blush: {
    bg: 'bg-[#F8EBEB]',
    title: 'text-[#18181B]',
    subtitle: 'text-[#71717A]',
    iconColor: 'text-[#881337]',
    ring: 'ring-2 ring-[#E11D48]/35',
  },
  sky: {
    bg: 'bg-[#E2F1FA]',
    title: 'text-[#18181B]',
    subtitle: 'text-[#64748B]',
    iconColor: 'text-[#0284C7]',
    ring: 'ring-2 ring-[#0284C7]/35',
  },
  neutral: {
    bg: 'bg-[#F4F5F6]',
    title: 'text-[#18181B]',
    subtitle: 'text-[#71717A]',
    iconColor: 'text-[#18181B]',
    ring: 'ring-2 ring-[#18181B]/30',
  },
  sage: {
    bg: 'bg-[#E6EFE4]',
    title: 'text-[#18181B]',
    subtitle: 'text-[#6B7280]',
    iconColor: 'text-[#15803D]',
    ring: 'ring-2 ring-[#16A34A]/35',
  },
  lavender: {
    bg: 'bg-[#EFEBF8]',
    title: 'text-[#18181B]',
    subtitle: 'text-[#71717A]',
    iconColor: 'text-[#6D28D9]',
    ring: 'ring-2 ring-[#7C3AED]/35',
  },
  charcoal: {
    bg: 'bg-[#141517]',
    title: 'text-white',
    subtitle: 'text-[#A1A1AA]',
    iconColor: 'text-white',
    ring: 'ring-2 ring-[#18181B] ring-offset-2',
  },
};

const EDGE_STROKE: Record<EdgeColor, string> = {
  sky: '#38BDF8',
  charcoal: '#27272A',
  sage: '#4ADE80',
  rose: '#E11D48',
};

export function renderNodeIcon(kind: NodeKind, className: string) {
  switch (kind) {
    case 'image_search':
      return <Search className={className} strokeWidth={1.9} />;
    case 'extract_fetch':
      return <Download className={className} strokeWidth={1.9} />;
    case 'opencv_preprocess':
      return <Crop className={className} strokeWidth={1.9} />;
    case 'sam_detect':
      return <Scan className={className} strokeWidth={1.9} />;
    case 'quality_gate':
      return <ShieldCheck className={className} strokeWidth={1.9} />;
    case 'loop_strategy':
      return <Repeat className={className} strokeWidth={1.9} />;
    case 'yolo_pack':
      return <Tag className={className} strokeWidth={1.9} />;
    case 'rustfs_upload':
      return <HardDriveUpload className={className} strokeWidth={1.9} />;
  }
}

function getPortPoint(
  node: FlowNode,
  port: 'top' | 'right' | 'bottom' | 'left'
): { x: number; y: number } {
  const half = NODE_SIZE / 2;
  switch (port) {
    case 'top':
      return { x: node.x + half, y: node.y };
    case 'right':
      return { x: node.x + NODE_SIZE, y: node.y + half };
    case 'bottom':
      return { x: node.x + half, y: node.y + NODE_SIZE };
    case 'left':
      return { x: node.x, y: node.y + half };
  }
}

function computeRoundedOrthogonalPath(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  sourcePort: 'top' | 'right' | 'bottom' | 'left',
  targetPort: 'top' | 'right' | 'bottom' | 'left'
): { d: string; midX: number; midY: number; angle: number } {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;

  // Straight axis-aligned shortcut if ports are closely aligned
  if (
    (sourcePort === 'right' && targetPort === 'left' && Math.abs(dy) < 6) ||
    (sourcePort === 'left' && targetPort === 'right' && Math.abs(dy) < 6)
  ) {
    return {
      d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
      midX: (p1.x + p2.x) / 2,
      midY: (p1.y + p2.y) / 2,
      angle: dx >= 0 ? 0 : 180,
    };
  }

  if (
    (sourcePort === 'bottom' && targetPort === 'top' && Math.abs(dx) < 6) ||
    (sourcePort === 'top' && targetPort === 'bottom' && Math.abs(dx) < 6)
  ) {
    return {
      d: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
      midX: (p1.x + p2.x) / 2,
      midY: (p1.y + p2.y) / 2,
      angle: dy >= 0 ? 90 : -90,
    };
  }

  // Smooth rounded L-bend or S-bend matching the reference diagram
  const horizontalFirst = sourcePort === 'left' || sourcePort === 'right';
  const verticalTarget = targetPort === 'top' || targetPort === 'bottom';

  if (horizontalFirst && verticalTarget) {
    const cornerX = p2.x;
    const cornerY = p1.y;
    const r = Math.min(36, Math.abs(p2.x - p1.x) * 0.45, Math.abs(p2.y - p1.y) * 0.45);
    const dirX = p2.x >= p1.x ? 1 : -1;
    const dirY = p2.y >= p1.y ? 1 : -1;
    const d = `M ${p1.x} ${p1.y} L ${cornerX - dirX * r} ${cornerY} Q ${cornerX} ${cornerY} ${cornerX} ${cornerY + dirY * r} L ${p2.x} ${p2.y}`;
    const midX = Math.abs(p2.y - p1.y) > Math.abs(p2.x - p1.x) ? p2.x : (p1.x + p2.x) / 2;
    const midY = Math.abs(p2.y - p1.y) > Math.abs(p2.x - p1.x) ? (p1.y + p2.y) / 2 : p1.y;
    return {
      d,
      midX,
      midY,
      angle: targetPort === 'top' ? 90 : -90,
    };
  }

  if (!horizontalFirst && !verticalTarget) {
    const cornerX = p1.x;
    const cornerY = p2.y;
    const r = Math.min(36, Math.abs(p2.x - p1.x) * 0.45, Math.abs(p2.y - p1.y) * 0.45);
    const dirX = p2.x >= p1.x ? 1 : -1;
    const dirY = p2.y >= p1.y ? 1 : -1;
    const d = `M ${p1.x} ${p1.y} L ${cornerX} ${cornerY - dirY * r} Q ${cornerX} ${cornerY} ${cornerX + dirX * r} ${cornerY} L ${p2.x} ${p2.y}`;
    return {
      d,
      midX: (p1.x + p2.x) / 2,
      midY: p2.y,
      angle: targetPort === 'left' ? 0 : 180,
    };
  }

  // Fallback smooth cubic Bezier
  const cx1 = horizontalFirst ? p1.x + dx * 0.5 : p1.x;
  const cy1 = horizontalFirst ? p1.y : p1.y + dy * 0.5;
  const cx2 = verticalTarget ? p2.x : p2.x - dx * 0.5;
  const cy2 = verticalTarget ? p2.y - dy * 0.5 : p2.y;
  return {
    d: `M ${p1.x} ${p1.y} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${p2.x} ${p2.y}`,
    midX: (p1.x + p2.x) / 2,
    midY: (p1.y + p2.y) / 2,
    angle: targetPort === 'top' ? 90 : targetPort === 'left' ? 0 : targetPort === 'right' ? 180 : -90,
  };
}

function stageMatchesNode(activeStage: string | null, kind: NodeKind): boolean {
  if (!activeStage) return false;
  if (activeStage === 'search' && kind === 'image_search') return true;
  if (activeStage === 'extract' && kind === 'extract_fetch') return true;
  if (activeStage === 'preprocess' && kind === 'opencv_preprocess') return true;
  if (activeStage === 'sam_detect' && kind === 'sam_detect') return true;
  if (activeStage === 'quality_gate' && (kind === 'quality_gate' || kind === 'yolo_pack')) return true;
  if (activeStage === 'loop_strategy' && kind === 'loop_strategy') return true;
  if (activeStage === 'rustfs_upload' && kind === 'rustfs_upload') return true;
  return false;
}

export const FlowCanvas: React.FC<FlowCanvasProps> = ({
  nodes,
  edges,
  selectedNodeId,
  selectedEdgeId,
  isRunning,
  activeStage,
  progressText,
  onSelectNode,
  onSelectEdge,
  onMoveNode,
  onAddNode,
  onRunPipeline,
  onStopPipeline,
  onSavePipeline,
  onOpenTemplates,
  onOpenColabExport,
  onOpenStrategySettings,
  onResetLayout,
  onAutoOptimize,
  onToggleLogs,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const dragRef = useRef<{
    type: 'node' | 'pan';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const nodeMap = useMemo(() => {
    const map = new Map<string, FlowNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const handlePointerDownCanvas = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onSelectNode(null);
      onSelectEdge(null);
      setQuickAddOpen(false);
      dragRef.current = {
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startClientX;
    const dy = e.clientY - dragRef.current.startClientY;
    if (dragRef.current.type === 'pan') {
      setPan({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
    } else if (dragRef.current.type === 'node' && dragRef.current.nodeId) {
      onMoveNode(
        dragRef.current.nodeId,
        Math.round(dragRef.current.origX + dx / zoom),
        Math.round(dragRef.current.origY + dy / zoom)
      );
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const quickRailKinds: NodeKind[] = [
    'image_search',
    'extract_fetch',
    'opencv_preprocess',
    'sam_detect',
    'quality_gate',
    'loop_strategy',
    'rustfs_upload',
  ];

  return (
    <div
      className="flex-1 relative overflow-hidden scrapedia-dot-grid select-none"
      onPointerDown={handlePointerDownCanvas}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      {/* Left Floating Vertical Quick-Add Rail (matches reference image 1:1) */}
      <div className="absolute top-4 left-4 z-20 flex flex-col gap-2.5">
        <div className="relative">
          <button
            type="button"
            title="Add Scrapedia node"
            onClick={() => setQuickAddOpen((v) => !v)}
            className="w-10 h-10 rounded-full bg-white shadow-[0_2px_10px_rgba(0,0,0,0.06)] border border-black/[0.04] flex items-center justify-center text-zinc-900 hover:bg-zinc-50 transition-transform active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={2} />
          </button>
          {quickAddOpen && (
            <div className="absolute left-12 top-0 w-56 bg-white rounded-2xl shadow-[0_12px_32px_rgba(0,0,0,0.12)] border border-black/[0.06] p-1.5 z-30">
              {MODULE_CATALOG.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  onClick={() => {
                    onAddNode(item.kind);
                    setQuickAddOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-zinc-100/80 transition-colors cursor-pointer"
                >
                  <span className="w-6 h-6 rounded-lg bg-zinc-100 flex items-center justify-center text-zinc-800 shrink-0">
                    {renderNodeIcon(item.kind, 'w-3.5 h-3.5')}
                  </span>
                  <span className="text-[12.5px] font-medium text-zinc-900 truncate">
                    {item.title}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {quickRailKinds.map((kind) => {
          const def = MODULE_CATALOG.find((m) => m.kind === kind)!;
          return (
            <button
              key={kind}
              type="button"
              title={`Add ${def.title}`}
              onClick={() => onAddNode(kind)}
              className="w-10 h-10 rounded-full bg-white shadow-[0_2px_10px_rgba(0,0,0,0.06)] border border-black/[0.04] flex items-center justify-center text-zinc-800 hover:text-zinc-950 hover:scale-105 transition-all cursor-pointer"
            >
              {renderNodeIcon(kind, 'w-4 h-4')}
            </button>
          );
        })}
      </div>

      {/* Transformed Canvas Layer (Edges + Nodes) */}
      <div
        className="absolute inset-0 origin-top-left pointer-events-none"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {/* SVG Connectors */}
        <svg className="overflow-visible absolute inset-0 w-full h-full pointer-events-auto">
          {edges.map((edge) => {
            const src = nodeMap.get(edge.source);
            const tgt = nodeMap.get(edge.target);
            if (!src || !tgt) return null;
            const p1 = getPortPoint(src, edge.sourcePort);
            const p2 = getPortPoint(tgt, edge.targetPort);
            const { d, midX, midY, angle } = computeRoundedOrthogonalPath(
              p1,
              p2,
              edge.sourcePort,
              edge.targetPort
            );
            const stroke = EDGE_STROKE[edge.color] || '#27272A';
            const isSelected = selectedEdgeId === edge.id;

            return (
              <g key={edge.id}>
                {/* Hit area */}
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={16}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectEdge(edge.id);
                    onSelectNode(null);
                  }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isSelected ? 2.4 : 1.5}
                  strokeLinecap="round"
                  className={isRunning ? 'edge-running' : ''}
                />
                {/* Origin dot */}
                <circle
                  cx={p1.x}
                  cy={p1.y}
                  r={3.2}
                  fill="#ffffff"
                  stroke={stroke}
                  strokeWidth={1.6}
                />
                {/* Target arrowhead */}
                <polygon
                  points="-6,-3.5 0,0 -6,3.5"
                  fill={stroke}
                  transform={`translate(${p2.x}, ${p2.y}) rotate(${angle})`}
                />
                {/* Midpoint Pencil Config Pill */}
                <g
                  transform={`translate(${midX - 12}, ${midY - 12})`}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectEdge(edge.id);
                    onSelectNode(null);
                  }}
                >
                  <circle
                    cx={12}
                    cy={12}
                    r={12}
                    fill="#ffffff"
                    stroke={isSelected ? '#18181B' : 'rgba(0,0,0,0.08)'}
                    strokeWidth={isSelected ? 1.5 : 1}
                    style={{ filter: 'drop-shadow(0 2px 5px rgba(0,0,0,0.08))' }}
                  />
                  <g transform="translate(6, 6)">
                    <Pencil className="w-3 h-3 text-zinc-600" size={12} />
                  </g>
                </g>
              </g>
            );
          })}
        </svg>

        {/* Squircle Node Cards */}
        {nodes.map((node) => {
          const style = PALETTE_STYLES[node.palette];
          const isSelected = selectedNodeId === node.id;
          const isActiveStage = isRunning && stageMatchesNode(activeStage, node.kind);

          return (
            <div
              key={node.id}
              style={{
                left: node.x,
                top: node.y,
                width: NODE_SIZE,
                height: NODE_SIZE,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectNode(node.id);
                onSelectEdge(null);
                dragRef.current = {
                  type: 'node',
                  nodeId: node.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: node.x,
                  origY: node.y,
                };
              }}
              className={`pointer-events-auto absolute rounded-[24px] ${style.bg} flex flex-col items-center justify-center px-2.5 text-center cursor-grab active:cursor-grabbing transition-shadow duration-150 shadow-[0_2px_10px_rgba(0,0,0,0.03)] hover:shadow-[0_6px_18px_rgba(0,0,0,0.07)] ${
                isSelected ? style.ring : ''
              } ${
                isActiveStage
                  ? 'ring-2 ring-[#16A34A] ring-offset-2 shadow-[0_0_0_6px_rgba(22,163,74,0.12)]'
                  : ''
              }`}
            >
              <div className={`mb-2 ${style.iconColor}`}>
                {renderNodeIcon(node.kind, 'w-7 h-7')}
              </div>
              <div
                className={`text-[12.5px] font-semibold leading-tight tracking-[-0.01em] truncate max-w-full ${style.title}`}
              >
                {node.title}
              </div>
              <div
                className={`text-[10.5px] leading-tight mt-0.5 truncate max-w-full ${style.subtitle}`}
              >
                {node.subtitle}
              </div>

              {/* Subtle + port indicator matching reference nodes */}
              {(node.kind === 'image_search' ||
                node.kind === 'extract_fetch' ||
                node.kind === 'yolo_pack' ||
                node.kind === 'rustfs_upload') && (
                <button
                  type="button"
                  title="Add connected node"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddNode('quality_gate', node.x + 150, node.y + 40);
                  }}
                  className={`absolute w-4 h-4 rounded-full bg-white border border-black/10 shadow-xs flex items-center justify-center text-[10px] text-zinc-600 hover:text-zinc-950 cursor-pointer ${
                    node.kind === 'image_search'
                      ? '-left-2 top-1/2 -translate-y-1/2'
                      : node.kind === 'extract_fetch'
                      ? 'left-1/2 -top-2 -translate-x-1/2'
                      : 'left-1/2 -bottom-2 -translate-x-1/2'
                  }`}
                >
                  +
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom-Left: Run Once Pill (matches reference image 1:1) */}
      <div className="absolute bottom-5 left-5 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={isRunning ? onStopPipeline : onRunPipeline}
          className="bg-[#F4F5F6] hover:bg-white rounded-full p-1 pr-4 shadow-[0_2px_12px_rgba(0,0,0,0.06)] border border-black/[0.04] flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <span className="w-9 h-9 rounded-full bg-[#111214] text-white flex items-center justify-center shrink-0">
            {isRunning ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </span>
          <span className="text-[13px] font-medium text-zinc-800 tabular-nums">
            {isRunning ? progressText || 'Running...' : 'Run once'}
          </span>
        </button>
      </div>

      {/* Bottom-Center: Floating Action Toolbar (matches reference image 1:1) */}
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 bg-[#F4F5F6]/95 backdrop-blur-sm rounded-full px-2.5 py-1.5 shadow-[0_2px_12px_rgba(0,0,0,0.06)] border border-black/[0.04] flex items-center gap-1">
        <button
          type="button"
          title="Flow Presets & Templates"
          onClick={onOpenTemplates}
          className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04] transition-colors cursor-pointer"
        >
          <FileText className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title="Save Pipeline"
          onClick={onSavePipeline}
          className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04] transition-colors cursor-pointer"
        >
          <Save className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title="Export Google Colab CUDA Script"
          onClick={onOpenColabExport}
          className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04] transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title="Pipeline Strategy Settings"
          onClick={onOpenStrategySettings}
          className="w-9 h-9 rounded-full bg-[#111214] text-white flex items-center justify-center hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4" strokeWidth={1.9} />
        </button>
        <button
          type="button"
          title="Reset Canvas Layout"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            onResetLayout();
          }}
          className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04] transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title="Auto-Optimize Quality Thresholds"
          onClick={onAutoOptimize}
          className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04] transition-colors cursor-pointer"
        >
          <Wand2 className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title="Live Execution Logs"
          onClick={onToggleLogs}
          className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04] transition-colors cursor-pointer"
        >
          <MoreHorizontal className="w-4 h-4" strokeWidth={1.8} />
        </button>
      </div>

      {/* Bottom-Right: Zoom Out / Zoom In Buttons (matches reference image 1:1) */}
      <div className="absolute bottom-5 right-5 z-20 flex items-center gap-2">
        <button
          type="button"
          title="Zoom out"
          onClick={() => setZoom((z) => Math.max(0.65, Math.round((z - 0.1) * 10) / 10))}
          className="w-10 h-10 rounded-full bg-[#F4F5F6] hover:bg-white text-zinc-700 shadow-[0_2px_8px_rgba(0,0,0,0.05)] border border-black/[0.04] flex items-center justify-center transition-colors cursor-pointer"
        >
          <Minus className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title="Zoom in"
          onClick={() => setZoom((z) => Math.min(1.4, Math.round((z + 0.1) * 10) / 10))}
          className="w-10 h-10 rounded-full bg-[#F4F5F6] hover:bg-white text-zinc-700 shadow-[0_2px_8px_rgba(0,0,0,0.05)] border border-black/[0.04] flex items-center justify-center transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" strokeWidth={1.8} />
        </button>
      </div>
    </div>
  );
};
