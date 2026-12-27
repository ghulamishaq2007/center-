import { ArrowLeft, Eye, EyeOff, KeyRound, MailCheck, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import type { AppRoute } from '../lib/types';
import { INSTITUTE_MOTTO, INSTITUTE_NAME } from '../lib/utils';

export function AdminLoginPage({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  const {
    signInAdminWithGoogle,
    signInAdminWithEmail,
    sendAdminPasswordReset,
    resendPendingVerificationEmail,
    needsEmailVerification,
    authError,
    clearAuthError,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busyGoogle, setBusyGoogle] = useState(false);
  const [busyEmail, setBusyEmail] = useState(false);
  const [localError, setLocalError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);

  const handleGoogleLogin = async () => {
    clearAuthError();
    setLocalError('');
    setInfoMessage('');
    setBusyGoogle(true);
    const ok = await signInAdminWithGoogle();
    setBusyGoogle(false);
    if (ok) {
      onNavigate('admin-dashboard');
    }
  };

  const handleEmailLogin = async (e: FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setLocalError('');
    setInfoMessage('');
    setBusyEmail(true);
    const res = await signInAdminWithEmail(email, password);
    setBusyEmail(false);
    if (res.ok) {
      onNavigate('admin-dashboard');
    } else if (res.error) {
      setLocalError(res.error);
    }
  };

  const handlePasswordReset = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setInfoMessage('');
    setResetBusy(true);
    const res = await sendAdminPasswordReset(email);
    setResetBusy(false);
    if (res.ok) {
      setInfoMessage(res.message);
      setResetMode(false);
    } else {
      setLocalError(res.message);
    }
  };

  const handleResendVerification = async () => {
    setLocalError('');
    setInfoMessage('');
    setResendBusy(true);
    const res = await resendPendingVerificationEmail();
    setResendBusy(false);
    if (res.ok) {
      setInfoMessage(res.message);
    } else {
      setLocalError(res.message);
    }
  };

  const displayError = localError || authError;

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
            <span className="text-sm font-semibold">Admin &amp; Staff Access</span>
          </div>
          <h2 className="font-display text-2xl font-bold text-[#0B192C]">
            {resetMode ? 'Reset Password' : 'Secure Admin Sign In'}
          </h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            {resetMode
              ? 'Enter your authorized staff or admin email to receive a secure password reset link.'
              : 'Sign in with the Owner account or your authorized staff email to access the Admin Panel.'}
          </p>

          {displayError && (
            <div className="mt-4 p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {displayError}
            </div>
          )}

          {infoMessage && (
            <div className="mt-4 p-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
              {infoMessage}
            </div>
          )}

          {needsEmailVerification && (
            <button
              type="button"
              disabled={resendBusy}
              onClick={handleResendVerification}
              className="mt-3 w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
            >
              <MailCheck className="w-4 h-4" />
              {resendBusy ? 'Sending verification email...' : 'Resend Verification Email'}
            </button>
          )}

          {resetMode ? (
            <form onSubmit={handlePasswordReset} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Authorized Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@example.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>
              <button
                type="submit"
                disabled={resetBusy}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
              >
                <KeyRound className="w-4 h-4" />
                {resetBusy ? 'Sending reset link...' : 'Send Reset Link'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetMode(false);
                  setLocalError('');
                }}
                className="w-full text-xs font-medium text-slate-600 hover:text-[#0B192C]"
              >
                Back to Sign In
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                disabled={busyGoogle || busyEmail}
                onClick={handleGoogleLogin}
                className="mt-5 w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
              >
                {busyGoogle ? 'Verifying account...' : 'Sign in with Google'}
              </button>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                  Or Staff Email &amp; Password
                </span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>

              <form onSubmit={handleEmailLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@institute.com"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-600">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetMode(true);
                        clearAuthError();
                        setLocalError('');
                        setInfoMessage('');
                      }}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline"
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-[#0B192C]"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busyEmail || busyGoogle}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B192C] hover:bg-[#102A43] disabled:opacity-60 rounded-lg transition-colors"
                >
                  {busyEmail ? 'Signing in...' : 'Sign in with Email'}
                </button>
              </form>
            </>
          )}

          <p className="mt-5 text-[11px] text-slate-500 text-center">
            Only accounts authorized by the Owner can access the Admin Panel.
          </p>

          <div className="mt-4 pt-4 border-t border-slate-100 text-center">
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
