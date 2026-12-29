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
import { useEffect, useState } from 'react';
import { AdmissionModal } from '../components/AdmissionModal';
import { BrandMark } from '../components/BrandMark';
import { SubmissionFileThumb } from '../components/SubmissionFileLink';
import { subscribePublicDemoClasses } from '../lib/firestoreService';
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
  const [selectedDemo, setSelectedDemo] = useState<DemoClass | null>(null);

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
                          onClick={() => setSelectedDemo(demo)}
                          className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
                        >
                          Register for Free Demo Class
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

      {/* Complete Demo Class Registration Form reusing AdmissionModal */}
      <AdmissionModal
        open={Boolean(selectedDemo)}
        demoClass={selectedDemo}
        defaultRegistrationType="demo"
        onClose={() => setSelectedDemo(null)}
      />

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
