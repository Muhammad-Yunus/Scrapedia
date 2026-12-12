import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  HardDrive,
  RefreshCw,
  Search,
  Server,
  Terminal,
  XCircle,
} from 'lucide-react';
import type { MonitoringOverviewResponse, MonitoringRunSummary } from '../types/scrapedia';

interface ResourceMonitoringViewProps {
  authToken: string | null;
  onOpenProjectById?: (pipelineId: number) => void;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

function formatUptime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export const ResourceMonitoringView: React.FC<ResourceMonitoringViewProps> = ({
  authToken,
  onOpenProjectById,
}) => {
  const [data, setData] = useState<MonitoringOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [logLevelFilter, setLogLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [logSearch, setLogSearch] = useState('');
  const [copiedLogs, setCopiedLogs] = useState(false);

  const fetchOverview = useCallback(
    async (background = false) => {
      if (!authToken) return;
      if (background) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await fetch('/api/monitoring/overview', {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const body = (await res.json()) as MonitoringOverviewResponse & { error?: string };
        if (!res.ok) {
          throw new Error(body.error || 'Failed to load monitoring telemetry.');
        }
        setData(body);
        setError(null);
        setSelectedRunId((prev) => {
          if (prev && body.recentRuns.some((r) => r.id === prev)) return prev;
          return body.recentRuns[0]?.id ?? null;
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach monitoring endpoint.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    void fetchOverview(false);
  }, [fetchOverview]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchOverview(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchOverview]);

  const selectedRun: MonitoringRunSummary | null = useMemo(() => {
    if (!data?.recentRuns.length) return null;
    return data.recentRuns.find((r) => r.id === selectedRunId) || data.recentRuns[0];
  }, [data, selectedRunId]);

  const filteredServerLogs = useMemo(() => {
    const entries = data?.serverLogs || [];
    const q = logSearch.trim().toLowerCase();
    return entries.filter((entry) => {
      if (logLevelFilter !== 'all' && entry.level !== logLevelFilter) return false;
      if (q) {
        return (
          entry.message.toLowerCase().includes(q) ||
          entry.source.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, logLevelFilter, logSearch]);

  const handleCopyServerLogs = async () => {
    const text = filteredServerLogs
      .map((l) => `[${formatShortTime(l.timestamp)}] [${l.level.toUpperCase()}] [${l.source}] ${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const memPercent =
    data && data.host.memTotalBytes > 0
      ? Math.min(100, Math.round((data.host.memUsedBytes / data.host.memTotalBytes) * 100))
      : 0;

  const diskUsedBytes =
    data && data.host.diskTotalBytes !== null && data.host.diskFreeBytes !== null
      ? Math.max(0, data.host.diskTotalBytes - data.host.diskFreeBytes)
      : null;

  const diskPercent =
    data &&
    data.host.diskTotalBytes &&
    diskUsedBytes !== null &&
    data.host.diskTotalBytes > 0
      ? Math.min(100, Math.round((diskUsedBytes / data.host.diskTotalBytes) * 100))
      : 0;

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#FAFAFA]">
      <div className="max-w-[1380px] mx-auto px-6 py-7 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[20px] font-semibold tracking-tight text-zinc-950">
                Resource Monitoring &amp; Logs
              </h1>
              {data && data.activeRuns.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-emerald-700">
                  <Activity className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{data.activeRuns.length}</span> active run
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-zinc-500 mt-0.5 tabular-nums">
              {data
                ? `${data.host.hostname} · ${data.host.platform} · Updated ${formatShortTime(data.capturedAt)}`
                : 'Collecting live host, GPU, SearXNG, and pipeline execution telemetry'}
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`px-3 py-1.5 rounded-xl border text-[12px] font-medium transition-colors cursor-pointer ${
                autoRefresh
                  ? 'bg-[#111214] text-white border-[#111214]'
                  : 'bg-white text-zinc-700 border-black/[0.08] hover:bg-zinc-50'
              }`}
            >
              Auto-refresh 5s: {autoRefresh ? 'On' : 'Off'}
            </button>
            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => void fetchOverview(true)}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-black/[0.08] hover:bg-zinc-50 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-[12.5px] text-rose-800">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void fetchOverview(false)}
              className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-800 font-medium hover:bg-rose-100 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading skeleton */}
        {loading && !data ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-[132px] bg-white border border-black/[0.07] rounded-[18px] p-4 animate-pulse"
              >
                <div className="h-3 w-24 bg-zinc-200 rounded mb-4" />
                <div className="h-6 w-32 bg-zinc-200 rounded mb-3" />
                <div className="h-2.5 w-40 bg-zinc-100 rounded" />
              </div>
            ))}
          </div>
        ) : data ? (
          <>
            {/* 4-Card Telemetry Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* CPU & Load */}
              <div className="bg-white border border-black/[0.07] rounded-[18px] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-zinc-500">
                  <span className="text-[11.5px] font-medium">Host CPU &amp; Load</span>
                  <Cpu className="w-4 h-4 text-zinc-400" />
                </div>
                <div className="text-[22px] font-semibold text-zinc-950 tracking-tight tabular-nums">
                  {data.host.cpuCount} cores · {data.host.loadAvg1m}
                </div>
                <div className="text-[11.5px] text-zinc-500 truncate tabular-nums">
                  Load {data.host.loadAvg1m} / {data.host.loadAvg5m} / {data.host.loadAvg15m} · Up{' '}
                  {formatUptime(data.host.uptimeSec)}
                </div>
              </div>

              {/* Memory */}
              <div className="bg-white border border-black/[0.07] rounded-[18px] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-zinc-500">
                  <span className="text-[11.5px] font-medium">System &amp; Process RAM</span>
                  <Server className="w-4 h-4 text-zinc-400" />
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[22px] font-semibold text-zinc-950 tracking-tight tabular-nums">
                    {formatBytes(data.host.memUsedBytes)}
                  </span>
                  <span className="text-[11.5px] text-zinc-500 tabular-nums">
                    / {formatBytes(data.host.memTotalBytes)} ({memPercent}%)
                  </span>
                </div>
                <div className="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      memPercent > 85 ? 'bg-rose-500' : memPercent > 70 ? 'bg-amber-500' : 'bg-[#111214]'
                    }`}
                    style={{ width: `${memPercent}%` }}
                  />
                </div>
                <div className="text-[11.5px] text-zinc-500 tabular-nums">
                  Node RSS {formatBytes(data.host.processRssBytes)} · Heap{' '}
                  {formatBytes(data.host.heapUsedBytes)}
                </div>
              </div>

              {/* Disk & Workspace */}
              <div className="bg-white border border-black/[0.07] rounded-[18px] p-4 space-y-2.5">
                <div className="flex items-center justify-between text-zinc-500">
                  <span className="text-[11.5px] font-medium">Disk &amp; Runtime</span>
                  <HardDrive className="w-4 h-4 text-zinc-400" />
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[22px] font-semibold text-zinc-950 tracking-tight tabular-nums">
                    {formatBytes(data.host.diskFreeBytes)} free
                  </span>
                  <span className="text-[11.5px] text-zinc-500 tabular-nums">
                    {data.host.diskTotalBytes
                      ? `/ ${formatBytes(data.host.diskTotalBytes)}`
                      : ''}
                  </span>
                </div>
                {data.host.diskTotalBytes ? (
                  <div className="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        diskPercent > 88 ? 'bg-rose-500' : 'bg-zinc-700'
                      }`}
                      style={{ width: `${diskPercent}%` }}
                    />
                  </div>
                ) : null}
                <div className="text-[11.5px] text-zinc-500 font-mono truncate">
                  Node {data.host.nodeVersion} · {data.host.arch}
                </div>
              </div>

              {/* GPU & Services */}
              <div className="bg-white border border-black/[0.07] rounded-[18px] p-4 space-y-2">
                <div className="flex items-center justify-between text-zinc-500">
                  <span className="text-[11.5px] font-medium">GPU / SAM &amp; SearXNG</span>
                  <Activity className="w-4 h-4 text-zinc-400" />
                </div>
                <div className="text-[16px] font-semibold text-zinc-950 truncate">
                  {data.gpu.gpuName
                    ? `${data.gpu.gpuName}${data.gpu.vramGb ? ` (${data.gpu.vramGb.toFixed(1)} GB)` : ''}`
                    : data.gpu.ok
                      ? `Device: ${data.gpu.device || 'cpu'}`
                      : 'Python GPU Unavailable'}
                </div>
                <div className="text-[11.5px] text-zinc-600 space-y-0.5 tabular-nums">
                  <div className="truncate">
                    SAM: {data.gpu.resolvedModel || '—'} · HF_TOKEN{' '}
                    {data.gpu.hfTokenEnvConfigured ? 'set' : 'missing'} · Gemini{' '}
                    {data.gpu.geminiConfigured ? 'ready' : 'unset'}
                  </div>
                  <div className="truncate">
                    SearXNG:{' '}
                    {data.searxng.running
                      ? `online (${data.searxng.url})`
                      : data.searxng.externalConfigured
                        ? 'external SEARXNG_URL'
                        : data.searxng.installed
                          ? 'installed (stopped)'
                          : 'not installed'}
                  </div>
                </div>
              </div>
            </div>

            {/* Two-column Workspace: Run History + Live Server Event Logs */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left 7 cols: Run History & Run Execution Logs */}
              <div className="lg:col-span-7 space-y-4">
                <div className="bg-white border border-black/[0.07] rounded-[18px] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-black/[0.06] flex items-center justify-between">
                    <div>
                      <h2 className="text-[14px] font-semibold text-zinc-900">
                        Pipeline Run History
                      </h2>
                      <p className="text-[11.5px] text-zinc-500">
                        Select any run to inspect its captured execution logs and counts
                      </p>
                    </div>
                    <span className="text-[11.5px] font-mono text-zinc-500 tabular-nums">
                      {data.recentRuns.length} run(s)
                    </span>
                  </div>

                  {data.recentRuns.length === 0 ? (
                    <div className="px-6 py-12 text-center text-[13px] text-zinc-500">
                      No pipeline runs recorded yet. Execute a workflow in Visual Flow Studio to
                      track run telemetry here.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-black/[0.06] text-[11px] font-medium text-zinc-500 bg-[#FAFAFA]">
                            <th className="py-2.5 px-4">Project</th>
                            <th className="py-2.5 px-3">Status</th>
                            <th className="py-2.5 px-3 text-right">Verified</th>
                            <th className="py-2.5 px-3 text-right">Uploaded</th>
                            <th className="py-2.5 px-3">Device</th>
                            <th className="py-2.5 px-4 text-right">Started</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/[0.05] text-[12.5px]">
                          {data.recentRuns.map((run) => {
                            const isSelected = selectedRun?.id === run.id;
                            return (
                              <tr
                                key={run.id}
                                onClick={() => setSelectedRunId(run.id)}
                                className={`cursor-pointer transition-colors ${
                                  isSelected ? 'bg-zinc-100/80' : 'hover:bg-zinc-50'
                                }`}
                              >
                                <td className="py-2.5 px-4">
                                  <div className="font-medium text-zinc-900 truncate max-w-[190px]">
                                    {run.projectName}
                                  </div>
                                  <div className="text-[11px] text-zinc-500 font-mono truncate max-w-[190px]">
                                    #{run.id} · {run.datasetVersion} · {run.targetClass}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <span
                                    className={`inline-flex items-center gap-1 text-[11.5px] font-medium ${
                                      run.status === 'completed'
                                        ? 'text-emerald-700'
                                        : run.status === 'running'
                                          ? 'text-sky-700'
                                          : run.status === 'aborted'
                                            ? 'text-amber-700'
                                            : 'text-rose-700'
                                    }`}
                                  >
                                    {run.status === 'completed' ? (
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                    ) : run.status === 'running' ? (
                                      <Clock className="w-3.5 h-3.5" />
                                    ) : (
                                      <XCircle className="w-3.5 h-3.5" />
                                    )}
                                    {run.status}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-800">
                                  {run.passedSamCount} / {run.targetCount}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-700">
                                  {run.uploadedCount}
                                </td>
                                <td className="py-2.5 px-3 text-[11px] font-mono text-zinc-500 truncate max-w-[130px]">
                                  {run.cudaDevice}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono text-[11.5px] text-zinc-500 tabular-nums">
                                  {formatShortTime(run.startedAt)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Selected Run Execution Logs */}
                {selectedRun && (
                  <div className="bg-white border border-black/[0.07] rounded-[18px] overflow-hidden">
                    <div className="px-5 py-3 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[13px] font-semibold text-zinc-900">
                        Run #{selectedRun.id} Execution Log — {selectedRun.projectName}
                      </div>
                      <div className="flex items-center gap-3 text-[11.5px] text-zinc-500 tabular-nums">
                        <span>Searched {selectedRun.searchedCount}</span>
                        <span>·</span>
                        <span>Downloaded {selectedRun.downloadedCount}</span>
                        <span>·</span>
                        <span>Rejected {selectedRun.rejectedCount}</span>
                        {onOpenProjectById && (
                          <button
                            type="button"
                            onClick={() => onOpenProjectById(selectedRun.pipelineId)}
                            className="ml-1 text-zinc-900 font-medium underline underline-offset-2 hover:text-black cursor-pointer"
                          >
                            Open Studio
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="bg-[#111214] text-zinc-200 font-mono text-[11.5px] p-4 max-h-[260px] overflow-y-auto space-y-1 leading-relaxed">
                      {selectedRun.logs.length === 0 ? (
                        <div className="text-zinc-500">
                          No log lines captured for this run yet.
                        </div>
                      ) : (
                        selectedRun.logs.map((line, idx) => (
                          <div key={idx} className="whitespace-pre-wrap break-words">
                            {line}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Right 5 cols: Live Server & Worker Event Logs */}
              <div className="lg:col-span-5 bg-white border border-black/[0.07] rounded-[18px] overflow-hidden">
                <div className="px-4 py-3.5 border-b border-black/[0.06] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Terminal className="w-4 h-4 text-zinc-700" />
                      <h2 className="text-[14px] font-semibold text-zinc-900">
                        Server &amp; Worker Event Stream
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyServerLogs()}
                      className="px-2.5 py-1 rounded-lg bg-[#F4F5F5] hover:bg-zinc-200 text-[11.5px] font-medium text-zinc-700 flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedLogs ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[150px]">
                      <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={logSearch}
                        onChange={(e) => setLogSearch(e.target.value)}
                        placeholder="Filter logs..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[#F4F5F5] text-[12px] text-zinc-900 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-1 bg-[#F4F5F5] p-0.5 rounded-xl">
                      {(['all', 'info', 'warn', 'error'] as const).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setLogLevelFilter(lvl)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer ${
                            logLevelFilter === lvl
                              ? 'bg-white text-zinc-900 shadow-xs'
                              : 'text-zinc-500 hover:text-zinc-900'
                          }`}
                        >
                          {lvl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="bg-[#111214] text-zinc-200 font-mono text-[11.5px] p-3.5 h-[560px] overflow-y-auto space-y-1.5">
                  {filteredServerLogs.length === 0 ? (
                    <div className="text-zinc-500 py-10 text-center">
                      No server events match the current filter.
                    </div>
                  ) : (
                    filteredServerLogs.map((entry) => (
                      <div
                        key={entry.id}
                        className="border-b border-white/[0.05] pb-1.5 last:border-b-0 leading-relaxed"
                      >
                        <div className="flex items-center gap-2 text-[10.5px] text-zinc-400 tabular-nums">
                          <span>{formatShortTime(entry.timestamp)}</span>
                          <span
                            className={
                              entry.level === 'error'
                                ? 'text-rose-400 font-semibold'
                                : entry.level === 'warn'
                                  ? 'text-amber-300 font-semibold'
                                  : 'text-emerald-400'
                            }
                          >
                            {entry.level.toUpperCase()}
                          </span>
                          <span className="text-zinc-500">[{entry.source}]</span>
                        </div>
                        <div className="text-zinc-100 break-words mt-0.5">{entry.message}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
