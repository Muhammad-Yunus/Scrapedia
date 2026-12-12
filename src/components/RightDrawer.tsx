import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  buildProjectRustfsPrefix,
  DEFAULT_STOCK_BLOCKED_DOMAINS,
  MODULE_CATALOG,
} from '../data/defaultPipeline';
import {
  AiHelpChatMessage,
  AiHelpSuggestedChange,
  CrawlMode,
  DetectorMode,
  EdgeColor,
  FlowEdge,
  FlowNode,
  NodeConfig,
  NodeKind,
  RunMetrics,
  SamModelOption,
} from '../types/scrapedia';
import { renderNodeIcon } from './FlowCanvas';

interface RightDrawerProps {
  nodes: FlowNode[];
  edges: FlowEdge[];
  metrics?: RunMetrics;
  selectedNode: FlowNode | null;
  selectedEdge: FlowEdge | null;
  onClearSelection: () => void;
  onAddNode: (kind: NodeKind) => void;
  onUpdateNodeConfig: (nodeId: string, configPatch: Partial<NodeConfig>, subtitle?: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onConnectNodes: (
    sourceId: string,
    targetId: string,
    sourcePort?: 'top' | 'right' | 'bottom' | 'left',
    targetPort?: 'top' | 'right' | 'bottom' | 'left'
  ) => void;
  onUpdateEdge: (edgeId: string, patch: Partial<FlowEdge>) => void;
  onDeleteEdge: (edgeId: string) => void;
  onApplyAiSuggestions?: (changes: AiHelpSuggestedChange[]) => void;
  projectName: string;
  activeVersion: string;
  targetClass: string;
  authToken: string | null;
  geminiConfigured: boolean;
  activeRustfsId?: number | null;
  rustfsConnectionStatus?: { connected: boolean; label: string };
  onOpenRustfsModal?: () => void;
  onOpenColabModal?: () => void;
}

export const RightDrawer: React.FC<RightDrawerProps> = ({
  nodes,
  edges,
  metrics,
  selectedNode,
  selectedEdge,
  onClearSelection,
  onAddNode,
  onUpdateNodeConfig,
  onDeleteNode,
  onConnectNodes,
  onUpdateEdge,
  onDeleteEdge,
  onApplyAiSuggestions,
  projectName,
  activeVersion,
  targetClass,
  authToken,
  geminiConfigured,
  activeRustfsId,
  rustfsConnectionStatus,
  onOpenRustfsModal,
  onOpenColabModal,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    flow_control: false,
    tools: true,
    storage: false,
  });

  const [aiHelpOpen, setAiHelpOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiMessages, setAiMessages] = useState<AiHelpChatMessage[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [workerTestMsg, setWorkerTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [workerTesting, setWorkerTesting] = useState(false);
  const [hfChecking, setHfChecking] = useState(false);
  const [hfStatus, setHfStatus] = useState<{
    ok: boolean;
    summary: string;
    repos?: Array<{ repo: string; accessGranted: boolean; note: string }>;
  } | null>(null);
  const [searxTesting, setSearxTesting] = useState(false);
  const [searxTestMsg, setSearxTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [rustfsTesting, setRustfsTesting] = useState(false);
  const [rustfsTestMsg, setRustfsTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [connectTargetId, setConnectTargetId] = useState('');

  const testColabWorker = async (url: string) => {
    if (!url.trim() || !authToken) return;
    setWorkerTesting(true);
    setWorkerTestMsg(null);
    try {
      const resp = await fetch('/api/colab/test-worker', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ workerUrl: url }),
      });
      const data = (await resp.json()) as { ok?: boolean; message?: string };
      setWorkerTestMsg({
        ok: Boolean(data.ok),
        text: data.message || (data.ok ? 'Worker online.' : 'Worker check failed.'),
      });
    } catch {
      setWorkerTestMsg({ ok: false, text: 'Unable to reach Colab worker endpoint.' });
    } finally {
      setWorkerTesting(false);
    }
  };

  const testLocalPythonWorker = async (samModel?: string, hfToken?: string) => {
    if (!authToken) return;
    setWorkerTesting(true);
    setWorkerTestMsg(null);
    try {
      const resp = await fetch('/api/sam/test-local', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          samModel: samModel || 'auto',
          hfToken: hfToken || undefined,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; message?: string };
      setWorkerTestMsg({
        ok: Boolean(data.ok),
        text: data.message || (data.ok ? 'Local Python GPU ready.' : 'Local Python check failed.'),
      });
    } catch {
      setWorkerTestMsg({ ok: false, text: 'Failed to probe local Python environment.' });
    } finally {
      setWorkerTesting(false);
    }
  };

  const checkHfSamStatus = async (hfToken?: string) => {
    if (!authToken) return;
    setHfChecking(true);
    setHfStatus(null);
    try {
      const resp = await fetch('/api/sam/hf-status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ hfToken: hfToken || undefined }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        summary?: string;
        repos?: Array<{ repo: string; accessGranted: boolean; note: string }>;
      };
      setHfStatus({
        ok: Boolean(data.ok),
        summary: data.summary || 'Checked Hugging Face status.',
        repos: data.repos,
      });
    } catch {
      setHfStatus({ ok: false, summary: 'Unable to reach Hugging Face API.' });
    } finally {
      setHfChecking(false);
    }
  };

  const testSearxngInstance = async (searxngUrl?: string, searxngEngines?: string) => {
    if (!authToken) return;
    setSearxTesting(true);
    setSearxTestMsg(null);
    try {
      const resp = await fetch('/api/searxng/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          searxngUrl: searxngUrl || undefined,
          searxngEngines: searxngEngines || undefined,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; message?: string };
      setSearxTestMsg({
        ok: Boolean(data.ok),
        text: data.message || (data.ok ? 'SearXNG JSON API online.' : 'SearXNG test failed.'),
      });
    } catch {
      setSearxTestMsg({ ok: false, text: 'Unable to reach SearXNG test endpoint.' });
    } finally {
      setSearxTesting(false);
    }
  };

  const testRustfsConnectionFromInspector = async (bucketOverride?: string) => {
    setRustfsTesting(true);
    setRustfsTestMsg(null);
    try {
      const cleanBucket = bucketOverride?.trim();
      const useSaved = Boolean(activeRustfsId && authToken);
      const resp = await fetch(
        useSaved ? '/api/rustfs-configs/test' : '/api/rustfs-configs/test-env',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(useSaved && authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify(
            useSaved
              ? { configId: activeRustfsId, ...(cleanBucket ? { bucket: cleanBucket } : {}) }
              : { ...(cleanBucket ? { bucket: cleanBucket } : {}) }
          ),
        }
      );
      const data = (await resp.json()) as { ok?: boolean; message?: string };
      setRustfsTestMsg({
        ok: Boolean(data.ok),
        text: data.message || (data.ok ? 'Connected to RustFS.' : 'RustFS check failed.'),
      });
    } catch {
      setRustfsTestMsg({ ok: false, text: 'Unable to reach RustFS test endpoint.' });
    } finally {
      setRustfsTesting(false);
    }
  };

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const filteredModules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return MODULE_CATALOG;
    return MODULE_CATALOG.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.kind.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const triggers = filteredModules.filter((m) => m.section === 'triggers');
  const actions = filteredModules.filter((m) => m.section === 'actions');
  const flowControls = filteredModules.filter((m) => m.section === 'flow_control');
  const storages = filteredModules.filter((m) => m.section === 'storage');

  const askAiHelp = async (customPrompt?: string) => {
    if (!authToken) {
      setAiMessages((prev) => [
        ...prev,
        {
          id: `ai_err_${Date.now()}`,
          role: 'assistant',
          text: 'Silakan login terlebih dahulu untuk menggunakan AI Help.',
          isError: true,
        },
      ]);
      return;
    }

    const trimmedPrompt = (customPrompt ?? aiPrompt).trim();
    const userLabel = trimmedPrompt || 'Audit pipeline aktif & sarankan optimasi';
    const historySnapshot = aiMessages
      .filter((m) => !m.isError)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setAiMessages((prev) => [
      ...prev,
      {
        id: `usr_${Date.now()}`,
        role: 'user',
        text: userLabel,
      },
    ]);
    if (customPrompt === undefined) {
      setAiPrompt('');
    }
    setAiLoading(true);

    try {
      const safeNodesPayload = nodes.map((n) => {
        const cfg = { ...(n.config || {}) };
        delete cfg.hfToken;
        delete cfg.roboflowApiKey;
        return {
          id: n.id,
          kind: n.kind,
          title: n.title,
          subtitle: n.subtitle,
          config: cfg,
        };
      });

      const resp = await fetch('/api/ai-help', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          projectName,
          activeVersion,
          targetClass,
          prompt: trimmedPrompt,
          history: historySnapshot,
          nodes: safeNodesPayload,
          edges: edges.map((e) => ({
            source: e.source,
            target: e.target,
            label: e.label,
          })),
          metrics,
        }),
      });
      const data = (await resp.json()) as {
        reply?: string;
        suggestion?: string;
        suggestedChanges?: AiHelpSuggestedChange[];
        error?: string;
      };
      if (!resp.ok) {
        setAiMessages((prev) => [
          ...prev,
          {
            id: `ai_err_${Date.now()}`,
            role: 'assistant',
            text: data.error || `Request failed (HTTP ${resp.status}).`,
            isError: true,
          },
        ]);
        return;
      }
      const replyText = data.reply || data.suggestion || 'Tidak ada respons dari asisten.';
      setAiMessages((prev) => [
        ...prev,
        {
          id: `ai_${Date.now()}`,
          role: 'assistant',
          text: replyText,
          suggestedChanges: Array.isArray(data.suggestedChanges) ? data.suggestedChanges : [],
        },
      ]);
    } catch {
      setAiMessages((prev) => [
        ...prev,
        {
          id: `ai_err_${Date.now()}`,
          role: 'assistant',
          text: 'Tidak dapat menghubungi AI Pipeline Architect saat ini.',
          isError: true,
        },
      ]);
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <aside className="w-[310px] lg:w-[332px] shrink-0 p-3.5 pl-2 bg-white flex flex-col gap-3 h-full">
      {/* Top Floating Search Bar (matches reference image 1:1) */}
      <div className="bg-[#F4F5F5] rounded-[18px] px-4 py-3 flex items-center gap-2.5 shrink-0">
        <Search className="w-4 h-4 text-zinc-700 shrink-0" strokeWidth={2} />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            if (selectedNode || selectedEdge) onClearSelection();
          }}
          placeholder="Search"
          aria-label="Search modules"
          className="w-full bg-transparent text-[13.5px] text-zinc-900 placeholder:text-zinc-500 focus:outline-none"
        />
      </div>

      {/* Main Light-Gray Rounded Panel */}
      <div className="flex-1 bg-[#ECEEED] rounded-[26px] p-4 flex flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto scrapedia-scroll pr-1">
          {selectedNode ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={onClearSelection}
                className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-600 hover:text-zinc-950 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to modules
              </button>

              <div className="flex items-center justify-between gap-2 pb-3 border-b border-black/[0.06]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-full bg-white shadow-xs flex items-center justify-center text-zinc-900 shrink-0">
                    {renderNodeIcon(selectedNode.kind, 'w-4 h-4')}
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[14px] font-semibold text-zinc-900 truncate">
                      {selectedNode.title}
                    </h3>
                    <p className="text-[11.5px] text-zinc-500 truncate">{selectedNode.subtitle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  title="Remove node"
                  onClick={() => onDeleteNode(selectedNode.id)}
                  className="p-2 rounded-xl text-zinc-500 hover:text-rose-600 hover:bg-white/70 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {/* Contextual Node Config Controls */}
              {selectedNode.kind === 'image_search' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Crawl Source Mode
                    </label>
                    <select
                      value={selectedNode.config.crawlMode || 'searxng'}
                      onChange={(e) => {
                        const mode = e.target.value as CrawlMode;
                        const sub =
                          mode === 'seed_urls'
                            ? 'Seed URLs'
                            : mode === 'local_folder_colab'
                              ? 'Colab folder'
                              : mode === 'searxng'
                                ? `SearXNG ${selectedNode.config.searchQuery || targetClass}`
                                : `Query ${selectedNode.config.searchQuery || targetClass}`;
                        onUpdateNodeConfig(selectedNode.id, { crawlMode: mode }, sub);
                      }}
                      className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] text-zinc-900 border border-black/[0.06]"
                    >
                      <option value="searxng">
                        SearXNG Metasearch (Local Sandbox · Auto-Hosted)
                      </option>
                      <option value="multi_source_web">
                        Hybrid Web (Local SearXNG + Wikimedia + Openverse)
                      </option>
                      <option value="wikimedia_only">Wikimedia Commons Only</option>
                      <option value="openverse_only">Openverse Stock Only</option>
                      <option value="seed_urls">Seed URLs / Directory Index</option>
                      <option value="local_folder_colab">
                        Local / Google Drive Folder (Colab)
                      </option>
                    </select>
                  </div>

                  {selectedNode.config.crawlMode === 'seed_urls' ? (
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        Seed Image URLs / HTTP Folder Index
                      </label>
                      <textarea
                        rows={3}
                        placeholder="https://example.com/images/&#10;https://example.com/photo.jpg"
                        value={selectedNode.config.seedUrlsText || ''}
                        onChange={(e) =>
                          onUpdateNodeConfig(selectedNode.id, { seedUrlsText: e.target.value })
                        }
                        className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono text-zinc-900 border border-black/[0.06] focus:outline-none"
                      />
                    </div>
                  ) : selectedNode.config.crawlMode === 'local_folder_colab' ? (
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        Local / Google Drive Folder Path
                      </label>
                      <input
                        type="text"
                        placeholder="/content/drive/MyDrive/raw_images"
                        value={selectedNode.config.localFolderPath || ''}
                        onChange={(e) =>
                          onUpdateNodeConfig(selectedNode.id, { localFolderPath: e.target.value })
                        }
                        className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] font-mono text-zinc-900 border border-black/[0.06] focus:outline-none"
                      />
                      <p className="text-[11px] text-zinc-500 mt-1 leading-relaxed">
                        Export and run the Colab CUDA script to ingest images from this directory.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                          Search Query
                        </label>
                        <input
                          type="text"
                          value={selectedNode.config.searchQuery || ''}
                          onChange={(e) =>
                            onUpdateNodeConfig(
                              selectedNode.id,
                              { searchQuery: e.target.value },
                              (selectedNode.config.crawlMode || 'searxng') === 'searxng'
                                ? `SearXNG ${e.target.value || 'object'}`
                                : `Query ${e.target.value || 'object'}`
                            )
                          }
                          className="w-full bg-white rounded-xl px-3 py-2 text-[13px] text-zinc-900 border border-black/[0.06] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
                        />
                      </div>

                      {(selectedNode.config.crawlMode || 'searxng') === 'searxng' && (
                        <div className="space-y-2.5 p-2.5 rounded-xl bg-white/75 border border-black/[0.06]">
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                              SearXNG Instance URL (Optional Override)
                            </label>
                            <input
                              type="url"
                              placeholder="Auto: http://127.0.0.1:8888 (Sandbox SearXNG)"
                              value={selectedNode.config.searxngUrl || ''}
                              onChange={(e) =>
                                onUpdateNodeConfig(selectedNode.id, {
                                  searxngUrl: e.target.value,
                                })
                              }
                              className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12px] font-mono text-zinc-900 border border-black/[0.06] focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                              Engines (Optional)
                            </label>
                            <input
                              type="text"
                              placeholder="google images, bing images, duckduckgo images"
                              value={selectedNode.config.searxngEngines || ''}
                              onChange={(e) =>
                                onUpdateNodeConfig(selectedNode.id, {
                                  searxngEngines: e.target.value,
                                })
                              }
                              className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12px] font-mono text-zinc-900 border border-black/[0.06] focus:outline-none"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={searxTesting}
                            onClick={() =>
                              testSearxngInstance(
                                selectedNode.config.searxngUrl,
                                selectedNode.config.searxngEngines
                              )
                            }
                            className="w-full py-1.5 px-3 rounded-xl bg-zinc-900 text-white text-[11.5px] font-medium hover:bg-zinc-800 disabled:opacity-40 transition-colors cursor-pointer"
                          >
                            {searxTesting ? 'Testing SearXNG...' : 'Test Local SearXNG'}
                          </button>
                          {searxTestMsg && (
                            <div
                              className={`rounded-lg px-2.5 py-1.5 text-[11px] leading-snug ${
                                searxTestMsg.ok
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {searxTestMsg.text}
                            </div>
                          )}
                          <p className="text-[10.5px] text-zinc-500 leading-relaxed">
                            Leave URL blank to use built-in <span className="font-mono">SearXNG</span> hosted inside this sandbox (<span className="font-mono">127.0.0.1:8888</span>).
                          </p>
                        </div>
                      )}
                    </>
                  )}

                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Detection Class Label
                    </label>
                    <input
                      type="text"
                      value={selectedNode.config.targetClass || ''}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { targetClass: e.target.value })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] text-zinc-900 border border-black/[0.06] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Single-Pass Batch Cap (if no Loop node)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={selectedNode.config.batchSize || 12}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          batchSize: Number(e.target.value),
                        })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] text-zinc-900 tabular-nums border border-black/[0.06] focus:outline-none"
                    />
                    <p className="text-[10.5px] text-zinc-500 mt-1 leading-relaxed">
                      Used only when no Loop Strategy node is connected; otherwise the pipeline runs up to Target Verified Dataset Count across loops until finished or stopped.
                    </p>
                  </div>
                </div>
              )}

              {selectedNode.kind === 'extract_fetch' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Concurrent Stream Batch
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={selectedNode.config.batchSize || 12}
                      onChange={(e) =>
                        onUpdateNodeConfig(
                          selectedNode.id,
                          { batchSize: Number(e.target.value) },
                          `Batch ${e.target.value} streams`
                        )
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] text-zinc-900 tabular-nums border border-black/[0.06]"
                    />
                  </div>
                  <p className="text-[11.5px] text-zinc-500 leading-relaxed">
                    Verifies HTTP status, image MIME headers, SHA-256 deduplication, and SSRF bounds before forwarding to OpenCV.
                  </p>
                </div>
              )}

              {selectedNode.kind === 'opencv_preprocess' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        Width (px)
                      </label>
                      <input
                        type="number"
                        step={32}
                        min={256}
                        max={2048}
                        value={selectedNode.config.resizeWidth || 640}
                        onChange={(e) =>
                          onUpdateNodeConfig(
                            selectedNode.id,
                            { resizeWidth: Number(e.target.value) },
                            `${e.target.value}px · Blur check`
                          )
                        }
                        className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        Height (px)
                      </label>
                      <input
                        type="number"
                        step={32}
                        min={256}
                        max={2048}
                        value={selectedNode.config.resizeHeight || 640}
                        onChange={(e) =>
                          onUpdateNodeConfig(selectedNode.id, {
                            resizeHeight: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Crop & Pad Strategy
                    </label>
                    <select
                      value={selectedNode.config.cropMode || 'letterbox'}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          cropMode: e.target.value as NodeConfig['cropMode'],
                        })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                    >
                      <option value="letterbox">Letterbox Pad (YOLO Standard)</option>
                      <option value="sam_bbox_crop">Smart SAM 3.1 BBox Crop</option>
                      <option value="center_crop">Center Square Crop</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Min Blur Variance ({selectedNode.config.blurThreshold || 110})
                    </label>
                    <input
                      type="range"
                      min={40}
                      max={300}
                      step={10}
                      value={selectedNode.config.blurThreshold || 110}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          blurThreshold: Number(e.target.value),
                        })
                      }
                      className="w-full accent-zinc-900"
                    />
                  </div>
                </div>
              )}

              {selectedNode.kind === 'sam_detect' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Execution Engine
                    </label>
                    <select
                      value={selectedNode.config.detectorMode || 'local_python_worker'}
                      onChange={(e) => {
                        const mode = e.target.value as DetectorMode;
                        setWorkerTestMsg(null);
                        const sub =
                          mode === 'local_python_worker'
                            ? `Local Python (${selectedNode.config.samModel || 'auto'})`
                            : mode === 'colab_sam3_cuda'
                              ? 'Remote CUDA URL'
                              : 'Vision bbox gate';
                        onUpdateNodeConfig(selectedNode.id, { detectorMode: mode }, sub);
                      }}
                      className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] border border-black/[0.06]"
                    >
                      <option value="local_python_worker">
                        Local Python GPU Worker (Direct · No URL)
                      </option>
                      <option value="colab_sam3_cuda">
                        Remote Colab Worker URL (ngrok / HTTP)
                      </option>
                      <option value="gemini_vision" disabled={!geminiConfigured}>
                        Gemini Vision Object Gate {!geminiConfigured ? '(API Key Missing)' : ''}
                      </option>
                    </select>
                  </div>

                  {(selectedNode.config.detectorMode || 'local_python_worker') !== 'gemini_vision' && (
                    <>
                      <div>
                        <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                          SAM_MODEL (Instance Segmentation Mask Model)
                        </label>
                        <select
                          value={selectedNode.config.samModel || 'auto'}
                          onChange={(e) => {
                            const m = e.target.value as SamModelOption;
                            setWorkerTestMsg(null);
                            onUpdateNodeConfig(
                              selectedNode.id,
                              { samModel: m },
                              (selectedNode.config.detectorMode || 'local_python_worker') ===
                                'local_python_worker'
                                ? `Local Python (${m})`
                                : undefined
                            );
                          }}
                          className="w-full bg-white rounded-xl px-2.5 py-2 text-[12px] font-mono border border-black/[0.06]"
                        >
                          <option value="auto">
                            auto (Wajib SAM 3.1 · sam3.1_multiplex.pt · butuh HF_TOKEN)
                          </option>
                          <option value="sam3.1_multiplex.pt">
                            sam3.1_multiplex.pt (SAM 3.1 Ultralytics · Multiplex)
                          </option>
                          <option value="sam3.pt">
                            sam3.pt (SAM 3 Promptable Concept Segmentation)
                          </option>
                          <option value="sam2.1_l.pt">
                            sam2.1_l.pt (SAM 2.1 Large · Manual · No HF Token)
                          </option>
                          <option value="sam2.1_b.pt">
                            sam2.1_b.pt (SAM 2.1 Base+ · Manual · Fast)
                          </option>
                          <option value="sam2.1_t.pt">
                            sam2.1_t.pt (SAM 2.1 Tiny · Manual · Low VRAM)
                          </option>
                        </select>
                        <p className="mt-1.5 text-[10.5px] text-zinc-500 leading-relaxed">
                          Mode <strong>auto</strong> wajib memakai <strong>SAM 3.1</strong> (<code>sam3.1_multiplex.pt</code>). Jika <code>HF_TOKEN</code> tidak terdeteksi atau akses <code>facebook/sam3.1</code> belum disetujui, eksekusi akan langsung berhenti dengan error.
                        </p>
                      </div>

                      <div>
                        <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                          HF_TOKEN (Wajib untuk SAM 3.1 / SAM 3)
                        </label>
                        <div className="space-y-1.5">
                          <input
                            type="password"
                            autoComplete="off"
                            placeholder="hf_... (wajib untuk facebook/sam3.1 & sam3.1_multiplex.pt)"
                            value={selectedNode.config.hfToken || ''}
                            onChange={(e) => {
                              setHfStatus(null);
                              onUpdateNodeConfig(selectedNode.id, { hfToken: e.target.value });
                            }}
                            className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                          />
                          <button
                            type="button"
                            disabled={hfChecking}
                            onClick={() => checkHfSamStatus(selectedNode.config.hfToken)}
                            className="w-full py-1.5 px-2.5 rounded-lg bg-white border border-black/[0.08] text-[11.5px] font-medium text-zinc-800 hover:bg-zinc-50 flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                            {hfChecking ? 'Checking Hugging Face...' : 'Check SAM 3 / 3.1 Status'}
                          </button>
                        </div>
                        <p className="mt-1.5 text-[10.5px] text-zinc-500 leading-relaxed">
                          Meta membatasi repo SAM 3 / SAM 3.1 sebagai <strong>gated model</strong>. Ajukan &amp; pantau persetujuan di{' '}
                          <a
                            href="https://huggingface.co/facebook/sam3"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline text-zinc-800 hover:text-black"
                          >
                            facebook/sam3
                          </a>
                          ,{' '}
                          <a
                            href="https://huggingface.co/facebook/sam3.1"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline text-zinc-800 hover:text-black"
                          >
                            facebook/sam3.1
                          </a>
                          , atau{' '}
                          <a
                            href="https://huggingface.co/settings/gated-repos"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline text-zinc-800 hover:text-black"
                          >
                            Gated Repos Status
                          </a>
                          , lalu buat token Read di{' '}
                          <a
                            href="https://huggingface.co/settings/tokens"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline text-zinc-800 hover:text-black"
                          >
                            HF Tokens
                          </a>
                          .
                        </p>
                        {hfStatus && (
                          <div
                            className={`mt-2 text-[11px] px-2.5 py-2 rounded-lg border space-y-1 ${
                              hfStatus.ok
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                                : 'bg-rose-50 border-rose-200 text-rose-800'
                            }`}
                          >
                            <div className="font-medium">{hfStatus.summary}</div>
                            {hfStatus.repos?.map((r) => (
                              <div key={r.repo} className="text-[10.5px] font-mono opacity-90">
                                {r.repo}: {r.note}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Min Detection Confidence ({(selectedNode.config.samConfidenceThreshold ?? 0.50).toFixed(2)})
                    </label>
                    <input
                      type="range"
                      min={0.25}
                      max={0.98}
                      step={0.02}
                      value={selectedNode.config.samConfidenceThreshold ?? 0.50}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          samConfidenceThreshold: Number(e.target.value),
                        })
                      }
                      className="w-full accent-zinc-900"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                        Min Area Ratio
                      </label>
                      <input
                        type="number"
                        step={0.02}
                        min={0.01}
                        max={0.5}
                        value={selectedNode.config.minAreaRatio ?? 0.08}
                        onChange={(e) =>
                          onUpdateNodeConfig(selectedNode.id, {
                            minAreaRatio: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12.5px] tabular-nums border border-black/[0.06]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                        Max Area Ratio
                      </label>
                      <input
                        type="number"
                        step={0.02}
                        min={0.3}
                        max={0.99}
                        value={selectedNode.config.maxAreaRatio ?? 0.88}
                        onChange={(e) =>
                          onUpdateNodeConfig(selectedNode.id, {
                            maxAreaRatio: Number(e.target.value),
                          })
                        }
                        className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12.5px] tabular-nums border border-black/[0.06]"
                      />
                    </div>
                  </div>

                  {(selectedNode.config.detectorMode || 'local_python_worker') ===
                  'local_python_worker' ? (
                    <div className="space-y-2 pt-1">
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={workerTesting}
                          onClick={() =>
                            testLocalPythonWorker(
                              selectedNode.config.samModel || 'auto',
                              selectedNode.config.hfToken
                            )
                          }
                          className="flex-1 py-1.5 px-2.5 rounded-lg bg-white border border-black/[0.08] text-[11.5px] font-medium text-zinc-800 hover:bg-zinc-50 flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        >
                          <Cpu className="w-3.5 h-3.5" />
                          {workerTesting ? 'Probing GPU...' : 'Test Local Python GPU'}
                        </button>
                        {onOpenColabModal && (
                          <button
                            type="button"
                            onClick={onOpenColabModal}
                            className="py-1.5 px-2.5 rounded-lg bg-[#111214] text-white text-[11.5px] font-medium hover:bg-zinc-800 cursor-pointer"
                          >
                            Colab Script
                          </button>
                        )}
                      </div>
                      {workerTestMsg && (
                        <div
                          className={`text-[11px] px-2.5 py-1.5 rounded-lg border ${
                            workerTestMsg.ok
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          {workerTestMsg.text}
                        </div>
                      )}
                      <div className="text-[11px] bg-white border border-black/[0.06] text-zinc-600 rounded-xl p-2.5 leading-relaxed">
                        Direct local Python mode calls <span className="font-mono">python/sam_worker.py</span> directly on CUDA/MPS inside this host (ideal when running the full Scrapedia app on Google Colab — no Worker URL needed).
                      </div>
                    </div>
                  ) : (selectedNode.config.detectorMode || 'local_python_worker') ===
                    'colab_sam3_cuda' ? (
                    <div className="space-y-2">
                      <label className="block text-[11.5px] font-medium text-zinc-700">
                        Remote Colab Worker URL
                      </label>
                      <input
                        type="url"
                        placeholder="https://xxxx.ngrok-free.app"
                        value={selectedNode.config.colabWorkerUrl || ''}
                        onChange={(e) => {
                          setWorkerTestMsg(null);
                          onUpdateNodeConfig(selectedNode.id, {
                            colabWorkerUrl: e.target.value,
                          });
                        }}
                        className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] border border-black/[0.06]"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={workerTesting || !selectedNode.config.colabWorkerUrl?.trim()}
                          onClick={() => testColabWorker(selectedNode.config.colabWorkerUrl || '')}
                          className="flex-1 py-1.5 px-2.5 rounded-lg bg-white border border-black/[0.08] text-[11.5px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
                        >
                          {workerTesting ? 'Testing...' : 'Test Worker'}
                        </button>
                        {onOpenColabModal && (
                          <button
                            type="button"
                            onClick={onOpenColabModal}
                            className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#111214] text-white text-[11.5px] font-medium hover:bg-zinc-800 cursor-pointer"
                          >
                            Get Colab Script
                          </button>
                        )}
                      </div>
                      {workerTestMsg && (
                        <div
                          className={`text-[11px] px-2.5 py-1.5 rounded-lg border ${
                            workerTestMsg.ok
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          {workerTestMsg.text}
                        </div>
                      )}
                      {!selectedNode.config.colabWorkerUrl?.trim() && (
                        <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-2.5 leading-relaxed">
                          Remote Colab Worker URL is required in split-host mode. Run <span className="font-mono">serve_colab_worker()</span> or switch Execution Engine to <strong>Local Python GPU Worker (Direct)</strong>.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] bg-white border border-black/[0.06] text-zinc-600 rounded-xl p-2.5 leading-relaxed">
                      Runs real Gemini Vision object localization (<span className="font-mono">box_2d</span>) and rejects frames where <span className="font-semibold text-zinc-900">{targetClass}</span> is absent or occluded.
                    </div>
                  )}
                </div>
              )}

              {selectedNode.kind === 'quality_gate' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Minimum Quality Score ({(selectedNode.config.samConfidenceThreshold ?? 0.82).toFixed(2)})
                    </label>
                    <input
                      type="range"
                      min={0.5}
                      max={0.98}
                      step={0.02}
                      value={selectedNode.config.samConfidenceThreshold ?? 0.82}
                      onChange={(e) =>
                        onUpdateNodeConfig(
                          selectedNode.id,
                          { samConfidenceThreshold: Number(e.target.value) },
                          `Min score ${Number(e.target.value).toFixed(2)}`
                        )
                      }
                      className="w-full accent-zinc-900"
                    />
                  </div>
                  <p className="text-[11.5px] text-zinc-500 leading-relaxed">
                    Rejects images where the object is missing, blurred, heavily occluded, or outside bounding-box scale constraints.
                  </p>
                </div>
              )}

              {selectedNode.kind === 'loop_strategy' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Target Verified Dataset Count
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={10000}
                      step={50}
                      value={selectedNode.config.targetCount || 500}
                      onChange={(e) =>
                        onUpdateNodeConfig(
                          selectedNode.id,
                          { targetCount: Number(e.target.value) },
                          `Target ${e.target.value} imgs`
                        )
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Loop Strategy
                    </label>
                    <select
                      value={selectedNode.config.strategyMode || 'multi_angle_industrial'}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          strategyMode: e.target.value as NodeConfig['strategyMode'],
                        })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                    >
                      <option value="multi_angle_industrial">Multi-Angle & Context Expansion</option>
                      <option value="diverse_context">Diverse Outdoor & Indoor Scenes</option>
                      <option value="strict_single_query">Strict Exact Query Pagination</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Max Loop Iterations
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={selectedNode.config.maxIterations || 8}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          maxIterations: Number(e.target.value),
                        })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                </div>
              )}

              {selectedNode.kind === 'yolo_pack' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Annotation Format
                    </label>
                    <select
                      value={selectedNode.config.annotationFormat || 'yolo_txt'}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          annotationFormat: e.target.value as NodeConfig['annotationFormat'],
                        })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                    >
                      <option value="yolo_txt">YOLO v8/v11 (.txt)</option>
                      <option value="coco_json">COCO Detection (.json)</option>
                      <option value="both">Both YOLO + COCO</option>
                    </select>
                  </div>
                </div>
              )}

              {selectedNode.kind === 'rustfs_upload' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      RustFS Bucket
                    </label>
                    <input
                      type="text"
                      placeholder="scrapedia-datasets"
                      value={selectedNode.config.rustfsBucket ?? ''}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { rustfsBucket: e.target.value })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                    />
                  </div>
                  <div className="rounded-xl p-3 bg-white border border-black/[0.06] space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-medium text-zinc-700">
                      <span>Project-Managed Storage Path</span>
                      <span className="font-mono text-zinc-500">{activeVersion}</span>
                    </div>
                    <div className="text-[11.5px] font-mono text-zinc-800 break-all">
                      {buildProjectRustfsPrefix(projectName, activeVersion)}
                    </div>
                    <p className="text-[11px] text-zinc-500 leading-snug">
                      Path is structured automatically by Project &amp; Active Version from the header switcher.
                    </p>
                  </div>
                  <div
                    className={`rounded-xl p-3 border text-[11.5px] space-y-2 ${
                      rustfsConnectionStatus?.connected
                        ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                        : 'bg-amber-50/90 border-amber-200 text-amber-900'
                    }`}
                  >
                    <div className="font-semibold">
                      {rustfsConnectionStatus?.connected
                        ? 'RustFS Target Active'
                        : 'RustFS Credentials Not Set'}
                    </div>
                    <div className="text-[11px] opacity-90 break-all">
                      {rustfsConnectionStatus?.label ||
                        'Configure Endpoint, Access Key, and Secret Key to upload objects to RustFS.'}
                    </div>
                    <div className="flex gap-1.5">
                      {rustfsConnectionStatus?.connected && (
                        <button
                          type="button"
                          disabled={rustfsTesting}
                          onClick={() =>
                            void testRustfsConnectionFromInspector(selectedNode.config.rustfsBucket)
                          }
                          className="py-1.5 px-3 rounded-lg bg-white border border-black/[0.1] text-zinc-900 text-[11.5px] font-medium hover:bg-zinc-50 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {rustfsTesting ? 'Testing...' : 'Test'}
                        </button>
                      )}
                      {onOpenRustfsModal && (
                        <button
                          type="button"
                          onClick={onOpenRustfsModal}
                          className="flex-1 py-1.5 px-3 rounded-lg bg-[#111214] text-white text-[11.5px] font-medium hover:bg-zinc-800 transition-colors cursor-pointer"
                        >
                          Configure RustFS Endpoint &amp; Keys
                        </button>
                      )}
                    </div>
                    {rustfsTestMsg && (
                      <div
                        className={`text-[11px] px-2.5 py-1.5 rounded-lg border break-words ${
                          rustfsTestMsg.ok
                            ? 'bg-emerald-100/80 border-emerald-300 text-emerald-950'
                            : 'bg-rose-50 border-rose-200 text-rose-800'
                        }`}
                      >
                        {rustfsTestMsg.text}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {selectedNode.kind === 'watermark_filter' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Blocked Stock Domains (comma/newline separated)
                    </label>
                    <textarea
                      rows={3}
                      value={selectedNode.config.blockedDomains ?? DEFAULT_STOCK_BLOCKED_DOMAINS}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { blockedDomains: e.target.value })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[11.5px] font-mono text-zinc-900 border border-black/[0.06] focus:outline-none"
                    />
                  </div>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Block Stock Keywords in URL/Title</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.blockStockKeywords !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { blockStockKeywords: e.target.checked })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Detect Watermark Overlay Pixels</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.detectWatermarkOverlay !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          detectWatermarkOverlay: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Rejects stock preview watermarks (Alamy, 123RF, Shutterstock, Getty) and caption bars before running SAM 3.1 GPU detection.
                  </p>
                </div>
              )}

              {selectedNode.kind === 'active_learning_gate' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Borderline Min Confidence ({(selectedNode.config.reviewMinConfidence ?? 0.4).toFixed(2)})
                    </label>
                    <input
                      type="range"
                      min={0.15}
                      max={0.75}
                      step={0.02}
                      value={selectedNode.config.reviewMinConfidence ?? 0.4}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        onUpdateNodeConfig(
                          selectedNode.id,
                          { reviewMinConfidence: val },
                          `Review >= ${val.toFixed(2)}`
                        );
                      }}
                      className="w-full accent-zinc-900"
                    />
                  </div>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">
                      Secondary Verify via Gemini Vision
                    </span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.secondaryVerifyGemini !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          secondaryVerifyGemini: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">
                      Queue Unresolved Borderline Samples
                    </span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.queueBorderlineForReview !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          queueBorderlineForReview: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Borderline detections below Quality Gate threshold are double-checked by Gemini Vision or queued in the Dataset Gallery Review tab for manual Approve / Reject curation.
                  </p>
                </div>
              )}

              {selectedNode.kind === 'data_augmentation' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Variants Per Passed Image (1–3)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={3}
                      value={selectedNode.config.augmentMultiplier ?? 2}
                      onChange={(e) => {
                        const mult = Math.max(1, Math.min(3, Number(e.target.value) || 1));
                        onUpdateNodeConfig(
                          selectedNode.id,
                          { augmentMultiplier: mult },
                          `+${mult}x Flip/Bright`
                        );
                      }}
                      className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Horizontal Flip + BBox Remap</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.augmentFlip !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { augmentFlip: e.target.checked })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Brightness &amp; Contrast Jitter</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.augmentBrightness !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { augmentBrightness: e.target.checked })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Light Rotation (±7° + BBox)</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.augmentRotate === true}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { augmentRotate: e.target.checked })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                </div>
              )}

              {selectedNode.kind === 'dataset_split' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                        Train %
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={selectedNode.config.trainRatio ?? 80}
                        onChange={(e) => {
                          const tr = Number(e.target.value) || 0;
                          const va = selectedNode.config.valRatio ?? 15;
                          const te = selectedNode.config.testRatio ?? 5;
                          onUpdateNodeConfig(
                            selectedNode.id,
                            { trainRatio: tr },
                            `${tr} / ${va} / ${te} split`
                          );
                        }}
                        className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12.5px] tabular-nums border border-black/[0.06]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                        Val %
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={selectedNode.config.valRatio ?? 15}
                        onChange={(e) => {
                          const tr = selectedNode.config.trainRatio ?? 80;
                          const va = Number(e.target.value) || 0;
                          const te = selectedNode.config.testRatio ?? 5;
                          onUpdateNodeConfig(
                            selectedNode.id,
                            { valRatio: va },
                            `${tr} / ${va} / ${te} split`
                          );
                        }}
                        className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12.5px] tabular-nums border border-black/[0.06]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                        Test %
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={selectedNode.config.testRatio ?? 5}
                        onChange={(e) => {
                          const tr = selectedNode.config.trainRatio ?? 80;
                          const va = selectedNode.config.valRatio ?? 15;
                          const te = Number(e.target.value) || 0;
                          onUpdateNodeConfig(
                            selectedNode.id,
                            { testRatio: te },
                            `${tr} / ${va} / ${te} split`
                          );
                        }}
                        className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12.5px] tabular-nums border border-black/[0.06]"
                      />
                    </div>
                  </div>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Generate YOLO data.yaml</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.generateDataYaml !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { generateDataYaml: e.target.checked })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Organizes outputs into <span className="font-mono">train/</span>,{' '}
                    <span className="font-mono">val/</span>, and <span className="font-mono">test/</span> folders with <span className="font-mono">data.yaml</span>.
                  </p>
                </div>
              )}

              {selectedNode.kind === 'archive_export' && (
                <div className="space-y-3">
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Package Ready-to-Train .zip</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.exportZip !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { exportZip: e.target.checked })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2 border border-black/[0.06] cursor-pointer">
                    <span className="text-[12px] text-zinc-800">Upload Archive to RustFS</span>
                    <input
                      type="checkbox"
                      checked={selectedNode.config.uploadArchiveToRustfs !== false}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          uploadArchiveToRustfs: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-zinc-900 cursor-pointer"
                    />
                  </label>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Hugging Face Dataset Repo (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="username/forklift-yolo-dataset"
                      value={selectedNode.config.huggingfaceDatasetRepo || ''}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, {
                          huggingfaceDatasetRepo: e.target.value,
                        })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        Roboflow Project Slug (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder="workspace/project-id"
                        value={selectedNode.config.roboflowProject || ''}
                        onChange={(e) =>
                          onUpdateNodeConfig(selectedNode.id, { roboflowProject: e.target.value })
                        }
                        className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        Roboflow API Key (Session Runtime Only)
                      </label>
                      <input
                        type="password"
                        autoComplete="off"
                        placeholder="rf_..."
                        value={selectedNode.config.roboflowApiKey || ''}
                        onChange={(e) =>
                          onUpdateNodeConfig(selectedNode.id, { roboflowApiKey: e.target.value })
                        }
                        className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Completion Webhook URL (Optional)
                    </label>
                    <input
                      type="url"
                      placeholder="https://hooks.example.com/scrapedia"
                      value={selectedNode.config.exportWebhookUrl || ''}
                      onChange={(e) =>
                        onUpdateNodeConfig(selectedNode.id, { exportWebhookUrl: e.target.value })
                      }
                      className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                    />
                  </div>
                </div>
              )}

              {/* Connect node to another node on canvas */}
              <div className="pt-3 border-t border-black/[0.06] space-y-2">
                <label className="block text-[11.5px] font-medium text-zinc-700">
                  Connect Outgoing Edge
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={connectTargetId}
                    onChange={(e) => setConnectTargetId(e.target.value)}
                    className="flex-1 bg-white rounded-xl px-2.5 py-1.5 text-[12px] border border-black/[0.06] min-w-0"
                  >
                    <option value="">Select target node...</option>
                    {nodes
                      .filter((n) => n.id !== selectedNode.id)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title} ({n.subtitle})
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!connectTargetId}
                    onClick={() => {
                      if (!connectTargetId) return;
                      onConnectNodes(selectedNode.id, connectTargetId);
                      setConnectTargetId('');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#111214] text-white text-[11.5px] font-medium hover:bg-zinc-800 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Connect
                  </button>
                </div>
              </div>
            </div>
          ) : selectedEdge ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={onClearSelection}
                className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-600 hover:text-zinc-950 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to modules
              </button>
              <div className="pb-3 border-b border-black/[0.06]">
                <h3 className="text-[14px] font-semibold text-zinc-900">Route Connector</h3>
                <p className="text-[11.5px] text-zinc-500">
                  {nodes.find((n) => n.id === selectedEdge.source)?.title || selectedEdge.source}{' '}
                  ({selectedEdge.sourcePort}) →{' '}
                  {nodes.find((n) => n.id === selectedEdge.target)?.title || selectedEdge.target}{' '}
                  ({selectedEdge.targetPort})
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdge(selectedEdge.id, {
                    source: selectedEdge.target,
                    target: selectedEdge.source,
                    sourcePort: selectedEdge.targetPort,
                    targetPort: selectedEdge.sourcePort,
                  })
                }
                className="w-full py-2 px-3 rounded-xl bg-white text-zinc-800 text-[12px] font-medium border border-black/[0.08] hover:bg-zinc-50 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Reverse Direction (Source ↔ Target)
              </button>
              <div>
                <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                  Edge Label
                </label>
                <input
                  type="text"
                  value={selectedEdge.label || ''}
                  onChange={(e) => onUpdateEdge(selectedEdge.id, { label: e.target.value })}
                  className="w-full bg-white rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium text-zinc-700 mb-1.5">
                  Branch Color
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {(['sky', 'charcoal', 'sage', 'rose'] as EdgeColor[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => onUpdateEdge(selectedEdge.id, { color: c })}
                      className={`py-1.5 rounded-lg text-[11.5px] font-medium capitalize border cursor-pointer ${
                        selectedEdge.color === c
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-700 border-black/[0.08]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDeleteEdge(selectedEdge.id)}
                className="w-full py-2 rounded-xl bg-white text-rose-600 text-[12.5px] font-medium border border-rose-200 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                Disconnect Edge
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Accordion 1: Flow Control */}
              <div>
                <button
                  type="button"
                  onClick={() => toggleSection('flow_control')}
                  className="w-full flex items-center gap-2 py-1.5 text-left text-[13.5px] font-semibold text-zinc-900 cursor-pointer"
                >
                  {openSections.flow_control ? (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-600" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
                  )}
                  <span>Flow Control</span>
                </button>
                {openSections.flow_control && (
                  <div className="mt-2 space-y-2.5 pl-1">
                    {flowControls.map((mod) => (
                      <button
                        key={mod.kind}
                        type="button"
                        onClick={() => onAddNode(mod.kind)}
                        className="w-full flex items-start gap-3 p-1.5 rounded-2xl hover:bg-white/60 transition-colors text-left cursor-pointer"
                      >
                        <span className="w-9 h-9 rounded-full bg-white shadow-xs flex items-center justify-center text-zinc-900 shrink-0 mt-0.5">
                          {renderNodeIcon(mod.kind, 'w-4 h-4')}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-zinc-900 leading-tight">
                            {mod.title}
                          </div>
                          <div className="text-[11.5px] text-zinc-500 leading-snug mt-0.5">
                            {mod.description}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Accordion 2: Tools (Expanded by default matching reference image) */}
              <div>
                <button
                  type="button"
                  onClick={() => toggleSection('tools')}
                  className="w-full flex items-center gap-2 py-1.5 text-left text-[13.5px] font-semibold text-zinc-900 cursor-pointer"
                >
                  {openSections.tools ? (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-600" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
                  )}
                  <span>Tools</span>
                </button>

                {openSections.tools && (
                  <div className="mt-2 space-y-3 pl-1">
                    {triggers.length > 0 && (
                      <div>
                        <div className="text-[10px] font-semibold tracking-wider text-zinc-400 mb-2 pl-1">
                          TRIGGERS
                        </div>
                        <div className="space-y-2.5">
                          {triggers.map((mod) => (
                            <button
                              key={mod.kind}
                              type="button"
                              onClick={() => onAddNode(mod.kind)}
                              className="w-full flex items-start gap-3 p-1.5 rounded-2xl hover:bg-white/60 transition-colors text-left cursor-pointer"
                            >
                              <span className="w-9 h-9 rounded-full bg-white shadow-xs flex items-center justify-center text-zinc-900 shrink-0 mt-0.5">
                                {renderNodeIcon(mod.kind, 'w-4 h-4')}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[13px] font-semibold text-zinc-900 leading-tight">
                                  {mod.title}
                                </div>
                                <div className="text-[11.5px] text-zinc-500 leading-snug mt-0.5">
                                  {mod.description}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {actions.length > 0 && (
                      <div>
                        <div className="text-[10px] font-semibold tracking-wider text-zinc-400 mb-2 pl-1">
                          ACTIONS
                        </div>
                        <div className="space-y-2.5">
                          {actions.map((mod) => (
                            <button
                              key={mod.kind}
                              type="button"
                              onClick={() => onAddNode(mod.kind)}
                              className="w-full flex items-start gap-3 p-1.5 rounded-2xl hover:bg-white/60 transition-colors text-left cursor-pointer"
                            >
                              <span className="w-9 h-9 rounded-full bg-white shadow-xs flex items-center justify-center text-zinc-900 shrink-0 mt-0.5">
                                {renderNodeIcon(mod.kind, 'w-4 h-4')}
                              </span>
                              <div className="min-w-0">
                                <div className="text-[13px] font-semibold text-zinc-900 leading-tight">
                                  {mod.title}
                                </div>
                                <div className="text-[11.5px] text-zinc-500 leading-snug mt-0.5">
                                  {mod.description}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* RustFS Storage section */}
              <div>
                <button
                  type="button"
                  onClick={() => toggleSection('storage')}
                  className="w-full flex items-center gap-2 py-1.5 text-left text-[13.5px] font-semibold text-zinc-900 cursor-pointer"
                >
                  {openSections.storage ? (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-600" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
                  )}
                  <span>RustFS Storage</span>
                </button>
                {openSections.storage && (
                  <div className="mt-1.5 space-y-2 pl-1">
                    {storages.map((mod) => (
                      <button
                        key={mod.kind}
                        type="button"
                        onClick={() => onAddNode(mod.kind)}
                        className="w-full flex items-start gap-3 p-1.5 rounded-2xl hover:bg-white/60 transition-colors text-left cursor-pointer"
                      >
                        <span className="w-9 h-9 rounded-full bg-white shadow-xs flex items-center justify-center text-zinc-900 shrink-0 mt-0.5">
                          {renderNodeIcon(mod.kind, 'w-4 h-4')}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-zinc-900 leading-tight">
                            {mod.title}
                          </div>
                          <div className="text-[11.5px] text-zinc-500 leading-snug mt-0.5">
                            {mod.description}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Inline AI Help Expansion (Full Graph Context + Apply to Canvas) */}
          {aiHelpOpen && (
            <div className="mt-4 bg-white rounded-2xl p-3 border border-black/[0.06] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="block text-[12px] font-semibold text-zinc-900 truncate">
                    AI Pipeline Architect
                  </span>
                  <span className="block text-[10.5px] text-zinc-400 tabular-nums">
                    Reads {nodes.length} nodes · {edges.length} edges
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {aiMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAiMessages([])}
                      className="text-[11px] text-zinc-400 hover:text-zinc-800 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAiHelpOpen(false)}
                    className="text-[11px] text-zinc-500 hover:text-zinc-900 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>

              {aiMessages.length > 0 && (
                <div className="max-h-[270px] overflow-y-auto scrapedia-scroll space-y-2 pr-0.5">
                  {aiMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-xl p-2.5 text-[11.5px] leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-[#111214] text-white ml-4'
                          : msg.isError
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-[#F8F9FA] text-zinc-700 border border-black/[0.05]'
                      }`}
                    >
                      <div className="whitespace-pre-line">{msg.text}</div>

                      {msg.role === 'assistant' &&
                        msg.suggestedChanges &&
                        msg.suggestedChanges.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-black/[0.06] space-y-1.5">
                            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-zinc-500">
                              Recommended Canvas Changes ({msg.suggestedChanges.length})
                            </div>
                            {msg.suggestedChanges.map((chg, idx) => {
                              const patchKeys = Object.entries(chg.configPatch || {})
                                .slice(0, 3)
                                .map(([k, v]) => `${k}: ${String(v)}`)
                                .join(' · ');
                              return (
                                <div
                                  key={`${msg.id}_chg_${idx}`}
                                  className="bg-white rounded-lg p-2 border border-black/[0.06] space-y-0.5"
                                >
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="text-[11px] font-semibold text-zinc-900">
                                      {chg.action === 'add' ? '+ Add ' : 'Update '}
                                      {chg.nodeKind}
                                    </span>
                                    {onApplyAiSuggestions && !msg.applied && (
                                      <button
                                        type="button"
                                        onClick={() => onApplyAiSuggestions([chg])}
                                        className="px-2 py-0.5 rounded-md bg-[#F4F5F5] hover:bg-zinc-200 text-[10.5px] font-medium text-zinc-800 cursor-pointer shrink-0"
                                      >
                                        Apply
                                      </button>
                                    )}
                                  </div>
                                  <div className="text-[10.5px] text-zinc-500">{chg.reason}</div>
                                  {patchKeys && (
                                    <div className="text-[10px] font-mono text-zinc-400 truncate">
                                      {patchKeys}
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            {onApplyAiSuggestions && (
                              <button
                                type="button"
                                disabled={msg.applied}
                                onClick={() => {
                                  onApplyAiSuggestions(msg.suggestedChanges || []);
                                  setAiMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id ? { ...m, applied: true } : m
                                    )
                                  );
                                }}
                                className={`w-full mt-1 py-1.5 px-3 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                  msg.applied
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                                    : 'bg-[#111214] hover:bg-zinc-800 text-white'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5" />
                                {msg.applied
                                  ? 'Applied to Canvas'
                                  : `Apply All (${msg.suggestedChanges.length}) to Canvas`}
                              </button>
                            )}
                          </div>
                        )}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !aiLoading) {
                      e.preventDefault();
                      void askAiHelp();
                    }
                  }}
                  placeholder={`Ask about "${targetClass}" flow...`}
                  className="flex-1 bg-[#F4F5F5] rounded-xl px-2.5 py-1.5 text-[12px] text-zinc-900 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={() => void askAiHelp()}
                  className="px-3 py-1.5 rounded-xl bg-[#111214] text-white text-[11.5px] font-medium hover:bg-zinc-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {aiLoading ? '...' : 'Suggest'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom AI Help Pill (matches reference image 1:1) */}
        <div className="pt-3 shrink-0">
          <div className="ai-help-halo p-[2px] rounded-full shadow-[0_2px_10px_rgba(0,0,0,0.04)]">
            <button
              type="button"
              onClick={() => {
                const nextOpen = !aiHelpOpen;
                setAiHelpOpen(nextOpen);
                if (nextOpen && aiMessages.length === 0 && !aiLoading) {
                  void askAiHelp('');
                }
              }}
              className="w-full bg-white/95 hover:bg-white rounded-full px-3.5 py-2 flex items-center justify-between transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-1 text-[13px] font-semibold text-zinc-900">
                <span>AI</span>
                <Sparkles className="w-3.5 h-3.5 text-zinc-900 fill-zinc-900" />
                <span>Help</span>
              </span>
              <span className="bg-[#18181B] text-white text-[10px] font-medium px-2 py-0.5 rounded-full leading-tight">
                {geminiConfigured ? 'context' : 'beta'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
