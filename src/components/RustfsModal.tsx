import React, { useState } from 'react';
import { AlertTriangle, Check, Edit3, HardDrive, Trash2, X } from 'lucide-react';
import { AuthUser, RustfsConfigSummary } from '../types/scrapedia';

interface RustfsModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  authToken: string | null;
  configs: RustfsConfigSummary[];
  activeConfigId: number | null;
  envRustfsStatus?: {
    configured: boolean;
    endpoint: string | null;
    bucket: string | null;
  } | null;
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
  envRustfsStatus,
  onSelectConfig,
  onRefreshConfigs,
  onOpenAuth,
}) => {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('Production RustFS');
  const [endpoint, setEndpoint] = useState('http://localhost:9000');
  const [region, setRegion] = useState('us-east-1');
  const [bucket, setBucket] = useState('scrapedia-datasets');
  const [prefix, setPrefix] = useState('datasets/');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const resetForm = () => {
    setEditingId(null);
    setName('Production RustFS');
    setEndpoint(envRustfsStatus?.endpoint || 'http://localhost:9000');
    setRegion('us-east-1');
    setBucket(envRustfsStatus?.bucket || 'scrapedia-datasets');
    setPrefix('datasets/');
    setAccessKey('');
    setSecretKey('');
  };

  const startEdit = (c: RustfsConfigSummary) => {
    setEditingId(c.id);
    setName(c.name);
    setEndpoint(c.endpoint);
    setRegion(c.region || 'us-east-1');
    setBucket(c.bucket);
    setPrefix(c.prefix || 'datasets/');
    setAccessKey('');
    setSecretKey('');
    setStatusMsg(
      c.needsKeyReentry
        ? {
            ok: false,
            text: `Re-enter Access Key (or keep current) and Secret Key for "${c.name}", then click Update RustFS Target.`,
          }
        : null
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const cleanEndpoint = endpoint.trim().replace(/\/+$/, '');
      if (editingId) {
        const body: Record<string, unknown> = {
          name,
          endpoint: cleanEndpoint,
          region,
          bucket: bucket.trim(),
          prefix: prefix.trim(),
          useSsl: cleanEndpoint.startsWith('https://'),
        };
        if (accessKey.trim()) body.accessKey = accessKey.trim();
        if (secretKey.trim()) body.secretKey = secretKey.trim();

        const resp = await fetch(`/api/rustfs-configs/${editingId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(body),
        });
        const data = (await resp.json()) as { config?: RustfsConfigSummary; error?: string };
        if (!resp.ok) {
          setStatusMsg({ ok: false, text: data.error || 'Failed to update RustFS target.' });
        } else {
          setStatusMsg({ ok: true, text: 'RustFS target updated securely.' });
          await onRefreshConfigs();
          if (data.config) onSelectConfig(data.config.id);
          resetForm();
        }
      } else {
        const resp = await fetch('/api/rustfs-configs', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            name,
            endpoint: cleanEndpoint,
            region,
            bucket: bucket.trim(),
            prefix: prefix.trim(),
            accessKey: accessKey.trim(),
            secretKey: secretKey.trim(),
            useSsl: cleanEndpoint.startsWith('https://'),
          }),
        });
        const data = (await resp.json()) as { config?: RustfsConfigSummary; error?: string };
        if (!resp.ok) {
          setStatusMsg({ ok: false, text: data.error || 'Failed to save RustFS target.' });
        } else {
          setStatusMsg({ ok: true, text: 'RustFS bucket saved and activated.' });
          await onRefreshConfigs();
          if (data.config) onSelectConfig(data.config.id);
          resetForm();
        }
      }
    } catch {
      setStatusMsg({ ok: false, text: 'Network error saving RustFS target.' });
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
      const hasFormCreds = Boolean(accessKey.trim() && secretKey.trim());
      const effectiveConfigId =
        configId ?? (!hasFormCreds ? editingId ?? activeConfigId ?? undefined : undefined);

      if (!effectiveConfigId && !hasFormCreds) {
        setStatusMsg({
          ok: false,
          text: 'Enter Endpoint, Access Key, and Secret Key (or click Test on a saved target above).',
        });
        setBusy(false);
        return;
      }

      const resp = await fetch('/api/rustfs-configs/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(
          effectiveConfigId
            ? { configId: effectiveConfigId }
            : {
                endpoint: endpoint.trim().replace(/\/+$/, ''),
                region,
                bucket: bucket.trim(),
                accessKey: accessKey.trim(),
                secretKey: secretKey.trim(),
                prefix,
              }
        ),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        message?: string;
        needsKeyReentry?: boolean;
      };
      setStatusMsg({
        ok: Boolean(data.ok),
        text: data.message || (data.ok ? 'Connected!' : 'Connection failed.'),
      });
      if (data.needsKeyReentry) {
        await onRefreshConfigs();
      }
    } catch {
      setStatusMsg({ ok: false, text: 'Unable to test RustFS endpoint.' });
    } finally {
      setBusy(false);
    }
  };

  const handleTestEnv = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/rustfs-configs/test-env', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await resp.json()) as { ok?: boolean; message?: string };
      setStatusMsg({
        ok: Boolean(data.ok),
        text: data.message || (data.ok ? 'Connected (.env)!' : 'Env connection failed.'),
      });
    } catch {
      setStatusMsg({ ok: false, text: 'Unable to test .env RustFS endpoint.' });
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
    if (editingId === id) resetForm();
    await onRefreshConfigs();
  };

  const editingConfig = editingId ? configs.find((c) => c.id === editingId) : null;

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
                Stream verified dataset crops &amp; YOLO/COCO annotations directly to RustFS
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
          {statusMsg && (
            <div
              className={`text-[12.5px] px-3.5 py-2.5 rounded-xl border ${
                statusMsg.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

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
              {envRustfsStatus?.configured && envRustfsStatus.endpoint && (
                <div className="p-3 rounded-2xl border border-zinc-200 bg-[#F8F9FA] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-zinc-900 truncate">
                      Environment Default (.env) ·{' '}
                      <span className="font-mono text-[12px]">
                        {envRustfsStatus.bucket || 'scrapedia-datasets'}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-zinc-500 truncate">
                      {envRustfsStatus.endpoint}
                      {configs.length > 0
                        ? ' · Used when no saved profile is active'
                        : ' · Active fallback target'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTestEnv()}
                    className="px-3 py-1.5 rounded-xl bg-white border border-black/[0.08] hover:bg-zinc-100 text-[12px] font-medium text-zinc-800 cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    Test Env
                  </button>
                </div>
              )}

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
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold text-zinc-900 truncate">
                            {c.name} · <span className="font-mono text-[12px]">{c.bucket}</span>
                          </span>
                          {c.needsKeyReentry && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10.5px] font-medium shrink-0">
                              <AlertTriangle className="w-3 h-3" />
                              Re-enter Secret Key
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-zinc-500 truncate">
                          {c.endpoint} · Key {c.accessKeyMasked}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTest(c.id)}
                          className="px-3 py-1.5 rounded-xl bg-[#F4F5F5] hover:bg-zinc-200 text-[12px] font-medium text-zinc-800 cursor-pointer disabled:opacity-50"
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(c)}
                          title="Edit or re-enter keys"
                          className="p-1.5 rounded-xl text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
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
                          onClick={() => void handleDelete(c.id)}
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
                <div className="flex items-center justify-between">
                  <div className="text-[12.5px] font-semibold text-zinc-900">
                    {editingConfig
                      ? `Edit Target: ${editingConfig.name}`
                      : 'Add New RustFS Endpoint'}
                  </div>
                  {editingConfig && (
                    <button
                      type="button"
                      onClick={resetForm}
                      className="text-[11.5px] font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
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
                      S3 Endpoint URL
                    </label>
                    <input
                      type="url"
                      placeholder="http://43.173.35.155:9000"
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
                      Prefix &amp; Region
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
                      Access Key {editingConfig && '(leave blank to keep)'}
                    </label>
                    <input
                      type="text"
                      placeholder={editingConfig ? editingConfig.accessKeyMasked : 'RustFS Access Key'}
                      value={accessKey}
                      onChange={(e) => setAccessKey(e.target.value)}
                      required={!editingConfig}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.05]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-zinc-700 mb-1">
                      Secret Key{' '}
                      {editingConfig &&
                        !editingConfig.needsKeyReentry &&
                        '(leave blank to keep)'}
                    </label>
                    <input
                      type="password"
                      placeholder={editingConfig ? '••••••••' : 'RustFS Secret Key'}
                      value={secretKey}
                      onChange={(e) => setSecretKey(e.target.value)}
                      required={!editingConfig || Boolean(editingConfig.needsKeyReentry)}
                      className="w-full bg-[#F4F5F5] rounded-xl px-3 py-2 text-[13px] border border-black/[0.05]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTest()}
                    className="px-4 py-2 rounded-full bg-[#F4F5F5] hover:bg-zinc-200 text-[12.5px] font-medium text-zinc-800 cursor-pointer disabled:opacity-50"
                  >
                    Test Connection
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-5 py-2 rounded-full bg-[#111214] hover:bg-zinc-800 text-white text-[12.5px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    {busy
                      ? 'Saving...'
                      : editingConfig
                        ? 'Update RustFS Target'
                        : 'Save RustFS Target'}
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
