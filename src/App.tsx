import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Globe,
  HelpCircle,
  Home,
  Link2,
  MoreVertical,
  Puzzle,
  Rocket,
  Share2,
  X,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { ColabModal } from './components/ColabModal';
import { DatasetGalleryModal } from './components/DatasetGalleryModal';
import { FlowCanvas } from './components/FlowCanvas';
import { PipelinesTemplatesModal } from './components/PipelinesTemplatesModal';
import { RightDrawer } from './components/RightDrawer';
import { RustfsModal } from './components/RustfsModal';
import {
  DEFAULT_EDGES,
  DEFAULT_NODES,
  MODULE_CATALOG,
  PipelinePreset,
} from './data/defaultPipeline';
import {
  AuthUser,
  DatasetItem,
  FlowEdge,
  FlowNode,
  NodeConfig,
  NodeKind,
  PipelineSummary,
  RunMetrics,
  RustfsConfigSummary,
} from './types/scrapedia';

const INITIAL_METRICS: RunMetrics = {
  searchedCount: 0,
  downloadedCount: 0,
  preprocessedCount: 0,
  passedSamCount: 0,
  uploadedCount: 0,
  rejectedCount: 0,
  iterations: 0,
};

export default function App() {
  const [nodes, setNodes] = useState<FlowNode[]>(DEFAULT_NODES);
  const [edges, setEdges] = useState<FlowEdge[]>(DEFAULT_EDGES);
  const [pipelineId, setPipelineId] = useState<number | undefined>(undefined);
  const [pipelineName, setPipelineName] = useState('Forklift Object Detection Flow');

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  // Auth state kept strictly in React memory (Bearer token)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  // Saved DB items
  const [savedPipelines, setSavedPipelines] = useState<PipelineSummary[]>([]);
  const [rustfsConfigs, setRustfsConfigs] = useState<RustfsConfigSummary[]>([]);
  const [activeRustfsId, setActiveRustfsId] = useState<number | null>(null);

  // Execution state
  const [isRunning, setIsRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<RunMetrics>(INITIAL_METRICS);
  const [datasetItems, setDatasetItems] = useState<DatasetItem[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [showLogsDrawer, setShowLogsDrawer] = useState(false);

  // Modals
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [rustfsOpen, setRustfsOpen] = useState(false);
  const [colabOpen, setColabOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const refreshUserData = useCallback(async (token: string) => {
    try {
      const [pipRes, rfsRes, itemsRes] = await Promise.all([
        fetch('/api/pipelines', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/rustfs-configs', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/dataset-items', { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      if (pipRes.ok) {
        const d = (await pipRes.json()) as { pipelines?: PipelineSummary[] };
        setSavedPipelines(d.pipelines || []);
      }
      if (rfsRes.ok) {
        const d = (await rfsRes.json()) as { configs?: RustfsConfigSummary[] };
        setRustfsConfigs(d.configs || []);
        if (d.configs && d.configs.length > 0) {
          setActiveRustfsId((prev) => prev ?? d.configs![0].id);
        }
      }
      if (itemsRes.ok) {
        const d = (await itemsRes.json()) as { items?: DatasetItem[] };
        if (d.items && d.items.length > 0) {
          setDatasetItems(d.items);
        }
      }
    } catch {
      // Ignore transient load failures
    }
  }, []);

  useEffect(() => {
    if (authToken) {
      void refreshUserData(authToken);
    }
  }, [authToken, refreshUserData]);

  // Derive unified pipeline parameters from visual nodes
  const derivedParams = useMemo(() => {
    const searchNode = nodes.find((n) => n.kind === 'image_search');
    const preprocessNode = nodes.find((n) => n.kind === 'opencv_preprocess');
    const samNode = nodes.find((n) => n.kind === 'sam_detect');
    const gateNode = nodes.find((n) => n.kind === 'quality_gate');
    const loopNode = nodes.find((n) => n.kind === 'loop_strategy');
    const rustfsNode = nodes.find((n) => n.kind === 'rustfs_upload');
    const activeRustfs = rustfsConfigs.find((c) => c.id === activeRustfsId);

    const searchQuery = searchNode?.config.searchQuery || 'forklift';
    const targetClass = searchNode?.config.targetClass || searchQuery;
    const targetCount = loopNode?.config.targetCount || 500;
    const batchSize = searchNode?.config.batchSize || 12;

    return {
      pipelineName,
      searchQuery,
      targetClass,
      targetCount,
      batchSize,
      maxIterations: loopNode?.config.maxIterations || 8,
      strategyMode: loopNode?.config.strategyMode || 'multi_angle_industrial',
      resizeWidth: preprocessNode?.config.resizeWidth || 640,
      resizeHeight: preprocessNode?.config.resizeHeight || 640,
      cropMode: preprocessNode?.config.cropMode || 'letterbox',
      blurThreshold: preprocessNode?.config.blurThreshold || 110,
      samModel: samNode?.config.samModel || 'sam3.1_hiera_large',
      samConfidenceThreshold:
        gateNode?.config.samConfidenceThreshold ??
        samNode?.config.samConfidenceThreshold ??
        0.82,
      minAreaRatio: samNode?.config.minAreaRatio ?? 0.08,
      maxAreaRatio: samNode?.config.maxAreaRatio ?? 0.88,
      colabWorkerUrl: samNode?.config.colabWorkerUrl || '',
      rustfsEndpoint: activeRustfs?.endpoint || 'http://localhost:9000',
      rustfsBucket:
        activeRustfs?.bucket || rustfsNode?.config.rustfsBucket || 'scrapedia-datasets',
      rustfsPrefix:
        activeRustfs?.prefix || rustfsNode?.config.rustfsPrefix || 'datasets/',
    };
  }, [nodes, pipelineName, rustfsConfigs, activeRustfsId]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );
  const selectedEdge = useMemo(
    () => edges.find((e) => e.id === selectedEdgeId) || null,
    [edges, selectedEdgeId]
  );

  const handleMoveNode = useCallback((id: string, x: number, y: number) => {
    setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, x, y } : n)));
  }, []);

  const handleAddNode = useCallback(
    (kind: NodeKind, x?: number, y?: number) => {
      const def = MODULE_CATALOG.find((m) => m.kind === kind);
      if (!def) return;
      const newId = `node_${kind}_${Date.now().toString(36).slice(-4)}`;
      const offsetIdx = nodes.length % 5;
      const newNode: FlowNode = {
        id: newId,
        kind,
        title: def.title,
        subtitle: def.defaultSubtitle,
        palette: def.palette,
        x: x ?? 280 + offsetIdx * 42,
        y: y ?? 160 + offsetIdx * 34,
        config: {},
      };
      setNodes((prev) => [...prev, newNode]);
      if (selectedNodeId) {
        setEdges((prev) => [
          ...prev,
          {
            id: `edge_${selectedNodeId}_${newId}`,
            source: selectedNodeId,
            target: newId,
            sourcePort: 'right',
            targetPort: 'left',
            color: 'charcoal',
            label: 'Flow route',
          },
        ]);
      }
      setSelectedNodeId(newId);
      setSelectedEdgeId(null);
    },
    [nodes.length, selectedNodeId]
  );

  const handleUpdateNodeConfig = useCallback(
    (nodeId: string, configPatch: Partial<NodeConfig>, subtitle?: string) => {
      setNodes((prev) =>
        prev.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                subtitle: subtitle ?? n.subtitle,
                config: { ...n.config, ...configPatch },
              }
            : n
        )
      );
    },
    []
  );

  const handleDeleteNode = useCallback((nodeId: string) => {
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
    setSelectedNodeId(null);
  }, []);

  const handleUpdateEdge = useCallback((edgeId: string, patch: Partial<FlowEdge>) => {
    setEdges((prev) => prev.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)));
  }, []);

  const handleDeleteEdge = useCallback((edgeId: string) => {
    setEdges((prev) => prev.filter((e) => e.id !== edgeId));
    setSelectedEdgeId(null);
  }, []);

  const handleSavePipeline = async () => {
    if (!authToken) {
      setAuthModalOpen(true);
      notify('Sign in to save pipelines to your workspace database.');
      return;
    }
    try {
      const resp = await fetch('/api/pipelines', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          id: pipelineId,
          name: pipelineName,
          targetClass: derivedParams.targetClass,
          targetCount: derivedParams.targetCount,
          nodesJson: nodes,
          edgesJson: edges,
          strategyConfigJson: derivedParams,
          rustfsConfigId: activeRustfsId,
        }),
      });
      const data = (await resp.json()) as { pipeline?: PipelineSummary; error?: string };
      if (!resp.ok || !data.pipeline) {
        notify(data.error || 'Could not save pipeline.');
        return;
      }
      setPipelineId(data.pipeline.id);
      await refreshUserData(authToken);
      notify('Pipeline saved.');
    } catch {
      notify('Failed to save pipeline.');
    }
  };

  const handleRunPipeline = async () => {
    if (isRunning) return;
    setIsRunning(true);
    setMetrics(INITIAL_METRICS);
    setLogs([]);
    setActiveStage('search');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const endpoint = authToken ? '/api/pipeline/execute' : '/api/pipeline/preview-execute';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          pipelineId,
          pipelineName,
          nodesJson: nodes,
          edgesJson: edges,
          rustfsConfigId: activeRustfsId,
          params: derivedParams,
        }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        setIsRunning(false);
        setActiveStage(null);
        notify('Pipeline execution failed to start.');
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let evtName = 'message';
          let dataLine = '';
          for (const line of lines) {
            if (line.startsWith('event: ')) evtName = line.slice(7).trim();
            else if (line.startsWith('data: ')) dataLine = line.slice(6).trim();
          }
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine);
            if (evtName === 'stage') {
              setActiveStage(payload.stage || null);
            } else if (evtName === 'metrics') {
              setMetrics(payload as RunMetrics);
            } else if (evtName === 'log') {
              setLogs((prev) => [...prev.slice(-120), payload.line]);
            } else if (evtName === 'item') {
              setDatasetItems((prev) => [payload as DatasetItem, ...prev].slice(0, 120));
            } else if (evtName === 'done') {
              setMetrics((prev) => ({
                ...prev,
                ...(payload as Partial<RunMetrics>),
              }));
              notify(
                `Completed: ${payload.passedSamCount} verified images (${payload.rejectedCount} rejected).`
              );
            }
          } catch {
            // Skip malformed frame
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        notify('Pipeline stream interrupted.');
      }
    } finally {
      setIsRunning(false);
      setActiveStage(null);
      abortControllerRef.current = null;
    }
  };

  const handleStopPipeline = () => {
    abortControllerRef.current?.abort();
    setIsRunning(false);
    setActiveStage(null);
    notify('Pipeline run stopped.');
  };

  const handleApplyPreset = (preset: PipelinePreset) => {
    setPipelineName(preset.name);
    setNodes((prev) =>
      prev.map((n) => {
        if (n.kind === 'image_search') {
          return {
            ...n,
            subtitle: `Query ${preset.targetClass}`,
            config: {
              ...n.config,
              searchQuery: preset.searchQuery,
              targetClass: preset.targetClass,
            },
          };
        }
        if (n.kind === 'loop_strategy') {
          return {
            ...n,
            subtitle: `Target ${preset.targetCount} imgs`,
            config: {
              ...n.config,
              targetCount: preset.targetCount,
              strategyMode: preset.strategyMode,
            },
          };
        }
        return n;
      })
    );
    notify(`Loaded preset: ${preset.name}`);
  };

  const handleAutoOptimize = () => {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.kind === 'opencv_preprocess') {
          return {
            ...n,
            subtitle: '640px · Blur 120',
            config: {
              ...n.config,
              resizeWidth: 640,
              resizeHeight: 640,
              cropMode: 'letterbox',
              blurThreshold: 120,
            },
          };
        }
        if (n.kind === 'sam_detect' || n.kind === 'quality_gate') {
          return {
            ...n,
            subtitle: n.kind === 'quality_gate' ? 'Min score 0.85' : 'CUDA mask verify',
            config: {
              ...n.config,
              samConfidenceThreshold: 0.85,
              minAreaRatio: 0.08,
              maxAreaRatio: 0.85,
            },
          };
        }
        return n;
      })
    );
    notify('Optimized OpenCV blur & SAM 3.1 thresholds.');
  };

  const progressText = isRunning
    ? `Running · ${metrics.passedSamCount}/${derivedParams.batchSize}`
    : null;

  return (
    <div className="h-screen w-screen bg-[#C8DAD0] p-2.5 sm:p-4 flex items-center justify-center overflow-hidden">
      <div className="w-full h-full rounded-[24px] overflow-hidden flex bg-white shadow-[0_24px_70px_rgba(16,24,20,0.12)] relative">
        {/* Far-Left Dark Navigation Rail (matches reference image 1:1) */}
        <nav
          aria-label="Scrapedia navigation"
          className="w-[68px] shrink-0 bg-[#111214] flex flex-col items-center justify-between py-5 select-none"
        >
          {/* Top Stack: Brand Mark + Primary Icons */}
          <div className="flex flex-col items-center gap-6 w-full">
            {/* Scrapedia 3-Slanted-Bar Emblem (matches reference top-left mark) */}
            <button
              type="button"
              title="Scrapedia Studio"
              onClick={() => {
                setGalleryOpen(false);
                setRustfsOpen(false);
                setColabOpen(false);
              }}
              className="w-10 h-10 flex items-center justify-center cursor-pointer"
            >
              <svg width="26" height="22" viewBox="0 0 26 22" fill="none">
                <path
                  d="M2.5 19L7.5 3H11.5L6.5 19H2.5Z"
                  fill="#FFFFFF"
                />
                <path
                  d="M10.5 19L15.5 3H19.5L14.5 19H10.5Z"
                  fill="#FFFFFF"
                />
                <rect x="20" y="3" width="4" height="16" rx="0.5" fill="#FFFFFF" />
              </svg>
            </button>

            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                title="Flow Canvas"
                onClick={() => {
                  setGalleryOpen(false);
                  setRustfsOpen(false);
                  setColabOpen(false);
                }}
                className="w-11 h-11 rounded-full bg-[#2B2D31] text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <Home className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="Pipelines & Strategy Presets"
                onClick={() => setTemplatesOpen(true)}
                className="w-11 h-11 rounded-full text-[#8E9299] hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer"
              >
                <Share2 className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title={`Dataset Gallery (${datasetItems.length})`}
                onClick={() => setGalleryOpen(true)}
                className="w-11 h-11 rounded-full text-[#8E9299] hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer relative"
              >
                <Puzzle className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="RustFS S3 Storage"
                onClick={() => setRustfsOpen(true)}
                className="w-11 h-11 rounded-full text-[#8E9299] hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer"
              >
                <Link2 className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="Google Colab CUDA Runner"
                onClick={() => setColabOpen(true)}
                className="w-11 h-11 rounded-full text-[#8E9299] hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer"
              >
                <Globe className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="Account & Settings"
                onClick={() => setAuthModalOpen(true)}
                className="w-11 h-11 rounded-full text-[#8E9299] hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer"
              >
                <MoreVertical className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>
            </div>
          </div>

          {/* Bottom Utility Icons + User Avatar */}
          <div className="flex flex-col items-center gap-3.5">
            <button
              type="button"
              title="Execution Logs"
              onClick={() => setShowLogsDrawer((v) => !v)}
              className="w-9 h-9 rounded-full text-[#8E9299] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <BookOpen className="w-[17px] h-[17px]" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              title="Export Colab CUDA Script"
              onClick={() => setColabOpen(true)}
              className="w-9 h-9 rounded-full text-[#8E9299] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Rocket className="w-[17px] h-[17px]" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              title="Scrapedia Pipeline Guide"
              onClick={() => setGuideOpen(true)}
              className="w-9 h-9 rounded-full text-[#8E9299] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <HelpCircle className="w-[17px] h-[17px]" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              title={user ? `Signed in as ${user.username}` : 'Sign In / Register'}
              onClick={() => setAuthModalOpen(true)}
              className="w-9 h-9 rounded-full overflow-hidden ring-1 ring-white/20 hover:ring-white/50 transition-all cursor-pointer mt-1"
            >
              <img
                src="/src/assets/images/avatar_scrapedia_user_1796728347065.jpg"
                alt={user ? user.username : 'Account'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>
          </div>
        </nav>

        {/* Center Dot-Grid Flow Canvas */}
        <FlowCanvas
          nodes={nodes}
          edges={edges}
          selectedNodeId={selectedNodeId}
          selectedEdgeId={selectedEdgeId}
          isRunning={isRunning}
          activeStage={activeStage}
          progressText={progressText}
          onSelectNode={setSelectedNodeId}
          onSelectEdge={setSelectedEdgeId}
          onMoveNode={handleMoveNode}
          onAddNode={handleAddNode}
          onRunPipeline={handleRunPipeline}
          onStopPipeline={handleStopPipeline}
          onSavePipeline={handleSavePipeline}
          onOpenTemplates={() => setTemplatesOpen(true)}
          onOpenColabExport={() => setColabOpen(true)}
          onOpenStrategySettings={() => {
            const loopNode = nodes.find((n) => n.kind === 'loop_strategy');
            if (loopNode) {
              setSelectedNodeId(loopNode.id);
              setSelectedEdgeId(null);
            }
          }}
          onResetLayout={() => {
            setNodes(DEFAULT_NODES);
            setEdges(DEFAULT_EDGES);
            notify('Canvas layout reset.');
          }}
          onAutoOptimize={handleAutoOptimize}
          onToggleLogs={() => setShowLogsDrawer((v) => !v)}
        />

        {/* Right Module Catalog / Inspector Drawer */}
        <RightDrawer
          selectedNode={selectedNode}
          selectedEdge={selectedEdge}
          onClearSelection={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
          onAddNode={(kind) => handleAddNode(kind)}
          onUpdateNodeConfig={handleUpdateNodeConfig}
          onDeleteNode={handleDeleteNode}
          onUpdateEdge={handleUpdateEdge}
          onDeleteEdge={handleDeleteEdge}
          targetClass={derivedParams.targetClass}
        />

        {/* Slide-up Execution Logs & Live Metrics Popover */}
        {showLogsDrawer && (
          <div className="absolute bottom-20 left-24 z-30 w-[440px] max-w-[calc(100vw-120px)] bg-[#141517] text-zinc-100 rounded-2xl shadow-2xl border border-white/10 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between">
              <div className="text-[12px] font-medium tabular-nums">
                Run Inspector · Passed {metrics.passedSamCount} · Rejected {metrics.rejectedCount}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setGalleryOpen(true)}
                  className="text-[11px] text-zinc-300 hover:text-white underline cursor-pointer"
                >
                  Open Gallery
                </button>
                <button
                  type="button"
                  onClick={() => setShowLogsDrawer(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="p-3 max-h-48 overflow-y-auto font-mono text-[11px] leading-relaxed space-y-1 scrapedia-scroll">
              {logs.length === 0 ? (
                <div className="text-zinc-500">
                  Press "Run once" to start scraping, OpenCV preprocessing, and SAM 3.1 gating.
                </div>
              ) : (
                logs.map((line, i) => (
                  <div key={i} className="text-zinc-300">
                    {line}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Quiet Floating Feedback Toast */}
        {toast && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-40 bg-[#141517] text-white text-[12.5px] font-medium px-4 py-2 rounded-full shadow-lg">
            {toast}
          </div>
        )}
      </div>

      {/* Modals */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        user={user}
        onAuthenticated={(token, authUser) => {
          setAuthToken(token);
          setUser(authUser);
          notify(`Signed in as ${authUser.username}`);
        }}
        onLogout={() => {
          setAuthToken(null);
          setUser(null);
          setSavedPipelines([]);
          setRustfsConfigs([]);
          setActiveRustfsId(null);
          notify('Signed out.');
        }}
      />

      <DatasetGalleryModal
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        items={datasetItems}
        metrics={metrics}
        targetCount={derivedParams.targetCount}
      />

      <RustfsModal
        open={rustfsOpen}
        onClose={() => setRustfsOpen(false)}
        user={user}
        authToken={authToken}
        configs={rustfsConfigs}
        activeConfigId={activeRustfsId}
        onSelectConfig={setActiveRustfsId}
        onRefreshConfigs={async () => {
          if (authToken) await refreshUserData(authToken);
        }}
        onOpenAuth={() => {
          setRustfsOpen(false);
          setAuthModalOpen(true);
        }}
      />

      <ColabModal
        open={colabOpen}
        onClose={() => setColabOpen(false)}
        exportParams={derivedParams}
      />

      <PipelinesTemplatesModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        savedPipelines={savedPipelines}
        onApplyPreset={handleApplyPreset}
        onLoadSaved={(p) => {
          setPipelineId(p.id);
          setPipelineName(p.name);
          if (Array.isArray(p.nodesJson) && p.nodesJson.length > 0) {
            setNodes(p.nodesJson);
          }
          if (Array.isArray(p.edgesJson)) {
            setEdges(p.edgesJson);
          }
          setActiveRustfsId(p.rustfsConfigId);
          notify(`Loaded "${p.name}"`);
        }}
      />

      {guideOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] w-full max-w-lg p-6 shadow-2xl border border-black/[0.08] space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-zinc-900">
                Scrapedia Pipeline Architecture
              </h2>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="p-2 rounded-full hover:bg-zinc-100 text-zinc-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-[13px] text-zinc-600 space-y-2.5 leading-relaxed">
              <p>
                <strong className="text-zinc-900">1. Image Search & Extract:</strong> Queries hundreds of public images using multi-angle query expansion and verifies MIME streams & SHA-256 deduplication.
              </p>
              <p>
                <strong className="text-zinc-900">2. OpenCV Preprocess:</strong> Resizes and letterbox-pads frames (e.g. 640×640) while filtering blurry frames via Laplacian variance.
              </p>
              <p>
                <strong className="text-zinc-900">3. SAM 3.1 CUDA & Quality Gate:</strong> Verifies target object presence, mask area bounds, and confidence score. Export the Colab CUDA notebook to run heavy GPU batches on Google Colab T4/A100.
              </p>
              <p>
                <strong className="text-zinc-900">4. Loop & RustFS Upload:</strong> Iterates search strategies until your target dataset count is reached, streaming images and YOLO/COCO labels directly to RustFS S3 storage.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
