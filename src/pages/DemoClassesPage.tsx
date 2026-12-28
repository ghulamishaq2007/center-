import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Menu,
  Video,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { BrandMark } from '../components/BrandMark';
import { Modal } from '../components/Modal';
import { SubmissionFileThumb } from '../components/SubmissionFileLink';
import { registerForDemoClass, subscribePublicDemoClasses } from '../lib/firestoreService';
import type { AppRoute, DemoClass } from '../lib/types';
import {
  COURSE_IMAGES,
  INSTITUTE_NAME,
  formatDemoDate,
  formatDemoTimeRange,
  isValidDemoImageUrl,
} from '../lib/utils';

export function DemoClassesPage({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoClasses, setDemoClasses] = useState<DemoClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // Registration modal state
  const [selectedDemo, setSelectedDemo] = useState<DemoClass | null>(null);
  const [studentName, setStudentName] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [regSuccess, setRegSuccess] = useState<{ studentName: string; courseName: string } | null>(null);

  useEffect(() => {
    const unsub = subscribePublicDemoClasses(
      (list) => {
        setDemoClasses(list);
        setError(false);
        setLoading(false);
      },
      () => {
        setError(true);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const openRegisterModal = (demo: DemoClass) => {
    setSelectedDemo(demo);
    setStudentName('');
    setWhatsappNumber('');
    setFormError('');
    setRegSuccess(null);
  };

  const closeRegisterModal = () => {
    setSelectedDemo(null);
    setFormError('');
    setRegSuccess(null);
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedDemo) return;
    setFormError('');

    const cleanName = studentName.trim();
    const cleanPhone = whatsappNumber.trim();
    const digits = cleanPhone.replace(/\D/g, '');

    if (cleanName.length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    if (digits.length < 7 || digits.length > 15) {
      setFormError('Please enter a valid WhatsApp number.');
      return;
    }

    setSubmitting(true);
    try {
      await registerForDemoClass({
        demoClassId: selectedDemo.id,
        courseName: selectedDemo.courseName,
        studentName: cleanName,
        whatsappNumber: cleanPhone,
      });
      setRegSuccess({
        studentName: cleanName,
        courseName: selectedDemo.courseName,
      });
      setStudentName('');
      setWhatsappNumber('');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to complete registration. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Top Bar matching HomePage design */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <BrandMark className="w-8 h-8 shrink-0" />
            <span className="font-display text-base sm:text-lg font-extrabold tracking-tight text-[#0B192C]">
              {INSTITUTE_NAME}
            </span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="inline-flex items-center gap-1.5 hover:text-[#0B192C] transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Home
            </button>
            <span className="text-[#1D4ED8] font-semibold whitespace-nowrap shrink-0">
              Free Demo Classes
            </span>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('student-login')}
              className="hidden sm:inline-flex items-center px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Student Login
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg"
              aria-label="Toggle navigation menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-2">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('home');
              }}
              className="w-full text-left py-2.5 text-sm font-medium text-slate-700 hover:text-[#1D4ED8]"
            >
              Back to Home
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('student-login');
              }}
              className="w-full mt-2 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              Student Login
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1">
        <section className="bg-white border-b border-slate-200 py-12 lg:py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-sm font-semibold text-[#1D4ED8]">Live Orientation Sessions</p>
                <h1 className="mt-2 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0B192C]">
                  Free Demo Classes
                </h1>
                <p className="mt-3 text-base text-slate-600 leading-relaxed">
                  Join our upcoming live demo sessions at zero cost to explore the course syllabus,
                  meet the instructor, and experience our teaching style before enrolling.
                </p>
              </div>
              <div className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg self-start md:self-auto shrink-0">
                <CheckCircle2 className="w-4 h-4" />
                100% Free — No Payment Required
              </div>
            </div>
          </div>
        </section>

        <section className="py-12 lg:py-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
                {[1, 2, 3].map((k) => (
                  <div
                    key={k}
                    className="h-96 bg-slate-100 border border-slate-200 rounded-xl animate-pulse"
                  />
                ))}
              </div>
            ) : error ? (
              <div className="p-10 bg-white border border-slate-200 rounded-xl text-center">
                <p className="text-sm font-medium text-slate-700">
                  Unable to load demo classes right now. Please refresh the page in a moment.
                </p>
              </div>
            ) : demoClasses.length === 0 ? (
              <div className="p-12 bg-white border border-slate-200 rounded-xl text-center max-w-xl mx-auto">
                <Video className="w-9 h-9 text-slate-400 mx-auto" />
                <h2 className="mt-3 font-display text-lg font-bold text-[#0B192C]">
                  No Demo Classes Scheduled Yet
                </h2>
                <p className="mt-1.5 text-sm text-slate-600">
                  Our next live free demo sessions will appear here automatically as soon as they
                  are published by the institute.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('home')}
                  className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to Home
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
                {demoClasses.map((demo, idx) => {
                  const fallbackImg = Object.values(COURSE_IMAGES)[idx % 3];
                  const imgSrc = isValidDemoImageUrl(demo.imageUrl) ? demo.imageUrl : fallbackImg;
                  return (
                    <article
                      key={demo.id}
                      className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                    >
                      <div className="relative aspect-[4/3] bg-slate-100 overflow-hidden">
                        <SubmissionFileThumb
                          fileUrl={imgSrc}
                          alt={demo.courseName}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-3 right-3 text-xs font-semibold px-2.5 py-1 rounded border bg-emerald-50 text-emerald-800 border-emerald-200">
                          Free Demo
                        </span>
                      </div>

                      <div className="p-6 flex flex-col flex-1">
                        <h2 className="font-display text-lg font-bold text-[#0B192C]">
                          {demo.courseName}
                        </h2>
                        <p className="mt-2 text-sm text-slate-600 leading-relaxed flex-1">
                          {demo.description}
                        </p>

                        <div className="mt-5 pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                          <div className="flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                            <span className="font-medium text-[#0B192C]">
                              {formatDemoDate(demo.demoDate)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Clock className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                            <span className="font-medium text-slate-700">
                              {formatDemoTimeRange(demo.startTime, demo.endTime)}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => openRegisterModal(demo)}
                          className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                        >
                          Join / Register
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Demo Registration Modal */}
      <Modal
        open={Boolean(selectedDemo)}
        onClose={closeRegisterModal}
        title={regSuccess ? 'Registration Confirmed' : 'Register for Free Demo Class'}
        subtitle={
          selectedDemo
            ? `${selectedDemo.courseName} · ${formatDemoDate(selectedDemo.demoDate)}`
            : undefined
        }
        size="sm"
      >
        {selectedDemo && regSuccess ? (
          <div className="space-y-4 text-center py-2">
            <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-display text-lg font-bold text-[#0B192C]">
                You&apos;re Registered!
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                Thank you, <span className="font-semibold text-[#0B192C]">{regSuccess.studentName}</span>.
                Your free seat for{' '}
                <span className="font-semibold text-[#0B192C]">{regSuccess.courseName}</span> has
                been saved. Our team will contact you on WhatsApp with the class details.
              </p>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 space-y-1">
              <p>
                <span className="font-medium text-[#0B192C]">Date:</span>{' '}
                {formatDemoDate(selectedDemo.demoDate)}
              </p>
              <p>
                <span className="font-medium text-[#0B192C]">Timing:</span>{' '}
                {formatDemoTimeRange(selectedDemo.startTime, selectedDemo.endTime)}
              </p>
              <p className="font-semibold text-emerald-700">Free Demo Class — No Fee Required</p>
            </div>
            <button
              type="button"
              onClick={closeRegisterModal}
              className="w-full py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
            >
              Done
            </button>
          </div>
        ) : selectedDemo ? (
          <form onSubmit={handleRegisterSubmit} className="space-y-4">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex items-start justify-between gap-3">
              <div className="text-xs text-slate-600 space-y-1">
                <p className="text-sm font-semibold text-[#0B192C]">{selectedDemo.courseName}</p>
                <p>{formatDemoDate(selectedDemo.demoDate)}</p>
                <p>{formatDemoTimeRange(selectedDemo.startTime, selectedDemo.endTime)}</p>
              </div>
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded border bg-emerald-50 text-emerald-800 border-emerald-200 shrink-0">
                Free Demo
              </span>
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                Student Name *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                WhatsApp Number *
              </label>
              <input
                type="tel"
                required
                maxLength={24}
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="e.g. 03001234567"
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25 focus:border-[#1D4ED8]"
              />
            </div>

            {formError && (
              <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {formError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={closeRegisterModal}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
              >
                {submitting ? 'Registering...' : 'Register for Free'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Simple Footer matching HomePage palette */}
      <footer className="bg-[#0B192C] text-slate-300 py-8 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <p className="text-slate-400">
            © {new Date().getFullYear()} {INSTITUTE_NAME}. All demo classes are free to attend.
          </p>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="hover:text-white transition-colors"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate('student-login')}
              className="hover:text-white transition-colors"
            >
              Student Login
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
