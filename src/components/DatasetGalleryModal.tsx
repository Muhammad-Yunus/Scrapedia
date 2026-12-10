import React, { useState } from 'react';
import { CheckCircle2, ImageOff, X, XCircle } from 'lucide-react';
import { DatasetItem, RunMetrics } from '../types/scrapedia';

interface DatasetGalleryModalProps {
  open: boolean;
  onClose: () => void;
  items: DatasetItem[];
  metrics: RunMetrics;
  targetCount: number;
}

export const DatasetGalleryModal: React.FC<DatasetGalleryModalProps> = ({
  open,
  onClose,
  items,
  metrics,
  targetCount,
}) => {
  const [filter, setFilter] = useState<'all' | 'passed' | 'rejected'>('all');

  if (!open) return null;

  const filtered = items.filter((item) => {
    if (filter === 'all') return true;
    return item.qualityStatus === filter;
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[24px] w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-black/[0.08]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-[17px] font-semibold text-zinc-900">
              Dataset & SAM 3.1 Quality Gate Inspector
            </h2>
            <p className="text-[12.5px] text-zinc-500 tabular-nums mt-0.5">
              Searched {metrics.searchedCount} · Downloaded {metrics.downloadedCount} · Passed{' '}
              {metrics.passedSamCount} / {targetCount} target · Rejected {metrics.rejectedCount}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#F4F5F5] rounded-xl">
              {(['all', 'passed', 'rejected'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-medium capitalize transition-colors cursor-pointer ${
                    filter === tab
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  {tab}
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

        {/* Grid */}
        <div className="flex-1 overflow-y-auto p-6 scrapedia-scroll">
          {filtered.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-[14px] font-medium text-zinc-800">No dataset samples yet</p>
              <p className="text-[12.5px] text-zinc-500">
                Click "Run once" on the flow canvas to scrape, preprocess, and verify images with the SAM 3.1 quality gate.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((item) => {
                const [cx, cy, bw, bh] = item.bboxJson || [0.5, 0.5, 0.5, 0.5];
                const leftPct = Math.max(2, (cx - bw / 2) * 100);
                const topPct = Math.max(2, (cy - bh / 2) * 100);
                const widthPct = Math.min(96, bw * 100);
                const heightPct = Math.min(96, bh * 100);

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-zinc-200 overflow-hidden bg-white flex flex-col"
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
                      {item.qualityStatus === 'passed' && item.bboxJson?.[2] > 0 && (
                        <div
                          style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${widthPct}%`,
                            height: `${heightPct}%`,
                          }}
                          className="absolute border-2 border-[#16A34A] bg-[#16A34A]/10 rounded-sm pointer-events-none"
                        >
                          <span className="absolute -top-5 left-0 bg-[#16A34A] text-white text-[10px] font-mono px-1.5 py-0.5 rounded-xs whitespace-nowrap">
                            {item.labelClass} {item.samScore.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="p-3.5 space-y-1.5 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-zinc-900 truncate font-mono text-[11.5px]">
                          {item.filename}
                        </span>
                        {item.qualityStatus === 'passed' ? (
                          <span className="inline-flex items-center gap-1 text-[#16A34A] font-medium shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Passed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#DC2626] font-medium shrink-0">
                            <XCircle className="w-3.5 h-3.5" />
                            Rejected
                          </span>
                        )}
                      </div>

                      <div className="text-[11.5px] text-zinc-500 tabular-nums flex items-center gap-1.5">
                        <span>
                          {item.verifierMode === 'gemini_vision'
                            ? 'Vision'
                            : item.verifierMode === 'colab_sam3_cuda'
                              ? 'SAM 3.1'
                              : 'Score'}{' '}
                          {item.samScore.toFixed(2)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Blur {item.blurScore}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {item.width}×{item.height}
                        </span>
                      </div>

                      {item.rejectReason ? (
                        <div className="text-[11px] text-[#DC2626] truncate">
                          {item.rejectReason}
                        </div>
                      ) : (
                        <div className="text-[11px] text-zinc-500 font-mono truncate">
                          {item.rustfsObjectKey || 'Verified (RustFS upload skipped)'}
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
