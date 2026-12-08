import React, { useState } from 'react';
import { Check, HardDrive, Trash2, X } from 'lucide-react';
import { AuthUser, RustfsConfigSummary } from '../types/scrapedia';

interface RustfsModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  authToken: string | null;
  configs: RustfsConfigSummary[];
  activeConfigId: number | null;
  onSelectConfig: (id: number | null) => void;
  onRefreshConfigs: () => Promise<void>;
  onOpenAuth: () => void;
}

export const RustfsModal: React.FC<RustfsModalProps> = ({
  open,
  onClose,
  user,
  authToken,
  configs,
  activeConfigId,
  onSelectConfig,
  onRefreshConfigs,
  onOpenAuth,
}) => {
  const [name, setName] = useState('Production RustFS');
  const [endpoint, setEndpoint] = useState('https://rustfs.example.com:9000');
  const [region, setRegion] = useState('us-east-1');
  const [bucket, setBucket] = useState('scrapedia-datasets');
  const [prefix, setPrefix] = useState('datasets/');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/rustfs-configs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name,
          endpoint,
          region,
          bucket,
          prefix,
          accessKey,
          secretKey,
          useSsl: endpoint.startsWith('https://'),
        }),
      });
      const data = (await resp.json()) as { config?: RustfsConfigSummary; error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error || 'Failed to save RustFS target.');
      } else {
        setStatusMsg('RustFS bucket saved securely.');
        setAccessKey('');
        setSecretKey('');
        await onRefreshConfigs();
        if (data.config) onSelectConfig(data.config.id);
      }
    } catch {
      setStatusMsg('Network error saving RustFS target.');
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async (configId?: number) => {
    if (!authToken) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/rustfs-configs/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(
          configId ? { configId } : { endpoint, region, bucket, accessKey, secretKey, prefix }
        ),
      });
      const data = (await resp.json()) as { ok?: boolean; message?: string };
      setStatusMsg(data.message || (data.ok ? 'Connected!' : 'Connection failed.'));
    } catch {
      setStatusMsg('Unable to test RustFS endpoint.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!authToken) return;
    await fetch(`/api/rustfs-configs/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (activeConfigId === id) onSelectConfig(null);
    await onRefreshConfigs();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[24px] w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl border border-black/[0.08]">
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-full bg-[#141517] text-white flex items-center justify-center">
              <HardDrive className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-[16px] font-semibold text-zinc-900">
                RustFS S3-Compatible Storage
              </h2>
              <p className="text-[12px] text-zinc-500">
                Stream verified dataset crops & YOLO/COCO annotations directly to RustFS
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

        <div className="p-6 overflow-y-auto scrapedia-scroll space-y-5">
          {!user ? (
            <div className="p-4 rounded-2xl bg-[#F4F5F5] flex items-center justify-between gap-3">
              <p className="text-[13px] text-zinc-700">
                Sign in with your username and password to store encrypted RustFS credentials.
              </p>
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-4 py-2 rounded-full bg-[#111214] text-white text-[12.5px] font-medium whitespace-nowrap cursor-pointer"
              >
                Sign in
              </button>
            </div>
          ) : (
            <>
              {configs.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-semibold text-zinc-500">
                    Saved RustFS Targets
                  </div>
                  {configs.map((c) => (
                    <div
                      key={c.id}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                        activeConfigId === c.id
                          ? 'border-zinc-900 bg-[#F8F9FA]'
                          : 'border-zinc-200 bg-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-zinc-900 truncate">
                          {c.name} · <span className="font-mono text-[12px]">{c.bucket}</span>
                        </div>
                        <div className="text-[11.5px] text-zinc-500 truncate">
                          {c.endpoint} · Key {c.accessKeyMasked}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleTest(c.id)}
                          className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-[12px] font-medium text-zinc-800 cursor-pointer"
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSelectConfig(activeConfigId === c.id ? null : c.id)
                          }
                          className={`px-3 py-1.5 rounded-xl text-[12px] font-medium cursor-pointer flex items-center gap-1 ${
                            activeConfigId === c.id
                              ? 'bg-[#111214] text-white'
                              : 'bg-[#F4F5F5] text-zinc-800 hover:bg-zinc-200'
                          }`}
                        >
                          {activeConfigId === c.id && <Check className="w-3 h-3" />}
                          {activeConfigId === c.id ? 'Active' : 'Use'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c.id)}
                          className="p-1.5 rounded-xl text-zinc-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleSave} className="space-y-3 pt-2 border-t border-zinc-200">
                <div className="text-[12.5px] font-semibold text-zinc-900">
                  Add New RustFS Endpoint
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Profile Name
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.05]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Endpoint URL
                    </label>
                    <input
                      type="url"
                      value={endpoint}
                      onChange={(e) => setEndpoint(e.target.value)}
                      required
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.05]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Bucket Name
                    </label>
                    <input
                      type="text"
                      value={bucket}
                      onChange={(e) => setBucket(e.target.value)}
                      required
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.05]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Prefix & Region
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={prefix}
                        onChange={(e) => setPrefix(e.target.value)}
                        className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.05]"
                      />
                      <input
                        type="text"
                        value={region}
                        onChange={(e) => setRegion(e.target.value)}
                        className="w-full bg-[#F4F5F5] rounded-xl px-2.5 py-2 text-[12.5px] border border-black/[0.05]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Access Key
                    </label>
                    <input
                      type="text"
                      value={accessKey}
                      onChange={(e) => setAccessKey(e.target.value)}
                      required
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.05]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Secret Key
                    </label>
                    <input
                      type="password"
                      value={secretKey}
                      onChange={(e) => setSecretKey(e.target.value)}
                      required
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.05]"
                    />
                  </div>
                </div>

                {statusMsg && (
                  <p className="text-[12.5px] text-zinc-700 bg-[#F4F5F5] px-3 py-2 rounded-xl">
                    {statusMsg}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleTest()}
                    className="px-4 py-2 rounded-full bg-[#F4F5F5] hover:bg-zinc-200 text-[12.5px] font-medium text-zinc-800 cursor-pointer"
                  >
                    Test Connection
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-5 py-2 rounded-full bg-[#111214] hover:bg-zinc-800 text-white text-[12.5px] font-medium cursor-pointer"
                  >
                    {busy ? 'Saving...' : 'Save RustFS Target'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
