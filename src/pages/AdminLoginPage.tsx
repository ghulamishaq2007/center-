import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import type { AppRoute } from '../lib/types';
import { INSTITUTE_MOTTO, INSTITUTE_NAME, SUPER_ADMIN_EMAIL } from '../lib/utils';

export function AdminLoginPage({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  const { signInAdminWithGoogle, authError, clearAuthError } = useAuth();
  const [busy, setBusy] = useState(false);

  const handleLogin = async () => {
    clearAuthError();
    setBusy(true);
    const ok = await signInAdminWithGoogle();
    setBusy(false);
    if (ok) {
      onNavigate('admin-dashboard');
    }
  };

  return (
    <div className="min-h-screen bg-[#0B192C] flex flex-col justify-center px-5 py-12">
      <div className="max-w-md w-full mx-auto">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 hover:text-white mb-8"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Homepage
        </button>

        <div className="bg-white rounded-2xl p-7 sm:p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6">
            <BrandMark className="w-10 h-10" />
            <div>
              <h1 className="font-display text-lg font-extrabold text-[#0B192C] tracking-tight">
                {INSTITUTE_NAME}
              </h1>
              <p className="text-xs text-slate-500">{INSTITUTE_MOTTO}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[#1D4ED8] mb-2">
            <ShieldCheck className="w-5 h-5" />
            <span className="text-sm font-semibold">Administrator Access</span>
          </div>
          <h2 className="font-display text-2xl font-bold text-[#0B192C]">
            Secure Admin Sign In
          </h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Access student management, attendance marking, assignments, monthly fee ledgers, and
            JazzCash / EasyPaisa payment verification.
          </p>

          <div className="mt-5 p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
            Authorized admin Google account:{' '}
            <span className="font-mono font-medium text-[#0B192C]">{SUPER_ADMIN_EMAIL}</span>
          </div>

          {authError && (
            <div className="mt-4 p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {authError}
            </div>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleLogin}
            className="mt-6 w-full py-3 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
          >
            {busy ? 'Verifying administrator...' : 'Sign in with Google (Admin)'}
          </button>

          <div className="mt-6 pt-5 border-t border-slate-100 text-center">
            <button
              type="button"
              onClick={() => onNavigate('student-login')}
              className="text-xs font-medium text-slate-600 hover:text-[#1D4ED8]"
            >
              Student? Go to Student Login
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
