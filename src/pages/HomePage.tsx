import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Mail,
  MapPin,
  Menu,
  Phone,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { AdmissionModal } from '../components/AdmissionModal';
import { BrandMark } from '../components/BrandMark';
import { SubmissionFileThumb } from '../components/SubmissionFileLink';
import { createContactInquiry, loadPublicInfo, subscribePublicCourses } from '../lib/firestoreService';
import type { AppRoute, Course, PublicInfo } from '../lib/types';
import {
  CAMPUS_IMAGE,
  COURSE_IMAGES,
  HERO_IMAGE,
  INSTITUTE_MOTTO,
  INSTITUTE_NAME,
  formatPKR,
  isCourseImageRef,
  isValidCourseImageUrl,
} from '../lib/utils';

export function HomePage({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(true);
  const [coursesError, setCoursesError] = useState(false);
  const [enrollingCourse, setEnrollingCourse] = useState<Course | null>(null);
  const [publicInfo, setPublicInfo] = useState<PublicInfo | null>(null);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    void loadPublicInfo().then((info) => setPublicInfo(info));
    const unsub = subscribePublicCourses(
      (list) => {
        setCourses(list);
        setCoursesError(false);
        setCoursesLoading(false);
      },
      () => {
        setCoursesError(true);
        setCoursesLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const handleContactSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setContactFeedback(null);
    if (contactName.trim().length < 2) {
      setContactFeedback({ type: 'err', text: 'Please enter your full name.' });
      return;
    }
    if (contactPhone.trim().length < 7) {
      setContactFeedback({ type: 'err', text: 'Please enter a valid phone or WhatsApp number.' });
      return;
    }
    if (contactMessage.trim().length < 5) {
      setContactFeedback({ type: 'err', text: 'Please write a brief message about your inquiry.' });
      return;
    }
    setContactSubmitting(true);
    try {
      await createContactInquiry({
        name: contactName,
        phone: contactPhone,
        email: contactEmail,
        message: contactMessage,
      });
      setContactName('');
      setContactPhone('');
      setContactEmail('');
      setContactMessage('');
      setContactFeedback({
        type: 'ok',
        text: 'Thank you for contacting LEARN & EARN HUB. Our admissions desk will respond shortly.',
      });
    } catch {
      setContactFeedback({
        type: 'err',
        text: 'Could not send your message right now. Please try again later.',
      });
    } finally {
      setContactSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Exact 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#home"
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <BrandMark className="w-8 h-8 shrink-0" />
            <span className="font-display text-base sm:text-lg font-extrabold tracking-tight text-[#0B192C]">
              {INSTITUTE_NAME}
            </span>
          </a>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#home" className="hover:text-[#0B192C] transition-colors whitespace-nowrap shrink-0">
              Home
            </a>
            <a href="#about" className="hover:text-[#0B192C] transition-colors whitespace-nowrap shrink-0">
              About Us
            </a>
            <a href="#courses" className="hover:text-[#0B192C] transition-colors whitespace-nowrap shrink-0">
              Courses
            </a>
            <a href="#contact" className="hover:text-[#0B192C] transition-colors whitespace-nowrap shrink-0">
              Contact
            </a>
            <button
              type="button"
              onClick={() => onNavigate('student-login')}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap shrink-0"
            >
              Student Portal
            </button>
          </nav>

          {/* Zone 3: Primary Actions */}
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
              onClick={() => onNavigate('demo-classes')}
              className="hidden sm:inline-flex items-center px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Demo Classes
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

        {/* Mobile menu */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-2">
            {[
              { label: 'Home', href: '#home' },
              { label: 'About Us', href: '#about' },
              { label: 'Courses', href: '#courses' },
              { label: 'Contact', href: '#contact' },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2.5 text-sm font-medium text-slate-700 hover:text-[#1D4ED8]"
              >
                {item.label}
              </a>
            ))}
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
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('demo-classes');
              }}
              className="w-full py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
            >
              Demo Classes
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('admin-login');
              }}
              className="w-full py-2.5 text-sm font-medium text-[#0B192C] border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Admin Login
            </button>
          </div>
        )}
      </header>

      {/* Hero Section */}
      <section id="home" className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-semibold text-[#1D4ED8]">
                {INSTITUTE_MOTTO}
              </p>
              <h1
                className="mt-3 font-display font-extrabold tracking-tight text-[#0B192C] leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
              >
                Structured online education built for real career progress
              </h1>
              <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                {INSTITUTE_NAME} connects live instructor-led batches with a dedicated Student
                Management System for attendance tracking, assignments, grading, monthly fees, and
                verified JazzCash or EasyPaisa payments.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onNavigate('student-login')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Student Login
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('demo-classes')}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Demo Classes
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#courses"
                  className="inline-flex items-center px-5 py-3 text-sm font-semibold text-[#0B192C] border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Explore Courses
                </a>
              </div>
              <p className="mt-6 text-xs text-slate-500">
                Enrolled students log in with their CNIC / B-Form number. Accounts are issued exclusively by the institute administration.
              </p>
            </div>

            <div className="lg:col-span-6 flex">
              <div className="relative w-full min-h-[300px] sm:min-h-[380px] rounded-2xl overflow-hidden bg-gradient-to-br from-[#0B192C] to-[#1D4ED8]">
                <img
                  src={HERO_IMAGE}
                  alt="Student attending an online class at LEARN & EARN HUB"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B192C]/70 via-transparent to-transparent" />
                <div className="absolute bottom-5 left-5 right-5 text-white">
                  <p className="text-sm font-semibold">Live Batches · Structured Curriculum</p>
                  <p className="text-xs text-blue-100 mt-0.5">
                    Access your attendance, assignments, and monthly fee receipts from mobile or desktop.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column metric strip below hero */}
          <div className="mt-14 pt-8 border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
            <div>
              <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#0B192C]">
                Rs. 2,000
              </p>
              <p className="mt-1 text-sm text-slate-600">Standard Monthly Fee</p>
            </div>
            <div>
              <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#0B192C]">
                100%
              </p>
              <p className="mt-1 text-sm text-slate-600">Online Live Sessions</p>
            </div>
            <div>
              <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#0B192C]">
                24 Hours
              </p>
              <p className="mt-1 text-sm text-slate-600">Payment Review Window</p>
            </div>
            <div>
              <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#0B192C]">
                JazzCash / EP
              </p>
              <p className="mt-1 text-sm text-slate-600">Manual Verified Payments</p>
            </div>
          </div>
        </div>
      </section>

      {/* About Us Section */}
      <section id="about" className="py-16 lg:py-24 bg-[#F8FAFC]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-6">
              <div className="rounded-2xl overflow-hidden bg-slate-200 aspect-[16/10]">
                <img
                  src={CAMPUS_IMAGE}
                  alt="LEARN & EARN HUB collaborative learning environment"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            <div className="lg:col-span-6">
              <p className="text-sm font-semibold text-[#1D4ED8]">About Our Institute</p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#0B192C]" style={{ textWrap: 'balance' }}>
                Practical skills paired with transparent academic management
              </h2>
              <p className="mt-4 text-base text-slate-600 leading-relaxed">
                {INSTITUTE_NAME} was founded to make career-oriented online education reliable,
                affordable, and structured for students across every city. Instead of scattered
                chat groups, every enrolled student receives an official Student ID, a personal
                dashboard, monthly fee statements, and direct assignment feedback from instructors.
              </p>
              <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 bg-white border border-slate-200 rounded-xl">
                  <CalendarCheck className="w-5 h-5 text-[#1D4ED8]" />
                  <h3 className="mt-2.5 text-sm font-semibold text-[#0B192C]">Daily Attendance</h3>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Present, absent, leave, and late records displayed on a monthly calendar.
                  </p>
                </div>
                <div className="p-4 bg-white border border-slate-200 rounded-xl">
                  <CreditCard className="w-5 h-5 text-[#1D4ED8]" />
                  <h3 className="mt-2.5 text-sm font-semibold text-[#0B192C]">Clear Fee Tracking</h3>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Supports custom fees, scholarships, partial payments, and printable receipts.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Courses Section */}
      <section id="courses" className="py-16 lg:py-24 bg-white border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#1D4ED8]">Academic Programs</p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#0B192C]">
                Courses built for employment and freelancing
              </h2>
            </div>
            <p className="text-sm text-slate-600">
              Scholarships and custom fee waivers available through admissions.
            </p>
          </div>

          {coursesLoading ? (
            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
              {[1, 2, 3].map((k) => (
                <div key={k} className="h-96 bg-slate-100 border border-slate-200 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : coursesError ? (
            <div className="mt-10 p-10 bg-slate-50 border border-slate-200 rounded-xl text-center">
              <p className="text-sm font-medium text-slate-700">
                Unable to load courses right now. Please refresh the page in a moment.
              </p>
            </div>
          ) : courses.length === 0 ? (
            <div className="mt-10 p-12 bg-slate-50 border border-slate-200 rounded-xl text-center">
              <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
              <h3 className="mt-3 font-display text-lg font-bold text-[#0B192C]">
                Courses Coming Soon
              </h3>
              <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
                No active courses are currently published. Once the institute publishes courses from the Admin Panel, they will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
              {courses.map((course, idx) => {
                const imgSrc =
                  isValidCourseImageUrl(course.imageUrl)
                    ? course.imageUrl
                    : Object.values(COURSE_IMAGES)[idx % 3];
                const isOpen = course.admissionsOpen !== false;
                return (
                  <article
                    key={course.id}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                  >
                    <div className="relative aspect-[4/3] bg-slate-100 overflow-hidden">
                      {isCourseImageRef(imgSrc) ? (
                        <SubmissionFileThumb
                          fileUrl={imgSrc}
                          alt={course.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={imgSrc}
                          alt={course.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                      <span
                        className={`absolute top-3 right-3 text-xs font-semibold px-2.5 py-1 rounded border ${
                          isOpen
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-900/85 text-white border-slate-700'
                        }`}
                      >
                        {isOpen ? 'Admissions Open' : 'Closed'}
                      </span>
                    </div>
                    <div className="p-6 flex flex-col flex-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
                        <span className="font-mono text-[#1D4ED8]">{course.code}</span>
                        <span aria-hidden="true">·</span>
                        <span>{course.duration}</span>
                      </div>
                      <h3 className="mt-2 font-display text-lg font-bold text-[#0B192C]">
                        {course.title}
                      </h3>
                      <p className="mt-2 text-sm text-slate-600 leading-relaxed flex-1">
                        {course.description}
                      </p>
                      <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-sm">
                        <span className="text-xs text-slate-500 truncate pr-2">
                          {course.schedule || 'Live Online Batch'}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#0B192C] whitespace-nowrap shrink-0">
                          {formatPKR(course.defaultFee)}/mo
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={!isOpen}
                        onClick={() => {
                          if (!isOpen) return;
                          setEnrollingCourse(course);
                        }}
                        className={`mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg transition-colors ${
                          isOpen
                            ? 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white'
                            : 'bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200'
                        }`}
                      >
                        {isOpen ? (
                          <>
                            Enroll Now
                            <ArrowRight className="w-4 h-4" />
                          </>
                        ) : (
                          'Admissions Closed'
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <AdmissionModal
        open={Boolean(enrollingCourse)}
        course={enrollingCourse}
        allCourses={courses}
        onClose={() => setEnrollingCourse(null)}
      />

      {/* Portal Capabilities */}
      <section className="py-16 lg:py-24 bg-[#0B192C] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5">
              <p className="text-sm font-semibold text-blue-300">Digital Student Portal</p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight" style={{ textWrap: 'balance' }}>
                Everything a student needs in one reliable portal
              </h2>
              <p className="mt-4 text-base text-slate-300 leading-relaxed">
                Designed for fast access on mobile phones and desktops. Log in securely with your
                CNIC / B-Form number to check attendance, submit assignments, and manage monthly fees.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('student-login')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg transition-colors"
                >
                  Open Student Portal
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('admin-login')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-100 border border-slate-600 hover:bg-[#102A43] rounded-lg transition-colors"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Admin Login
                </button>
              </div>
            </div>

            <div className="lg:col-span-7 divide-y divide-slate-800 border-t border-b border-slate-800">
              {[
                {
                  num: '01.',
                  icon: CalendarCheck,
                  title: 'Monthly Attendance Calendar',
                  desc: 'Track present, absent, leave, and late days with automatically calculated attendance percentages.',
                },
                {
                  num: '02.',
                  icon: BookOpen,
                  title: 'Assignments & Instructor Feedback',
                  desc: 'Download course handouts, upload completed work, and view awarded marks and remarks.',
                },
                {
                  num: '03.',
                  icon: CreditCard,
                  title: 'Monthly Fee Ledger & Partial Payments',
                  desc: 'Clear status labels for Unpaid, Partially Paid, Payment Under Review, and Fully Paid with scholarships reflected automatically.',
                },
                {
                  num: '04.',
                  icon: ClipboardCheck,
                  title: 'Verified JazzCash & EasyPaisa Submissions',
                  desc: 'Copy the institute account number, upload your payment receipt screenshot, and prevent duplicate Transaction IDs.',
                },
              ].map((item) => (
                <div key={item.num} className="py-5 flex items-start gap-4">
                  <span className="font-mono text-sm text-blue-300 pt-0.5 shrink-0">{item.num}</span>
                  <div>
                    <h3 className="font-display text-base font-bold text-white">{item.title}</h3>
                    <p className="mt-1 text-sm text-slate-300 leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Contact Section */}
      <section id="contact" className="py-16 lg:py-24 bg-[#F8FAFC]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
            <div className="lg:col-span-5">
              <p className="text-sm font-semibold text-[#1D4ED8]">Contact &amp; Admissions</p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#0B192C]">
                Speak with our admissions desk
              </h2>
              <p className="mt-3 text-base text-slate-600 leading-relaxed">
                Ask about upcoming batches, class timings, fee structures, or student account
                assistance.
              </p>

              <div className="mt-8 space-y-4 text-sm text-slate-700">
                <div className="flex items-start gap-3">
                  <Phone className="w-5 h-5 text-[#1D4ED8] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-[#0B192C]">Phone / WhatsApp</p>
                    <p className="text-slate-600 font-mono">
                      {publicInfo?.contactPhone || '+92 300 0000000'}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Mail className="w-5 h-5 text-[#1D4ED8] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-[#0B192C]">Email</p>
                    <p className="text-slate-600">
                      {publicInfo?.contactEmail || 'admissions@learnandearnhub.pk'}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <MapPin className="w-5 h-5 text-[#1D4ED8] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-semibold text-[#0B192C]">Campus</p>
                    <p className="text-slate-600">
                      {publicInfo?.address || 'Online Campus — Nationwide, Pakistan'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7">
              <form
                onSubmit={handleContactSubmit}
                className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="contact-name" className="block text-sm font-medium text-[#0B192C] mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="contact-name"
                      type="text"
                      required
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Your full name"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-phone" className="block text-sm font-medium text-[#0B192C] mb-1.5">
                      Phone / WhatsApp
                    </label>
                    <input
                      id="contact-phone"
                      type="tel"
                      required
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="0300-0000000"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="contact-email" className="block text-sm font-medium text-[#0B192C] mb-1.5">
                    Email (optional)
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label htmlFor="contact-message" className="block text-sm font-medium text-[#0B192C] mb-1.5">
                    Message
                  </label>
                  <textarea
                    id="contact-message"
                    rows={4}
                    required
                    value={contactMessage}
                    onChange={(e) => setContactMessage(e.target.value)}
                    placeholder="Tell us which course or batch you are interested in..."
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>

                {contactFeedback && (
                  <div
                    className={`flex items-start gap-2.5 p-3 rounded-lg text-sm border ${
                      contactFeedback.type === 'ok'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-red-50 text-red-800 border-red-200'
                    }`}
                  >
                    {contactFeedback.type === 'ok' && <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />}
                    <span>{contactFeedback.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={contactSubmitting}
                  className="px-6 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors"
                >
                  {contactSubmitting ? 'Sending...' : 'Send Inquiry'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Dark Navy Footer */}
      <footer className="bg-[#06101F] text-slate-300 py-12 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-8 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <BrandMark className="w-8 h-8" inverted />
              <div>
                <p className="font-display text-base font-extrabold text-white tracking-tight">
                  {INSTITUTE_NAME}
                </p>
                <p className="text-xs text-slate-400">{INSTITUTE_MOTTO}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-6 text-sm">
              <a href="#home" className="hover:text-white transition-colors">Home</a>
              <a href="#about" className="hover:text-white transition-colors">About Us</a>
              <a href="#courses" className="hover:text-white transition-colors">Courses</a>
              <a href="#contact" className="hover:text-white transition-colors">Contact</a>
              <button
                type="button"
                onClick={() => onNavigate('student-login')}
                className="hover:text-white transition-colors"
              >
                Student Login
              </button>
              <button
                type="button"
                onClick={() => onNavigate('admin-login')}
                className="hover:text-white transition-colors"
              >
                Admin Portal
              </button>
            </div>
          </div>
          <div className="pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <p>© {new Date().getFullYear()} {INSTITUTE_NAME}. All rights reserved.</p>
            <p>Online Education &amp; Student Management Portal</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
