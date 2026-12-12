import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  ExternalLink,
  FileArchive,
  FileCode2,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import type {
  RustfsAnalysisFilter,
  RustfsArtifactTypeFilter,
  RustfsBrowseResponse,
  RustfsBrowserImageItem,
  RustfsConfigSummary,
  RustfsProjectGroup,
  RustfsSortOption,
} from '../types/scrapedia';

interface RustfsBrowserViewProps {
  authToken: string | null;
  rustfsConfigs: RustfsConfigSummary[];
  activeRustfsId: number | null;
  onSelectRustfsConfig: (id: number) => void;
  onOpenRustfsConfig: () => void;
  onOpenProjectStudio?: (pipelineId: number) => void;
}

const PAGE_BATCH_SIZE = 18;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

interface RustfsAuthImageProps {
  objectKey: string;
  configId: number | null;
  authToken: string | null;
  fallbackUrl?: string;
  alt: string;
  eager?: boolean;
  className?: string;
}

const RustfsAuthImage: React.FC<RustfsAuthImageProps> = ({
  objectKey,
  configId,
  authToken,
  fallbackUrl,
  alt,
  eager = false,
  className = 'w-full h-full object-cover',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(eager);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (eager || inView) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '140px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [eager, inView]);

  useEffect(() => {
    if (!inView) return;
    if (!authToken || !objectKey) {
      setSrc(fallbackUrl || null);
      return;
    }
    let active = true;
    let blobUrl: string | null = null;
    const controller = new AbortController();

    const load = async () => {
      try {
        setFailed(false);
        const qs = new URLSearchParams({ key: objectKey });
        if (configId) qs.set('configId', String(configId));
        const resp = await fetch(`/api/rustfs/object?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        });
        if (!resp.ok) throw new Error('Object load failed');
        const blob = await resp.blob();
        if (!active) return;
        blobUrl = URL.createObjectURL(blob);
        setSrc(blobUrl);
      } catch {
        if (!active || controller.signal.aborted) return;
        if (fallbackUrl) {
          setSrc(fallbackUrl);
        } else {
          setFailed(true);
        }
      }
    };

    void load();
    return () => {
      active = false;
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [authToken, configId, fallbackUrl, inView, objectKey]);

  return (
    <div ref={containerRef} className="w-full h-full">
      {failed || !src ? (
        <div className="w-full h-full flex flex-col items-center justify-center bg-zinc-100 text-zinc-400 gap-1">
          <ImageIcon className="w-5 h-5" />
          <span className="text-[10px] font-mono">
            {failed ? 'Unavailable' : inView ? 'Loading...' : 'Queued'}
          </span>
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            if (fallbackUrl && src !== fallbackUrl) {
              setSrc(fallbackUrl);
            } else {
              setFailed(true);
            }
          }}
          className={className}
        />
      )}
    </div>
  );
};

export const RustfsBrowserView: React.FC<RustfsBrowserViewProps> = ({
  authToken,
  rustfsConfigs,
  activeRustfsId,
  onSelectRustfsConfig,
  onOpenRustfsConfig,
  onOpenProjectStudio,
}) => {
  const [data, setData] = useState<RustfsBrowseResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters & search
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>('all');
  const [selectedVersion, setSelectedVersion] = useState<string>('all');
  const [selectedType, setSelectedType] = useState<RustfsArtifactTypeFilter>('image');
  const [selectedSplit, setSelectedSplit] = useState<
    'all' | 'train' | 'val' | 'test' | 'unsplit'
  >('all');
  const [selectedAnalysis, setSelectedAnalysis] = useState<RustfsAnalysisFilter>('all');
  const [sortBy, setSortBy] = useState<RustfsSortOption>('newest');

  const [showBbox, setShowBbox] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [loadingMoreByProject, setLoadingMoreByProject] = useState<Record<string, boolean>>({});
  const [zippingScope, setZippingScope] = useState<string | null>(null);
  const [zipFeedback, setZipFeedback] = useState<string | null>(null);

  const [inspectTarget, setInspectTarget] = useState<{
    group: RustfsProjectGroup;
    item: RustfsBrowserImageItem;
  } | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const buildBrowseParams = useCallback(
    (overrides?: {
      projectKey?: string;
      offset?: number;
      limit?: number;
      refresh?: boolean;
    }) => {
      const qs = new URLSearchParams();
      if (activeRustfsId) qs.set('configId', String(activeRustfsId));
      qs.set('projectKey', overrides?.projectKey ?? selectedProjectKey);
      qs.set('version', selectedVersion);
      qs.set('type', selectedType);
      qs.set('split', selectedSplit);
      qs.set('analysis', selectedAnalysis);
      qs.set('sort', sortBy);
      if (debouncedSearch) qs.set('q', debouncedSearch);
      qs.set('offset', String(overrides?.offset ?? 0));
      qs.set('limit', String(overrides?.limit ?? PAGE_BATCH_SIZE));
      if (overrides?.refresh) qs.set('refresh', '1');
      return qs;
    },
    [
      activeRustfsId,
      debouncedSearch,
      selectedAnalysis,
      selectedProjectKey,
      selectedSplit,
      selectedType,
      selectedVersion,
      sortBy,
    ]
  );

  const loadBrowse = useCallback(
    async (options?: { background?: boolean; refresh?: boolean }) => {
      if (!authToken) return;
      if (options?.background) setRefreshing(true);
      else setLoading(true);
      try {
        const qs = buildBrowseParams({ offset: 0, limit: PAGE_BATCH_SIZE, refresh: options?.refresh });
        const res = await fetch(`/api/rustfs/browse?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const body = (await res.json()) as RustfsBrowseResponse;
        setData(body);
      } catch {
        setData({
          rustfsConnected: false,
          error: 'Could not reach backend RustFS browser endpoint.',
          configId: null,
          configName: null,
          endpoint: null,
          bucket: null,
          totalProjects: 0,
          totalImages: 0,
          totalLabels: 0,
          totalArchives: 0,
          totalBytes: 0,
          totalMatchedItems: 0,
          truncated: false,
          availableProjects: [],
          availableVersions: [],
          groups: [],
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authToken, buildBrowseParams]
  );

  useEffect(() => {
    void loadBrowse({ background: Boolean(data) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeRustfsId,
    debouncedSearch,
    selectedAnalysis,
    selectedProjectKey,
    selectedSplit,
    selectedType,
    selectedVersion,
    sortBy,
  ]);

  const handleLoadMoreProject = async (group: RustfsProjectGroup) => {
    if (!authToken || loadingMoreByProject[group.projectKey] || !group.hasMore) return;
    setLoadingMoreByProject((prev) => ({ ...prev, [group.projectKey]: true }));
    try {
      const qs = buildBrowseParams({
        projectKey: group.projectKey,
        offset: group.nextOffset,
        limit: PAGE_BATCH_SIZE,
      });
      const res = await fetch(`/api/rustfs/browse?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return;
      const body = (await res.json()) as RustfsBrowseResponse;
      const nextGroup = body.groups.find((g) => g.projectKey === group.projectKey);
      if (!nextGroup) return;

      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          groups: prev.groups.map((g) => {
            if (g.projectKey !== group.projectKey) return g;
            const seenKeys = new Set(g.images.map((item) => item.key));
            const appended = nextGroup.images.filter((item) => !seenKeys.has(item.key));
            return {
              ...g,
              images: [...g.images, ...appended],
              hasMore: nextGroup.hasMore,
              nextOffset: nextGroup.nextOffset,
              matchedCount: nextGroup.matchedCount,
            };
          }),
        };
      });
    } finally {
      setLoadingMoreByProject((prev) => ({ ...prev, [group.projectKey]: false }));
    }
  };

  const handleDownloadDatasetZip = async (projectKeyScope: string, label: string) => {
    if (!authToken || zippingScope) return;
    setZippingScope(projectKeyScope);
    setZipFeedback(`Packaging ${label} as .zip...`);
    try {
      const res = await fetch('/api/rustfs/export-zip', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          configId: activeRustfsId ?? data?.configId ?? null,
          projectKey: projectKeyScope,
          version: selectedVersion,
          type: selectedType,
          split: selectedSplit,
          analysis: selectedAnalysis,
          sort: sortBy,
          q: debouncedSearch,
          maxFiles: 350,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Failed to package dataset ZIP.');
      }

      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') || '';
      const match = /filename="([^"]+)"/i.exec(disposition);
      const filename = match?.[1] || 'scrapedia_dataset_export.zip';

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setZipFeedback(`Downloaded ${filename}`);
      window.setTimeout(() => setZipFeedback(null), 3200);
    } catch (err) {
      setZipFeedback(err instanceof Error ? err.message : 'ZIP export failed.');
      window.setTimeout(() => setZipFeedback(null), 4000);
    } finally {
      setZippingScope(null);
    }
  };

  useEffect(() => {
    if (!inspectTarget || !authToken) {
      setTextPreview(null);
      return;
    }
    const targetKey =
      inspectTarget.item.kind === 'label' || inspectTarget.item.kind === 'yaml'
        ? inspectTarget.item.key
        : inspectTarget.item.labelKey;

    if (!targetKey) {
      setTextPreview(null);
      return;
    }

    let active = true;
    setTextLoading(true);
    const qs = new URLSearchParams({ key: targetKey });
    if (data?.configId) qs.set('configId', String(data.configId));
    fetch(`/api/rustfs/object?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('Failed'))))
      .then((txt) => {
        if (active) setTextPreview(txt.trim());
      })
      .catch(() => {
        if (active) setTextPreview(null);
      })
      .finally(() => {
        if (active) setTextLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authToken, data?.configId, inspectTarget]);

  const handleDownloadKey = async (objectKey: string, filename: string) => {
    if (!authToken) return;
    const qs = new URLSearchParams({ key: objectKey });
    if (data?.configId) qs.set('configId', String(data.configId));
    const resp = await fetch(`/api/rustfs/object?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const hasActiveFilters =
    Boolean(searchInput.trim()) ||
    selectedProjectKey !== 'all' ||
    selectedVersion !== 'all' ||
    selectedType !== 'image' ||
    selectedSplit !== 'all' ||
    selectedAnalysis !== 'all' ||
    sortBy !== 'newest';

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedProjectKey('all');
    setSelectedVersion('all');
    setSelectedType('image');
    setSelectedSplit('all');
    setSelectedAnalysis('all');
    setSortBy('newest');
  };

  const groups = data?.groups || [];

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#FAFAFA]">
      <div className="max-w-[1440px] mx-auto px-6 py-7 space-y-5">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[20px] font-semibold tracking-tight text-zinc-950">
                RustFS Dataset Browser
              </h1>
              {data?.bucket && (
                <span className="text-[12px] font-mono text-zinc-500">
                  s3://{data.bucket}
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-zinc-500 mt-0.5">
              {data?.endpoint
                ? `Lazy-loaded cross-project explorer · ${data.configName || 'RustFS'} · ${data.endpoint}`
                : 'Browse, filter, lazy-load, and export datasets across all projects in RustFS'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {rustfsConfigs.length > 1 && (
              <select
                aria-label="RustFS storage profile"
                value={activeRustfsId ?? data?.configId ?? ''}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  if (Number.isFinite(id) && id > 0) onSelectRustfsConfig(id);
                }}
                className="px-3 py-1.5 rounded-xl bg-white border border-black/[0.08] text-[12px] font-medium text-zinc-800 cursor-pointer"
              >
                {rustfsConfigs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.bucket})
                  </option>
                ))}
              </select>
            )}

            {data?.rustfsConnected && data.totalMatchedItems > 0 && (
              <button
                type="button"
                disabled={Boolean(zippingScope)}
                onClick={() =>
                  void handleDownloadDatasetZip(
                    selectedProjectKey,
                    selectedProjectKey === 'all' ? 'filtered dataset' : 'project dataset'
                  )
                }
                className="px-3.5 py-1.5 rounded-xl bg-[#111214] hover:bg-zinc-800 text-[12px] font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {zippingScope === selectedProjectKey ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                Download Dataset (.zip)
              </button>
            )}

            <button
              type="button"
              onClick={onOpenRustfsConfig}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-black/[0.08] hover:bg-zinc-50 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              Storage Settings
            </button>

            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => void loadBrowse({ background: true, refresh: true })}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-black/[0.08] hover:bg-zinc-50 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {zipFeedback && (
          <div className="bg-zinc-900 text-white text-[12px] font-medium px-4 py-2 rounded-xl flex items-center justify-between">
            <span>{zipFeedback}</span>
          </div>
        )}

        {/* Summary Strip */}
        {data && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-black/[0.07] rounded-[18px] p-4">
              <div className="text-[11.5px] font-medium text-zinc-500">Projects in Bucket</div>
              <div className="text-[22px] font-semibold text-zinc-950 mt-1 tabular-nums">
                {data.totalProjects}
              </div>
              <div className="text-[11.5px] text-zinc-500 mt-0.5 tabular-nums">
                {data.totalMatchedItems} matching current filter
              </div>
            </div>
            <div className="bg-white border border-black/[0.07] rounded-[18px] p-4">
              <div className="text-[11.5px] font-medium text-zinc-500">Collected Images</div>
              <div className="text-[22px] font-semibold text-zinc-950 mt-1 tabular-nums">
                {data.totalImages}
              </div>
              <div className="text-[11.5px] text-zinc-500 mt-0.5">
                Lazy-loaded {PAGE_BATCH_SIZE} items per batch
              </div>
            </div>
            <div className="bg-white border border-black/[0.07] rounded-[18px] p-4">
              <div className="text-[11.5px] font-medium text-zinc-500">Labels &amp; Annotations</div>
              <div className="text-[22px] font-semibold text-zinc-950 mt-1 tabular-nums">
                {data.totalLabels}
              </div>
              <div className="text-[11.5px] text-zinc-500 mt-0.5">YOLO .txt &amp; COCO .json</div>
            </div>
            <div className="bg-white border border-black/[0.07] rounded-[18px] p-4">
              <div className="text-[11.5px] font-medium text-zinc-500">Bucket Footprint</div>
              <div className="text-[22px] font-semibold text-zinc-950 mt-1 tabular-nums">
                {formatBytes(data.totalBytes)}
              </div>
              <div className="text-[11.5px] text-zinc-500 mt-0.5 tabular-nums">
                {data.totalArchives} YAML / ZIP export file(s)
              </div>
            </div>
          </div>
        )}

        {/* Multi-Faceted Search & Filter Toolbar */}
        <div className="bg-white border border-black/[0.07] rounded-[18px] p-3.5 space-y-3">
          {/* Row 1: Search + Project + Version + Type + Analysis + Sort */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search filename, class, domain, or S3 key..."
                className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-[#F4F5F5] text-[12.5px] text-zinc-900 focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by project"
              value={selectedProjectKey}
              onChange={(e) => setSelectedProjectKey(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] text-[12px] font-medium text-zinc-800 cursor-pointer"
            >
              <option value="all">
                All Projects ({data?.availableProjects.length || 0})
              </option>
              {(data?.availableProjects || []).map((p) => (
                <option key={p.projectKey} value={p.projectKey}>
                  {p.projectName} ({p.imageCount})
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by dataset version"
              value={selectedVersion}
              onChange={(e) => setSelectedVersion(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] text-[12px] font-medium text-zinc-800 font-mono cursor-pointer"
            >
              <option value="all">All Versions</option>
              {(data?.availableVersions || []).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by artifact type"
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value as RustfsArtifactTypeFilter)}
              className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] text-[12px] font-medium text-zinc-800 cursor-pointer"
            >
              <option value="image">Type: Images (.jpg/.png)</option>
              <option value="all">Type: All Objects</option>
              <option value="label">Type: Labels (.txt/.json)</option>
              <option value="yaml">Type: YAML (data.yaml)</option>
              <option value="archive">Type: Archives (.zip)</option>
              <option value="other">Type: Other Files</option>
            </select>

            <select
              aria-label="Filter by analysis result"
              value={selectedAnalysis}
              onChange={(e) => setSelectedAnalysis(e.target.value as RustfsAnalysisFilter)}
              className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] text-[12px] font-medium text-zinc-800 cursor-pointer"
            >
              <option value="all">Analysis: All Results</option>
              <option value="passed">Analysis: Passed Gate</option>
              <option value="review">Analysis: Active Learning Review</option>
              <option value="rejected">Analysis: Rejected</option>
              <option value="high_sam">SAM Score ≥ 85%</option>
              <option value="mid_sam">SAM Score 50%–84%</option>
              <option value="sharp">Sharpness ≥ 110</option>
              <option value="labeled">Has Paired YOLO .txt</option>
              <option value="unlabeled">Missing YOLO .txt</option>
            </select>
          </div>

          {/* Row 2: Split tabs + Sort + BBox toggle + Reset */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-[#F4F5F5] p-0.5 rounded-xl">
                {(['all', 'train', 'val', 'test', 'unsplit'] as const).map((split) => (
                  <button
                    key={split}
                    type="button"
                    onClick={() => setSelectedSplit(split)}
                    className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium capitalize cursor-pointer ${
                      selectedSplit === split
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-500 hover:text-zinc-900'
                    }`}
                  >
                    {split}
                  </button>
                ))}
              </div>

              <select
                aria-label="Sort items"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as RustfsSortOption)}
                className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] text-[11.5px] font-medium text-zinc-800 cursor-pointer"
              >
                <option value="newest">Sort: Newest</option>
                <option value="oldest">Sort: Oldest</option>
                <option value="sam_desc">Sort: Highest SAM Score</option>
                <option value="blur_desc">Sort: Sharpest First</option>
                <option value="size_desc">Sort: Largest File</option>
                <option value="name_asc">Sort: Name A–Z</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBbox((v) => !v)}
                className={`px-3 py-1.5 rounded-xl text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer ${
                  showBbox
                    ? 'bg-[#111214] text-white'
                    : 'bg-[#F4F5F5] text-zinc-700 hover:bg-zinc-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                BBox Overlay
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-[11.5px] font-medium text-zinc-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Loading Skeleton */}
        {loading && !data ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <div
                key={idx}
                className="aspect-square bg-white border border-black/[0.07] rounded-2xl animate-pulse"
              />
            ))}
          </div>
        ) : data && !data.rustfsConnected ? (
          /* Disconnected / Unconfigured */
          <div className="bg-white border border-black/[0.07] rounded-[22px] p-10 text-center max-w-xl mx-auto space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-zinc-100 text-zinc-700 flex items-center justify-center mx-auto">
              <Database className="w-5 h-5" />
            </div>
            <h2 className="text-[16px] font-semibold text-zinc-900">
              RustFS S3 Storage Not Connected
            </h2>
            <p className="text-[13px] text-zinc-600 leading-relaxed">
              {data.error ||
                'Configure a RustFS S3 endpoint, bucket, and keys to browse uploaded datasets across all projects.'}
            </p>
            <div className="pt-2 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onOpenRustfsConfig}
                className="px-4 py-2 rounded-xl bg-[#111214] text-white text-[12.5px] font-medium hover:bg-zinc-800 cursor-pointer"
              >
                Configure RustFS Storage
              </button>
              <button
                type="button"
                onClick={() => void loadBrowse({ refresh: true })}
                className="px-4 py-2 rounded-xl bg-[#F4F5F5] text-zinc-800 text-[12.5px] font-medium hover:bg-zinc-200 cursor-pointer"
              >
                Retry Connection
              </button>
            </div>
          </div>
        ) : groups.length === 0 ? (
          /* Empty / No Matches */
          <div className="bg-white border border-black/[0.07] rounded-[22px] p-12 text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-zinc-400 mx-auto" />
            <div className="text-[15px] font-semibold text-zinc-900">
              {data?.totalImages === 0 && data?.totalLabels === 0
                ? 'Bucket is currently empty'
                : 'No dataset items match the active filters'}
            </div>
            <p className="text-[12.5px] text-zinc-500 max-w-md mx-auto">
              {data?.totalImages === 0 && data?.totalLabels === 0
                ? 'Run a pipeline with a RustFS Store node to populate images, YOLO labels, data.yaml, and export archives.'
                : 'Try adjusting your search query, dataset version, artifact type, split, or analysis filter.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="px-4 py-2 rounded-xl bg-[#111214] text-white text-[12px] font-medium hover:bg-zinc-800 cursor-pointer"
              >
                Reset All Filters
              </button>
            )}
          </div>
        ) : (
          /* Grouped by Project Sections (Lazy-Loaded Batches) */
          <div className="space-y-5">
            {groups.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.projectKey]);
              const isLoadingMore = Boolean(loadingMoreByProject[group.projectKey]);
              const isZippingThis = zippingScope === group.projectKey;

              return (
                <section
                  key={group.projectKey}
                  className="bg-white border border-black/[0.07] rounded-[20px] overflow-hidden"
                >
                  {/* Group Header */}
                  <div className="px-5 py-4 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedGroups((prev) => ({
                          ...prev,
                          [group.projectKey]: !prev[group.projectKey],
                        }))
                      }
                      className="flex items-center gap-3 text-left cursor-pointer group"
                    >
                      <span className="w-7 h-7 rounded-lg bg-[#F4F5F5] flex items-center justify-center text-zinc-600 group-hover:bg-zinc-200">
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <FolderOpen className="w-4 h-4 text-zinc-700" />
                          <h2 className="text-[15px] font-semibold text-zinc-950">
                            {group.projectName}
                          </h2>
                          <span className="text-[12px] text-zinc-500">
                            · {group.targetClass}
                          </span>
                        </div>
                        <div className="text-[11.5px] text-zinc-500 font-mono mt-0.5 tabular-nums">
                          Loaded {group.images.length} of {group.matchedCount} matched ·{' '}
                          {group.imageCount} total img · {group.labelCount} labels ·{' '}
                          {group.versions.join(', ')} · {formatBytes(group.totalBytes)}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={Boolean(zippingScope)}
                        onClick={() =>
                          void handleDownloadDatasetZip(group.projectKey, group.projectName)
                        }
                        className="px-3 py-1.5 rounded-xl bg-[#111214] hover:bg-zinc-800 text-[12px] font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      >
                        {isZippingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        Download ZIP
                      </button>

                      {group.pipelineId && onOpenProjectStudio && (
                        <button
                          type="button"
                          onClick={() => onOpenProjectStudio(group.pipelineId!)}
                          className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Open Studio
                        </button>
                      )}
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="p-5 space-y-4">
                      {/* Grid of Lazy-Loaded Artifacts */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5">
                        {group.images.map((item) => {
                          const bbox = item.datasetItem?.bboxJson;
                          const hasValidBox =
                            item.kind === 'image' &&
                            showBbox &&
                            bbox &&
                            bbox[2] > 0 &&
                            bbox[3] > 0;

                          return (
                            <button
                              key={item.key}
                              type="button"
                              onClick={() => setInspectTarget({ group, item })}
                              className="group text-left bg-[#FAFAFA] border border-black/[0.07] rounded-2xl overflow-hidden hover:border-zinc-400 transition-colors cursor-pointer"
                            >
                              {item.kind === 'image' ? (
                                <div className="relative aspect-square bg-zinc-100 overflow-hidden">
                                  <RustfsAuthImage
                                    objectKey={item.key}
                                    configId={data?.configId ?? null}
                                    authToken={authToken}
                                    fallbackUrl={item.datasetItem?.previewUrl}
                                    alt={item.filename}
                                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                                  />
                                  {hasValidBox && (
                                    <div
                                      className="absolute border-2 border-emerald-400 bg-emerald-400/10 pointer-events-none"
                                      style={{
                                        left: `${Math.max(0, (bbox[0] - bbox[2] / 2) * 100)}%`,
                                        top: `${Math.max(0, (bbox[1] - bbox[3] / 2) * 100)}%`,
                                        width: `${Math.min(100, bbox[2] * 100)}%`,
                                        height: `${Math.min(100, bbox[3] * 100)}%`,
                                      }}
                                    />
                                  )}
                                </div>
                              ) : (
                                <div className="aspect-square bg-zinc-100/80 flex flex-col items-center justify-center p-4 gap-2 text-zinc-600">
                                  {item.kind === 'archive' ? (
                                    <FileArchive className="w-8 h-8 text-zinc-500" />
                                  ) : item.kind === 'yaml' ? (
                                    <FileCode2 className="w-8 h-8 text-zinc-600" />
                                  ) : (
                                    <FileText className="w-8 h-8 text-zinc-500" />
                                  )}
                                  <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                                    {item.kind}
                                  </span>
                                </div>
                              )}

                              <div className="p-2.5 space-y-0.5">
                                <div className="text-[11.5px] font-medium text-zinc-900 truncate font-mono">
                                  {item.filename}
                                </div>
                                <div className="text-[11px] text-zinc-500 truncate tabular-nums">
                                  {item.version}
                                  {item.splitGroup ? ` · ${item.splitGroup}` : ''}
                                  {` · ${formatBytes(item.size)}`}
                                  {item.datasetItem?.samScore
                                    ? ` · ${(item.datasetItem.samScore * 100).toFixed(0)}%`
                                    : ''}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Lazy Load Footer: Load More + Download Dataset as ZIP */}
                      <div className="pt-2 border-t border-black/[0.06] flex flex-wrap items-center justify-between gap-3">
                        <div className="text-[12px] text-zinc-500 font-mono tabular-nums">
                          Showing {group.images.length} of {group.matchedCount} matched object(s)
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={Boolean(zippingScope)}
                            onClick={() =>
                              void handleDownloadDatasetZip(group.projectKey, group.projectName)
                            }
                            className="px-3.5 py-1.5 rounded-xl bg-white border border-black/[0.08] hover:bg-zinc-50 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          >
                            {isZippingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            Download Dataset as ZIP
                          </button>

                          {group.hasMore && (
                            <button
                              type="button"
                              disabled={isLoadingMore}
                              onClick={() => void handleLoadMoreProject(group)}
                              className="px-4 py-1.5 rounded-xl bg-[#111214] hover:bg-zinc-800 text-[12px] font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                            >
                              {isLoadingMore ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  Loading More...
                                </>
                              ) : (
                                <>
                                  Load More (+
                                  {Math.min(
                                    PAGE_BATCH_SIZE,
                                    group.matchedCount - group.images.length
                                  )}
                                  )
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Lightbox Image / Artifact Inspector Modal */}
      {inspectTarget && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-[24px] w-full max-w-4xl max-h-[90vh] overflow-hidden shadow-2xl border border-black/[0.08] flex flex-col md:flex-row">
            {/* Preview Pane */}
            <div className="md:w-3/5 bg-[#111214] relative flex items-center justify-center min-h-[300px] max-h-[70vh] md:max-h-[90vh] p-4">
              {inspectTarget.item.kind === 'image' ? (
                <div className="relative max-w-full max-h-full">
                  <RustfsAuthImage
                    objectKey={inspectTarget.item.key}
                    configId={data?.configId ?? null}
                    authToken={authToken}
                    fallbackUrl={inspectTarget.item.datasetItem?.previewUrl}
                    alt={inspectTarget.item.filename}
                    eager
                    className="max-h-[70vh] md:max-h-[85vh] w-auto object-contain"
                  />
                  {showBbox &&
                    inspectTarget.item.datasetItem?.bboxJson &&
                    inspectTarget.item.datasetItem.bboxJson[2] > 0 && (
                      <div
                        className="absolute border-2 border-emerald-400 bg-emerald-400/10 pointer-events-none"
                        style={{
                          left: `${Math.max(
                            0,
                            (inspectTarget.item.datasetItem.bboxJson[0] -
                              inspectTarget.item.datasetItem.bboxJson[2] / 2) *
                              100
                          )}%`,
                          top: `${Math.max(
                            0,
                            (inspectTarget.item.datasetItem.bboxJson[1] -
                              inspectTarget.item.datasetItem.bboxJson[3] / 2) *
                              100
                          )}%`,
                          width: `${Math.min(100, inspectTarget.item.datasetItem.bboxJson[2] * 100)}%`,
                          height: `${Math.min(100, inspectTarget.item.datasetItem.bboxJson[3] * 100)}%`,
                        }}
                      />
                    )}
                </div>
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-zinc-300 gap-3 p-6">
                  {inspectTarget.item.kind === 'archive' ? (
                    <FileArchive className="w-12 h-12 text-zinc-400" />
                  ) : (
                    <FileCode2 className="w-12 h-12 text-zinc-400" />
                  )}
                  <div className="text-[13px] font-mono">{inspectTarget.item.filename}</div>
                  <div className="text-[11.5px] text-zinc-400 tabular-nums">
                    {formatBytes(inspectTarget.item.size)} · {inspectTarget.item.kind.toUpperCase()}
                  </div>
                </div>
              )}
            </div>

            {/* Metadata Sidebar */}
            <div className="md:w-2/5 p-5 overflow-y-auto flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-zinc-500">
                      {inspectTarget.group.projectName} · {inspectTarget.item.version}
                    </div>
                    <h3 className="text-[15px] font-semibold text-zinc-950 font-mono break-all mt-0.5">
                      {inspectTarget.item.filename}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectTarget(null)}
                    className="p-1.5 rounded-full hover:bg-zinc-100 text-zinc-500 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2 text-[12px] border-t border-black/[0.06] pt-3">
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Artifact Type</span>
                    <span className="font-mono text-zinc-900">{inspectTarget.item.kind}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">Split</span>
                    <span className="font-mono text-zinc-900">
                      {inspectTarget.item.splitGroup || 'unsplit'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-zinc-500">File Size</span>
                    <span className="font-mono text-zinc-900 tabular-nums">
                      {formatBytes(inspectTarget.item.size)}
                    </span>
                  </div>
                  {inspectTarget.item.datasetItem && (
                    <>
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">Quality Status</span>
                        <span className="font-mono text-zinc-900">
                          {inspectTarget.item.datasetItem.qualityStatus}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">SAM Confidence</span>
                        <span className="font-mono text-zinc-900 tabular-nums">
                          {(inspectTarget.item.datasetItem.samScore * 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">Sharpness (Laplacian)</span>
                        <span className="font-mono text-zinc-900 tabular-nums">
                          {inspectTarget.item.datasetItem.blurScore.toFixed(1)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-zinc-500">Source Domain</span>
                        <span className="font-mono text-zinc-900 truncate max-w-[180px]">
                          {inspectTarget.item.datasetItem.sourceDomain}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <div>
                  <div className="text-[11px] font-medium text-zinc-500 mb-1">RustFS S3 Key</div>
                  <div className="bg-[#F4F5F5] rounded-xl p-2.5 text-[11px] font-mono text-zinc-700 break-all">
                    {inspectTarget.item.key}
                  </div>
                </div>

                {(inspectTarget.item.labelKey ||
                  inspectTarget.item.kind === 'yaml' ||
                  inspectTarget.item.kind === 'label') && (
                  <div>
                    <div className="text-[11px] font-medium text-zinc-500 mb-1">
                      {inspectTarget.item.kind === 'yaml'
                        ? 'YAML Content'
                        : `Label (${(inspectTarget.item.labelKey || inspectTarget.item.key).split('/').pop()})`}
                    </div>
                    <div className="bg-[#111214] text-emerald-300 rounded-xl p-2.5 text-[11px] font-mono whitespace-pre-wrap break-all max-h-[180px] overflow-y-auto">
                      {textLoading
                        ? 'Loading from RustFS...'
                        : textPreview || 'File empty or unavailable'}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 pt-3 border-t border-black/[0.06]">
                <button
                  type="button"
                  onClick={() =>
                    void handleDownloadKey(inspectTarget.item.key, inspectTarget.item.filename)
                  }
                  className="flex-1 py-2 px-3 rounded-xl bg-[#111214] text-white text-[12px] font-medium hover:bg-zinc-800 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download File
                </button>
                {inspectTarget.group.pipelineId && onOpenProjectStudio && (
                  <button
                    type="button"
                    onClick={() => {
                      const id = inspectTarget.group.pipelineId!;
                      setInspectTarget(null);
                      onOpenProjectStudio(id);
                    }}
                    className="py-2 px-3 rounded-xl bg-[#F4F5F5] text-zinc-800 text-[12px] font-medium hover:bg-zinc-200 cursor-pointer"
                  >
                    Open Studio
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
