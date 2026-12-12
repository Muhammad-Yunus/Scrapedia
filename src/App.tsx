import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Database,
  FolderGit2,
  GitBranch,
  HelpCircle,
  Images,
  Plus,
  Workflow,
  X,
} from 'lucide-react';
import { AuthGatePage, AuthModal } from './components/AuthModal';
import { DatasetGalleryModal } from './components/DatasetGalleryModal';
import { FlowCanvas } from './components/FlowCanvas';
import { ProjectsView } from './components/ProjectsView';
import { ResourceMonitoringView } from './components/ResourceMonitoringView';
import { RightDrawer } from './components/RightDrawer';
import { RustfsBrowserView } from './components/RustfsBrowserView';
import { RustfsModal } from './components/RustfsModal';
import { TerminalConsole, TerminalPanelMode } from './components/TerminalConsole';
import {
  buildProjectFlowGraph,
  buildProjectRustfsPrefix,
  DEFAULT_EDGES,
  DEFAULT_NODES,
  DEFAULT_STOCK_BLOCKED_DOMAINS,
  MODULE_CATALOG,
} from './data/defaultPipeline';
import {
  AiHelpSuggestedChange,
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
  // Primary navigation view: Projects, Flow Studio, RustFS Browser, or Monitoring
  const [activeView, setActiveView] = useState<
    'projects' | 'studio' | 'rustfs_browser' | 'monitoring'
  >('projects');

  // Active Project / Flow state
  const [nodes, setNodes] = useState<FlowNode[]>(DEFAULT_NODES);
  const [edges, setEdges] = useState<FlowEdge[]>(DEFAULT_EDGES);
  const [pipelineId, setPipelineId] = useState<number | undefined>(undefined);
  const [pipelineName, setPipelineName] = useState('Forklift Object Detection');
  const [activeVersion, setActiveVersion] = useState('v1');
  const [projectVersions, setProjectVersions] = useState<string[]>(['v1']);
  const [addingVersion, setAddingVersion] = useState(false);
  const [newVersionDraft, setNewVersionDraft] = useState('');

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

  // Execution state & docked terminal console
  const [isRunning, setIsRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<RunMetrics>(INITIAL_METRICS);
  const [logs, setLogs] = useState<string[]>([]);
  const [terminalMode, setTerminalMode] = useState<TerminalPanelMode>('closed');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const saveResetTimerRef = useRef<number | null>(null);
  const activeRunIdRef = useRef<number | null>(null);

  // Project-scoped gallery state
  const [galleryProject, setGalleryProject] = useState<{
    id: number;
    name: string;
    versions: string[];
    activeVersion: string;
    targetCount: number;
  } | null>(null);
  const [datasetItems, setDatasetItems] = useState<DatasetItem[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [latestArchiveZip, setLatestArchiveZip] = useState<{ runId: number; filename: string } | null>(
    null
  );

  // Modals
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [rustfsOpen, setRustfsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3400);
  }, []);

  const loadProjectDatasetItems = useCallback(
    async (token: string, projId?: number) => {
      if (!projId) {
        setDatasetItems([]);
        return;
      }
      setGalleryLoading(true);
      try {
        const res = await fetch(`/api/dataset-items?pipelineId=${projId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const d = (await res.json()) as { items?: DatasetItem[] };
          setDatasetItems(d.items || []);
        }
      } catch {
        // ignore transient error
      } finally {
        setGalleryLoading(false);
      }
    },
    []
  );

  const refreshUserData = useCallback(async (token: string) => {
    try {
      const [pipRes, rfsRes] = await Promise.all([
        fetch('/api/pipelines', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/rustfs-configs', { headers: { Authorization: `Bearer ${token}` } }),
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
      label: 'No endpoint/keys configured',
    };
  }, [activeRustfs, envRustfsStatus]);

  // Structured prefix derived from Project Name & Active Version (never wild/ad-hoc)
  const structuredRustfsPrefix = useMemo(
    () => buildProjectRustfsPrefix(pipelineName, activeVersion),
    [pipelineName, activeVersion]
  );

  // Derive unified pipeline parameters from visual nodes + project version
  const derivedParams = useMemo(() => {
    const searchNode = nodes.find((n) => n.kind === 'image_search');
    const extractNode = nodes.find((n) => n.kind === 'extract_fetch');
    const watermarkNode = nodes.find((n) => n.kind === 'watermark_filter');
    const preprocessNode = nodes.find((n) => n.kind === 'opencv_preprocess');
    const samNode = nodes.find((n) => n.kind === 'sam_detect');
    const gateNode = nodes.find((n) => n.kind === 'quality_gate');
    const activeLearningNode = nodes.find((n) => n.kind === 'active_learning_gate');
    const augmentNode = nodes.find((n) => n.kind === 'data_augmentation');
    const loopNode = nodes.find((n) => n.kind === 'loop_strategy');
    const packNode = nodes.find((n) => n.kind === 'yolo_pack');
    const splitNode = nodes.find((n) => n.kind === 'dataset_split');
    const rustfsNode = nodes.find((n) => n.kind === 'rustfs_upload');
    const archiveNode = nodes.find((n) => n.kind === 'archive_export');

    const searchQuery = searchNode?.config.searchQuery || 'forklift';
    const targetClass = searchNode?.config.targetClass || searchQuery;
    const targetCount = loopNode?.config.targetCount || 500;
    const batchSize = searchNode?.config.batchSize || 12;
    const extractConcurrency = extractNode?.config.batchSize || 12;

    return {
      pipelineName,
      crawlMode: searchNode?.config.crawlMode || 'searxng',
      searxngUrl: searchNode?.config.searxngUrl || '',
      searxngEngines: searchNode?.config.searxngEngines || '',
      searchQuery,
      targetClass,
      seedUrlsText: searchNode?.config.seedUrlsText || '',
      localFolderPath: searchNode?.config.localFolderPath || '',
      targetCount,
      batchSize,
      extractConcurrency,
      maxIterations: loopNode?.config.maxIterations || 8,
      strategyMode: loopNode?.config.strategyMode || 'multi_angle_industrial',
      blockedDomains: watermarkNode?.config.blockedDomains ?? DEFAULT_STOCK_BLOCKED_DOMAINS,
      blockStockKeywords: watermarkNode?.config.blockStockKeywords !== false,
      detectWatermarkOverlay: watermarkNode?.config.detectWatermarkOverlay !== false,
      resizeWidth: preprocessNode?.config.resizeWidth || 640,
      resizeHeight: preprocessNode?.config.resizeHeight || 640,
      cropMode: preprocessNode?.config.cropMode || 'letterbox',
      blurThreshold: preprocessNode?.config.blurThreshold || 110,
      detectorMode: samNode?.config.detectorMode || 'local_python_worker',
      samModel: samNode?.config.samModel || 'auto',
      hfToken: samNode?.config.hfToken || '',
      samConfidenceThreshold:
        gateNode?.config.samConfidenceThreshold ??
        samNode?.config.samConfidenceThreshold ??
        0.50,
      minAreaRatio: samNode?.config.minAreaRatio ?? 0.08,
      maxAreaRatio: samNode?.config.maxAreaRatio ?? 0.88,
      colabWorkerUrl: samNode?.config.colabWorkerUrl || '',
      reviewMinConfidence: activeLearningNode?.config.reviewMinConfidence ?? 0.40,
      secondaryVerifyGemini: activeLearningNode?.config.secondaryVerifyGemini !== false,
      queueBorderlineForReview: activeLearningNode?.config.queueBorderlineForReview !== false,
      augmentFlip: augmentNode?.config.augmentFlip !== false,
      augmentBrightness: augmentNode?.config.augmentBrightness !== false,
      augmentRotate: augmentNode?.config.augmentRotate === true,
      augmentMultiplier: augmentNode?.config.augmentMultiplier ?? 2,
      annotationFormat: packNode?.config.annotationFormat || 'yolo_txt',
      trainRatio: splitNode?.config.trainRatio ?? 80,
      valRatio: splitNode?.config.valRatio ?? 15,
      testRatio: splitNode?.config.testRatio ?? 5,
      generateDataYaml: splitNode?.config.generateDataYaml !== false,
      rustfsEndpoint: activeRustfs?.endpoint || envRustfsStatus?.endpoint || 'http://localhost:9000',
      rustfsBucket:
        rustfsNode?.config.rustfsBucket?.trim() ||
        activeRustfs?.bucket ||
        envRustfsStatus?.bucket ||
        'scrapedia-datasets',
      rustfsPrefix: structuredRustfsPrefix,
      exportZip: archiveNode?.config.exportZip !== false,
      uploadArchiveToRustfs: archiveNode?.config.uploadArchiveToRustfs !== false,
      exportWebhookUrl: archiveNode?.config.exportWebhookUrl || '',
      huggingfaceDatasetRepo: archiveNode?.config.huggingfaceDatasetRepo || '',
      roboflowProject: archiveNode?.config.roboflowProject || '',
      roboflowApiKey: archiveNode?.config.roboflowApiKey || '',
    };
  }, [nodes, pipelineName, structuredRustfsPrefix, activeRustfs, envRustfsStatus]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );
  const selectedEdge = useMemo(
    () => edges.find((e) => e.id === selectedEdgeId) || null,
    [edges, selectedEdgeId]
  );

  const openProjectInStudio = useCallback(
    (proj: PipelineSummary) => {
      setPipelineId(proj.id);
      setPipelineName(proj.name);
      const ver = proj.activeVersion || 'v1';
      setActiveVersion(ver);
      setProjectVersions(proj.versionsJson?.length ? proj.versionsJson : [ver]);
      if (Array.isArray(proj.nodesJson) && proj.nodesJson.length > 0) {
        setNodes(
          proj.nodesJson.map((n) => {
            const def = MODULE_CATALOG.find((m) => m.kind === n.kind);
            return {
              ...n,
              palette: n.palette || def?.palette || 'neutral',
              config: n.config || {},
            };
          })
        );
      } else {
        setNodes(DEFAULT_NODES);
      }
      if (Array.isArray(proj.edgesJson)) {
        setEdges(proj.edgesJson);
      } else {
        setEdges(DEFAULT_EDGES);
      }
      setActiveRustfsId(proj.rustfsConfigId);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setMetrics(INITIAL_METRICS);
      setLogs([]);
      setActiveView('studio');
      if (authToken) {
        void loadProjectDatasetItems(authToken, proj.id);
      }
    },
    [authToken, loadProjectDatasetItems]
  );

  const openProjectGallery = useCallback(
    async (proj?: PipelineSummary) => {
      const targetId = proj?.id ?? pipelineId;
      if (!targetId) {
        notify('Select or create a project first to view its dataset gallery.');
        setActiveView('projects');
        return;
      }
      const targetName = proj?.name ?? pipelineName;
      const targetVer = proj?.activeVersion ?? activeVersion;
      const targetVers = proj?.versionsJson?.length ? proj.versionsJson : projectVersions;
      const targetGoal = proj?.targetCount ?? derivedParams.targetCount;

      setGalleryProject({
        id: targetId,
        name: targetName,
        versions: targetVers,
        activeVersion: targetVer,
        targetCount: targetGoal,
      });
      setGalleryOpen(true);
      if (authToken) {
        await loadProjectDatasetItems(authToken, targetId);
      }
    },
    [
      pipelineId,
      pipelineName,
      activeVersion,
      projectVersions,
      derivedParams.targetCount,
      authToken,
      loadProjectDatasetItems,
      notify,
    ]
  );

  const handleCreateProject = async (payload: {
    name: string;
    targetClass: string;
    targetCount: number;
    activeVersion: string;
    nodesJson: ReturnType<typeof buildProjectFlowGraph>['nodes'];
    edgesJson: ReturnType<typeof buildProjectFlowGraph>['edges'];
    strategyConfigJson: Record<string, unknown>;
  }) => {
    if (!authToken) return;
    const resp = await fetch('/api/pipelines', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        ...payload,
        versionsJson: [payload.activeVersion],
        rustfsConfigId: activeRustfsId,
      }),
    });
    const data = (await resp.json()) as { pipeline?: PipelineSummary; error?: string };
    if (!resp.ok || !data.pipeline) {
      notify(data.error || 'Could not create project.');
      return;
    }
    await refreshUserData(authToken);
    openProjectInStudio(data.pipeline);
    notify(`Generated flow for "${data.pipeline.name}" (${data.pipeline.activeVersion}).`);
  };

  const handleDeleteProject = async (projId: number) => {
    if (!authToken) return;
    const resp = await fetch(`/api/pipelines/${projId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = (await resp.json()) as { deleted?: boolean; rustfsCleaned?: number; error?: string };
    if (!resp.ok || !data.deleted) {
      notify(data.error || 'Failed to delete project.');
      return;
    }
    if (pipelineId === projId) {
      setPipelineId(undefined);
      setActiveView('projects');
      setDatasetItems([]);
    }
    await refreshUserData(authToken);
    notify(
      data.rustfsCleaned
        ? `Project deleted (${data.rustfsCleaned} RustFS objects removed).`
        : 'Project deleted.'
    );
  };

  const handleSwitchOrCreateVersion = async (projId: number, versionStr: string) => {
    if (!authToken) return;
    const cleanVer = versionStr.trim().replace(/[^a-zA-Z0-9._-]+/g, '');
    if (!cleanVer) return;
    const resp = await fetch(`/api/pipelines/${projId}/versions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ version: cleanVer }),
    });
    const data = (await resp.json()) as { pipeline?: PipelineSummary; error?: string };
    if (!resp.ok || !data.pipeline) {
      notify(data.error || 'Failed to switch version.');
      return;
    }
    if (pipelineId === projId) {
      setActiveVersion(data.pipeline.activeVersion);
      setProjectVersions(data.pipeline.versionsJson);
      setNodes((prev) =>
        prev.map((n) =>
          n.kind === 'rustfs_upload'
            ? {
                ...n,
                subtitle: `${data.pipeline!.activeVersion} · Upload S3`,
                config: {
                  ...n.config,
                  rustfsPrefix: buildProjectRustfsPrefix(
                    data.pipeline!.name,
                    data.pipeline!.activeVersion
                  ),
                },
              }
            : n
        )
      );
    }
    await refreshUserData(authToken);
    notify(`Active dataset version set to ${data.pipeline.activeVersion}.`);
  };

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
        config:
          kind === 'sam_detect'
            ? {
                detectorMode: 'local_python_worker',
                samModel: 'auto',
                samConfidenceThreshold: 0.50,
                minAreaRatio: 0.08,
                maxAreaRatio: 0.88,
              }
            : kind === 'image_search'
              ? {
                  crawlMode: 'searxng',
                  searxngUrl: '',
                  searxngEngines: '',
                  batchSize: 12,
                }
              : kind === 'watermark_filter'
                ? {
                    blockedDomains: DEFAULT_STOCK_BLOCKED_DOMAINS,
                    blockStockKeywords: true,
                    detectWatermarkOverlay: true,
                  }
                : kind === 'active_learning_gate'
                  ? {
                      reviewMinConfidence: 0.40,
                      secondaryVerifyGemini: true,
                      queueBorderlineForReview: true,
                    }
                  : kind === 'data_augmentation'
                    ? {
                        augmentFlip: true,
                        augmentBrightness: true,
                        augmentRotate: false,
                        augmentMultiplier: 2,
                      }
                    : kind === 'dataset_split'
                      ? {
                          trainRatio: 80,
                          valRatio: 15,
                          testRatio: 5,
                          generateDataYaml: true,
                        }
                      : kind === 'archive_export'
                        ? {
                            exportZip: true,
                            uploadArchiveToRustfs: true,
                          }
                        : {},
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

  const handleConnectNodes = useCallback(
    (
      sourceId: string,
      targetId: string,
      sourcePort: 'top' | 'right' | 'bottom' | 'left' = 'right',
      targetPort: 'top' | 'right' | 'bottom' | 'left' = 'left'
    ) => {
      if (!sourceId || !targetId || sourceId === targetId) return;
      setEdges((prev) => {
        const existingIdx = prev.findIndex(
          (e) => e.source === sourceId && e.target === targetId
        );
        if (existingIdx !== -1) {
          const updated = [...prev];
          updated[existingIdx] = {
            ...updated[existingIdx],
            sourcePort,
            targetPort,
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: `edge_${sourceId}_${targetId}_${Date.now().toString(36).slice(-3)}`,
            source: sourceId,
            target: targetId,
            sourcePort,
            targetPort,
            color: 'charcoal',
            label: 'Flow route',
          },
        ];
      });
    },
    []
  );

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
      return;
    }
    if (saveStatus === 'saving') return;
    if (saveResetTimerRef.current) {
      window.clearTimeout(saveResetTimerRef.current);
      saveResetTimerRef.current = null;
    }
    setSaveStatus('saving');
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
          activeVersion,
          versionsJson: projectVersions,
          nodesJson: nodes,
          edgesJson: edges,
          strategyConfigJson: derivedParams,
          rustfsConfigId: activeRustfsId,
        }),
      });
      const data = (await resp.json()) as { pipeline?: PipelineSummary; error?: string };
      if (!resp.ok || !data.pipeline) {
        setSaveStatus('idle');
        notify(data.error || 'Could not save project flow.');
        return;
      }
      setPipelineId(data.pipeline.id);
      await refreshUserData(authToken);
      setSaveStatus('saved');
      saveResetTimerRef.current = window.setTimeout(() => {
        setSaveStatus('idle');
      }, 2400);
      notify(`Saved "${data.pipeline.name}" (${data.pipeline.activeVersion}).`);
    } catch {
      setSaveStatus('idle');
      notify('Failed to save project flow.');
    }
  };

  const handleRunPipeline = async () => {
    if (isRunning) return;
    if (!authToken) {
      setAuthModalOpen(true);
      return;
    }

    setIsRunning(true);
    setMetrics(INITIAL_METRICS);
    setLogs([]);
    setLatestArchiveZip(null);
    setActiveStage('search');
    setTerminalMode('normal'); // Auto-open docked terminal console on run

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
          datasetVersion: activeVersion,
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
            if (evtName === 'started') {
              if (payload.runId) {
                activeRunIdRef.current = Number(payload.runId);
              }
            } else if (evtName === 'stage') {
              setActiveStage(payload.stage || null);
            } else if (evtName === 'metrics') {
              setMetrics(payload as RunMetrics);
            } else if (evtName === 'log') {
              setLogs((prev) => [...prev.slice(-600), payload.line]);
            } else if (evtName === 'item') {
              const item = payload as DatasetItem;
              if (item.pipelineId && !pipelineId) {
                setPipelineId(item.pipelineId);
              }
              setDatasetItems((prev) => [item, ...prev].slice(0, 200));
            } else if (evtName === 'archive') {
              if (payload.runId) {
                setLatestArchiveZip({
                  runId: Number(payload.runId),
                  filename: String(payload.filename || `scrapedia_run_${payload.runId}.zip`),
                });
              }
            } else if (evtName === 'error') {
              hasError = true;
              const errMsg = String(payload.message || 'Pipeline aborted due to error.');
              notify(errMsg);
            } else if (evtName === 'stopped') {
              setMetrics((prev) => ({
                ...prev,
                ...(payload as Partial<RunMetrics>),
              }));
              void refreshUserData(authToken);
            } else if (evtName === 'done' && !hasError) {
              setMetrics((prev) => ({
                ...prev,
                ...(payload as Partial<RunMetrics>),
              }));
              void refreshUserData(authToken);
              const uploaded = Number(payload.uploadedCount || 0);
              notify(
                uploaded > 0
                  ? `Completed (${activeVersion}): ${payload.passedSamCount} approved, ${uploaded} uploaded to RustFS.`
                  : `Completed (${activeVersion}): ${payload.passedSamCount} approved, ${payload.rejectedCount} rejected.`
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
      activeRunIdRef.current = null;
    }
  };

  const handleStopPipeline = () => {
    const runIdToStop = activeRunIdRef.current;
    if (authToken) {
      void fetch('/api/pipeline/stop', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ runId: runIdToStop }),
        keepalive: true,
      }).catch(() => {});
    }
    abortControllerRef.current?.abort();
    activeRunIdRef.current = null;
    setIsRunning(false);
    setActiveStage(null);
    setLogs((prev) => [...prev, '[TERMINATED] Pipeline execution stopped by user.']);
    notify('Pipeline terminated.');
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
            subtitle: n.kind === 'quality_gate' ? 'Min score 0.85' : n.subtitle,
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

  const handleApplyAiSuggestions = useCallback(
    (changes: AiHelpSuggestedChange[]) => {
      if (!changes || changes.length === 0) return;

      const preferredUpstream: Partial<Record<NodeKind, NodeKind[]>> = {
        watermark_filter: ['extract_fetch', 'image_search'],
        opencv_preprocess: ['watermark_filter', 'extract_fetch'],
        sam_detect: ['opencv_preprocess', 'watermark_filter', 'extract_fetch'],
        quality_gate: ['sam_detect', 'opencv_preprocess'],
        active_learning_gate: ['quality_gate', 'sam_detect'],
        data_augmentation: ['quality_gate', 'sam_detect', 'loop_strategy'],
        loop_strategy: ['quality_gate', 'sam_detect', 'extract_fetch'],
        yolo_pack: ['data_augmentation', 'quality_gate', 'sam_detect'],
        dataset_split: ['yolo_pack', 'data_augmentation', 'quality_gate'],
        rustfs_upload: ['dataset_split', 'yolo_pack', 'quality_gate'],
        archive_export: ['rustfs_upload', 'dataset_split', 'yolo_pack'],
      };

      const nextNodes = [...nodes];
      const nextEdges = [...edges];
      let appliedCount = 0;

      for (const chg of changes) {
        const safePatch = { ...(chg.configPatch || {}) };
        delete safePatch.hfToken;
        delete safePatch.roboflowApiKey;

        const targetIdx =
          (chg.nodeId ? nextNodes.findIndex((n) => n.id === chg.nodeId) : -1) !== -1
            ? nextNodes.findIndex((n) => n.id === chg.nodeId)
            : nextNodes.findIndex((n) => n.kind === chg.nodeKind);

        if (targetIdx !== -1) {
          const existing = nextNodes[targetIdx];
          nextNodes[targetIdx] = {
            ...existing,
            subtitle: chg.subtitle?.trim() || existing.subtitle,
            config: {
              ...existing.config,
              ...safePatch,
            },
          };
          appliedCount++;
        } else if (chg.action === 'add') {
          const def = MODULE_CATALOG.find((m) => m.kind === chg.nodeKind);
          if (!def) continue;

          const upstreamChoices = preferredUpstream[chg.nodeKind] || [];
          const upstreamNode =
            upstreamChoices
              .map((k) => nextNodes.find((n) => n.kind === k))
              .find((n): n is FlowNode => Boolean(n)) ||
            nextNodes[nextNodes.length - 1];

          const newId = `node_${chg.nodeKind}_ai_${Date.now().toString(36).slice(-4)}_${appliedCount}`;
          const baseX = upstreamNode ? upstreamNode.x + 215 : 280 + (nextNodes.length % 4) * 50;
          const baseY = upstreamNode ? upstreamNode.y + 72 : 160 + (nextNodes.length % 4) * 40;

          const defaultCfg: Partial<NodeConfig> =
            chg.nodeKind === 'watermark_filter'
              ? {
                  blockedDomains: DEFAULT_STOCK_BLOCKED_DOMAINS,
                  blockStockKeywords: true,
                  detectWatermarkOverlay: true,
                }
              : chg.nodeKind === 'active_learning_gate'
                ? {
                    reviewMinConfidence: 0.4,
                    secondaryVerifyGemini: true,
                    queueBorderlineForReview: true,
                  }
                : chg.nodeKind === 'data_augmentation'
                  ? {
                      augmentFlip: true,
                      augmentBrightness: true,
                      augmentRotate: false,
                      augmentMultiplier: 2,
                    }
                  : chg.nodeKind === 'dataset_split'
                    ? {
                        trainRatio: 80,
                        valRatio: 15,
                        testRatio: 5,
                        generateDataYaml: true,
                      }
                    : chg.nodeKind === 'archive_export'
                      ? {
                          exportZip: true,
                          uploadArchiveToRustfs: true,
                        }
                      : {};

          const newNode: FlowNode = {
            id: newId,
            kind: chg.nodeKind,
            title: def.title,
            subtitle: chg.subtitle?.trim() || def.defaultSubtitle,
            palette: def.palette,
            x: baseX,
            y: baseY,
            config: {
              ...defaultCfg,
              ...safePatch,
            },
          };

          nextNodes.push(newNode);
          if (upstreamNode) {
            nextEdges.push({
              id: `edge_${upstreamNode.id}_${newId}_${Date.now().toString(36).slice(-3)}`,
              source: upstreamNode.id,
              target: newId,
              sourcePort: 'right',
              targetPort: 'left',
              color: 'charcoal',
              label: 'AI route',
            });
          }
          appliedCount++;
        }
      }

      if (appliedCount > 0) {
        setNodes(nextNodes);
        setEdges(nextEdges);
        notify(`Applied ${appliedCount} AI suggestion(s) to canvas.`);
      } else {
        notify('No matching canvas changes were applied.');
      }
    },
    [nodes, edges, notify]
  );

  const handleDeleteSingleDatasetItem = async (item: DatasetItem) => {
    if (!authToken || !galleryProject) return;
    const itemId = Number(item.id);
    if (!Number.isFinite(itemId)) return;
    const resp = await fetch(`/api/dataset-items/${itemId}?pipelineId=${galleryProject.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = (await resp.json()) as { deletedCount?: number; rustfsCleaned?: number; error?: string };
    if (!resp.ok) {
      notify(data.error || 'Could not remove dataset sample.');
      return;
    }
    setDatasetItems((prev) => prev.filter((x) => x.id !== item.id));
    await refreshUserData(authToken);
    notify(
      data.rustfsCleaned
        ? `Removed ${item.filename} (database & RustFS cleaned).`
        : `Removed ${item.filename}.`
    );
  };

  const handleReviewDatasetItem = async (
    item: DatasetItem,
    nextStatus: 'passed' | 'rejected'
  ) => {
    if (!authToken) return;
    const itemId = Number(item.id);
    if (!Number.isFinite(itemId)) return;
    const resp = await fetch(`/api/dataset-items/${itemId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ qualityStatus: nextStatus }),
    });
    const data = (await resp.json()) as { item?: DatasetItem; error?: string };
    if (!resp.ok || !data.item) {
      notify(data.error || 'Failed to update curation review status.');
      return;
    }
    setDatasetItems((prev) =>
      prev.map((x) => (String(x.id) === String(item.id) ? data.item! : x))
    );
    await refreshUserData(authToken);
    notify(
      nextStatus === 'passed'
        ? `Approved ${item.filename} into dataset.`
        : `Rejected ${item.filename}.`
    );
  };

  const handleDownloadArchiveZip = async (runId: number, filename: string) => {
    if (!authToken) return;
    const resp = await fetch(`/api/runs/${runId}/export.zip`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!resp.ok) {
      const err = (await resp.json().catch(() => ({}))) as { error?: string };
      notify(err.error || 'Archive ZIP is not available for download.');
      return;
    }
    const blob = await resp.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename || `scrapedia_run_${runId}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  };

  const handleBulkDeleteDatasetItems = async (options: {
    mode: 'status' | 'version' | 'all';
    qualityStatus?: 'passed' | 'rejected' | 'review';
    datasetVersion?: string;
  }) => {
    if (!authToken || !galleryProject) return;
    const resp = await fetch('/api/dataset-items/bulk-delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        pipelineId: galleryProject.id,
        ...options,
      }),
    });
    const data = (await resp.json()) as {
      deletedCount?: number;
      rustfsCleaned?: number;
      error?: string;
    };
    if (!resp.ok) {
      notify(data.error || 'Bulk delete failed.');
      return;
    }
    await Promise.all([
      loadProjectDatasetItems(authToken, galleryProject.id),
      refreshUserData(authToken),
    ]);
    notify(
      `Removed ${data.deletedCount || 0} dataset sample(s)${
        data.rustfsCleaned ? ` & ${data.rustfsCleaned} RustFS objects` : ''
      }.`
    );
  };

  const progressText = isRunning
    ? `Running · ${metrics.passedSamCount}/${Math.min(derivedParams.targetCount, derivedParams.batchSize)}`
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
    setActiveView('projects');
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
    setPipelineId(undefined);
    setActiveView('projects');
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
        {/* Far-Left Dark Navigation Rail — Unique, Representative, Non-Redundant Icons */}
        <nav
          aria-label="Scrapedia navigation"
          className="w-[68px] shrink-0 bg-[#111214] flex flex-col items-center justify-between py-5 select-none"
        >
          {/* Top Stack */}
          <div className="flex flex-col items-center gap-6 w-full">
            <button
              type="button"
              title="Scrapedia Projects"
              onClick={() => setActiveView('projects')}
              className="w-10 h-10 flex items-center justify-center cursor-pointer"
            >
              <svg width="26" height="22" viewBox="0 0 26 22" fill="none">
                <path d="M2.5 19L7.5 3H11.5L6.5 19H2.5Z" fill="#FFFFFF" />
                <path d="M10.5 19L15.5 3H19.5L14.5 19H10.5Z" fill="#FFFFFF" />
                <rect x="20" y="3" width="4" height="16" rx="0.5" fill="#FFFFFF" />
              </svg>
            </button>

            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                title="Dataset Projects List"
                onClick={() => setActiveView('projects')}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  activeView === 'projects'
                    ? 'bg-[#2B2D31] text-white'
                    : 'text-[#8E9299] hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                <FolderGit2 className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="Visual Flow Studio"
                onClick={() => {
                  if (!pipelineId && savedPipelines.length > 0) {
                    openProjectInStudio(savedPipelines[0]);
                  } else {
                    setActiveView('studio');
                  }
                }}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  activeView === 'studio'
                    ? 'bg-[#2B2D31] text-white'
                    : 'text-[#8E9299] hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                <Workflow className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="Project Dataset Gallery"
                onClick={() => void openProjectGallery()}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  galleryOpen
                    ? 'bg-[#2B2D31] text-white'
                    : 'text-[#8E9299] hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                <Images className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="RustFS Dataset Browser"
                onClick={() => setActiveView('rustfs_browser')}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  activeView === 'rustfs_browser'
                    ? 'bg-[#2B2D31] text-white'
                    : 'text-[#8E9299] hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                <Database className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>

              <button
                type="button"
                title="Resource Monitoring & Logging"
                onClick={() => setActiveView('monitoring')}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  activeView === 'monitoring'
                    ? 'bg-[#2B2D31] text-white'
                    : 'text-[#8E9299] hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                <Activity className="w-[18px] h-[18px]" strokeWidth={1.8} />
              </button>
            </div>
          </div>

          {/* Bottom Utility Icons + Account Avatar */}
          <div className="flex flex-col items-center gap-3.5">
            <button
              type="button"
              title="Scrapedia Architecture Guide"
              onClick={() => setGuideOpen(true)}
              className="w-9 h-9 rounded-full text-[#8E9299] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <HelpCircle className="w-[17px] h-[17px]" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              title={`Account (${user.username})`}
              onClick={() => setAuthModalOpen(true)}
              className="w-9 h-9 rounded-full overflow-hidden ring-1 ring-white/20 hover:ring-white/50 transition-all cursor-pointer mt-1"
            >
              <img
                src="/src/assets/images/avatar_scrapedia_user_1796728347065.jpg"
                alt={user.username}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>
          </div>
        </nav>

        {/* Main Workspace: Project List, RustFS Browser, Resource Monitoring, OR Flow Studio */}
        {activeView === 'projects' ? (
          <ProjectsView
            projects={savedPipelines}
            activeProjectId={pipelineId}
            authToken={authToken}
            geminiConfigured={geminiConfigured}
            defaultRustfsBucket={envRustfsStatus?.bucket || activeRustfs?.bucket || 'scrapedia-datasets'}
            onOpenProjectStudio={openProjectInStudio}
            onOpenProjectGallery={(proj) => void openProjectGallery(proj)}
            onCreateProject={handleCreateProject}
            onDeleteProject={handleDeleteProject}
            onCreateProjectVersion={handleSwitchOrCreateVersion}
          />
        ) : activeView === 'rustfs_browser' ? (
          <RustfsBrowserView
            authToken={authToken}
            rustfsConfigs={rustfsConfigs}
            activeRustfsId={activeRustfsId}
            onSelectRustfsConfig={(id) => setActiveRustfsId(id)}
            onOpenRustfsConfig={() => setRustfsOpen(true)}
            onOpenProjectStudio={(id) => {
              const proj = savedPipelines.find((p) => p.id === id);
              if (proj) openProjectInStudio(proj);
            }}
          />
        ) : activeView === 'monitoring' ? (
          <ResourceMonitoringView
            authToken={authToken}
            onOpenProjectById={(id) => {
              const proj = savedPipelines.find((p) => p.id === id);
              if (proj) openProjectInStudio(proj);
            }}
          />
        ) : (
          <>
            {/* Center Column: Studio Header + Flow Canvas + Docked Terminal Console */}
            <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
              {/* Compact Project Studio Context Bar */}
              <div className="h-[48px] px-4 bg-white border-b border-black/[0.06] flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveView('projects')}
                    className="px-2.5 py-1.5 rounded-lg hover:bg-zinc-100 text-[12px] font-medium text-zinc-600 hover:text-zinc-950 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Projects
                  </button>
                  <span className="text-zinc-300">/</span>
                  <input
                    type="text"
                    value={pipelineName}
                    onChange={(e) => setPipelineName(e.target.value)}
                    aria-label="Project name"
                    className="text-[13.5px] font-semibold text-zinc-900 bg-transparent border-b border-transparent hover:border-zinc-200 focus:border-zinc-900 focus:outline-none px-1 py-0.5 truncate max-w-[260px]"
                  />
                </div>

                {/* Project Dataset Version Switcher & Gallery Trigger */}
                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="flex items-center gap-1.5 bg-[#F4F5F5] rounded-xl px-2.5 py-1">
                    <GitBranch className="w-3.5 h-3.5 text-zinc-500" />
                    <select
                      aria-label="Active dataset version"
                      value={activeVersion}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (pipelineId) {
                          void handleSwitchOrCreateVersion(pipelineId, v);
                        } else {
                          setActiveVersion(v);
                        }
                      }}
                      className="bg-transparent text-[12px] font-mono font-medium text-zinc-800 focus:outline-none cursor-pointer"
                    >
                      {projectVersions.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                    {addingVersion ? (
                      <div className="flex items-center gap-1 ml-1">
                        <input
                          type="text"
                          value={newVersionDraft}
                          onChange={(e) => setNewVersionDraft(e.target.value)}
                          placeholder="v2"
                          className="w-14 bg-white rounded-md px-1.5 py-0.5 text-[11.5px] font-mono border border-black/10"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const clean = newVersionDraft.trim();
                            if (!clean) return;
                            if (pipelineId) {
                              await handleSwitchOrCreateVersion(pipelineId, clean);
                            } else {
                              setProjectVersions((prev) => Array.from(new Set([...prev, clean])));
                              setActiveVersion(clean);
                            }
                            setAddingVersion(false);
                            setNewVersionDraft('');
                          }}
                          className="px-2 py-0.5 rounded-md bg-[#111214] text-white text-[11px] font-medium cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        title="Create new dataset version"
                        onClick={() => {
                          const nextNum =
                            projectVersions.reduce((max, v) => {
                              const m = /^v(\d+)$/i.exec(v);
                              return m ? Math.max(max, Number(m[1])) : max;
                            }, 1) + 1;
                          setNewVersionDraft(`v${nextNum}`);
                          setAddingVersion(true);
                        }}
                        className="p-0.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-white cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void openProjectGallery()}
                    className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Images className="w-3.5 h-3.5" />
                    <span>Gallery</span>
                  </button>
                </div>
              </div>

              {/* Flow Canvas */}
              <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
                <FlowCanvas
                  nodes={nodes}
                  edges={edges}
                  selectedNodeId={selectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  isRunning={isRunning}
                  activeStage={activeStage}
                  progressText={progressText}
                  consoleOpen={terminalMode !== 'closed'}
                  onSelectNode={setSelectedNodeId}
                  onSelectEdge={setSelectedEdgeId}
                  onMoveNode={handleMoveNode}
                  onAddNode={handleAddNode}
                  onConnectNodes={handleConnectNodes}
                  onRunPipeline={handleRunPipeline}
                  onStopPipeline={handleStopPipeline}
                  onSavePipeline={handleSavePipeline}
                  saveStatus={saveStatus}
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
                  onToggleLogs={() =>
                    setTerminalMode((curr) => (curr === 'closed' ? 'normal' : 'closed'))
                  }
                />

                {/* Docked Code-Editor-Style Execution Console */}
                <TerminalConsole
                  mode={terminalMode}
                  onChangeMode={setTerminalMode}
                  isRunning={isRunning}
                  activeStage={activeStage}
                  metrics={metrics}
                  batchCap={
                    nodes.some((n) => n.kind === 'loop_strategy')
                      ? derivedParams.targetCount
                      : derivedParams.batchSize
                  }
                  targetCount={derivedParams.targetCount}
                  activeVersion={activeVersion}
                  logs={logs}
                  onClearLogs={() => setLogs([])}
                  onOpenGallery={() => void openProjectGallery()}
                />
              </div>
            </div>

            {/* Right Module Catalog / Inspector Drawer */}
            <RightDrawer
              nodes={nodes}
              edges={edges}
              metrics={metrics}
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
              onApplyAiSuggestions={handleApplyAiSuggestions}
              projectName={pipelineName}
              activeVersion={activeVersion}
              targetClass={derivedParams.targetClass}
              authToken={authToken}
              geminiConfigured={geminiConfigured}
              activeRustfsId={activeRustfs?.id ?? null}
              rustfsConnectionStatus={rustfsConnectionStatus}
              onOpenRustfsModal={() => setRustfsOpen(true)}
            />
          </>
        )}

        {/* Quiet Floating Feedback Toast */}
        {toast && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#141517] text-white text-[12.5px] font-medium px-4 py-2 rounded-full shadow-xl border border-white/10 pointer-events-none">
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
        projectName={galleryProject?.name || pipelineName}
        projectVersions={galleryProject?.versions || projectVersions}
        activeVersion={galleryProject?.activeVersion || activeVersion}
        items={datasetItems}
        metrics={metrics}
        targetCount={galleryProject?.targetCount || derivedParams.targetCount}
        loading={galleryLoading}
        latestArchiveZip={latestArchiveZip}
        onDownloadArchiveZip={handleDownloadArchiveZip}
        onReviewItem={handleReviewDatasetItem}
        onDeleteSingleItem={handleDeleteSingleDatasetItem}
        onBulkDelete={handleBulkDeleteDatasetItems}
      />

      <RustfsModal
        open={rustfsOpen}
        onClose={() => setRustfsOpen(false)}
        user={user}
        authToken={authToken}
        configs={rustfsConfigs}
        activeConfigId={activeRustfsId}
        envRustfsStatus={envRustfsStatus}
        onSelectConfig={(id) => {
          setActiveRustfsId(id);
          const chosen = rustfsConfigs.find((c) => c.id === id);
          if (chosen?.bucket) {
            setNodes((prev) =>
              prev.map((n) =>
                n.kind === 'rustfs_upload' &&
                (!n.config.rustfsBucket || n.config.rustfsBucket === 'scrapedia-datasets')
                  ? { ...n, config: { ...n.config, rustfsBucket: chosen.bucket } }
                  : n
              )
            );
          }
        }}
        onRefreshConfigs={async () => {
          if (authToken) await refreshUserData(authToken);
        }}
        onOpenAuth={() => {
          setRustfsOpen(false);
          setAuthModalOpen(true);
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
                <strong className="text-zinc-900">1. Project &amp; Version Setup:</strong> Start
                by creating a dataset project with target class, crawl mode (Web Search, Seed URLs,
                or Colab Local Folder), and version (<code className="font-mono">v1</code>,{' '}
                <code className="font-mono">v2</code>).
              </p>
              <p>
                <strong className="text-zinc-900">2. OpenCV Preprocess &amp; Dedup:</strong>{' '}
                Normalizes images, deduplicates via perceptual dHash + SHA-256, and filters blurry
                frames using Laplacian variance.
              </p>
              <p>
                <strong className="text-zinc-900">3. SAM 3.1 CUDA / Vision Gate:</strong> Strictly
                requires your Colab SAM 3.1 CUDA worker or Gemini Vision object detection to verify
                object presence and bounding boxes.
              </p>
              <p>
                <strong className="text-zinc-900">4. Active Learning, Augment &amp; Split:</strong>{' '}
                Optional gates filter stock watermarks pre-SAM, queue borderline detections for
                review, augment passed images with remapped boxes, split into{' '}
                <code className="font-mono">train/val/test</code> +{' '}
                <code className="font-mono">data.yaml</code>, and bundle{' '}
                <code className="font-mono">.zip</code> / Hugging Face / Roboflow exports.
              </p>
              <p>
                <strong className="text-zinc-900">5. Structured RustFS Storage:</strong> Streams
                images and YOLO/COCO annotations into versioned project paths (`projects/&lt;slug&gt;/&lt;version&gt;/`).
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
