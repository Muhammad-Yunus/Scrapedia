import React from 'react';
import { FolderOpen, Layers, X } from 'lucide-react';
import { PIPELINE_PRESETS, PipelinePreset } from '../data/defaultPipeline';
import { PipelineSummary } from '../types/scrapedia';

interface PipelinesTemplatesModalProps {
  open: boolean;
  onClose: () => void;
  savedPipelines: PipelineSummary[];
  onApplyPreset: (preset: PipelinePreset) => void;
  onLoadSaved: (pipeline: PipelineSummary) => void;
}

export const PipelinesTemplatesModal: React.FC<PipelinesTemplatesModalProps> = ({
  open,
  onClose,
  savedPipelines,
  onApplyPreset,
  onLoadSaved,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[24px] w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl border border-black/[0.08]">
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between">
          <div>
            <h2 className="text-[16px] font-semibold text-zinc-900">
              Pipelines & Detection Strategy Presets
            </h2>
            <p className="text-[12px] text-zinc-500">
              Load a saved pipeline or switch object detection target class presets
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-zinc-100 text-zinc-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto scrapedia-scroll space-y-6">
          <div>
            <div className="text-[11.5px] font-semibold text-zinc-500 mb-2.5">
              Object Detection Flow Presets
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {PIPELINE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onApplyPreset(preset);
                    onClose();
                  }}
                  className="p-3.5 rounded-2xl border border-zinc-200 hover:border-zinc-900 bg-[#FAFAFA] hover:bg-white text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 text-[13.5px] font-semibold text-zinc-900">
                    <Layers className="w-4 h-4 text-zinc-700 shrink-0" />
                    <span className="truncate">{preset.name}</span>
                  </div>
                  <div className="text-[12px] text-zinc-500 mt-1 tabular-nums">
                    Class: {preset.targetClass} · Target {preset.targetCount} images
                  </div>
                </button>
              ))}
            </div>
          </div>

          {savedPipelines.length > 0 && (
            <div>
              <div className="text-[11.5px] font-semibold text-zinc-500 mb-2.5">
                Saved Pipelines
              </div>
              <div className="space-y-2">
                {savedPipelines.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onLoadSaved(p);
                      onClose();
                    }}
                    className="w-full p-3 rounded-2xl border border-zinc-200 hover:border-zinc-900 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FolderOpen className="w-4 h-4 text-zinc-600 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-zinc-900 truncate">
                          {p.name}
                        </div>
                        <div className="text-[11.5px] text-zinc-500 tabular-nums">
                          {p.targetClass} · {p.targetCount} target
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                      {new Date(p.updatedAt).toLocaleDateString()}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
