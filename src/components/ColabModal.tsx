import React, { useEffect, useState } from 'react';
import { Check, Copy, Cpu, Download, X } from 'lucide-react';

interface ColabModalProps {
  open: boolean;
  onClose: () => void;
  exportParams: {
    pipelineName: string;
    crawlMode?: string;
    searxngUrl?: string;
    searxngEngines?: string;
    searchQuery: string;
    targetClass: string;
    seedUrlsText?: string;
    localFolderPath?: string;
    targetCount: number;
    resizeWidth: number;
    resizeHeight: number;
    cropMode: string;
    blurThreshold: number;
    samModel: string;
    samConfidenceThreshold: number;
    minAreaRatio: number;
    maxAreaRatio: number;
    strategyMode: string;
    maxIterations: number;
    annotationFormat?: string;
    rustfsEndpoint: string;
    rustfsBucket: string;
    rustfsPrefix: string;
  };
}

export const ColabModal: React.FC<ColabModalProps> = ({
  open,
  onClose,
  exportParams,
}) => {
  const [pythonScript, setPythonScript] = useState('');
  const [notebookJson, setNotebookJson] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    fetch('/api/colab/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(exportParams),
    })
      .then((r) => r.json())
      .then((data: { pythonScript?: string; notebookJson?: string }) => {
        setPythonScript(data.pythonScript || '');
        setNotebookJson(data.notebookJson || '');
      })
      .catch(() => {});
  }, [open, exportParams]);

  if (!open) return null;

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(pythonScript);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const slug = exportParams.targetClass.toLowerCase().replace(/[^a-z0-9]+/g, '_');

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[24px] w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-black/[0.08]">
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-full bg-[#E6EFE4] text-[#15803D] flex items-center justify-center">
              <Cpu className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-[16px] font-semibold text-zinc-900">
                Google Colab CUDA Runner (OpenCV + SAM 3.1 + RustFS)
              </h2>
              <p className="text-[12px] text-zinc-500">
                Export your visual flow directly to Colab T4/A100 GPU with CUDA FP16 inference
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-zinc-100 text-zinc-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 flex-1 overflow-y-auto scrapedia-scroll space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[12.5px] text-zinc-600">
              Class <span className="font-semibold text-zinc-900">{exportParams.targetClass}</span> ·
              Target <span className="font-semibold text-zinc-900 tabular-nums">{exportParams.targetCount}</span> ·
              Model <span className="font-mono text-[12px] text-zinc-900">{exportParams.samModel}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="px-3.5 py-1.5 rounded-full bg-[#F4F5F5] hover:bg-zinc-200 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Python'}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFile(pythonScript, `scrapedia_${slug}_cuda.py`, 'text/x-python')
                }
                className="px-3.5 py-1.5 rounded-full bg-[#F4F5F5] hover:bg-zinc-200 text-[12px] font-medium text-zinc-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download .py
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    notebookJson,
                    `Scrapedia_${slug}_SAM31_CUDA.ipynb`,
                    'application/json'
                  )
                }
                className="px-4 py-1.5 rounded-full bg-[#111214] hover:bg-zinc-800 text-white text-[12px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download .ipynb (Colab)
              </button>
            </div>
          </div>

          <pre className="bg-[#111214] text-zinc-100 rounded-2xl p-4 text-[12px] leading-relaxed overflow-x-auto font-mono max-h-[52vh] scrapedia-scroll">
            {pythonScript || 'Generating Colab CUDA pipeline...'}
          </pre>
        </div>
      </div>
    </div>
  );
};
