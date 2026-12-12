import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Images,
  Maximize2,
  Minimize2,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { RunMetrics } from '../types/scrapedia';

export type TerminalPanelMode = 'closed' | 'collapsed' | 'normal' | 'expanded';

interface TerminalConsoleProps {
  mode: TerminalPanelMode;
  onChangeMode: (mode: TerminalPanelMode) => void;
  isRunning: boolean;
  activeStage: string | null;
  metrics: RunMetrics;
  batchCap: number;
  targetCount: number;
  activeVersion: string;
  logs: string[];
  onClearLogs: () => void;
  onOpenGallery: () => void;
}

const STAGE_LABEL: Record<string, string> = {
  search: 'Searching & Crawling',
  extract: 'Extracting Streams',
  watermark_filter: 'Watermark & Text Filter',
  preprocess: 'OpenCV Preprocess',
  sam_detect: 'SAM 3.1 / Vision Detect',
  quality_gate: 'Quality Gate Check',
  active_learning: 'Active Learning Gate',
  data_augmentation: 'Data Augmentation',
  loop_strategy: 'Loop Strategy',
  dataset_split: 'Train / Val / Test Split',
  rustfs_upload: 'Uploading to RustFS S3',
  archive_export: 'Packaging & Pushing Archive',
};

function getLineClass(line: string): string {
  if (line.includes('[ERROR]') || line.includes('Error:')) {
    return 'text-rose-400';
  }
  if (line.includes('REJECT ') || line.includes('FAILED') || line.includes('[TERMINATED]')) {
    return 'text-amber-300';
  }
  if (line.includes('REVIEW QUEUE')) {
    return 'text-violet-300';
  }
  if (line.includes('PASS ') || line.includes('[AUGMENT]') || line.includes('[ARCHIVE]') || line.includes('[HF PUSH]') || line.includes('[ROBOFLOW PUSH]') || line.includes('[WEBHOOK]')) {
    return 'text-emerald-300';
  }
  if (line.includes('s3://') || line.includes('RustFS connected')) {
    return 'text-sky-300';
  }
  return 'text-zinc-300';
}

export const TerminalConsole: React.FC<TerminalConsoleProps> = ({
  mode,
  onChangeMode,
  isRunning,
  activeStage,
  metrics,
  batchCap,
  targetCount,
  activeVersion,
  logs,
  onClearLogs,
  onOpenGallery,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (scrollRef.current && (mode === 'normal' || mode === 'expanded')) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, mode]);

  const handleCopyLogs = async () => {
    if (logs.length === 0) return;
    const text = logs.join('\n');
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const el = document.createElement('textarea');
        el.value = text;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore copy failure
    }
  };

  if (mode === 'closed') return null;

  const safeCap = Math.max(1, batchCap || targetCount || 12);
  const pct = Math.min(100, Math.round((metrics.passedSamCount / safeCap) * 100));
  const isTerminated = !isRunning && logs.some((l) => l.includes('[TERMINATED]'));
  const stageText = isRunning
    ? (activeStage && STAGE_LABEL[activeStage]) || 'Running Pipeline...'
    : logs.some((l) => l.includes('Error:') || l.includes('[ERROR]'))
      ? 'Aborted'
      : isTerminated
        ? 'Terminated'
        : logs.length > 0
          ? 'Finished'
          : 'Ready';

  const heightClass =
    mode === 'collapsed'
      ? 'h-[42px]'
      : mode === 'expanded'
        ? 'h-[380px]'
        : 'h-[210px]';

  return (
    <section
      aria-label="Execution Terminal Console"
      className={`${heightClass} w-full bg-[#111214] text-zinc-100 border-t border-white/10 flex flex-col shrink-0 transition-[height] duration-150 select-text z-20`}
    >
      {/* Terminal Toolbar Header with Real Progress Bar */}
      <div className="h-[42px] px-4 flex items-center justify-between gap-4 border-b border-white/[0.08] shrink-0 bg-[#151619]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 text-[12px] font-medium text-zinc-200 whitespace-nowrap shrink-0">
            <Terminal className="w-3.5 h-3.5 text-zinc-400" />
            <span>Console</span>
            <span className="text-zinc-500">·</span>
            <span className="font-mono text-[11px] text-zinc-400">{activeVersion}</span>
          </div>

          <span
            className={`text-[11.5px] font-medium truncate ${
              isRunning
                ? 'text-emerald-400'
                : stageText === 'Aborted'
                  ? 'text-rose-400'
                  : stageText === 'Terminated'
                    ? 'text-amber-400'
                    : 'text-zinc-400'
            }`}
          >
            {stageText}
          </span>
        </div>

        {/* Real Progress Bar + Tabular Metrics */}
        <div className="flex items-center gap-4 min-w-0">
          <div className="hidden sm:flex items-center gap-2.5">
            <div className="w-36 md:w-52 h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  stageText === 'Aborted'
                    ? 'bg-rose-500'
                    : isRunning
                      ? 'bg-emerald-400'
                      : 'bg-emerald-500'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="text-[11.5px] font-mono tabular-nums text-zinc-200 whitespace-nowrap">
              {metrics.passedSamCount}/{safeCap} ({pct}%)
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-zinc-400 whitespace-nowrap">
            <span>Goal {metrics.passedSamCount}/{targetCount}</span>
            <span>·</span>
            <span>Uploaded {metrics.uploadedCount}</span>
            <span>·</span>
            <span>Rejected {metrics.rejectedCount}</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyLogs()}
              disabled={logs.length === 0}
              title="Copy execution logs"
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                copied
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-zinc-300 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenGallery}
              title="Open Project Dataset Gallery"
              className="px-2.5 py-1 rounded-md text-[11px] font-medium text-zinc-300 hover:text-white hover:bg-white/[0.08] flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Images className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Gallery</span>
            </button>
            <button
              type="button"
              onClick={onClearLogs}
              title="Clear terminal output"
              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChangeMode(mode === 'expanded' ? 'normal' : 'expanded')}
              title={mode === 'expanded' ? 'Restore size' : 'Expand terminal'}
              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              {mode === 'expanded' ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onChangeMode(mode === 'collapsed' ? 'normal' : 'collapsed')}
              title={mode === 'collapsed' ? 'Expand console' : 'Collapse console'}
              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              {mode === 'collapsed' ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('closed')}
              title="Close console"
              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Terminal Stream Output */}
      {mode !== 'collapsed' && (
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-4 py-2.5 font-mono text-[11.5px] leading-[1.6] space-y-0.5 scrapedia-scroll bg-[#0D0E10]"
        >
          {logs.length === 0 ? (
            <div className="text-zinc-500">
              $ scrapedia run --version {activeVersion} · Press &quot;Run once&quot; on the canvas to stream scraping, OpenCV preprocessing, SAM 3.1 verification, and RustFS upload logs.
            </div>
          ) : (
            logs.map((line, i) => (
              <div key={i} className="flex gap-3">
                <span className="text-zinc-600 select-none w-7 text-right shrink-0 tabular-nums">
                  {i + 1}
                </span>
                <span className={`break-all ${getLineClass(line)}`}>{line}</span>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
};
