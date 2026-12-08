import React, { useState } from 'react';
import { Lock, LogOut, User, X } from 'lucide-react';
import { AuthUser } from '../types/scrapedia';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  onAuthenticated: (token: string, user: AuthUser) => void;
  onLogout: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  onClose,
  user,
  onAuthenticated,
  onLogout,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await resp.json()) as {
        token?: string;
        user?: AuthUser;
        error?: string;
      };
      if (!resp.ok || !data.token || !data.user) {
        setError(data.error || 'Authentication failed.');
        return;
      }
      onAuthenticated(data.token, data.user);
      setPassword('');
      onClose();
    } catch {
      setError('Unable to connect to authentication server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[24px] w-full max-w-md overflow-hidden shadow-2xl border border-black/[0.08]">
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-zinc-900">
            {user ? 'Workspace Account' : mode === 'login' ? 'Sign In to Scrapedia' : 'Create Account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-zinc-100 text-zinc-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          {user ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-[#F4F5F5] flex items-center gap-3">
                <span className="w-10 h-10 rounded-full bg-[#111214] text-white flex items-center justify-center font-semibold text-[14px]">
                  {user.username.slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <div className="text-[14px] font-semibold text-zinc-900">{user.username}</div>
                  <div className="text-[12px] text-zinc-500 capitalize">{user.role}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onLogout();
                  onClose();
                }}
                className="w-full py-2.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-[13px] font-medium flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 p-1 bg-[#F4F5F5] rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`py-1.5 rounded-lg text-[12.5px] font-medium cursor-pointer transition-colors ${
                    mode === 'login' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`py-1.5 rounded-lg text-[12.5px] font-medium cursor-pointer transition-colors ${
                    mode === 'register' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  Register
                </button>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-zinc-700 mb-1">
                  Username
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ml_engineer"
                    required
                    minLength={3}
                    className="w-full bg-[#F4F5F5] rounded-xl pl-9 pr-3 py-2.5 text-[13px] text-zinc-900 border border-black/[0.05] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-zinc-700 mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    required
                    minLength={6}
                    className="w-full bg-[#F4F5F5] rounded-xl pl-9 pr-3 py-2.5 text-[13px] text-zinc-900 border border-black/[0.05] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
                  />
                </div>
              </div>

              {error && (
                <div className="text-[12px] text-rose-600 bg-rose-50 px-3 py-2 rounded-xl">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-full bg-[#111214] hover:bg-zinc-800 text-white text-[13px] font-medium disabled:opacity-50 cursor-pointer"
              >
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                  ? 'Sign In'
                  : 'Create Scrapedia Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
