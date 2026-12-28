import { ArrowLeft, Eye, EyeOff, Lock, UserCheck } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { BrandMark } from '../components/BrandMark';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import { createPasswordResetRequest } from '../lib/firestoreService';
import type { AppRoute } from '../lib/types';
import {
  HERO_IMAGE,
  INSTITUTE_MOTTO,
  INSTITUTE_NAME,
  cleanCnicDigits,
  formatCnic,
} from '../lib/utils';

export function StudentLoginPage({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  const { signInStudentWithCnic, signInStudentWithGoogle, authError, clearAuthError } = useAuth();
  const [cnic, setCnic] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Forgot password modal state
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetCnic, setResetCnic] = useState('');
  const [resetPhone, setResetPhone] = useState('');
  const [resetNote, setResetNote] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const resetInFlightRef = useRef(false);
  const [resetMessage, setResetMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    clearAuthError();
    setSubmitting(true);
    const res = await signInStudentWithCnic(cnic, password);
    setSubmitting(false);
    if (res.ok) {
      onNavigate('student-dashboard');
    } else {
      setError(res.error || 'Login failed.');
    }
  };

  const handleGoogleLogin = async () => {
    setError('');
    setSubmitting(true);
    const res = await signInStudentWithGoogle();
    setSubmitting(false);
    if (res.ok) {
      onNavigate('student-dashboard');
    } else {
      setError(res.error || 'Google sign-in failed.');
    }
  };

  const handleResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (resetInFlightRef.current || resetBusy) return;
    setResetMessage(null);
    const digits = cleanCnicDigits(resetCnic);
    const phoneDigits = resetPhone.replace(/\D/g, '');
    if (digits.length !== 13) {
      setResetMessage({ type: 'err', text: 'Enter your valid 13-digit CNIC / B-Form number.' });
      return;
    }
    if (phoneDigits.length < 7) {
      setResetMessage({
        type: 'err',
        text: 'Enter your registered mobile number (at least 7 digits).',
      });
      return;
    }

    const sessionKey = `leh_pwd_reset_sent_${digits}`;
    try {
      if (window.sessionStorage.getItem(sessionKey) === '1') {
        setResetMessage({
          type: 'ok',
          text: 'A password reset request has already been submitted in this session. Please wait for the institute administration to review it.',
        });
        return;
      }
    } catch {
      // Ignore storage access errors
    }

    resetInFlightRef.current = true;
    setResetBusy(true);
    try {
      await createPasswordResetRequest({
        cnic: formatCnic(resetCnic),
        phone: resetPhone.trim(),
        note: resetNote,
      });
      try {
        window.sessionStorage.setItem(sessionKey, '1');
      } catch {
        // Ignore storage access errors
      }
      setResetMessage({
        type: 'ok',
        text: 'If the provided CNIC / B-Form and mobile number match a registered student account, your password reset request has been saved for admin review.',
      });
      setResetCnic('');
      setResetPhone('');
      setResetNote('');
    } catch {
      setResetMessage({
        type: 'err',
        text: 'Unable to submit your request right now. Please try again later.',
      });
    } finally {
      resetInFlightRef.current = false;
      setResetBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Left Institutional Panel */}
      <div className="hidden lg:flex lg:w-1/2 relative bg-[#0B192C] text-white flex-col justify-between p-12 overflow-hidden">
        <img
          src={HERO_IMAGE}
          alt="LEARN & EARN HUB online learning"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-25"
        />
        <div className="relative z-10 flex items-center gap-3">
          <BrandMark className="w-9 h-9" inverted />
          <span className="font-display text-lg font-extrabold tracking-tight">
            {INSTITUTE_NAME}
          </span>
        </div>
        <div className="relative z-10 max-w-md">
          <p className="text-sm font-medium text-blue-300">{INSTITUTE_MOTTO}</p>
          <h1 className="mt-2 font-display text-3xl font-extrabold leading-tight">
            Student Portal Access
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed">
            Sign in to view your class timing, daily attendance calendar, assignment deadlines,
            monthly fee vouchers, and payment verification status.
          </p>
        </div>
        <p className="relative z-10 text-xs text-slate-400">
          Student accounts are created exclusively by the {INSTITUTE_NAME} administration.
        </p>
      </div>

      {/* Right Login Form */}
      <div className="flex-1 flex flex-col justify-center px-5 py-10 sm:px-10">
        <div className="max-w-md w-full mx-auto">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#0B192C] mb-8"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Homepage
          </button>

          <div className="flex items-center gap-3 lg:hidden mb-6">
            <BrandMark className="w-8 h-8" />
            <span className="font-display text-base font-extrabold text-[#0B192C]">
              {INSTITUTE_NAME}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
            <div className="flex items-center gap-2.5 text-[#1D4ED8] mb-2">
              <UserCheck className="w-5 h-5" />
              <span className="text-sm font-semibold">Student Login</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-[#0B192C]">
              Welcome back
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Enter your registered CNIC / B-Form number and password.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="student-cnic" className="block text-sm font-medium text-[#0B192C] mb-1.5">
                  CNIC / B-Form Number
                </label>
                <input
                  id="student-cnic"
                  type="text"
                  inputMode="numeric"
                  autoComplete="username"
                  required
                  value={cnic}
                  onChange={(e) => setCnic(formatCnic(e.target.value))}
                  placeholder="35202-1234567-1"
                  maxLength={15}
                  className="w-full px-3.5 py-2.5 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="student-password" className="block text-sm font-medium text-[#0B192C]">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setForgotOpen(true)}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    Forgot Password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="student-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full pl-3.5 pr-11 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-[#0B192C]"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {(error || authError) && (
                <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
                  {error || authError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 py-3 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
              >
                <Lock className="w-4 h-4" />
                {submitting ? 'Signing in...' : 'Login to Student Portal'}
              </button>
            </form>

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="px-3 bg-white text-slate-500">Or continue with linked Google email</span>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogleLogin}
              className="w-full py-2.5 px-4 text-sm font-medium text-[#0B192C] bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              Sign in with Google
            </button>

            <div className="mt-6 pt-5 border-t border-slate-100 text-center space-y-2">
              <p className="text-xs text-slate-500">
                No public registration is available. Contact admissions to receive your Student ID and credentials.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('admin-login')}
                className="text-xs font-medium text-slate-600 hover:text-[#1D4ED8]"
              >
                Are you an administrator? Go to Admin Login
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Forgot Password Modal */}
      <Modal
        open={forgotOpen}
        onClose={() => {
          setForgotOpen(false);
          setResetMessage(null);
        }}
        title="Forgot Password"
        subtitle="Request a password reset from the institute administrator."
        size="sm"
      >
        <form onSubmit={handleResetSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
              Registered CNIC / B-Form
            </label>
            <input
              type="text"
              required
              value={resetCnic}
              onChange={(e) => setResetCnic(formatCnic(e.target.value))}
              placeholder="35202-1234567-1"
              maxLength={15}
              className="w-full px-3.5 py-2.5 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
              Registered Mobile Number
            </label>
            <input
              type="tel"
              required
              value={resetPhone}
              onChange={(e) => setResetPhone(e.target.value)}
              placeholder="0300-0000000"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
              Note (optional)
            </label>
            <textarea
              rows={2}
              value={resetNote}
              onChange={(e) => setResetNote(e.target.value)}
              placeholder="Add any helpful detail for admin verification"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
            />
          </div>
          {resetMessage && (
            <div
              className={`p-3 text-sm rounded-lg border ${
                resetMessage.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-800 border-red-200'
              }`}
            >
              {resetMessage.text}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setForgotOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resetBusy}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
            >
              {resetBusy ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
