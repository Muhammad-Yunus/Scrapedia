import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Crop,
  Download,
  Eye,
  HardDriveUpload,
  Loader2,
  Maximize2,
  Minus,
  Pencil,
  Pin,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Scan,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Split,
  Square,
  StickyNote,
  Tag,
  Terminal,
  Wand2,
  X,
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
  consoleOpen: boolean;
  onSelectNode: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onAddNode: (kind: NodeKind, x?: number, y?: number, connectFromId?: string) => void;
  onConnectNodes: (
    sourceId: string,
    targetId: string,
    sourcePort: 'top' | 'right' | 'bottom' | 'left',
    targetPort: 'top' | 'right' | 'bottom' | 'left'
  ) => void;
  onRunPipeline: () => void;
  onStopPipeline: () => void;
  onSavePipeline: () => void;
  saveStatus?: 'idle' | 'saving' | 'saved';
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
    case 'watermark_filter':
      return <ShieldAlert className={className} strokeWidth={1.9} />;
    case 'opencv_preprocess':
      return <Crop className={className} strokeWidth={1.9} />;
    case 'sam_detect':
      return <Scan className={className} strokeWidth={1.9} />;
    case 'quality_gate':
      return <ShieldCheck className={className} strokeWidth={1.9} />;
    case 'active_learning_gate':
      return <Eye className={className} strokeWidth={1.9} />;
    case 'data_augmentation':
      return <Sparkles className={className} strokeWidth={1.9} />;
    case 'loop_strategy':
      return <Repeat className={className} strokeWidth={1.9} />;
    case 'yolo_pack':
      return <Tag className={className} strokeWidth={1.9} />;
    case 'dataset_split':
      return <Split className={className} strokeWidth={1.9} />;
    case 'rustfs_upload':
      return <HardDriveUpload className={className} strokeWidth={1.9} />;
    case 'archive_export':
      return <Archive className={className} strokeWidth={1.9} />;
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
  if (activeStage === 'watermark_filter' && kind === 'watermark_filter') return true;
  if (activeStage === 'preprocess' && kind === 'opencv_preprocess') return true;
  if (activeStage === 'sam_detect' && kind === 'sam_detect') return true;
  if (activeStage === 'quality_gate' && (kind === 'quality_gate' || kind === 'yolo_pack')) return true;
  if (activeStage === 'active_learning' && kind === 'active_learning_gate') return true;
  if (activeStage === 'data_augmentation' && kind === 'data_augmentation') return true;
  if (activeStage === 'loop_strategy' && kind === 'loop_strategy') return true;
  if (activeStage === 'dataset_split' && kind === 'dataset_split') return true;
  if (activeStage === 'rustfs_upload' && kind === 'rustfs_upload') return true;
  if (activeStage === 'archive_export' && kind === 'archive_export') return true;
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
  consoleOpen,
  onSelectNode,
  onSelectEdge,
  onMoveNode,
  onAddNode,
  onRunPipeline,
  onStopPipeline,
  onSavePipeline,
  saveStatus = 'idle',
  onOpenStrategySettings,
  onResetLayout,
  onAutoOptimize,
  onToggleLogs,
  onConnectNodes,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [portMenuNodeId, setPortMenuNodeId] = useState<string | null>(null);
  const [connectingFrom, setConnectingFrom] = useState<{
    nodeId: string;
    port: 'top' | 'right' | 'bottom' | 'left';
  } | null>(null);
  const [pointerCanvasPos, setPointerCanvasPos] = useState<{ x: number; y: number } | null>(null);
  const [commentVisible, setCommentVisible] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('scrapedia_comment_visible');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [commentCollapsed, setCommentCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('scrapedia_comment_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [commentDocked, setCommentDocked] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('scrapedia_comment_docked');
      if (saved !== null) return saved === 'true';
      return typeof window !== 'undefined' && window.innerWidth < 1024;
    } catch {
      return false;
    }
  });
  const [commentPos, setCommentPos] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = localStorage.getItem('scrapedia_comment_pos');
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return { x: parsed.x, y: parsed.y };
        }
      }
    } catch {
      // ignore storage errors
    }
    return { x: 585, y: 66 };
  });

  useEffect(() => {
    try {
      localStorage.setItem('scrapedia_comment_visible', String(commentVisible));
    } catch {
      // ignore
    }
  }, [commentVisible]);

  useEffect(() => {
    try {
      localStorage.setItem('scrapedia_comment_collapsed', String(commentCollapsed));
    } catch {
      // ignore
    }
  }, [commentCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem('scrapedia_comment_docked', String(commentDocked));
    } catch {
      // ignore
    }
  }, [commentDocked]);

  useEffect(() => {
    try {
      localStorage.setItem('scrapedia_comment_pos', JSON.stringify(commentPos));
    } catch {
      // ignore
    }
  }, [commentPos]);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    type: 'node' | 'pan' | 'comment';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const clientToCanvas = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConnectingFrom(null);
        setPointerCanvasPos(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const nodeMap = useMemo(() => {
    const map = new Map<string, FlowNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const zoomAtPoint = (nextZoomRaw: number, clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const clampedZoom = Math.min(2.2, Math.max(0.35, Math.round(nextZoomRaw * 100) / 100));
    if (!rect) {
      setZoom(clampedZoom);
      return;
    }
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    setZoom((prevZoom) => {
      if (prevZoom === clampedZoom) return prevZoom;
      const ratio = clampedZoom / prevZoom;
      setPan((prevPan) => ({
        x: localX - (localX - prevPan.x) * ratio,
        y: localY - (localY - prevPan.y) * ratio,
      }));
      return clampedZoom;
    });
  };

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey) {
        setPan((prev) => ({
          x: prev.x - (e.deltaX || e.deltaY),
          y: prev.y,
        }));
        return;
      }
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      setZoom((prevZoom) => {
        const clampedZoom = Math.min(2.2, Math.max(0.35, Math.round(prevZoom * factor * 100) / 100));
        if (prevZoom === clampedZoom) return prevZoom;
        const rect = el.getBoundingClientRect();
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;
        const ratio = clampedZoom / prevZoom;
        setPan((prevPan) => ({
          x: localX - (localX - prevPan.x) * ratio,
          y: localY - (localY - prevPan.y) * ratio,
        }));
        return clampedZoom;
      });
    };
    el.addEventListener('wheel', onWheelNative, { passive: false });
    return () => el.removeEventListener('wheel', onWheelNative);
  }, []);

  const handlePointerDownCanvas = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow left-click on empty canvas background or middle-mouse click anywhere to pan
    const isMiddleButton = e.button === 1;
    const isCanvasBg =
      e.target === e.currentTarget ||
      (e.target as HTMLElement).dataset?.canvasLayer === 'true';

    if (isMiddleButton || isCanvasBg) {
      if (isMiddleButton) e.preventDefault();
      onSelectNode(null);
      onSelectEdge(null);
      setQuickAddOpen(false);
      setPortMenuNodeId(null);
      setConnectingFrom(null);
      setPointerCanvasPos(null);
      setIsPanning(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture unavailable
      }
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
    if (connectingFrom) {
      setPointerCanvasPos(clientToCanvas(e.clientX, e.clientY));
    }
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
    } else if (dragRef.current.type === 'comment') {
      setCommentPos({
        x: Math.round(dragRef.current.origX + dx / zoom),
        y: Math.round(dragRef.current.origY + dy / zoom),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.type === 'pan') {
      setIsPanning(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }
    dragRef.current = null;
  };

  const handleZoomStep = (delta: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) {
      setZoom((z) => Math.min(2.2, Math.max(0.35, Math.round((z + delta) * 100) / 100)));
      return;
    }
    zoomAtPoint(zoom + delta, rect.left + rect.width / 2, rect.top + rect.height / 2);
  };

  const handleFitToCanvas = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || nodes.length === 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + NODE_SIZE > maxX) maxX = n.x + NODE_SIZE;
      if (n.y + NODE_SIZE > maxY) maxY = n.y + NODE_SIZE;
    }
    const contentW = Math.max(120, maxX - minX);
    const contentH = Math.max(120, maxY - minY);
    const padLeft = 80;
    const padRight = 40;
    const padTop = 36;
    const padBottom = 86;
    const availW = Math.max(160, rect.width - padLeft - padRight);
    const availH = Math.max(160, rect.height - padTop - padBottom);
    const nextZoom = Math.min(1.25, Math.max(0.35, Math.floor(Math.min(availW / contentW, availH / contentH) * 100) / 100));
    const nextPanX = Math.round(padLeft + (availW - contentW * nextZoom) / 2 - minX * nextZoom);
    const nextPanY = Math.round(padTop + (availH - contentH * nextZoom) / 2 - minY * nextZoom);
    setZoom(nextZoom);
    setPan({ x: nextPanX, y: nextPanY });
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

  const dotStep = Math.max(8, 20 * zoom);

  return (
    <div
      ref={canvasRef}
      className={`flex-1 relative overflow-hidden scrapedia-dot-grid select-none touch-none ${
        isPanning ? 'cursor-grabbing' : 'cursor-grab'
      }`}
      style={{
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        backgroundSize: `${dotStep}px ${dotStep}px`,
      }}
      onPointerDown={handlePointerDownCanvas}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* Left Floating Vertical Quick-Add Rail (matches reference image 1:1) */}
      <div
        className="absolute top-4 left-4 z-20 flex flex-col gap-2.5"
        onPointerDown={(e) => e.stopPropagation()}
      >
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

      {/* Top-Right Empty Corner: Flow Guide Toggle & Optional Docked Comment Block */}
      <div
        className="absolute top-4 right-4 z-20 flex flex-col items-end gap-2 max-w-[calc(100%-5.5rem)]"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {(!commentVisible || commentDocked) && (
          <button
            type="button"
            onClick={() => {
              if (!commentVisible) {
                setCommentVisible(true);
                setCommentCollapsed(false);
              } else {
                setCommentVisible(false);
              }
            }}
            className="h-9 px-3 rounded-full bg-white/95 hover:bg-white shadow-[0_2px_10px_rgba(0,0,0,0.06)] border border-black/[0.06] flex items-center gap-1.5 text-[12px] font-medium text-zinc-800 transition-all cursor-pointer"
          >
            <StickyNote className="w-3.5 h-3.5 text-amber-600 shrink-0" strokeWidth={2} />
            <span>{commentVisible ? 'Sembunyikan Info Flow' : 'Flow Guide & Rules'}</span>
          </button>
        )}

        {commentVisible && commentDocked && (
          <div
            onWheel={(e) => e.stopPropagation()}
            className="w-[300px] sm:w-[320px] max-w-full bg-[#FAF8F2]/95 backdrop-blur-sm rounded-[20px] border border-black/[0.08] shadow-[0_8px_24px_rgba(0,0,0,0.08)] text-left overflow-hidden select-text"
          >
            <div className="px-3.5 py-2.5 bg-[#F3EFE4]/90 border-b border-black/[0.06] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <StickyNote className="w-3.5 h-3.5 text-amber-700 shrink-0" strokeWidth={2} />
                <span className="text-[12px] font-semibold text-zinc-900 truncate">
                  Flow Guide &amp; Aturan Pipeline
                </span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  title="Tempel di samping block canvas"
                  onClick={() => setCommentDocked(false)}
                  className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05] cursor-pointer"
                >
                  <Pin className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title={commentCollapsed ? 'Perluas catatan' : 'Ciutkan catatan'}
                  onClick={() => setCommentCollapsed((v) => !v)}
                  className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05] cursor-pointer"
                >
                  {commentCollapsed ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  title="Tutup catatan"
                  onClick={() => setCommentVisible(false)}
                  className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {!commentCollapsed && (
              <div className="p-3.5 space-y-2.5 text-[11px] leading-[1.45] text-zinc-700 max-h-[55vh] overflow-y-auto scrapedia-scroll">
                <div>
                  <div className="font-semibold text-zinc-900 mb-1">General Flow Pipeline</div>
                  <p className="text-zinc-600">
                    <span className="font-medium text-zinc-800">Image Search</span> (cari kandidat) →{' '}
                    <span className="font-medium text-zinc-800">Extract &amp; Fetch</span> (unduh &amp; dedup) →{' '}
                    <span className="font-medium text-zinc-800">[Watermark Filter]</span> →{' '}
                    <span className="font-medium text-zinc-800">OpenCV Crop</span> (blur &amp; resize) →{' '}
                    <span className="font-medium text-zinc-800">SAM 3.1 Detect</span> →{' '}
                    <span className="font-medium text-zinc-800">Quality Gate</span> →{' '}
                    <span className="font-medium text-zinc-800">[Active Learning / Augment]</span> →{' '}
                    <span className="font-medium text-zinc-800">Loop Strategy</span> →{' '}
                    <span className="font-medium text-zinc-800">YOLO + [Split / RustFS / Archive ZIP]</span>.
                  </p>
                </div>
                <div className="pt-2 border-t border-black/[0.06] space-y-1">
                  <div className="font-semibold text-zinc-900">Aturan Wiring &amp; Eksekusi</div>
                  <ul className="space-y-1 text-zinc-600 list-disc pl-3.5">
                    <li>
                      <strong className="text-zinc-800">Port bebas, panah berarah:</strong> 4 sisi port bebas disambung, tetapi arah aliran tetap mengikuti ujung panah (bisa dibalik di inspektor garis).
                    </li>
                    <li>
                      <strong className="text-zinc-800">Trigger wajib:</strong> harus ada{' '}
                      <em>Image Search</em> yang terhubung searah panah ke <em>Extract &amp; Fetch</em>; jika putus atau terbalik, run ditolak.
                    </li>
                    <li>
                      <strong className="text-zinc-800">Tahap lain fleksibel:</strong> node lain aktif otomatis selama masih terjangkau dari <em>Image Search</em> searah panah; backend menjalankan urutan eksekusi standar.
                    </li>
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Transformed Canvas Layer (Edges + Nodes) */}
      <div
        data-canvas-layer="true"
        className="absolute inset-0 origin-top-left pointer-events-none"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {/* SVG Connectors (pointer-events-none on root so empty canvas pan works!) */}
        <svg className="overflow-visible absolute inset-0 w-full h-full pointer-events-none">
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
              <g key={edge.id} className="pointer-events-auto">
                {/* Hit area */}
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={16}
                  className="cursor-pointer"
                  onPointerDown={(e) => e.stopPropagation()}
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
                  onPointerDown={(e) => e.stopPropagation()}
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
          {connectingFrom && pointerCanvasPos && (() => {
            const srcNode = nodeMap.get(connectingFrom.nodeId);
            if (!srcNode) return null;
            const p1 = getPortPoint(srcNode, connectingFrom.port);
            return (
              <g>
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={pointerCanvasPos.x}
                  y2={pointerCanvasPos.y}
                  stroke="#0284C7"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  strokeLinecap="round"
                />
                <circle cx={p1.x} cy={p1.y} r={4} fill="#0284C7" />
                <circle cx={pointerCanvasPos.x} cy={pointerCanvasPos.y} r={4} fill="#0284C7" opacity={0.7} />
              </g>
            );
          })()}
        </svg>

        {/* Squircle Node Cards */}
        {nodes.map((node) => {
          const style = PALETTE_STYLES[node.palette] || PALETTE_STYLES.neutral;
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
                if (e.button === 1) return;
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
              className={`group pointer-events-auto absolute rounded-[24px] ${style.bg} flex flex-col items-center justify-center px-2.5 text-center cursor-grab active:cursor-grabbing transition-shadow duration-150 shadow-[0_2px_10px_rgba(0,0,0,0.03)] hover:shadow-[0_6px_18px_rgba(0,0,0,0.07)] ${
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

              {/* 4-Way Interactive Connection Ports (Click or Drag Source->Dest or Dest->Source) */}
              {(['top', 'right', 'bottom', 'left'] as const).map((port) => {
                const isOrigin =
                  connectingFrom?.nodeId === node.id && connectingFrom?.port === port;
                const isCandidateTarget =
                  Boolean(connectingFrom) && connectingFrom?.nodeId !== node.id;
                const posClass =
                  port === 'top'
                    ? 'left-1/2 -top-2 -translate-x-1/2'
                    : port === 'right'
                      ? '-right-2 top-1/2 -translate-y-1/2'
                      : port === 'bottom'
                        ? 'left-1/2 -bottom-2 -translate-x-1/2'
                        : '-left-2 top-1/2 -translate-y-1/2';

                return (
                  <button
                    key={port}
                    type="button"
                    aria-label={`${node.title} ${port} port`}
                    title={
                      isOrigin
                        ? 'Click empty canvas or Esc to cancel'
                        : isCandidateTarget
                          ? `Connect to ${node.title} (${port})`
                          : `Click or drag from ${port} port to connect`
                    }
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (connectingFrom) {
                        if (connectingFrom.nodeId === node.id && connectingFrom.port === port) {
                          setConnectingFrom(null);
                          setPointerCanvasPos(null);
                          return;
                        }
                        if (connectingFrom.nodeId !== node.id) {
                          onConnectNodes(
                            connectingFrom.nodeId,
                            node.id,
                            connectingFrom.port,
                            port
                          );
                          setConnectingFrom(null);
                          setPointerCanvasPos(null);
                          return;
                        }
                      }
                      setConnectingFrom({ nodeId: node.id, port });
                      setPointerCanvasPos(clientToCanvas(e.clientX, e.clientY));
                      setPortMenuNodeId(null);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      if (connectingFrom && connectingFrom.nodeId !== node.id) {
                        onConnectNodes(
                          connectingFrom.nodeId,
                          node.id,
                          connectingFrom.port,
                          port
                        );
                        setConnectingFrom(null);
                        setPointerCanvasPos(null);
                      }
                    }}
                    className={`absolute ${posClass} w-3.5 h-3.5 rounded-full border transition-all cursor-crosshair z-20 ${
                      isOrigin
                        ? 'bg-[#0284C7] border-white ring-2 ring-[#0284C7]/50 scale-125 opacity-100'
                        : isCandidateTarget
                          ? 'bg-white border-[#0284C7] hover:bg-[#0284C7] hover:scale-125 opacity-100 shadow-xs'
                          : isSelected
                            ? 'bg-white border-zinc-500 opacity-100 hover:border-[#0284C7] hover:scale-125'
                            : 'bg-white border-zinc-400 opacity-0 group-hover:opacity-100 hover:border-[#0284C7] hover:scale-125'
                    }`}
                  />
                );
              })}

              {/* Quick-add connected child node menu badge on top-right corner */}
              <button
                type="button"
                title="Add connected module"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setPortMenuNodeId((curr) => (curr === node.id ? null : node.id));
                }}
                className={`absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-white border border-black/15 shadow-xs flex items-center justify-center text-[10px] font-semibold text-zinc-700 hover:text-zinc-950 cursor-pointer z-20 transition-opacity ${
                  isSelected || portMenuNodeId === node.id
                    ? 'opacity-100'
                    : 'opacity-0 group-hover:opacity-100'
                }`}
              >
                +
              </button>
              {portMenuNodeId === node.id && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-full top-0 ml-2 w-48 bg-white rounded-2xl shadow-[0_12px_32px_rgba(0,0,0,0.14)] border border-black/[0.08] p-1.5 z-40 text-left"
                >
                  {MODULE_CATALOG.map((item) => (
                    <button
                      key={item.kind}
                      type="button"
                      onClick={() => {
                        onAddNode(item.kind, node.x + 150, node.y + 40, node.id);
                        setPortMenuNodeId(null);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-zinc-100 transition-colors cursor-pointer"
                    >
                      <span className="w-5 h-5 rounded-md bg-zinc-100 flex items-center justify-center text-zinc-800 shrink-0">
                        {renderNodeIcon(item.kind, 'w-3 h-3')}
                      </span>
                      <span className="text-[11.5px] font-medium text-zinc-900 truncate">
                        {item.title}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {/* Canvas Block Comment (beside Extract & Fetch in empty space; draggable & collapsible) */}
        {commentVisible && !commentDocked && (
          <div
            style={{
              left: commentPos.x,
              top: commentPos.y,
              width: 304,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className="pointer-events-auto absolute bg-[#FAF8F2]/95 backdrop-blur-xs rounded-[20px] border border-black/[0.08] shadow-[0_6px_22px_rgba(0,0,0,0.06)] text-left overflow-hidden select-text z-10"
          >
            <div
              onPointerDown={(e) => {
                if (e.button === 1) return;
                e.stopPropagation();
                dragRef.current = {
                  type: 'comment',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: commentPos.x,
                  origY: commentPos.y,
                };
              }}
              className="px-3.5 py-2.5 bg-[#F3EFE4]/90 border-b border-black/[0.06] flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none"
            >
              <div className="flex items-center gap-2 min-w-0">
                <StickyNote className="w-3.5 h-3.5 text-amber-700 shrink-0" strokeWidth={2} />
                <span className="text-[12px] font-semibold text-zinc-900 truncate">
                  Flow Guide &amp; Aturan Flow
                </span>
              </div>
              <div
                className="flex items-center gap-0.5 shrink-0"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  title="Sematkan di pojok kanan atas"
                  onClick={() => setCommentDocked(true)}
                  className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05] cursor-pointer"
                >
                  <Pin className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title={commentCollapsed ? 'Perluas catatan' : 'Ciutkan catatan'}
                  onClick={() => setCommentCollapsed((v) => !v)}
                  className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05] cursor-pointer"
                >
                  {commentCollapsed ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  title="Sembunyikan catatan"
                  onClick={() => setCommentVisible(false)}
                  className="p-1 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-black/[0.05] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {!commentCollapsed && (
              <div className="p-3.5 space-y-2 text-[10.8px] leading-[1.42] text-zinc-700">
                <div>
                  <div className="font-semibold text-zinc-900 mb-0.5">General Flow</div>
                  <p className="text-zinc-600">
                    <span className="font-medium text-zinc-800">Image Search</span> →{' '}
                    <span className="font-medium text-zinc-800">Extract &amp; Fetch</span> →{' '}
                    <span className="font-medium text-zinc-800">[Watermark Filter]</span> →{' '}
                    <span className="font-medium text-zinc-800">OpenCV Crop</span> →{' '}
                    <span className="font-medium text-zinc-800">SAM 3.1 Detect</span> →{' '}
                    <span className="font-medium text-zinc-800">Quality Gate</span> →{' '}
                    <span className="font-medium text-zinc-800">[Active Learning / Augment]</span> →{' '}
                    <span className="font-medium text-zinc-800">Loop Strategy</span> →{' '}
                    <span className="font-medium text-zinc-800">YOLO + [Split / RustFS / ZIP]</span>
                  </p>
                </div>
                <div className="pt-2 border-t border-black/[0.06] space-y-1">
                  <div className="font-semibold text-zinc-900">Aturan Flow &amp; Wiring</div>
                  <ul className="space-y-1 text-zinc-600 list-disc pl-3.5">
                    <li>
                      <strong className="text-zinc-800">Port bebas, panah berarah:</strong> 4 sisi port bebas disambung, tetapi garis punya arah (<span className="font-mono">source → target</span>).
                    </li>
                    <li>
                      <strong className="text-zinc-800">Trigger wajib:</strong> <em>Image Search</em> harus terhubung searah panah ke <em>Extract &amp; Fetch</em> (putus/terbalik ditolak).
                    </li>
                    <li>
                      <strong className="text-zinc-800">Urutan lain fleksibel:</strong> node lain aktif otomatis bila terjangkau dari <em>Image Search</em>; eksekusi backend tetap berjalan sesuai urutan standar.
                    </li>
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom-Left: Run Once Pill (matches reference image 1:1) */}
      <div
        className="absolute bottom-5 left-5 z-20 flex items-center gap-2"
        onPointerDown={(e) => e.stopPropagation()}
      >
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

      {/* Bottom-Center: Canvas Action Toolbar (no duplicate rail links) */}
      <div
        className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 bg-[#F4F5F6]/95 backdrop-blur-sm rounded-full px-2.5 py-1.5 shadow-[0_2px_12px_rgba(0,0,0,0.06)] border border-black/[0.04] flex items-center gap-1"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          title={
            saveStatus === 'saving'
              ? 'Saving project flow...'
              : saveStatus === 'saved'
                ? 'Project flow saved'
                : 'Save Project Flow'
          }
          disabled={saveStatus === 'saving'}
          onClick={onSavePipeline}
          className={`h-9 rounded-full flex items-center justify-center gap-1.5 transition-all duration-150 active:scale-90 cursor-pointer disabled:opacity-70 ${
            saveStatus === 'saved'
              ? 'px-3 bg-emerald-600 text-white shadow-sm'
              : saveStatus === 'saving'
                ? 'px-3 bg-zinc-900 text-white'
                : 'w-9 text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04]'
          }`}
        >
          {saveStatus === 'saving' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="text-[11.5px] font-medium">Saving</span>
            </>
          ) : saveStatus === 'saved' ? (
            <>
              <Check className="w-3.5 h-3.5" strokeWidth={2.4} />
              <span className="text-[11.5px] font-medium">Saved</span>
            </>
          ) : (
            <Save className="w-4 h-4" strokeWidth={1.8} />
          )}
        </button>
        <button
          type="button"
          title="Loop & Strategy Settings"
          onClick={onOpenStrategySettings}
          className="w-9 h-9 rounded-full bg-[#111214] text-white flex items-center justify-center hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4" strokeWidth={1.9} />
        </button>
        <button
          type="button"
          title="Reset Canvas Zoom & Layout"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
            setCommentPos({ x: 585, y: 66 });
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
          title={consoleOpen ? 'Hide Terminal Console' : 'Open Terminal Console'}
          onClick={onToggleLogs}
          className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
            consoleOpen
              ? 'bg-zinc-900/10 text-zinc-950'
              : 'text-zinc-600 hover:text-zinc-950 hover:bg-black/[0.04]'
          }`}
        >
          <Terminal className="w-4 h-4" strokeWidth={1.8} />
        </button>
      </div>

      {/* Bottom-Right: Fit to Canvas + Zoom Out / Zoom In Buttons */}
      <div
        className="absolute bottom-5 right-5 z-20 flex items-center gap-2"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          title="Fit to canvas"
          aria-label="Fit to canvas"
          onClick={handleFitToCanvas}
          className="w-10 h-10 rounded-full bg-[#F4F5F6] hover:bg-white text-zinc-700 shadow-[0_2px_8px_rgba(0,0,0,0.05)] border border-black/[0.04] flex items-center justify-center transition-colors cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title={`Zoom out (${Math.round(zoom * 100)}%)`}
          aria-label="Zoom out"
          onClick={() => handleZoomStep(-0.12)}
          className="w-10 h-10 rounded-full bg-[#F4F5F6] hover:bg-white text-zinc-700 shadow-[0_2px_8px_rgba(0,0,0,0.05)] border border-black/[0.04] flex items-center justify-center transition-colors cursor-pointer"
        >
          <Minus className="w-4 h-4" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title={`Zoom in (${Math.round(zoom * 100)}%)`}
          aria-label="Zoom in"
          onClick={() => handleZoomStep(0.12)}
          className="w-10 h-10 rounded-full bg-[#F4F5F6] hover:bg-white text-zinc-700 shadow-[0_2px_8px_rgba(0,0,0,0.05)] border border-black/[0.04] flex items-center justify-center transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" strokeWidth={1.8} />
        </button>
      </div>
    </div>
  );
};
