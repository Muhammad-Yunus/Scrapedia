import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Eye,
  GitBranch,
  ImageOff,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { DatasetItem, RunMetrics } from '../types/scrapedia';

interface DatasetGalleryModalProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  projectVersions: string[];
  activeVersion: string;
  items: DatasetItem[];
  metrics: RunMetrics;
  targetCount: number;
  loading?: boolean;
  latestArchiveZip?: { runId: number; filename: string } | null;
  onDownloadArchiveZip?: (runId: number, filename: string) => Promise<void>;
  onReviewItem?: (item: DatasetItem, nextStatus: 'passed' | 'rejected') => Promise<void>;
  onDeleteSingleItem: (item: DatasetItem) => Promise<void>;
  onBulkDelete: (options: {
    mode: 'status' | 'version' | 'all';
    qualityStatus?: 'passed' | 'rejected' | 'review';
    datasetVersion?: string;
  }) => Promise<void>;
}

export const DatasetGalleryModal: React.FC<DatasetGalleryModalProps> = ({
  open,
  onClose,
  projectName,
  projectVersions,
  activeVersion,
  items,
  targetCount,
  loading = false,
  latestArchiveZip,
  onDownloadArchiveZip,
  onReviewItem,
  onDeleteSingleItem,
  onBulkDelete,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'review' | 'rejected'>('all');
  const [versionFilter, setVersionFilter] = useState<string>('all');
  const [deletingItemId, setDeletingItemId] = useState<string | number | null>(null);
  const [reviewingItemId, setReviewingItemId] = useState<string | number | null>(null);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    label: string;
    mode: 'status' | 'version' | 'all';
    qualityStatus?: 'passed' | 'rejected';
    datasetVersion?: string;
  } | null>(null);
  const [busyBulk, setBusyBulk] = useState(false);

  const availableVersions = useMemo(() => {
    const set = new Set<string>(projectVersions);
    set.add(activeVersion || 'v1');
    for (const item of items) {
      if (item.datasetVersion) set.add(item.datasetVersion);
    }
    return Array.from(set);
  }, [projectVersions, activeVersion, items]);

  const versionScopedItems = useMemo(() => {
    if (versionFilter === 'all') return items;
    return items.filter((item) => (item.datasetVersion || 'v1') === versionFilter);
  }, [items, versionFilter]);

  const filtered = useMemo(() => {
    return versionScopedItems.filter((item) => {
      if (statusFilter === 'all') return true;
      return item.qualityStatus === statusFilter;
    });
  }, [versionScopedItems, statusFilter]);

  const approvedCount = versionScopedItems.filter((i) => i.qualityStatus === 'passed').length;
  const reviewCount = versionScopedItems.filter((i) => i.qualityStatus === 'review').length;
  const rejectedCount = versionScopedItems.filter((i) => i.qualityStatus === 'rejected').length;
  const uploadedCount = versionScopedItems.filter((i) => Boolean(i.rustfsObjectKey)).length;

  if (!open) return null;

  const runPendingBulkDelete = async () => {
    if (!pendingAction) return;
    setBusyBulk(true);
    try {
      await onBulkDelete({
        mode: pendingAction.mode,
        qualityStatus: pendingAction.qualityStatus,
        datasetVersion: pendingAction.datasetVersion,
      });
      setPendingAction(null);
    } finally {
      setBusyBulk(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[24px] w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-black/[0.08]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-zinc-900 truncate">
              {projectName} · Dataset Gallery
            </h2>
            <p className="text-[12.5px] text-zinc-500 tabular-nums mt-0.5">
              Approved {approvedCount} / {targetCount} target · Review {reviewCount} · Rejected{' '}
              {rejectedCount} · Uploaded {uploadedCount}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {latestArchiveZip && onDownloadArchiveZip && (
              <button
                type="button"
                disabled={downloadingZip}
                onClick={async () => {
                  setDownloadingZip(true);
                  try {
                    await onDownloadArchiveZip(latestArchiveZip.runId, latestArchiveZip.filename);
                  } finally {
                    setDownloadingZip(false);
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-[#111214] hover:bg-zinc-800 text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Archive className="w-3.5 h-3.5" />
                {downloadingZip ? 'Downloading...' : 'Download ZIP'}
              </button>
            )}

            {/* Version Filter */}
            <div className="flex items-center gap-1.5 bg-[#F4F5F5] rounded-xl px-2.5 py-1.5">
              <GitBranch className="w-3.5 h-3.5 text-zinc-500" />
              <select
                aria-label="Filter by dataset version"
                value={versionFilter}
                onChange={(e) => setVersionFilter(e.target.value)}
                className="bg-transparent text-[12px] font-medium text-zinc-800 focus:outline-none cursor-pointer"
              >
                <option value="all">All Versions</option>
                {availableVersions.map((v) => (
                  <option key={v} value={v}>
                    Version {v}
                  </option>
                ))}
              </select>
            </div>

            {/* Status Filter */}
            <div className="flex items-center gap-1 p-1 bg-[#F4F5F5] rounded-xl">
              {(['all', 'passed', 'review', 'rejected'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === tab
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  {tab === 'all'
                    ? 'All'
                    : tab === 'passed'
                      ? 'Approved'
                      : tab === 'review'
                        ? `Review (${reviewCount})`
                        : 'Rejected'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full hover:bg-zinc-100 text-zinc-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Dataset Cleanup & Bulk Delete Bar */}
        {items.length > 0 && (
          <div className="px-6 py-2.5 bg-[#FAFAFA] border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
            {pendingAction ? (
              <div className="w-full flex flex-wrap items-center justify-between gap-3 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2">
                <span className="text-[12.5px] font-medium text-rose-900">
                  {pendingAction.label} (removes database records and synced RustFS S3 objects)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={runPendingBulkDelete}
                    className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    {busyBulk ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                  <button
                    type="button"
                    disabled={busyBulk}
                    onClick={() => setPendingAction(null)}
                    className="px-3 py-1 rounded-lg bg-white border border-zinc-200 text-zinc-700 text-[12px] font-medium hover:bg-zinc-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <span className="text-[11.5px] text-zinc-500">
                  Manage dataset items ({filtered.length} shown):
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {rejectedCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          label: `Delete ${rejectedCount} rejected item(s)${
                            versionFilter !== 'all' ? ` in ${versionFilter}` : ''
                          }?`,
                          mode: 'status',
                          qualityStatus: 'rejected',
                          datasetVersion: versionFilter !== 'all' ? versionFilter : undefined,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white border border-zinc-200 hover:border-rose-300 hover:text-rose-700 text-[11.5px] font-medium text-zinc-700 transition-colors cursor-pointer"
                    >
                      Remove Rejected ({rejectedCount})
                    </button>
                  )}
                  {approvedCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          label: `Delete ${approvedCount} approved item(s)${
                            versionFilter !== 'all' ? ` in ${versionFilter}` : ''
                          }?`,
                          mode: 'status',
                          qualityStatus: 'passed',
                          datasetVersion: versionFilter !== 'all' ? versionFilter : undefined,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white border border-zinc-200 hover:border-rose-300 hover:text-rose-700 text-[11.5px] font-medium text-zinc-700 transition-colors cursor-pointer"
                    >
                      Remove Approved ({approvedCount})
                    </button>
                  )}
                  {versionFilter !== 'all' && versionScopedItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          label: `Delete all ${versionScopedItems.length} items in version ${versionFilter}?`,
                          mode: 'version',
                          datasetVersion: versionFilter,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-white border border-zinc-200 hover:border-rose-300 hover:text-rose-700 text-[11.5px] font-medium text-zinc-700 transition-colors cursor-pointer"
                    >
                      Remove Version {versionFilter}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAction({
                        label: `Delete ALL ${items.length} dataset items in "${projectName}"?`,
                        mode: 'all',
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 hover:bg-rose-100 text-[11.5px] font-medium text-rose-700 transition-colors cursor-pointer"
                  >
                    Remove All in Project
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Grid */}
        <div className="flex-1 overflow-y-auto p-6 scrapedia-scroll">
          {loading ? (
            <div className="py-16 text-center text-[13px] text-zinc-500">
              Loading project dataset...
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-[14px] font-medium text-zinc-800">
                No dataset samples in this filter
              </p>
              <p className="text-[12.5px] text-zinc-500">
                Click &quot;Run once&quot; on the project flow canvas to scrape, verify with SAM 3.1 / Vision, and populate this project&apos;s dataset.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((item) => {
                const [cx, cy, bw, bh] = item.bboxJson || [0, 0, 0, 0];
                const leftPct = Math.max(2, (cx - bw / 2) * 100);
                const topPct = Math.max(2, (cy - bh / 2) * 100);
                const widthPct = Math.min(96, bw * 100);
                const heightPct = Math.min(96, bh * 100);

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-zinc-200 overflow-hidden bg-white flex flex-col group"
                  >
                    <div className="relative aspect-[4/3] bg-zinc-100 overflow-hidden">
                      <img
                        src={item.previewUrl}
                        alt={item.labelClass}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                      <div className="absolute inset-0 -z-10 flex items-center justify-center text-zinc-400">
                        <ImageOff className="w-6 h-6" />
                      </div>
                      {(item.qualityStatus === 'passed' || item.qualityStatus === 'review') &&
                        item.verifierMode &&
                        item.verifierMode !== 'none' &&
                        item.samScore > 0 &&
                        item.bboxJson?.[2] > 0 &&
                        item.bboxJson?.[3] > 0 && (
                        <div
                          style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${widthPct}%`,
                            height: `${heightPct}%`,
                          }}
                          className={`absolute border-2 rounded-sm pointer-events-none ${
                            item.qualityStatus === 'review'
                              ? 'border-amber-500 bg-amber-500/10 border-dashed'
                              : 'border-[#16A34A] bg-[#16A34A]/10'
                          }`}
                        >
                          <span
                            className={`absolute -top-5 left-0 text-white text-[10px] font-mono px-1.5 py-0.5 rounded-xs whitespace-nowrap ${
                              item.qualityStatus === 'review' ? 'bg-amber-600' : 'bg-[#16A34A]'
                            }`}
                          >
                            {item.labelClass} {item.samScore.toFixed(2)}
                          </span>
                        </div>
                      )}

                      <button
                        type="button"
                        title="Remove this sample"
                        disabled={deletingItemId === item.id}
                        onClick={async () => {
                          setDeletingItemId(item.id);
                          try {
                            await onDeleteSingleItem(item);
                          } finally {
                            setDeletingItemId(null);
                          }
                        }}
                        className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-white/90 hover:bg-rose-600 text-zinc-700 hover:text-white shadow-sm flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="p-3.5 space-y-1.5 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-zinc-900 truncate font-mono text-[11.5px]">
                          {item.filename}
                        </span>
                        {item.qualityStatus === 'passed' ? (
                          <span className="inline-flex items-center gap-1 text-[#16A34A] font-medium shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approved
                          </span>
                        ) : item.qualityStatus === 'review' ? (
                          <span className="inline-flex items-center gap-1 text-amber-600 font-medium shrink-0">
                            <Eye className="w-3.5 h-3.5" />
                            Review
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#DC2626] font-medium shrink-0">
                            <XCircle className="w-3.5 h-3.5" />
                            Rejected
                          </span>
                        )}
                      </div>

                      <div className="text-[11.5px] text-zinc-500 tabular-nums flex flex-wrap items-center gap-1.5">
                        <span>
                          {!item.verifierMode || item.verifierMode === 'none' || item.samScore <= 0
                            ? 'No detector'
                            : item.verifierMode === 'gemini_vision'
                              ? `Vision ${item.samScore.toFixed(2)}`
                              : `SAM 3.1 ${item.samScore.toFixed(2)}`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Blur {item.blurScore}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {item.width}×{item.height}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{item.datasetVersion || 'v1'}</span>
                        {item.splitGroup && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-zinc-700">{item.splitGroup}</span>
                          </>
                        )}
                      </div>

                      {item.rejectReason ? (
                        <div
                          className={`text-[11px] truncate ${
                            item.qualityStatus === 'review' ? 'text-amber-700' : 'text-[#DC2626]'
                          }`}
                        >
                          {item.rejectReason}
                        </div>
                      ) : (
                        <div className="text-[11px] text-zinc-500 font-mono truncate">
                          {item.rustfsObjectKey || 'Verified (not uploaded to RustFS)'}
                        </div>
                      )}

                      {item.qualityStatus === 'review' && onReviewItem && (
                        <div className="flex items-center gap-1.5 pt-1.5">
                          <button
                            type="button"
                            disabled={reviewingItemId === item.id}
                            onClick={async () => {
                              setReviewingItemId(item.id);
                              try {
                                await onReviewItem(item, 'passed');
                              } finally {
                                setReviewingItemId(null);
                              }
                            }}
                            className="flex-1 py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={reviewingItemId === item.id}
                            onClick={async () => {
                              setReviewingItemId(item.id);
                              try {
                                await onReviewItem(item, 'rejected');
                              } finally {
                                setReviewingItemId(null);
                              }
                            }}
                            className="flex-1 py-1.5 px-2.5 rounded-lg bg-zinc-100 hover:bg-rose-50 hover:text-rose-700 text-zinc-700 text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
