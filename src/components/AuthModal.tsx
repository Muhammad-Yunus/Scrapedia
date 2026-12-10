import React, { useState } from 'react';
import { Lock, LogOut, Mail, User, X } from 'lucide-react';
import { AuthUser } from '../types/scrapedia';

interface AuthFormProps {
  onAuthenticated: (token: string, user: AuthUser) => void;
  onSuccessClose?: () => void;
}

const AuthForm: React.FC<AuthFormProps> = ({ onAuthenticated, onSuccessClose }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register') {
      if (name.trim().length < 2) {
        setError('Full name must be at least 2 characters.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Password and confirm password do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload =
        mode === 'login'
          ? { username: username.trim(), password }
          : {
              name: name.trim(),
              username: username.trim(),
              password,
              confirmPassword,
            };
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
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
      setConfirmPassword('');
      onSuccessClose?.();
    } catch {
      setError('Unable to connect to authentication server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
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

      {mode === 'register' && (
        <div>
          <label className="block text-[12px] font-medium text-zinc-700 mb-1">Name</label>
          <div className="relative">
            <User className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
              required
              minLength={2}
              className="w-full bg-[#F4F5F5] rounded-xl pl-9 pr-3 py-2.5 text-[13px] text-zinc-900 border border-black/[0.05] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
            />
          </div>
        </div>
      )}

      <div>
        <label className="block text-[12px] font-medium text-zinc-700 mb-1">
          Username or Email
        </label>
        <div className="relative">
          <Mail className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="admin@demo.com"
            required
            minLength={3}
            className="w-full bg-[#F4F5F5] rounded-xl pl-9 pr-3 py-2.5 text-[13px] text-zinc-900 border border-black/[0.05] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
          />
        </div>
      </div>

      <div>
        <label className="block text-[12px] font-medium text-zinc-700 mb-1">Password</label>
        <div className="relative">
          <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
            required
            minLength={mode === 'register' ? 8 : 1}
            className="w-full bg-[#F4F5F5] rounded-xl pl-9 pr-3 py-2.5 text-[13px] text-zinc-900 border border-black/[0.05] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
          />
        </div>
      </div>

      {mode === 'register' && (
        <div>
          <label className="block text-[12px] font-medium text-zinc-700 mb-1">
            Confirm Password
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              required
              minLength={8}
              className="w-full bg-[#F4F5F5] rounded-xl pl-9 pr-3 py-2.5 text-[13px] text-zinc-900 border border-black/[0.05] focus:outline-none focus:ring-2 focus:ring-zinc-900/15"
            />
          </div>
        </div>
      )}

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
  );
};

interface AuthGatePageProps {
  onAuthenticated: (token: string, user: AuthUser) => void;
}

export const AuthGatePage: React.FC<AuthGatePageProps> = ({ onAuthenticated }) => {
  return (
    <div className="min-h-screen w-screen bg-[#C8DAD0] p-4 flex items-center justify-center">
      <div className="w-full max-w-[440px] bg-white rounded-[28px] overflow-hidden shadow-[0_24px_70px_rgba(16,24,20,0.14)] border border-black/[0.06]">
        <div className="bg-[#111214] px-7 py-6 text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#2B2D31] flex items-center justify-center shrink-0">
              <svg width="22" height="18" viewBox="0 0 26 22" fill="none">
                <path d="M2.5 19L7.5 3H11.5L6.5 19H2.5Z" fill="#FFFFFF" />
                <path d="M10.5 19L15.5 3H19.5L14.5 19H10.5Z" fill="#FFFFFF" />
                <rect x="20" y="3" width="4" height="16" rx="0.5" fill="#FFFFFF" />
              </svg>
            </div>
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight leading-tight">
                Scrapedia
              </h1>
              <p className="text-[12px] text-zinc-400 mt-0.5">
                Sign in to access your dataset pipeline workspace
              </p>
            </div>
          </div>
        </div>

        <div className="p-7">
          <AuthForm onAuthenticated={onAuthenticated} />
        </div>
      </div>
    </div>
  );
};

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
  if (!open) return null;

  const displayName = user?.name || user?.username || '';

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-[24px] w-full max-w-md overflow-hidden shadow-2xl border border-black/[0.08]">
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-zinc-900">
            {user ? 'Workspace Account' : 'Sign In to Scrapedia'}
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
                  {displayName.slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="text-[14px] font-semibold text-zinc-900 truncate">
                    {displayName}
                  </div>
                  <div className="text-[12px] text-zinc-500 truncate">
                    {user.username} · <span className="capitalize">{user.role}</span>
                  </div>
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
            <AuthForm onAuthenticated={onAuthenticated} onSuccessClose={onClose} />
          )}
        </div>
      </div>
    </div>
  );
};
