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
import { AuthGatePage, AuthModal } from './components/AuthModal';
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

  // Auth session state (verified against /api/auth/me on load)
  const [authToken, setAuthToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem('scrapedia_auth_token');
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem('scrapedia_auth_token'));
    } catch {
      return false;
    }
  });

  // Saved DB items
  const [savedPipelines, setSavedPipelines] = useState<PipelineSummary[]>([]);
  const [rustfsConfigs, setRustfsConfigs] = useState<RustfsConfigSummary[]>([]);
  const [activeRustfsId, setActiveRustfsId] = useState<number | null>(null);
  const [envRustfsStatus, setEnvRustfsStatus] = useState<{
    configured: boolean;
    endpoint: string | null;
    bucket: string | null;
  } | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(false);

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
    let cancelled = false;
    if (!authToken) {
      setUser(null);
      setAuthChecking(false);
      return;
    }
    setAuthChecking(true);
    fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { user?: AuthUser } | null) => {
        if (cancelled) return;
        if (data?.user) {
          setUser(data.user);
          void refreshUserData(authToken);
        } else {
          try {
            localStorage.removeItem('scrapedia_auth_token');
          } catch {
            // ignore
          }
          setAuthToken(null);
          setUser(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAuthToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authToken, refreshUserData]);

  useEffect(() => {
    fetch('/api/rustfs-configs/env-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean; endpoint?: string | null; bucket?: string | null } | null) => {
        if (d) {
          setEnvRustfsStatus({
            configured: Boolean(d.configured),
            endpoint: d.endpoint || null,
            bucket: d.bucket || null,
          });
          if (d.bucket) {
            setNodes((prev) =>
              prev.map((n) =>
                n.kind === 'rustfs_upload' &&
                (!n.config.rustfsBucket || n.config.rustfsBucket === 'scrapedia-datasets')
                  ? { ...n, config: { ...n.config, rustfsBucket: d.bucket! } }
                  : n
              )
            );
          }
        }
      })
      .catch(() => {});

    fetch('/api/detector/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { geminiConfigured?: boolean } | null) => {
        if (d) {
          setGeminiConfigured(Boolean(d.geminiConfigured));
        }
      })
      .catch(() => {});
  }, []);

  const activeRustfs = useMemo(
    () =>
      rustfsConfigs.find((c) => c.id === activeRustfsId) ||
      (user && rustfsConfigs.length > 0 ? rustfsConfigs[0] : undefined),
    [rustfsConfigs, activeRustfsId, user]
  );

  const rustfsConnectionStatus = useMemo(() => {
    if (activeRustfs) {
      return {
        connected: true,
        label: `${activeRustfs.endpoint} · Key ${activeRustfs.accessKeyMasked}`,
      };
    }
    if (envRustfsStatus?.configured && envRustfsStatus.endpoint) {
      return {
        connected: true,
        label: `${envRustfsStatus.endpoint} (.env configured)`,
      };
    }
    return {
      connected: false,
      label: 'No endpoint/keys configured (preview staging only)',
    };
  }, [activeRustfs, envRustfsStatus]);

  // Derive unified pipeline parameters from visual nodes
  const derivedParams = useMemo(() => {
    const searchNode = nodes.find((n) => n.kind === 'image_search');
    const preprocessNode = nodes.find((n) => n.kind === 'opencv_preprocess');
    const samNode = nodes.find((n) => n.kind === 'sam_detect');
    const gateNode = nodes.find((n) => n.kind === 'quality_gate');
    const loopNode = nodes.find((n) => n.kind === 'loop_strategy');
    const packNode = nodes.find((n) => n.kind === 'yolo_pack');
    const rustfsNode = nodes.find((n) => n.kind === 'rustfs_upload');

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
      detectorMode: samNode?.config.detectorMode || 'colab_sam3_cuda',
      samModel: samNode?.config.samModel || 'sam3.1_hiera_large',
      samConfidenceThreshold:
        gateNode?.config.samConfidenceThreshold ??
        samNode?.config.samConfidenceThreshold ??
        0.82,
      minAreaRatio: samNode?.config.minAreaRatio ?? 0.08,
      maxAreaRatio: samNode?.config.maxAreaRatio ?? 0.88,
      colabWorkerUrl: samNode?.config.colabWorkerUrl || '',
      annotationFormat: packNode?.config.annotationFormat || 'yolo_txt',
      rustfsEndpoint: activeRustfs?.endpoint || envRustfsStatus?.endpoint || 'http://localhost:9000',
      rustfsBucket:
        rustfsNode?.config.rustfsBucket?.trim() ||
        activeRustfs?.bucket ||
        envRustfsStatus?.bucket ||
        'scrapedia-datasets',
      rustfsPrefix:
        rustfsNode?.config.rustfsPrefix?.trim() ||
        activeRustfs?.prefix ||
        'datasets/',
    };
  }, [nodes, pipelineName, activeRustfs, envRustfsStatus]);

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
    (kind: NodeKind, x?: number, y?: number, connectFromId?: string) => {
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
      const sourceId = connectFromId ?? selectedNodeId;
      if (sourceId) {
        setEdges((prev) => [
          ...prev,
          {
            id: `edge_${sourceId}_${newId}_${Date.now().toString(36).slice(-3)}`,
            source: sourceId,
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

  const handleConnectNodes = useCallback((sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    setEdges((prev) => {
      if (prev.some((e) => e.source === sourceId && e.target === targetId)) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `edge_${sourceId}_${targetId}_${Date.now().toString(36).slice(-3)}`,
          source: sourceId,
          target: targetId,
          sourcePort: 'right',
          targetPort: 'left',
          color: 'charcoal',
          label: 'Flow route',
        },
      ];
    });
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
    if (!authToken) {
      setAuthModalOpen(true);
      notify('Sign in required to run pipeline.');
      return;
    }

    setIsRunning(true);
    setMetrics(INITIAL_METRICS);
    setLogs([]);
    setActiveStage('search');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const resp = await fetch('/api/pipeline/execute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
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
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        const msg = errData.error || 'Pipeline execution failed to start.';
        setLogs([`[ERROR] ${msg}`]);
        setShowLogsDrawer(true);
        notify(msg);
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let hasError = false;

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
            } else if (evtName === 'error') {
              hasError = true;
              const errMsg = String(payload.message || 'Pipeline aborted due to configuration error.');
              setShowLogsDrawer(true);
              notify(errMsg);
            } else if (evtName === 'done' && !hasError) {
              setMetrics((prev) => ({
                ...prev,
                ...(payload as Partial<RunMetrics>),
              }));
              const uploaded = Number(payload.uploadedCount || 0);
              notify(
                uploaded > 0
                  ? `Completed: ${payload.passedSamCount} verified, ${uploaded} uploaded to RustFS.`
                  : `Completed: ${payload.passedSamCount} verified (0 uploaded — ${payload.rejectedCount} rejected).`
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

  const handleAuthenticated = (token: string, authUser: AuthUser) => {
    try {
      localStorage.setItem('scrapedia_auth_token', token);
    } catch {
      // ignore
    }
    setAuthToken(token);
    setUser(authUser);
    setAuthChecking(false);
    notify(`Signed in as ${authUser.name || authUser.username}`);
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem('scrapedia_auth_token');
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setSavedPipelines([]);
    setRustfsConfigs([]);
    setActiveRustfsId(null);
    setDatasetItems([]);
    setLogs([]);
    notify('Signed out.');
  };

  if (authChecking) {
    return (
      <div className="h-screen w-screen bg-[#C8DAD0] flex items-center justify-center">
        <div className="bg-white rounded-[24px] px-6 py-4 shadow-lg text-[13.5px] font-medium text-zinc-700">
          Loading Scrapedia session...
        </div>
      </div>
    );
  }

  if (!authToken || !user) {
    return <AuthGatePage onAuthenticated={handleAuthenticated} />;
  }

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
          nodes={nodes}
          selectedNode={selectedNode}
          selectedEdge={selectedEdge}
          onClearSelection={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
          onAddNode={(kind) => handleAddNode(kind)}
          onUpdateNodeConfig={handleUpdateNodeConfig}
          onDeleteNode={handleDeleteNode}
          onConnectNodes={handleConnectNodes}
          onUpdateEdge={handleUpdateEdge}
          onDeleteEdge={handleDeleteEdge}
          targetClass={derivedParams.targetClass}
          authToken={authToken}
          geminiConfigured={geminiConfigured}
          rustfsConnectionStatus={rustfsConnectionStatus}
          onOpenRustfsModal={() => setRustfsOpen(true)}
          onOpenColabModal={() => setColabOpen(true)}
        />

        {/* Slide-up Execution Logs & Live Metrics Popover */}
        {showLogsDrawer && (
          <div className="absolute bottom-20 left-24 z-30 w-[440px] max-w-[calc(100vw-120px)] bg-[#141517] text-zinc-100 rounded-2xl shadow-2xl border border-white/10 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between">
              <div className="text-[12px] font-medium tabular-nums">
                Run Inspector · Passed {metrics.passedSamCount} · Uploaded {metrics.uploadedCount} · Rejected {metrics.rejectedCount}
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
        onAuthenticated={handleAuthenticated}
        onLogout={handleLogout}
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
