import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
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
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [creating, setCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [versionInputFor, setVersionInputFor] = useState<number | null>(null);
  const [newVersionText, setNewVersionText] = useState('');

  // Optional Stage Toggles (let user skip or enable optional pipeline nodes)
  const [includeWatermarkFilter, setIncludeWatermarkFilter] = useState(false);
  const [includePreprocess, setIncludePreprocess] = useState(true);
  const [includeLoop, setIncludeLoop] = useState(true);
  const [includeSam, setIncludeSam] = useState(true);
  const [includeQualityGate, setIncludeQualityGate] = useState(true);
  const [includeActiveLearning, setIncludeActiveLearning] = useState(false);
  const [reviewMinConfidence, setReviewMinConfidence] = useState(0.4);
  const [includeAugmentation, setIncludeAugmentation] = useState(false);
  const [augmentMultiplier, setAugmentMultiplier] = useState(2);
  const [includeYoloPack, setIncludeYoloPack] = useState(true);
  const [includeDatasetSplit, setIncludeDatasetSplit] = useState(false);
  const [trainRatio, setTrainRatio] = useState(80);
  const [valRatio, setValRatio] = useState(15);
  const [testRatio, setTestRatio] = useState(5);
  const [includeRustfsUpload, setIncludeRustfsUpload] = useState(true);
  const [includeArchiveExport, setIncludeArchiveExport] = useState(false);
  const [huggingfaceDatasetRepo, setHuggingfaceDatasetRepo] = useState('');
  const [exportWebhookUrl, setExportWebhookUrl] = useState('');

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
    setIncludeWatermarkFilter(false);
    setIncludePreprocess(true);
    setIncludeLoop(true);
    setIncludeSam(true);
    setIncludeQualityGate(true);
    setIncludeActiveLearning(false);
    setReviewMinConfidence(0.4);
    setIncludeAugmentation(false);
    setAugmentMultiplier(2);
    setIncludeYoloPack(true);
    setIncludeDatasetSplit(false);
    setTrainRatio(80);
    setValRatio(15);
    setTestRatio(5);
    setIncludeRustfsUpload(true);
    setIncludeArchiveExport(false);
    setHuggingfaceDatasetRepo('');
    setExportWebhookUrl('');
    setWizardStep(1);
    setRustfsBucket(defaultRustfsBucket || 'scrapedia-datasets');
    setVersion('v1');
    setWizardOpen(true);
  };

  const handleGenerateFlow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !targetClass.trim()) return;
    if (wizardStep < 4) {
      setWizardStep((prev) => (prev < 4 ? ((prev + 1) as 1 | 2 | 3 | 4) : prev));
      return;
    }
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
        includeWatermarkFilter,
        includePreprocess,
        includeLoop,
        includeSam,
        includeQualityGate,
        includeActiveLearning,
        reviewMinConfidence,
        includeAugmentation,
        augmentMultiplier,
        includeYoloPack,
        includeDatasetSplit,
        trainRatio,
        valRatio,
        testRatio,
        includeRustfsUpload,
        includeArchiveExport,
        huggingfaceDatasetRepo: huggingfaceDatasetRepo.trim() || undefined,
        exportWebhookUrl: exportWebhookUrl.trim() || undefined,
      });

      const nodesWithRuntimeToken =
        includeSam && hfToken.trim()
          ? nodes.map((n) =>
              n.kind === 'sam_detect' ? { ...n, config: { ...n.config, hfToken: hfToken.trim() } } : n
            )
          : nodes;

      await onCreateProject({
        name: name.trim(),
        targetClass: targetClass.trim(),
        targetCount: includeLoop ? targetCount : batchSize,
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
          includeWatermarkFilter,
          includePreprocess,
          includeLoop,
          includeSam,
          includeQualityGate,
          includeActiveLearning,
          reviewMinConfidence,
          includeAugmentation,
          augmentMultiplier,
          includeYoloPack,
          includeDatasetSplit,
          trainRatio,
          valRatio,
          testRatio,
          includeRustfsUpload,
          includeArchiveExport,
          huggingfaceDatasetRepo: huggingfaceDatasetRepo.trim() || undefined,
          exportWebhookUrl: exportWebhookUrl.trim() || undefined,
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

      {/* Create Project & Generate Flow 4-Step Wizard Modal */}
      {wizardOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-black/[0.08]">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-[16.5px] font-semibold text-zinc-900">
                  Setup Project &amp; Generate Flow
                </h2>
                <p className="text-[12px] text-zinc-500">
                  Step {wizardStep} of 4 · Pilih hanya fitur &amp; node yang Anda perlukan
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

            {/* 4-Step Interactive Stepper Bar */}
            <div className="px-6 py-3 bg-[#FAFAFA] border-b border-zinc-200 grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
              {[
                { step: 1 as const, label: 'Project & Source' },
                { step: 2 as const, label: 'Extract & Crop' },
                { step: 3 as const, label: 'SAM 3.1 & Gate' },
                { step: 4 as const, label: 'Export & Review' },
              ].map((item) => {
                const isCurrent = wizardStep === item.step;
                const isDone = wizardStep > item.step;
                const canJump =
                  item.step === 1 || (Boolean(name.trim()) && Boolean(targetClass.trim()));
                return (
                  <button
                    key={item.step}
                    type="button"
                    disabled={!canJump}
                    onClick={() => canJump && setWizardStep(item.step)}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-left transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      isCurrent
                        ? 'bg-[#111214] text-white shadow-xs'
                        : isDone
                          ? 'bg-emerald-50 text-emerald-900 border border-emerald-200 hover:bg-emerald-100/70'
                          : 'bg-white text-zinc-600 border border-black/[0.06] hover:bg-zinc-100/80'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 ${
                        isCurrent
                          ? 'bg-white text-[#111214]'
                          : isDone
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-200 text-zinc-700'
                      }`}
                    >
                      {isDone ? <Check className="w-3 h-3" strokeWidth={2.5} /> : item.step}
                    </span>
                    <span className="text-[11.5px] font-medium truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={handleGenerateFlow}
              className="flex-1 flex flex-col min-h-0 overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-6 space-y-5 scrapedia-scroll">
                {/* STEP 1: Project Identity & Crawl Source */}
                {wizardStep === 1 && (
                  <div className="space-y-4">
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

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-100">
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
                      <div className="p-3.5 rounded-xl bg-[#F4F5F5]/80 border border-black/[0.06] space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                              SearXNG Instance URL (Optional)
                            </label>
                            <input
                              type="url"
                              value={searxngUrl}
                              onChange={(e) => setSearxngUrl(e.target.value)}
                              placeholder="Auto: http://127.0.0.1:8888"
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
                              placeholder="google images, bing images"
                              className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] font-mono border border-black/[0.06]"
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[11px] text-zinc-500">
                            Kosongkan URL untuk memakai <span className="font-mono">SearXNG lokal</span> (<span className="font-mono">127.0.0.1:8888</span>).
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
                          Local / Google Drive Input Folder Path (Colab Runner)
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
                  </div>
                )}

                {/* STEP 2: Extract, Loop Strategy & OpenCV Preprocess (with toggles) */}
                {wizardStep === 2 && (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                        Extract &amp; Fetch Stream Batch Size
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        value={batchSize}
                        onChange={(e) => setBatchSize(Number(e.target.value))}
                        className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                      />
                      <p className="text-[11px] text-zinc-500 mt-1">
                        Mengatur batch unduhan stream di <strong>Extract &amp; Fetch</strong> (atau total target single-pass jika Loop Strategy dimatikan).
                      </p>
                    </div>

                    {/* Optional Loop Strategy Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node Loop Strategy
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Matikan jika hanya ingin 1 kali scrape tanpa iterasi query otomatis.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeLoop}
                          onChange={(e) => setIncludeLoop(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeLoop && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-black/[0.05]">
                          <div>
                            <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                              Target Dataset Size
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={10000}
                              value={targetCount}
                              onChange={(e) => setTargetCount(Number(e.target.value))}
                              className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                              Max Loop Iterations
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={100}
                              value={maxIterations}
                              onChange={(e) => setMaxIterations(Number(e.target.value))}
                              className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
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
                              className="w-full bg-white rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                            >
                              <option value="multi_angle_industrial">Multi-Angle Industrial</option>
                              <option value="diverse_context">Diverse Context</option>
                              <option value="strict_single_query">Strict Single Query</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Optional Watermark & Stock Domain Filter Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-2">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node Watermark &amp; Text Filter
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Menyaring gambar stok ber-watermark (Alamy, 123RF, Shutterstock, Getty) &amp; overlay teks sebelum deteksi SAM 3.1.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeWatermarkFilter}
                          onChange={(e) => setIncludeWatermarkFilter(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>
                    </div>

                    {/* Optional OpenCV Preprocess Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node OpenCV Preprocess (Resize &amp; Blur Gate)
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Matikan jika ingin menyimpan gambar resolusi asli tanpa resize/crop &amp; cek blur Laplacian.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includePreprocess}
                          onChange={(e) => setIncludePreprocess(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includePreprocess && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-black/[0.05]">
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
                              className="w-full bg-white rounded-xl px-2.5 py-2 text-[12.5px] tabular-nums border border-black/[0.06]"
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
                              className="w-full bg-white rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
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
                              className="w-full bg-white rounded-xl px-3 py-2 text-[13px] tabular-nums border border-black/[0.06]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* STEP 3: Optional SAM 3.1 Detection & Quality Gate */}
                {wizardStep === 3 && (
                  <div className="space-y-4">
                    {/* Optional SAM 3.1 Detect Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node SAM 3.1 / Vision Detect
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Matikan jika Anda tidak ingin gating deteksi objek SAM 3.1 / bounding box otomatis (misalnya scraping raw images saja).
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeSam}
                          onChange={(e) => setIncludeSam(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeSam && (
                        <div className="space-y-3 pt-2 border-t border-black/[0.05]">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                                Execution Engine
                              </label>
                              <select
                                value={detectorMode}
                                onChange={(e) => setDetectorMode(e.target.value as DetectorMode)}
                                className="w-full bg-white rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                              >
                                <option value="local_python_worker">
                                  Local Python GPU Worker (Direct · No URL)
                                </option>
                                <option value="colab_sam3_cuda">
                                  Remote Colab Worker URL (ngrok / HTTP)
                                </option>
                                <option value="gemini_vision" disabled={!geminiConfigured}>
                                  Gemini Vision Object Gate {!geminiConfigured ? '(No Key)' : ''}
                                </option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                                SAM_MODEL
                              </label>
                              <select
                                value={samModel}
                                onChange={(e) => setSamModel(e.target.value as SamModelOption)}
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
                                <option value="sam2.1_b.pt">sam2.1_b.pt (SAM 2.1 Base+ · Manual)</option>
                                <option value="sam2.1_t.pt">sam2.1_t.pt (SAM 2.1 Tiny · Manual)</option>
                              </select>
                            </div>
                          </div>

                          {detectorMode !== 'gemini_vision' && (
                            <div className="bg-white rounded-xl p-3 border border-black/[0.05] space-y-2">
                              <label className="block text-[11.5px] font-medium text-zinc-700">
                                HF_TOKEN (Wajib untuk SAM 3.1 / SAM 3)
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
                                  placeholder="hf_... (wajib untuk facebook/sam3.1 & sam3.1_multiplex.pt)"
                                  className="flex-1 bg-[#F4F5F5] rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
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
                                  className="px-3.5 py-2 rounded-xl bg-[#F4F5F5] border border-black/[0.08] hover:bg-zinc-200/70 text-[12px] font-medium text-zinc-800 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                                  {hfChecking ? 'Checking...' : 'Check SAM 3 / 3.1'}
                                </button>
                              </div>
                              <p className="text-[11px] text-zinc-500 leading-relaxed">
                                Ajukan akses gated repo di{' '}
                                <a
                                  href="https://huggingface.co/facebook/sam3.1"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="underline text-zinc-800"
                                >
                                  facebook/sam3.1
                                </a>{' '}
                                &amp;{' '}
                                <a
                                  href="https://huggingface.co/facebook/sam3"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="underline text-zinc-800"
                                >
                                  facebook/sam3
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
                                <div className="text-[11px] font-medium text-zinc-800 bg-[#F4F5F5] border border-black/[0.06] rounded-lg px-2.5 py-1.5">
                                  {hfStatusText}
                                </div>
                              )}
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
                                className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Optional Quality Gate Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node Quality Gate
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Matikan jika tidak butuh node filter Quality Gate terpisah.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeQualityGate}
                          onChange={(e) => setIncludeQualityGate(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {(includeQualityGate || includeSam) && (
                        <div className="pt-2 border-t border-black/[0.05]">
                          <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                            Min Detection Confidence ({samConfidenceThreshold.toFixed(2)})
                          </label>
                          <input
                            type="range"
                            min={0.25}
                            max={0.98}
                            step={0.02}
                            value={samConfidenceThreshold}
                            onChange={(e) => setSamConfidenceThreshold(Number(e.target.value))}
                            className="w-full accent-[#111214]"
                          />
                        </div>
                      )}
                    </div>

                    {/* Optional Active Learning Review Gate Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node Active Learning Gate (Review Perbatasan)
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Sampel dengan skor di bawah threshold ({reviewMinConfidence.toFixed(2)} – {samConfidenceThreshold.toFixed(2)}) dikirim ke antrean kurasi manual di Gallery atau verifier sekunder.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeActiveLearning}
                          onChange={(e) => setIncludeActiveLearning(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeActiveLearning && (
                        <div className="pt-2 border-t border-black/[0.05]">
                          <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                            Borderline Review Floor ({reviewMinConfidence.toFixed(2)})
                          </label>
                          <input
                            type="range"
                            min={0.15}
                            max={Math.max(0.2, samConfidenceThreshold - 0.02)}
                            step={0.02}
                            value={reviewMinConfidence}
                            onChange={(e) => setReviewMinConfidence(Number(e.target.value))}
                            className="w-full accent-[#111214]"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* STEP 4: Export, Storage & Flow Review */}
                {wizardStep === 4 && (
                  <div className="space-y-4">
                    {/* Optional Data Augmentation Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node Data Augmentation (Flip, Jitter &amp; Remap BBox)
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Menggandakan variasi dataset yang lolos dengan remap koordinat bounding box otomatis.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeAugmentation}
                          onChange={(e) => setIncludeAugmentation(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeAugmentation && (
                        <div className="pt-2 border-t border-black/[0.05]">
                          <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                            Extra Augmented Variants per Image
                          </label>
                          <select
                            value={augmentMultiplier}
                            onChange={(e) => setAugmentMultiplier(Number(e.target.value))}
                            className="w-full bg-white rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                          >
                            <option value={1}>+1 Variant (Horizontal Flip)</option>
                            <option value={2}>+2 Variants (Flip + Brightness/Contrast)</option>
                            <option value={3}>+3 Variants (Flip + Brightness + Slight Rotation)</option>
                          </select>
                        </div>
                      )}
                    </div>

                    {/* Optional YOLO/COCO Pack Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node YOLO / COCO Labels Pack
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Matikan jika tidak perlu export file label anotasi (`.txt` / `.json`).
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeYoloPack}
                          onChange={(e) => setIncludeYoloPack(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeYoloPack && (
                        <div className="pt-2 border-t border-black/[0.05]">
                          <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                            Annotation Format
                          </label>
                          <select
                            value={annotationFormat}
                            onChange={(e) =>
                              setAnnotationFormat(e.target.value as typeof annotationFormat)
                            }
                            className="w-full bg-white rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.06]"
                          >
                            <option value="yolo_txt">YOLO v8/v11 (.txt)</option>
                            <option value="coco_json">COCO JSON (instances.json)</option>
                            <option value="both">Both (YOLO + COCO)</option>
                          </select>
                        </div>
                      )}
                    </div>

                    {/* Optional Train / Val / Test Split Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node Train / Val / Test Split + data.yaml
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Membagi dataset otomatis ke folder <span className="font-mono">train/</span>, <span className="font-mono">val/</span>, <span className="font-mono">test/</span> dan membuat file <span className="font-mono">data.yaml</span>.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeDatasetSplit}
                          onChange={(e) => setIncludeDatasetSplit(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeDatasetSplit && (
                        <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-black/[0.05]">
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-700 mb-1">
                              Train %
                            </label>
                            <input
                              type="number"
                              min={10}
                              max={95}
                              value={trainRatio}
                              onChange={(e) => setTrainRatio(Number(e.target.value))}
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
                              max={60}
                              value={valRatio}
                              onChange={(e) => setValRatio(Number(e.target.value))}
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
                              max={60}
                              value={testRatio}
                              onChange={(e) => setTestRatio(Number(e.target.value))}
                              className="w-full bg-white rounded-xl px-2.5 py-1.5 text-[12.5px] tabular-nums border border-black/[0.06]"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Optional RustFS Upload Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node RustFS Store (S3 Upload)
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Matikan jika hanya ingin menyimpan &amp; melihat hasil di Dataset Gallery tanpa upload ke S3/RustFS.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeRustfsUpload}
                          onChange={(e) => setIncludeRustfsUpload(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeRustfsUpload && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-black/[0.05]">
                          <div>
                            <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                              RustFS Bucket
                            </label>
                            <input
                              type="text"
                              value={rustfsBucket}
                              onChange={(e) => setRustfsBucket(e.target.value)}
                              className="w-full bg-white rounded-xl px-3 py-2 text-[12.5px] font-mono border border-black/[0.06]"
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
                      )}
                    </div>

                    {/* Optional Archive & Export Packager Node */}
                    <div className="p-4 rounded-2xl border border-black/[0.07] bg-[#FAFAFA] space-y-3">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <div className="text-[13px] font-semibold text-zinc-900">
                            Tambahkan Node Archive / Export Packager (.zip / HF / Webhook)
                          </div>
                          <div className="text-[11.5px] text-zinc-500">
                            Mengemas dataset final ke arsip <span className="font-mono">.zip</span> siap training dan/atau push ke Hugging Face / Webhook.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeArchiveExport}
                          onChange={(e) => setIncludeArchiveExport(e.target.checked)}
                          className="w-4 h-4 accent-[#111214] cursor-pointer"
                        />
                      </label>

                      {includeArchiveExport && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-black/[0.05]">
                          <div>
                            <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                              HF Dataset Repo (Optional)
                            </label>
                            <input
                              type="text"
                              value={huggingfaceDatasetRepo}
                              onChange={(e) => setHuggingfaceDatasetRepo(e.target.value)}
                              placeholder="username/forklift-dataset"
                              className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                              Export Webhook URL (Optional)
                            </label>
                            <input
                              type="url"
                              value={exportWebhookUrl}
                              onChange={(e) => setExportWebhookUrl(e.target.value)}
                              placeholder="https://hooks.example.com/scrapedia"
                              className="w-full bg-white rounded-xl px-3 py-2 text-[12px] font-mono border border-black/[0.06]"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Live Preview of Generated Flow Nodes */}
                    <div className="p-4 rounded-2xl bg-[#FAF8F2] border border-black/[0.07] space-y-2">
                      <div className="text-[12px] font-semibold text-zinc-900">
                        Preview Node yang Akan Dibuat di Canvas
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                        {[
                          'Image Search',
                          'Extract & Fetch',
                          ...(includeWatermarkFilter ? ['Watermark Filter'] : []),
                          ...(includePreprocess ? ['OpenCV Crop'] : []),
                          ...(includeSam ? ['SAM 3.1 Detect'] : []),
                          ...(includeQualityGate ? ['Quality Gate'] : []),
                          ...(includeActiveLearning ? ['Active Learning'] : []),
                          ...(includeLoop ? ['Loop Strategy'] : []),
                          ...(includeAugmentation ? ['Data Augmentation'] : []),
                          ...(includeYoloPack ? ['YOLO Labels'] : []),
                          ...(includeDatasetSplit ? ['Train/Val/Test Split'] : []),
                          ...(includeRustfsUpload ? ['RustFS Store'] : []),
                          ...(includeArchiveExport ? ['Archive Export'] : []),
                        ].map((label, idx, arr) => (
                          <React.Fragment key={label}>
                            <span className="px-2.5 py-1 rounded-lg bg-white border border-black/[0.07] font-medium text-zinc-800">
                              {label}
                            </span>
                            {idx < arr.length - 1 && <span className="text-zinc-400">→</span>}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Wizard Footer Navigation */}
              <div className="px-6 py-4 bg-white border-t border-zinc-200 flex items-center justify-between gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (wizardStep === 1) {
                      setWizardOpen(false);
                    } else {
                      setWizardStep((prev) => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4) : prev));
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-[13px] font-medium text-zinc-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {wizardStep > 1 && <ArrowLeft className="w-3.5 h-3.5" />}
                  {wizardStep === 1 ? 'Cancel' : 'Back'}
                </button>

                <div className="flex items-center gap-2">
                  {wizardStep < 4 ? (
                    <button
                      type="button"
                      disabled={wizardStep === 1 && (!name.trim() || !targetClass.trim())}
                      onClick={() =>
                        setWizardStep((prev) => (prev < 4 ? ((prev + 1) as 1 | 2 | 3 | 4) : prev))
                      }
                      className="px-5 py-2 rounded-xl bg-[#111214] hover:bg-zinc-800 text-white text-[13px] font-medium inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
                    >
                      <span>Next</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={creating || !name.trim() || !targetClass.trim()}
                      className="px-5 py-2 rounded-xl bg-[#111214] hover:bg-zinc-800 text-white text-[13px] font-medium inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Workflow className="w-4 h-4" />
                      {creating ? 'Generating Flow...' : 'Generate Flow & Open Studio'}
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
