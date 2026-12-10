import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  FolderGit2,
  GitBranch,
  Images,
  Layers,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import {
  buildProjectFlowGraph,
  buildProjectRustfsPrefix,
  PIPELINE_PRESETS,
  PipelinePreset,
} from '../data/defaultPipeline';
import {
  CrawlMode,
  DetectorMode,
  PipelineSummary,
  SamModelOption,
} from '../types/scrapedia';

interface ProjectsViewProps {
  projects: PipelineSummary[];
  activeProjectId?: number;
  authToken?: string | null;
  geminiConfigured: boolean;
  defaultRustfsBucket: string;
  onOpenProjectStudio: (project: PipelineSummary) => void;
  onOpenProjectGallery: (project: PipelineSummary) => void;
  onCreateProject: (payload: {
    name: string;
    targetClass: string;
    targetCount: number;
    activeVersion: string;
    nodesJson: ReturnType<typeof buildProjectFlowGraph>['nodes'];
    edgesJson: ReturnType<typeof buildProjectFlowGraph>['edges'];
    strategyConfigJson: Record<string, unknown>;
  }) => Promise<void>;
  onDeleteProject: (projectId: number) => Promise<void>;
  onCreateProjectVersion: (projectId: number, version: string) => Promise<void>;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  activeProjectId,
  authToken,
  geminiConfigured,
  defaultRustfsBucket,
  onOpenProjectStudio,
  onOpenProjectGallery,
  onCreateProject,
  onDeleteProject,
  onCreateProjectVersion,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [versionInputFor, setVersionInputFor] = useState<number | null>(null);
  const [newVersionText, setNewVersionText] = useState('');

  // Project Setup & Flow Generator Form State
  const [name, setName] = useState('Forklift Object Detection');
  const [targetClass, setTargetClass] = useState('forklift');
  const [searchQuery, setSearchQuery] = useState('forklift');
  const [crawlMode, setCrawlMode] = useState<CrawlMode>('searxng');
  const [searxngUrl, setSearxngUrl] = useState('');
  const [searxngEngines, setSearxngEngines] = useState('');
  const [searxTesting, setSearxTesting] = useState(false);
  const [searxStatusText, setSearxStatusText] = useState<string | null>(null);
  const [seedUrlsText, setSeedUrlsText] = useState('');
  const [localFolderPath, setLocalFolderPath] = useState('/content/drive/MyDrive/raw_images');
  const [targetCount, setTargetCount] = useState(500);
  const [batchSize, setBatchSize] = useState(12);
  const [maxIterations, setMaxIterations] = useState(8);
  const [strategyMode, setStrategyMode] = useState<
    'multi_angle_industrial' | 'diverse_context' | 'strict_single_query'
  >('multi_angle_industrial');
  const [resizeWidth, setResizeWidth] = useState(640);
  const [resizeHeight, setResizeHeight] = useState(640);
  const [cropMode, setCropMode] = useState<'letterbox' | 'sam_bbox_crop' | 'center_crop'>(
    'letterbox'
  );
  const [blurThreshold, setBlurThreshold] = useState(110);
  const [detectorMode, setDetectorMode] = useState<DetectorMode>('local_python_worker');
  const [samModel, setSamModel] = useState<SamModelOption>('auto');
  const [hfToken, setHfToken] = useState('');
  const [hfChecking, setHfChecking] = useState(false);
  const [hfStatusText, setHfStatusText] = useState<string | null>(null);
  const [samConfidenceThreshold, setSamConfidenceThreshold] = useState(0.50);
  const [colabWorkerUrl, setColabWorkerUrl] = useState('');
  const [annotationFormat, setAnnotationFormat] = useState<'yolo_txt' | 'coco_json' | 'both'>(
    'yolo_txt'
  );
  const [version, setVersion] = useState('v1');
  const [rustfsBucket, setRustfsBucket] = useState(defaultRustfsBucket || 'scrapedia-datasets');

  const filteredProjects = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.targetClass.toLowerCase().includes(q) ||
        (p.activeVersion || 'v1').toLowerCase().includes(q)
    );
  }, [projects, searchTerm]);

  const structuredPrefixPreview = useMemo(
    () => buildProjectRustfsPrefix(name || targetClass || 'project', version || 'v1'),
    [name, targetClass, version]
  );

  const openWizardWithPreset = (preset?: PipelinePreset) => {
    if (preset) {
      setName(preset.name);
      setTargetClass(preset.targetClass);
      setSearchQuery(preset.searchQuery);
      setTargetCount(preset.targetCount);
      setStrategyMode(preset.strategyMode);
    }
    setRustfsBucket(defaultRustfsBucket || 'scrapedia-datasets');
    setVersion('v1');
    setWizardOpen(true);
  };

  const handleGenerateFlow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !targetClass.trim()) return;
    setCreating(true);
    try {
      const cleanVersion = version.trim().replace(/[^a-zA-Z0-9._-]+/g, '') || 'v1';
      const { nodes, edges } = buildProjectFlowGraph({
        name: name.trim(),
        targetClass: targetClass.trim(),
        searchQuery: (searchQuery || targetClass).trim(),
        crawlMode,
        searxngUrl: searxngUrl.trim(),
        searxngEngines: searxngEngines.trim(),
        seedUrlsText,
        localFolderPath,
        targetCount,
        batchSize,
        maxIterations,
        strategyMode,
        resizeWidth,
        resizeHeight,
        cropMode,
        blurThreshold,
        detectorMode,
        samModel,
        samConfidenceThreshold,
        colabWorkerUrl: colabWorkerUrl.trim(),
        annotationFormat,
        rustfsBucket: rustfsBucket.trim() || defaultRustfsBucket || 'scrapedia-datasets',
        version: cleanVersion,
      });

      const nodesWithRuntimeToken = hfToken.trim()
        ? nodes.map((n) =>
            n.kind === 'sam_detect' ? { ...n, config: { ...n.config, hfToken: hfToken.trim() } } : n
          )
        : nodes;

      await onCreateProject({
        name: name.trim(),
        targetClass: targetClass.trim(),
        targetCount,
        activeVersion: cleanVersion,
        nodesJson: nodesWithRuntimeToken,
        edgesJson: edges,
        strategyConfigJson: {
          crawlMode,
          searxngUrl: searxngUrl.trim(),
          searxngEngines: searxngEngines.trim(),
          searchQuery: (searchQuery || targetClass).trim(),
          targetClass: targetClass.trim(),
          targetCount,
          batchSize,
          maxIterations,
          strategyMode,
          resizeWidth,
          resizeHeight,
          cropMode,
          blurThreshold,
          detectorMode,
          samModel,
          samConfidenceThreshold,
          annotationFormat,
        },
      });
      setWizardOpen(false);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex-1 h-full flex flex-col bg-[#FAFAFA] overflow-hidden">
      {/* Top Bar */}
      <header className="px-7 py-5 bg-white border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div>
          <h1 className="text-[20px] font-semibold text-zinc-900 tracking-tight">
            Dataset Projects
          </h1>
          <p className="text-[12.5px] text-zinc-500 mt-0.5 tabular-nums">
            {projects.length} {projects.length === 1 ? 'project' : 'projects'} · Configure crawling
            strategy, dataset version, and generate visual pipelines
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter projects..."
              className="bg-[#F4F5F5] rounded-xl pl-9 pr-3.5 py-2 text-[13px] text-zinc-900 placeholder:text-zinc-500 border border-black/[0.04] focus:outline-none focus:ring-2 focus:ring-zinc-900/15 w-56"
            />
          </div>

          <button
            type="button"
            onClick={() => openWizardWithPreset()}
            className="px-4 py-2 rounded-xl bg-[#111214] hover:bg-zinc-800 text-white text-[13px] font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            New Project
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-7 space-y-8 scrapedia-scroll">
        {/* Project Cards Grid */}
        {filteredProjects.length === 0 ? (
          <div className="bg-white rounded-[24px] border border-black/[0.06] p-12 text-center max-w-xl mx-auto space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#ECEEED] text-zinc-800 flex items-center justify-center mx-auto">
              <FolderGit2 className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-[16px] font-semibold text-zinc-900">
                {projects.length === 0 ? 'Create your first dataset project' : 'No matching projects'}
              </h2>
              <p className="text-[13px] text-zinc-500 leading-relaxed">
                {projects.length === 0
                  ? 'Define your target object class, crawling source, loop strategy, and SAM 3.1 quality thresholds to auto-generate a ready-to-run flow canvas.'
                  : 'Try adjusting your project search filter or create a new dataset project.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openWizardWithPreset()}
              className="px-5 py-2.5 rounded-xl bg-[#111214] hover:bg-zinc-800 text-white text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Setup Project &amp; Generate Flow
            </button>
          </div>
        ) : (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-zinc-700">Your Workspace Projects</h2>
              <span className="text-[12px] text-zinc-500 tabular-nums">
                Versioned per project · Structured RustFS storage
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredProjects.map((project) => {
                const counts = project.itemCounts || {
                  total: 0,
                  passed: 0,
                  rejected: 0,
                  uploaded: 0,
                };
                const activeVer = project.activeVersion || 'v1';
                const versions = project.versionsJson?.length ? project.versionsJson : [activeVer];
                const isActive = activeProjectId === project.id;
                const rustfsPath = buildProjectRustfsPrefix(project.name, activeVer);
                const nextVerNum =
                  versions.reduce((max, v) => {
                    const m = /^v(\d+)$/i.exec(v);
                    return m ? Math.max(max, Number(m[1])) : max;
                  }, 1) + 1;

                return (
                  <div
                    key={project.id}
                    className={`bg-white rounded-[20px] border p-5 flex flex-col justify-between gap-4 transition-colors ${
                      isActive ? 'border-zinc-900' : 'border-black/[0.07] hover:border-zinc-300'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="text-[15.5px] font-semibold text-zinc-900 truncate">
                              {project.name}
                            </h3>
                          </div>
                          <div className="text-[12px] text-zinc-500 mt-0.5 flex items-center gap-1.5 tabular-nums">
                            <span className="font-medium text-zinc-700">{project.targetClass}</span>
                            <span aria-hidden="true">·</span>
                            <span>Target {project.targetCount} imgs</span>
                            <span aria-hidden="true">·</span>
                            <span>Active {activeVer}</span>
                          </div>
                        </div>

                        {confirmDeleteId === project.id ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={deletingId === project.id}
                              onClick={async () => {
                                setDeletingId(project.id);
                                try {
                                  await onDeleteProject(project.id);
                                  setConfirmDeleteId(null);
                                } finally {
                                  setDeletingId(null);
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-medium hover:bg-rose-700 cursor-pointer"
                            >
                              {deletingId === project.id ? '...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded-lg bg-zinc-100 text-zinc-600 text-[11px] hover:bg-zinc-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            title="Delete project & dataset"
                            onClick={() => setConfirmDeleteId(project.id)}
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Tabular Stats Row */}
                      <div className="grid grid-cols-3 gap-2 py-2.5 border-y border-black/[0.05] text-[12px] tabular-nums">
                        <div>
                          <div className="text-zinc-400 text-[11px]">Approved</div>
                          <div className="font-semibold text-[#16A34A]">{counts.passed}</div>
                        </div>
                        <div>
                          <div className="text-zinc-400 text-[11px]">Rejected</div>
                          <div className="font-semibold text-[#DC2626]">{counts.rejected}</div>
                        </div>
                        <div>
                          <div className="text-zinc-400 text-[11px]">RustFS</div>
                          <div className="font-semibold text-zinc-900">{counts.uploaded}</div>
                        </div>
                      </div>

                      {/* Versioning & Structured Prefix */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11.5px]">
                          <span className="text-zinc-500 flex items-center gap-1.5">
                            <GitBranch className="w-3.5 h-3.5 text-zinc-400" />
                            Versions ({versions.length})
                          </span>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={activeVer}
                              onChange={(e) => onCreateProjectVersion(project.id, e.target.value)}
                              className="bg-[#F4F5F5] rounded-lg px-2 py-1 text-[11.5px] font-medium text-zinc-800 border border-black/[0.05] cursor-pointer"
                            >
                              {versions.map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                if (versionInputFor === project.id) {
                                  setVersionInputFor(null);
                                } else {
                                  setNewVersionText(`v${nextVerNum}`);
                                  setVersionInputFor(project.id);
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-[#F4F5F5] hover:bg-zinc-200 text-[11px] font-medium text-zinc-700 cursor-pointer"
                            >
                              + Ver
                            </button>
                          </div>
                        </div>

                        {versionInputFor === project.id && (
                          <div className="flex items-center gap-1.5 pt-1">
                            <input
                              type="text"
                              value={newVersionText}
                              onChange={(e) => setNewVersionText(e.target.value)}
                              placeholder="v2"
                              className="flex-1 bg-[#F4F5F5] rounded-lg px-2.5 py-1 text-[12px] font-mono border border-black/[0.06]"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                if (!newVersionText.trim()) return;
                                await onCreateProjectVersion(project.id, newVersionText.trim());
                                setVersionInputFor(null);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#111214] text-white text-[11px] font-medium cursor-pointer"
                            >
                              Create
                            </button>
                          </div>
                        )}

                        <div className="text-[11px] font-mono text-zinc-400 truncate">
                          {rustfsPath}
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onOpenProjectStudio(project)}
                        className="flex-1 py-2 px-3 rounded-xl bg-[#111214] hover:bg-zinc-800 text-white text-[12.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Workflow className="w-3.5 h-3.5" />
                        Open Studio
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProjectGallery(project)}
                        className="py-2 px-3 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-zinc-800 text-[12.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Images className="w-3.5 h-3.5" />
                        Gallery
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Quick-Start Strategy Templates */}
        <section className="space-y-3">
          <h2 className="text-[13px] font-semibold text-zinc-700">
            Quick-Start Dataset Templates
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {PIPELINE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => openWizardWithPreset(preset)}
                className="bg-white rounded-[18px] border border-black/[0.06] hover:border-zinc-900 p-4 text-left transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="w-8 h-8 rounded-xl bg-[#ECEEED] text-zinc-800 flex items-center justify-center">
                    <Layers className="w-4 h-4" />
                  </span>
                  <ArrowRight className="w-4 h-4 text-zinc-300 group-hover:text-zinc-900 transition-colors" />
                </div>
                <div className="text-[13.5px] font-semibold text-zinc-900 mt-3 truncate">
                  {preset.name}
                </div>
                <div className="text-[11.5px] text-zinc-500 mt-0.5 tabular-nums">
                  {preset.targetClass} · {preset.targetCount} target imgs
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Create Project & Generate Flow Wizard Modal */}
      {wizardOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-black/[0.08]">
            <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between">
              <div>
                <h2 className="text-[16.5px] font-semibold text-zinc-900">
                  Setup Project &amp; Generate Flow
                </h2>
                <p className="text-[12px] text-zinc-500">
                  Configure target class, crawling source, loop strategy, and SAM 3.1 gates before generating the visual pipeline
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWizardOpen(false)}
                className="p-2 rounded-full hover:bg-zinc-100 text-zinc-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleGenerateFlow}
              className="flex-1 overflow-y-auto p-6 space-y-5 scrapedia-scroll"
            >
              {/* Section 1: Project Identity & Version */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                    Project Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Warehouse Forklift Dataset"
                    className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                    Target Object Class
                  </label>
                  <input
                    type="text"
                    required
                    value={targetClass}
                    onChange={(e) => {
                      const v = e.target.value;
                      setTargetClass(v);
                      setSearchQuery(v);
                    }}
                    placeholder="forklift"
                    className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                    Initial Version
                  </label>
                  <input
                    type="text"
                    required
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                    placeholder="v1"
                    className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] font-mono border border-black/[0.06]"
                  />
                </div>
              </div>

              {/* Section 2: Crawling Strategy & Search */}
              <div className="pt-3 border-t border-zinc-100 space-y-3">
                <div className="text-[12px] font-semibold text-zinc-900">
                  1. Image Crawling &amp; Loop Strategy
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Crawl Source Mode
                    </label>
                    <select
                      value={crawlMode}
                      onChange={(e) => setCrawlMode(e.target.value as CrawlMode)}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                    >
                      <option value="searxng">
                        SearXNG Metasearch (Local Sandbox · Auto-Hosted)
                      </option>
                      <option value="multi_source_web">
                        Hybrid Web (Local SearXNG + Wikimedia + Openverse)
                      </option>
                      <option value="wikimedia_only">Wikimedia Commons Only (High-Res CC)</option>
                      <option value="openverse_only">Openverse Stock Search Only</option>
                      <option value="seed_urls">Seed URLs / HTTP Directory Index</option>
                      <option value="local_folder_colab">
                        Local Folder / Google Drive (Colab Runner)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Search Query Keyword
                    </label>
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="forklift warehouse outdoor"
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.06]"
                    />
                  </div>
                </div>

                {crawlMode === 'searxng' && (
                  <div className="p-3 rounded-xl bg-[#F4F5F5]/80 border border-black/[0.06] space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                          SearXNG Instance URL (Optional Override)
                        </label>
                        <input
                          type="url"
                          value={searxngUrl}
                          onChange={(e) => setSearxngUrl(e.target.value)}
                          placeholder="Auto: http://127.0.0.1:8888 (Sandbox SearXNG)"
                          className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] font-mono border border-black/[0.06]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                          Engines (Optional)
                        </label>
                        <input
                          type="text"
                          value={searxngEngines}
                          onChange={(e) => setSearxngEngines(e.target.value)}
                          placeholder="google images, bing images, duckduckgo images"
                          className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] font-mono border border-black/[0.06]"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] text-zinc-500">
                        Kosongkan URL untuk memakai <span className="font-mono">SearXNG lokal di sandbox ini</span> (auto-hosted di <span className="font-mono">127.0.0.1:8888</span>).
                      </p>
                      <button
                        type="button"
                        disabled={searxTesting}
                        onClick={async () => {
                          if (!authToken) return;
                          setSearxTesting(true);
                          setSearxStatusText(null);
                          try {
                            const r = await fetch('/api/searxng/test', {
                              method: 'POST',
                              headers: {
                                'Content-Type': 'application/json',
                                Authorization: `Bearer ${authToken}`,
                              },
                              body: JSON.stringify({
                                searxngUrl: searxngUrl.trim() || undefined,
                                searxngEngines: searxngEngines.trim() || undefined,
                              }),
                            });
                            const d = (await r.json()) as { message?: string };
                            setSearxStatusText(d.message || 'Checked SearXNG endpoint.');
                          } catch {
                            setSearxStatusText('Gagal menghubungi endpoint test SearXNG.');
                          } finally {
                            setSearxTesting(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-white border border-black/[0.08] text-[12px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
                      >
                        {searxTesting ? 'Testing...' : 'Test SearXNG JSON API'}
                      </button>
                    </div>
                    {searxStatusText && (
                      <div className="rounded-lg bg-white px-3 py-2 text-[11.5px] text-zinc-700 border border-black/[0.06]">
                        {searxStatusText}
                      </div>
                    )}
                  </div>
                )}

                {crawlMode === 'seed_urls' && (
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Seed Image URLs or Remote Directory Index URLs (one per line)
                    </label>
                    <textarea
                      rows={3}
                      value={seedUrlsText}
                      onChange={(e) => setSeedUrlsText(e.target.value)}
                      placeholder="https://example.com/raw-images/&#10;https://example.com/photo1.jpg"
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                    />
                  </div>
                )}

                {crawlMode === 'local_folder_colab' && (
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Local / Google Drive Input Folder Path (used in Colab Runner)
                    </label>
                    <input
                      type="text"
                      value={localFolderPath}
                      onChange={(e) => setLocalFolderPath(e.target.value)}
                      placeholder="/content/drive/MyDrive/raw_images"
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[12.5px] font-mono border border-black/[0.06]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Target Dataset Size
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={10000}
                      value={targetCount}
                      onChange={(e) => setTargetCount(Number(e.target.value))}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Batch per Run
                    </label>
                    <input
                      type="number"
                      min={3}
                      max={24}
                      value={batchSize}
                      onChange={(e) => setBatchSize(Number(e.target.value))}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Max Loop Rounds
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={maxIterations}
                      onChange={(e) => setMaxIterations(Number(e.target.value))}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Loop Strategy
                    </label>
                    <select
                      value={strategyMode}
                      onChange={(e) =>
                        setStrategyMode(e.target.value as typeof strategyMode)
                      }
                      className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                    >
                      <option value="multi_angle_industrial">Multi-Angle Industrial</option>
                      <option value="diverse_context">Diverse Context</option>
                      <option value="strict_single_query">Strict Single Query</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 3: OpenCV & SAM 3.1 Quality Gate */}
              <div className="pt-3 border-t border-zinc-100 space-y-3">
                <div className="text-[12px] font-semibold text-zinc-900">
                  2. OpenCV Preprocess &amp; SAM 3.1 Quality Gate
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Resize W×H
                    </label>
                    <select
                      value={`${resizeWidth}x${resizeHeight}`}
                      onChange={(e) => {
                        const [w, h] = e.target.value.split('x').map(Number);
                        setResizeWidth(w);
                        setResizeHeight(h);
                      }}
                      className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12.5px] tabular-nums border border-black/[0.06]"
                    >
                      <option value="640x640">640 × 640 (YOLO)</option>
                      <option value="512x512">512 × 512</option>
                      <option value="1024x1024">1024 × 1024 (HD)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Crop Mode
                    </label>
                    <select
                      value={cropMode}
                      onChange={(e) => setCropMode(e.target.value as typeof cropMode)}
                      className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                    >
                      <option value="letterbox">Letterbox Pad</option>
                      <option value="sam_bbox_crop">SAM BBox Crop</option>
                      <option value="center_crop">Center Crop</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Min Blur Variance
                    </label>
                    <input
                      type="number"
                      min={20}
                      max={400}
                      value={blurThreshold}
                      onChange={(e) => setBlurThreshold(Number(e.target.value))}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Min SAM Score
                    </label>
                    <input
                      type="number"
                      step={0.02}
                      min={0.5}
                      max={0.98}
                      value={samConfidenceThreshold}
                      onChange={(e) => setSamConfidenceThreshold(Number(e.target.value))}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Execution Engine
                    </label>
                    <select
                      value={detectorMode}
                      onChange={(e) => setDetectorMode(e.target.value as DetectorMode)}
                      className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                    >
                      <option value="local_python_worker">
                        Local Python GPU Worker (Direct · No URL)
                      </option>
                      <option value="colab_sam3_cuda">Remote Colab Worker URL (ngrok / HTTP)</option>
                      <option value="gemini_vision" disabled={!geminiConfigured}>
                        Gemini Vision Object Gate {!geminiConfigured ? '(No Key)' : ''}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      SAM_MODEL (Instance Segmentation Mask Model)
                    </label>
                    <select
                      value={samModel}
                      onChange={(e) => setSamModel(e.target.value as SamModelOption)}
                      className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12px] font-mono border border-black/[0.06]"
                    >
                      <option value="auto">
                        auto (sam2.1_l.pt on VRAM ≥ 4GB / MPS; ~2–4 GB VRAM)
                      </option>
                      <option value="sam3.1_multiplex.pt">
                        sam3.1_multiplex.pt (SAM 3.1 Ultralytics · Multiplex)
                      </option>
                      <option value="sam3.pt">
                        sam3.pt (SAM 3 Promptable Concept Segmentation)
                      </option>
                      <option value="sam2.1_l.pt">
                        sam2.1_l.pt (SAM 2.1 Large · No HF Token)
                      </option>
                      <option value="sam2.1_b.pt">sam2.1_b.pt (SAM 2.1 Base+)</option>
                      <option value="sam2.1_t.pt">sam2.1_t.pt (SAM 2.1 Tiny)</option>
                    </select>
                  </div>
                </div>

                {detectorMode !== 'gemini_vision' && (
                  <div className="bg-[#F8F9FA] rounded-xl p-3 border border-black/[0.05] space-y-2">
                    <p className="text-[11px] text-zinc-600 leading-relaxed">
                      SAM 3 (FP16 ~4 GB VRAM, muat di Colab T4 15GB &amp; GPU ≥ 6GB) menjalankan Promptable Concept Segmentation langsung dari prompt kelas. SAM 2.1 Large (~2–4 GB VRAM) berjalan tanpa token HF.
                    </p>
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        HF_TOKEN (Optional · Required for Gated SAM 3)
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="password"
                          autoComplete="off"
                          value={hfToken}
                          onChange={(e) => {
                            setHfStatusText(null);
                            setHfToken(e.target.value);
                          }}
                          placeholder="hf_... (hanya perlu jika download facebook/sam3 atau sam3.pt)"
                          className="flex-1 bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                        />
                        <button
                          type="button"
                          disabled={hfChecking || !authToken}
                          onClick={async () => {
                            if (!authToken) return;
                            setHfChecking(true);
                            setHfStatusText(null);
                            try {
                              const r = await fetch('/api/sam/hf-status', {
                                method: 'POST',
                                headers: {
                                  'Content-Type': 'application/json',
                                  Authorization: `Bearer ${authToken}`,
                                },
                                body: JSON.stringify({ hfToken: hfToken || undefined }),
                              });
                              const d = (await r.json()) as { summary?: string };
                              setHfStatusText(d.summary || 'Checked Hugging Face status.');
                            } catch {
                              setHfStatusText('Failed to check Hugging Face SAM 3 / 3.1 status.');
                            } finally {
                              setHfChecking(false);
                            }
                          }}
                          className="px-3.5 py-2 rounded-xl bg-white border border-black/[0.08] hover:bg-zinc-50 text-[12px] font-medium text-zinc-800 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                          {hfChecking ? 'Checking...' : 'Check SAM 3 / 3.1 Status'}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[11px] text-zinc-500 leading-relaxed">
                        Meta membatasi repo SAM 3 / SAM 3.1 sebagai <strong>gated model</strong>. Ajukan &amp; pantau persetujuan di{' '}
                        <a
                          href="https://huggingface.co/facebook/sam3"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline text-zinc-800"
                        >
                          facebook/sam3
                        </a>
                        ,{' '}
                        <a
                          href="https://huggingface.co/facebook/sam3.1"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline text-zinc-800"
                        >
                          facebook/sam3.1
                        </a>
                        , atau{' '}
                        <a
                          href="https://huggingface.co/settings/gated-repos"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline text-zinc-800"
                        >
                          Gated Repos Status
                        </a>
                        , lalu buat token Read di{' '}
                        <a
                          href="https://huggingface.co/settings/tokens"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline text-zinc-800"
                        >
                          HF Tokens
                        </a>
                        .
                      </p>
                      {hfStatusText && (
                        <div className="mt-1.5 text-[11px] font-medium text-zinc-800 bg-white border border-black/[0.06] rounded-lg px-2.5 py-1.5">
                          {hfStatusText}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {detectorMode === 'colab_sam3_cuda' && (
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Remote Colab Worker URL
                    </label>
                    <input
                      type="url"
                      value={colabWorkerUrl}
                      onChange={(e) => setColabWorkerUrl(e.target.value)}
                      placeholder="https://xxxx.ngrok-free.app"
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                    />
                  </div>
                )}
              </div>

              {/* Section 4: Export & Structured RustFS Path */}
              <div className="pt-3 border-t border-zinc-100 space-y-3">
                <div className="text-[12px] font-semibold text-zinc-900">
                  3. Annotation Format &amp; Structured RustFS Output
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Annotation Format
                    </label>
                    <select
                      value={annotationFormat}
                      onChange={(e) =>
                        setAnnotationFormat(e.target.value as typeof annotationFormat)
                      }
                      className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                    >
                      <option value="yolo_txt">YOLO v8/v11 (.txt)</option>
                      <option value="coco_json">COCO JSON (instances.json)</option>
                      <option value="both">Both (YOLO + COCO)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      RustFS Bucket
                    </label>
                    <input
                      type="text"
                      value={rustfsBucket}
                      onChange={(e) => setRustfsBucket(e.target.value)}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[12.5px] font-mono border border-black/[0.06]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Auto-Managed RustFS Prefix
                    </label>
                    <div className="w-full bg-zinc-100 rounded-xl px-3 py-2 text-[12px] font-mono text-zinc-600 truncate border border-black/[0.04]">
                      {structuredPrefixPreview}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-2.5 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setWizardOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-[13px] font-medium text-zinc-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2 rounded-xl bg-[#111214] hover:bg-zinc-800 text-white text-[13px] font-medium flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <Workflow className="w-4 h-4" />
                  {creating ? 'Generating Flow...' : 'Generate Flow & Open Studio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
