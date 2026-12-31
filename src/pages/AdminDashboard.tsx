import {
  Archive,
  ArrowRightLeft,
  Bell,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  FileBarChart2,
  FileText,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserCog,
  UserPlus,
  UserX,
  Users,
  Video,
  X,
} from 'lucide-react';
import { createUserWithEmailAndPassword, signOut as secondarySignOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BrandMark } from '../components/BrandMark';
import { Modal } from '../components/Modal';
import {
  SubmissionFileActionLink,
  SubmissionFileThumb,
  SubmissionFileViewer,
} from '../components/SubmissionFileLink';
import {
  AdminNotificationsSection,
  FeesManagementSection,
  InstituteSettingsSection,
  PaymentVerificationSection,
  ReportsSection,
} from '../components/admin/AdminPaymentsAndReports';
import {
  AdminPasswordResetsSection,
  AdminResetPasswordModal,
} from '../components/admin/AdminPasswordResetsSection';
import { AdmissionsSection } from '../components/admin/AdmissionsSection';
import { AllRegisteredStudentsSection } from '../components/admin/AllRegisteredStudentsSection';
import { ConfirmActionModal } from '../components/admin/ConfirmActionModal';
import { DemoClassesSection } from '../components/admin/DemoClassesSection';
import { DemoRegistrationsSection } from '../components/admin/DemoRegistrationsSection';
import { StaffManagementSection } from '../components/admin/StaffManagementSection';
import { useAuth } from '../context/AuthContext';
import {
  OperationType,
  db,
  handleFirestoreError,
  secondaryAuth,
} from '../lib/firebase';
import {
  DEFAULT_SETTINGS,
  deleteAssignmentDoc,
  deleteBatchDoc,
  deleteCourseDoc,
  deleteStudentDoc,
  loadInstituteSettings,
  seedStarterCourses,
  updateAdmissionStatus,
} from '../lib/firestoreService';
import {
  fetchPasswordResetBackendStatus,
  saveInitialPasswordToVault,
} from '../lib/passwordVault';
import { ROLE_META } from '../lib/staffConfig';
import { logStaffActivity } from '../lib/staffService';
import {
  cacheAssignmentFileBlobUrl,
  cacheCourseImageBlobUrl,
  cacheStudentPhotoBlobUrl,
  prepareAssignmentFilePayload,
  prepareCourseImagePayload,
  prepareStudentPhotoPayload,
} from '../lib/submissionFiles';
import type {
  AdmissionApplication,
  AppRoute,
  Assignment,
  AttendanceRecord,
  AttendanceStatus,
  Batch,
  ContactMessage,
  Course,
  FeeRecord,
  InstituteSettings,
  NotificationItem,
  PasswordResetRequest,
  Payment,
  Student,
  Submission,
} from '../lib/types';
import {
  ASSIGNMENT_FILE_SCHEME,
  COURSE_IMAGES,
  COURSE_IMAGE_SCHEME,
  INSTITUTE_NAME,
  STUDENT_PHOTO_SCHEME,
  buildDueDate,
  cleanCnicDigits,
  cnicToSyntheticEmail,
  currentDateKey,
  currentMonthKey,
  formatCnic,
  formatMonthLabel,
  formatPKR,
  generateDocId,
  generateStudentId,
  getSubmissionStatusMeta,
  isCourseImageRef,
  isImageFile,
  isPdfFile,
  isSubmissionFileRef,
  isValidCourseImageUrl,
  isValidStudentPhotoUrl,
  isValidSubmissionFileUrl,
} from '../lib/utils';
import {
  calculateAgeFromDob,
  formatDobDisplay,
  resolveDisplayAge,
} from '../lib/validation';

type AdminSection =
  | 'dashboard'
  | 'admissions'
  | 'demo-registrations'
  | 'students'
  | 'all-registered-students'
  | 'add-student'
  | 'courses'
  | 'demo-classes'
  | 'batches'
  | 'attendance'
  | 'assignments'
  | 'fees'
  | 'payments'
  | 'notifications'
  | 'password-resets'
  | 'reports'
  | 'settings'
  | 'staff';

const ADMIN_NAV: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'admissions', label: 'Admissions', icon: ClipboardList },
  { id: 'demo-registrations', label: 'Demo Registrations', icon: ClipboardCheck },
  { id: 'students', label: 'Student Management', icon: Users },
  { id: 'all-registered-students', label: 'All Registered Students', icon: UserCheck },
  { id: 'add-student', label: 'Add Student', icon: UserPlus },
  { id: 'courses', label: 'Courses', icon: BookOpen },
  { id: 'demo-classes', label: 'Demo Classes', icon: Video },
  { id: 'batches', label: 'Batches', icon: Layers },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
  { id: 'assignments', label: 'Assignments', icon: BookOpen },
  { id: 'fees', label: 'Fees Management', icon: CreditCard },
  { id: 'payments', label: 'Payment Verification', icon: ShieldCheck },
  { id: 'password-resets', label: 'Password Reset Requests', icon: KeyRound },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'reports', label: 'Reports', icon: FileBarChart2 },
  { id: 'staff', label: 'Staff Management', icon: UserCog },
  { id: 'settings', label: 'Institute Settings', icon: Settings },
];

export function AdminDashboard({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  const { user, isOwner, staffRole, can, auditActor, signOutUser } = useAuth();
  const [section, setSection] = useState<AdminSection>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey());

  // Core data
  const [settings, setSettings] = useState<InstituteSettings>(DEFAULT_SETTINGS);
  const [students, setStudents] = useState<Student[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [resetRequests, setResetRequests] = useState<PasswordResetRequest[]>([]);
  const [contactMessages, setContactMessages] = useState<ContactMessage[]>([]);
  const [admissions, setAdmissions] = useState<AdmissionApplication[]>([]);
  const [convertingAdmissionId, setConvertingAdmissionId] = useState<string | null>(null);
  const [convertingAdmissionPhotoUrl, setConvertingAdmissionPhotoUrl] = useState('');
  const [vaultConfigured, setVaultConfigured] = useState(false);
  const [vaultStudentIds, setVaultStudentIds] = useState<string[]>([]);
  const [vaultUnavailableReason, setVaultUnavailableReason] = useState<string | undefined>(undefined);

  // Student search, filter & lifecycle modals
  const [studentSearch, setStudentSearch] = useState('');
  const [studentStatusFilter, setStudentStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [studentCourseFilter, setStudentCourseFilter] = useState('ALL');
  const [studentBatchFilter, setStudentBatchFilter] = useState('ALL');
  const [studentDaysFilter, setStudentDaysFilter] = useState('ALL');
  const [studentTimingFilter, setStudentTimingFilter] = useState('ALL');
  const [viewingStudent, setViewingStudent] = useState<Student | null>(null);
  const [fullPhotoStudent, setFullPhotoStudent] = useState<Student | null>(null);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [deactivatingStudent, setDeactivatingStudent] = useState<Student | null>(null);
  const [deactivationReason, setDeactivationReason] = useState('');
  const [deletingStudent, setDeletingStudent] = useState<Student | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);

  // Add Student form
  const [newSt, setNewSt] = useState({
    fullName: '',
    fatherName: '',
    cnic: '',
    phone: '',
    dateOfBirth: '',
    registrationType: 'course' as 'course' | 'demo',
    loginEmail: '',
    courseId: '',
    batchId: '',
    classDays: '',
    classTiming: '',
    admissionDate: currentDateKey(),
    monthlyFee: '2000',
    discount: '0',
    scholarshipNote: '',
    initialPassword: '',
    issueVoucher: true,
  });
  const [newStPhoto, setNewStPhoto] = useState<File | null>(null);
  const newStPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [addStBusy, setAddStBusy] = useState(false);
  const [addStError, setAddStError] = useState('');

  // Courses form
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [deletingCourse, setDeletingCourse] = useState<Course | null>(null);
  const [courseImageFile, setCourseImageFile] = useState<File | null>(null);
  const [courseSaving, setCourseSaving] = useState(false);
  const [courseError, setCourseError] = useState('');
  const [courseForm, setCourseForm] = useState({
    title: '',
    code: '',
    category: 'Digital Skills',
    duration: '3 Months',
    schedule: 'Mon – Thu · 8:00 PM PKT',
    description: '',
    defaultFee: '2000',
    imageUrl: COURSE_IMAGES.web,
    status: 'active' as 'active' | 'archived',
    admissionsOpen: true,
    allowCourseChange: false,
  });

  const [courseStatusFilter, setCourseStatusFilter] = useState<'active' | 'archived' | 'all'>('active');

  // Batches form & lifecycle
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<Batch | null>(null);
  const [batchStatusFilter, setBatchStatusFilter] = useState<'active' | 'completed' | 'archived' | 'all'>('active');
  const [deletingBatch, setDeletingBatch] = useState<Batch | null>(null);
  const [transferSourceBatch, setTransferSourceBatch] = useState<Batch | null>(null);
  const [transferTargetBatchId, setTransferTargetBatchId] = useState('');
  const [transferSelectedIds, setTransferSelectedIds] = useState<string[]>([]);
  const [batchForm, setBatchForm] = useState({
    name: '',
    courseId: '',
    timing: '8:00 PM – 9:30 PM PKT',
    days: 'Mon, Tue, Wed, Thu',
    instructor: '',
    startDate: currentDateKey(),
    status: 'active' as 'active' | 'completed' | 'archived',
  });

  // Attendance marker state
  const [attDate, setAttDate] = useState(currentDateKey());
  const [attBatchFilter, setAttBatchFilter] = useState('ALL');
  const [attDraft, setAttDraft] = useState<Record<string, AttendanceStatus>>({});
  const [attSaving, setAttSaving] = useState(false);

  // Assignments form, lifecycle & grading
  const [asgModalOpen, setAsgModalOpen] = useState(false);
  const [editingAsg, setEditingAsg] = useState<Assignment | null>(null);
  const [asgStatusFilter, setAsgStatusFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [deletingAsg, setDeletingAsg] = useState<Assignment | null>(null);
  const [asgForm, setAsgForm] = useState({
    title: '',
    description: '',
    courseId: 'ALL',
    batchId: 'ALL',
    dueDate: currentDateKey(),
    maxMarks: '100',
  });
  const [asgFile, setAsgFile] = useState<File | null>(null);
  const [asgBusy, setAsgBusy] = useState(false);
  const [subAsgFilter, setSubAsgFilter] = useState('ALL');
  const [previewSub, setPreviewSub] = useState<Submission | null>(null);
  const [gradeTarget, setGradeTarget] = useState<Submission | null>(null);
  const [gradeMarks, setGradeMarks] = useState('');
  const [gradeFeedback, setGradeFeedback] = useState('');
  const [gradeStatus, setGradeStatus] = useState<'graded' | 'under_review' | 'needs_correction'>('graded');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [deleteSubTarget, setDeleteSubTarget] = useState<Submission | null>(null);
  const [deleteSubBusy, setDeleteSubBusy] = useState(false);
  const [resetPasswordStudent, setResetPasswordStudent] = useState<Student | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 4500);
  };

  const canSeeStudents = can('viewStudents');
  const canAddStudents = can('addStudents');
  const canEditStudents = can('editStudents');
  const canManageBatches = can('manageBatches');
  const canSeeAttendance = can('viewAttendance') || can('markAttendance');
  const canMarkAttendance = can('markAttendance');
  const canManageAssignments = can('manageAssignments');
  const canSeeFees = can('viewFees') || can('manageFees') || can('approvePayments') || can('accessReports');
  const canManageFees = can('manageFees');
  const canApprovePayments = can('approvePayments');
  const canSendNotifications = can('sendNotifications');
  const canAccessReports = can('accessReports');
  const canAccessSettings = can('accessSettings');

  const allowedNav = useMemo(() => {
    return ADMIN_NAV.filter((item) => {
      switch (item.id) {
        case 'dashboard':
        case 'batches':
          return true;
        case 'admissions':
          return canSeeStudents || canAddStudents;
        case 'demo-registrations':
          return canSeeStudents || canAddStudents || canManageBatches;
        case 'students':
        case 'all-registered-students':
          return canSeeStudents;
        case 'add-student':
          return canAddStudents;
        case 'courses':
        case 'demo-classes':
          return canManageBatches;
        case 'attendance':
          return canSeeAttendance;
        case 'assignments':
          return canManageAssignments;
        case 'fees':
          return can('viewFees') || canManageFees;
        case 'payments':
          return can('viewFees') || canApprovePayments;
        case 'password-resets':
          return canSendNotifications || canEditStudents;
        case 'notifications':
          return canSendNotifications;
        case 'reports':
          return canAccessReports;
        case 'staff':
          return isOwner;
        case 'settings':
          return canAccessSettings;
        default:
          return false;
      }
    });
  }, [
    can,
    canSeeStudents,
    canAddStudents,
    canManageBatches,
    canSeeAttendance,
    canManageAssignments,
    canManageFees,
    canApprovePayments,
    canEditStudents,
    canSendNotifications,
    canAccessReports,
    canAccessSettings,
    isOwner,
  ]);

  // Redirect back to dashboard immediately if Owner revokes a permission for the active tab
  useEffect(() => {
    if (!allowedNav.some((item) => item.id === section)) {
      setSection('dashboard');
    }
  }, [allowedNav, section]);

  const sortAdmissions = useCallback((list: AdmissionApplication[]) => {
    return list.sort((a, b) => {
      const ta =
        a.createdAt && typeof a.createdAt === 'object' && 'toMillis' in a.createdAt
          ? (a.createdAt as { toMillis: () => number }).toMillis()
          : 0;
      const tb =
        b.createdAt && typeof b.createdAt === 'object' && 'toMillis' in b.createdAt
          ? (b.createdAt as { toMillis: () => number }).toMillis()
          : 0;
      return tb - ta;
    });
  }, []);

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const results = await Promise.allSettled([
        loadInstituteSettings(),
        getDocs(query(collection(db, 'courses'), limit(100))),
        getDocs(query(collection(db, 'batches'), limit(100))),
        getDocs(query(collection(db, 'assignments'), limit(150))),
        canSeeStudents ? getDocs(query(collection(db, 'students'), limit(300))) : Promise.resolve(null),
        canSeeAttendance ? getDocs(query(collection(db, 'attendance'), limit(500))) : Promise.resolve(null),
        canManageAssignments ? getDocs(query(collection(db, 'submissions'), limit(300))) : Promise.resolve(null),
        canSeeFees ? getDocs(query(collection(db, 'feeRecords'), limit(500))) : Promise.resolve(null),
        canSeeFees ? getDocs(query(collection(db, 'payments'), limit(300))) : Promise.resolve(null),
        canSendNotifications ? getDocs(query(collection(db, 'notifications'), limit(150))) : Promise.resolve(null),
        canSendNotifications || canEditStudents ? getDocs(query(collection(db, 'passwordResetRequests'), limit(100))) : Promise.resolve(null),
        canSendNotifications ? getDocs(query(collection(db, 'contactMessages'), limit(100))) : Promise.resolve(null),
        canSeeStudents || canAddStudents ? getDocs(query(collection(db, 'admissions'), limit(300))) : Promise.resolve(null),
      ]);

      const unwrap = <T,>(idx: number, label: string): T | null => {
        const res = results[idx];
        if (res.status === 'fulfilled') return res.value as T;
        console.error(`Admin load error (${label}):`, res.reason);
        return null;
      };

      const cfg = unwrap<Awaited<ReturnType<typeof loadInstituteSettings>>>(0, 'settings');
      const cSnap = unwrap<Awaited<ReturnType<typeof getDocs>>>(1, 'courses');
      const bSnap = unwrap<Awaited<ReturnType<typeof getDocs>>>(2, 'batches');
      const asgSnap = unwrap<Awaited<ReturnType<typeof getDocs>>>(3, 'assignments');
      const stSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(4, 'students');
      const aSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(5, 'attendance');
      const subSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(6, 'submissions');
      const feeSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(7, 'feeRecords');
      const paySnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(8, 'payments');
      const nSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(9, 'notifications');
      const rSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(10, 'passwordResetRequests');
      const mSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(11, 'contactMessages');
      const admSnap = unwrap<Awaited<ReturnType<typeof getDocs>> | null>(12, 'admissions');

      if (cfg) setSettings(cfg);
      if (cSnap) setCourses(cSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Course, 'id'>) })));
      if (bSnap) setBatches(bSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Batch, 'id'>) })));
      if (asgSnap) setAssignments(asgSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Assignment, 'id'>) })));
      setStudents(
        stSnap
          ? stSnap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<Student, 'id'>) }))
              .sort((a, b) => a.studentId.localeCompare(b.studentId))
          : []
      );
      setAttendance(aSnap ? aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) })) : []);
      setSubmissions(subSnap ? subSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) })) : []);
      setFees(feeSnap ? feeSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeeRecord, 'id'>) })) : []);
      setPayments(
        paySnap
          ? paySnap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<Payment, 'id'>) }))
              .sort((a, b) => (b.paymentDate || '').localeCompare(a.paymentDate || ''))
          : []
      );
      setNotifications(nSnap ? nSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) })) : []);
      setResetRequests(rSnap ? rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PasswordResetRequest, 'id'>) })) : []);
      setContactMessages(mSnap ? mSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ContactMessage, 'id'>) })) : []);
      setAdmissions(
        admSnap
          ? sortAdmissions(
              admSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdmissionApplication, 'id'>) }))
            )
          : []
      );

      if (results.some((r) => r.status === 'rejected')) {
        showToast('Some data could not be loaded. Check database permissions.');
      }
    } catch (err) {
      console.error('Admin load error:', err);
      showToast('Some data could not be loaded. Check database permissions.');
    } finally {
      setLoading(false);
    }
  }, [user, canSeeStudents, canAddStudents, canSeeAttendance, canManageAssignments, canSeeFees, canSendNotifications, canEditStudents, sortAdmissions]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!user || (!canSeeStudents && !canAddStudents) || section !== 'admissions') return;
    const unsub = onSnapshot(
      query(collection(db, 'admissions'), limit(300)),
      (admSnap) => {
        setAdmissions(
          sortAdmissions(
            admSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdmissionApplication, 'id'>) }))
          )
        );
      },
      (err) => {
        console.error('Admin admissions live sync error:', err);
        showToast('Could not sync admission requests. Check database permissions.');
      }
    );
    return () => unsub();
  }, [user, canSeeStudents, canAddStudents, section, sortAdmissions]);

  useEffect(() => {
    if (!isOwner || !user) {
      setVaultConfigured(false);
      setVaultStudentIds([]);
      setVaultUnavailableReason(undefined);
      return;
    }
    if (section !== 'all-registered-students') return;

    let cancelled = false;
    void fetchPasswordResetBackendStatus(user).then((status) => {
      if (cancelled) return;
      setVaultConfigured(status.configured);
      setVaultStudentIds([]);
      setVaultUnavailableReason(status.unavailableReason);
    });
    return () => {
      cancelled = true;
    };
  }, [isOwner, user, section]);

  // Sync attendance draft when date or records change
  useEffect(() => {
    const draft: Record<string, AttendanceStatus> = {};
    attendance
      .filter((a) => a.date === attDate)
      .forEach((a) => {
        draft[a.studentId] = a.status;
      });
    setAttDraft(draft);
  }, [attDate, attendance]);

  const courseAdmissions = useMemo(
    () => admissions.filter((a) => (a.registrationType || 'course') === 'course'),
    [admissions]
  );

  const demoAdmissions = useMemo(
    () => admissions.filter((a) => a.registrationType === 'demo'),
    [admissions]
  );

  // Dashboard statistics
  const stats = useMemo(() => {
    const today = currentDateKey();
    const thisMonth = currentMonthKey();
    const activeStudents = students.filter((s) => s.status === 'active').length;
    const todayAtt = attendance.filter((a) => a.date === today);
    const presentToday = todayAtt.filter((a) => a.status === 'present' || a.status === 'late').length;
    const absentToday = todayAtt.filter((a) => a.status === 'absent').length;
    const monthFees = fees.filter((f) => f.month === thisMonth);
    const expectedFee = monthFees.reduce((acc, f) => acc + f.totalFee, 0);
    const collectedFee = monthFees.reduce((acc, f) => acc + f.approvedPaid, 0);
    const outstandingFee = monthFees.reduce((acc, f) => acc + f.remainingFee, 0);
    const pendingPayments = payments.filter((p) => p.status === 'under_review').length;
    const pendingAdmissions = courseAdmissions.filter((a) => a.status === 'pending').length;

    return {
      totalStudents: students.length,
      activeStudents,
      totalCourses: courses.filter((c) => c.status === 'active').length,
      presentToday,
      absentToday,
      expectedFee,
      collectedFee,
      outstandingFee,
      pendingPayments,
      pendingAdmissions,
    };
  }, [students, courses, attendance, fees, payments, courseAdmissions]);

  const feeChartData = useMemo(() => {
    const byMonth = new Map<string, { month: string; Expected: number; Collected: number }>();
    fees.forEach((f) => {
      const existing = byMonth.get(f.month) || {
        month: f.month,
        Expected: 0,
        Collected: 0,
      };
      existing.Expected += f.totalFee;
      existing.Collected += f.approvedPaid;
      byMonth.set(f.month, existing);
    });
    return Array.from(byMonth.values())
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-6);
  }, [fees]);

  const batchById = useMemo(() => {
    const map = new Map<string, Batch>();
    batches.forEach((b) => map.set(b.id, b));
    return map;
  }, [batches]);

  const studentFilterBatches = useMemo(() => {
    if (studentCourseFilter === 'ALL') return batches;
    return batches.filter((b) => b.courseId === studentCourseFilter);
  }, [batches, studentCourseFilter]);

  const studentClassDaysOptions = useMemo(() => {
    const values = new Set<string>();
    const scopedBatches =
      studentBatchFilter !== 'ALL'
        ? batches.filter((b) => b.id === studentBatchFilter)
        : studentFilterBatches;
    scopedBatches.forEach((b) => {
      if (b.days?.trim()) values.add(b.days.trim());
    });
    students.forEach((s) => {
      if (studentCourseFilter !== 'ALL' && s.courseId !== studentCourseFilter) return;
      if (studentBatchFilter !== 'ALL' && s.batchId !== studentBatchFilter) return;
      const resolved = (s.classDays || batchById.get(s.batchId)?.days || '').trim();
      if (resolved) values.add(resolved);
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [batches, students, batchById, studentCourseFilter, studentBatchFilter, studentFilterBatches]);

  const studentClassTimingOptions = useMemo(() => {
    const values = new Set<string>();
    const scopedBatches =
      studentBatchFilter !== 'ALL'
        ? batches.filter((b) => b.id === studentBatchFilter)
        : studentFilterBatches;
    scopedBatches.forEach((b) => {
      if (b.timing?.trim()) values.add(b.timing.trim());
    });
    students.forEach((s) => {
      if (studentCourseFilter !== 'ALL' && s.courseId !== studentCourseFilter) return;
      if (studentBatchFilter !== 'ALL' && s.batchId !== studentBatchFilter) return;
      const resolved = (s.classTiming || batchById.get(s.batchId)?.timing || '').trim();
      if (resolved) values.add(resolved);
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [batches, students, batchById, studentCourseFilter, studentBatchFilter, studentFilterBatches]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return students.filter((s) => {
      if (studentStatusFilter !== 'all' && s.status !== studentStatusFilter) return false;
      if (studentCourseFilter !== 'ALL' && s.courseId !== studentCourseFilter) return false;
      if (studentBatchFilter !== 'ALL' && s.batchId !== studentBatchFilter) return false;
      if (studentDaysFilter !== 'ALL') {
        const resolvedDays = (s.classDays || batchById.get(s.batchId)?.days || '').trim();
        if (resolvedDays !== studentDaysFilter) return false;
      }
      if (studentTimingFilter !== 'ALL') {
        const resolvedTiming = (s.classTiming || batchById.get(s.batchId)?.timing || '').trim();
        if (resolvedTiming !== studentTimingFilter) return false;
      }
      if (!q) return true;
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.studentId.toLowerCase().includes(q) ||
        s.cnic.includes(q) ||
        s.courseName.toLowerCase().includes(q)
      );
    });
  }, [
    students,
    batchById,
    studentSearch,
    studentStatusFilter,
    studentCourseFilter,
    studentBatchFilter,
    studentDaysFilter,
    studentTimingFilter,
  ]);

  const filteredCourses = useMemo(() => {
    if (courseStatusFilter === 'all') return courses;
    return courses.filter((c) => c.status === courseStatusFilter);
  }, [courses, courseStatusFilter]);

  const filteredBatches = useMemo(() => {
    if (batchStatusFilter === 'all') return batches;
    return batches.filter((b) => b.status === batchStatusFilter);
  }, [batches, batchStatusFilter]);

  const filteredAssignments = useMemo(() => {
    if (asgStatusFilter === 'all') return assignments;
    return assignments.filter((a) => (a.status || 'active') === asgStatusFilter);
  }, [assignments, asgStatusFilter]);

  const getStudentLinkedCounts = (s: Student) => ({
    attendance: attendance.filter((a) => a.studentId === s.studentId).length,
    fees: fees.filter((f) => f.studentId === s.studentId).length,
    payments: payments.filter((p) => p.studentId === s.studentId).length,
    submissions: submissions.filter((sub) => sub.studentId === s.studentId).length,
  });

  const getCourseLinkedCounts = (c: Course) => ({
    students: students.filter((s) => s.courseId === c.id).length,
    batches: batches.filter((b) => b.courseId === c.id).length,
    assignments: assignments.filter((a) => a.courseId === c.id).length,
    admissions: admissions.filter((a) => a.courseId === c.id).length,
  });

  const getBatchLinkedCounts = (b: Batch) => ({
    students: students.filter((s) => s.batchId === b.id).length,
    assignments: assignments.filter((a) => a.batchId === b.id).length,
    attendance: attendance.filter((a) => a.batchId === b.id).length,
  });

  const getAssignmentSubmissionCount = (a: Assignment) =>
    submissions.filter((sub) => sub.assignmentId === a.id).length;

  const handleAddStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || addStBusy) return;
    setAddStError('');

    const cnicDigits = cleanCnicDigits(newSt.cnic);
    if (cnicDigits.length !== 13) {
      setAddStError('Please enter a valid 13-digit CNIC / B-Form number.');
      return;
    }
    if (students.some((s) => s.cnicDigits === cnicDigits)) {
      setAddStError('A student with this CNIC / B-Form number already exists.');
      return;
    }
    if (newSt.initialPassword && newSt.initialPassword.length < 6) {
      setAddStError('Initial password must be at least 6 characters.');
      return;
    }

    const selectedCourse = courses.find((c) => c.id === newSt.courseId);
    const selectedBatch = batches.find((b) => b.id === newSt.batchId);
    const monthlyFee = Math.max(0, Math.round(Number(newSt.monthlyFee) || 2000));
    const discount = Math.max(0, Math.round(Number(newSt.discount) || 0));
    const netMonthlyFee = Math.max(0, monthlyFee - discount);
    const newId = generateStudentId(settings.studentIdPrefix || 'LEH', students.map((s) => s.studentId));

    setAddStBusy(true);
    try {
      let photoUrl = convertingAdmissionPhotoUrl;
      let preparedPhoto: { mimeType: 'image/jpeg' | 'image/png'; size: number; dataUrl: string } | null = null;
      if (newStPhoto) {
        // Validate & compress photo into Firestore-safe data URL BEFORE creating Auth user or DB records
        preparedPhoto = await prepareStudentPhotoPayload(newStPhoto);
        photoUrl = `${STUDENT_PHOTO_SCHEME}${newId}`;
      }

      // Attempt to provision Firebase Auth account via secondary app (so admin stays signed in)
      let authUid = '';
      let authNote = '';
      if (newSt.initialPassword) {
        try {
          const email = cnicToSyntheticEmail(cnicDigits);
          const cred = await createUserWithEmailAndPassword(secondaryAuth, email, newSt.initialPassword);
          authUid = cred.user.uid;
          await secondarySignOut(secondaryAuth);
          if (isOwner && user) {
            const vaultResult = await saveInitialPasswordToVault({
              user,
              studentId: newId,
              authUid,
              email,
              password: newSt.initialPassword,
            });
            if (vaultResult.ok) {
              setVaultConfigured(true);
              setVaultStudentIds((prev) => (prev.includes(newId) ? prev : [...prev, newId]));
              authNote += ' Initial password saved to encrypted owner vault.';
            } else {
              authNote += ` (Vault note: ${vaultResult.error})`;
            }
          }
        } catch (authErr) {
          const code = (authErr as { code?: string })?.code || '';
          if (code === 'auth/operation-not-allowed') {
            authNote =
              ' (Enable Email/Password in Firebase Console to activate CNIC password login; linked Google email works immediately.)';
          } else if (code === 'auth/email-already-in-use') {
            authNote = ' (A Firebase login already existed for this CNIC.)';
          } else {
            throw authErr;
          }
        }
      }

      const cleanPhone = newSt.phone.trim().slice(0, 24);
      const cleanDob = (newSt.dateOfBirth || '').trim();
      const computedAge = cleanDob ? calculateAgeFromDob(cleanDob) : null;
      const batch = writeBatch(db);
      batch.set(doc(db, 'students', newId), {
        studentId: newId,
        authUid,
        fullName: newSt.fullName.trim().slice(0, 120),
        fatherName: newSt.fatherName.trim().slice(0, 120),
        cnic: formatCnic(cnicDigits),
        cnicDigits,
        loginEmail: newSt.loginEmail.trim().toLowerCase().slice(0, 160),
        phone: cleanPhone,
        whatsappNumber: cleanPhone,
        ...(cleanDob ? { dateOfBirth: cleanDob } : {}),
        ...(computedAge !== null ? { age: computedAge } : {}),
        registrationType: newSt.registrationType || 'course',
        courseId: selectedCourse?.id || 'general',
        courseName: selectedCourse?.title || 'General Program',
        batchId: selectedBatch?.id || 'batch-1',
        batchName: selectedBatch?.name || 'Default Batch',
        classDays: (newSt.classDays || selectedBatch?.days || '').trim().slice(0, 80),
        classTiming: (
          newSt.classTiming ||
          selectedBatch?.timing ||
          selectedCourse?.schedule ||
          'Live Online'
        )
          .trim()
          .slice(0, 100),
        admissionDate: newSt.admissionDate,
        monthlyFee,
        discount,
        scholarshipNote: newSt.scholarshipNote.trim().slice(0, 200),
        netMonthlyFee,
        photoUrl,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (newSt.issueVoucher) {
        const mKey = currentMonthKey();
        batch.set(doc(db, 'feeRecords', `${newId}_${mKey}`), {
          studentId: newId,
          authUid,
          studentName: newSt.fullName.trim().slice(0, 120),
          courseName: selectedCourse?.title || 'General Program',
          batchName: selectedBatch?.name || 'Default Batch',
          month: mKey,
          year: Number(mKey.split('-')[0]),
          monthLabel: formatMonthLabel(mKey),
          baseFee: monthlyFee,
          discount,
          scholarshipNote: newSt.scholarshipNote.trim().slice(0, 200),
          totalFee: netMonthlyFee,
          approvedPaid: 0,
          remainingFee: netMonthlyFee,
          dueDate: buildDueDate(mKey, settings.dueDayOfMonth || 10),
          status: netMonthlyFee === 0 ? 'paid' : 'unpaid',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (preparedPhoto) {
        batch.set(doc(db, 'studentPhotos', newId), {
          studentId: newId,
          authUid,
          mimeType: preparedPhoto.mimeType,
          size: preparedPhoto.size,
          dataUrl: preparedPhoto.dataUrl,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      if (preparedPhoto) {
        cacheStudentPhotoBlobUrl(newId, preparedPhoto.dataUrl);
      }

      if (convertingAdmissionId) {
        try {
          await updateAdmissionStatus({
            admissionId: convertingAdmissionId,
            status: 'approved',
            convertedStudentId: newId,
          });
          await logStaffActivity(auditActor, {
            action: 'admission_converted',
            targetType: 'admissions',
            targetId: convertingAdmissionId,
            details: `Converted approved admission to student ${newSt.fullName.trim()} (${newId}).`,
          });
        } catch (convErr) {
          console.error('Could not link admission record:', convErr);
        }
        setConvertingAdmissionId(null);
        setConvertingAdmissionPhotoUrl('');
      }

      await logStaffActivity(auditActor, {
        action: 'student_created',
        targetType: 'students',
        targetId: newId,
        details: `Enrolled new student ${newSt.fullName.trim()} (${newId}) in ${selectedCourse?.title || 'General Program'}.`,
      });

      setNewSt({
        fullName: '',
        fatherName: '',
        cnic: '',
        phone: '',
        dateOfBirth: '',
        registrationType: 'course',
        loginEmail: '',
        courseId: courses[0]?.id || '',
        batchId: '',
        classDays: '',
        classTiming: '',
        admissionDate: currentDateKey(),
        monthlyFee: String(settings.defaultMonthlyFee || 2000),
        discount: '0',
        scholarshipNote: '',
        initialPassword: '',
        issueVoucher: true,
      });
      setNewStPhoto(null);
      if (newStPhotoInputRef.current) {
        newStPhotoInputRef.current.value = '';
      }
      showToast(`Student enrolled with ID ${newId}.${authNote}`);
      setSection(canSeeStudents ? 'students' : 'dashboard');
      await loadAll();
    } catch (err) {
      setAddStError(err instanceof Error ? err.message : 'Unable to create student.');
    } finally {
      setAddStBusy(false);
    }
  };

  const handleSaveStudentEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingStudent) return;
    const monthlyFee = Math.max(0, Math.round(Number(editingStudent.monthlyFee) || 0));
    const discount = Math.max(0, Math.round(Number(editingStudent.discount) || 0));
    try {
      const cleanEditDob = (editingStudent.dateOfBirth || '').trim();
      const computedEditAge = cleanEditDob ? calculateAgeFromDob(cleanEditDob) : null;
      await updateDoc(doc(db, 'students', editingStudent.id), {
        fullName: editingStudent.fullName.trim().slice(0, 120),
        fatherName: editingStudent.fatherName.trim().slice(0, 120),
        phone: editingStudent.phone.trim().slice(0, 24),
        whatsappNumber: editingStudent.phone.trim().slice(0, 24),
        ...(cleanEditDob ? { dateOfBirth: cleanEditDob } : {}),
        ...(computedEditAge !== null ? { age: computedEditAge } : {}),
        loginEmail: (editingStudent.loginEmail || '').trim().toLowerCase().slice(0, 160),
        courseName: editingStudent.courseName.trim().slice(0, 120),
        batchName: editingStudent.batchName.trim().slice(0, 120),
        classDays: (
          editingStudent.classDays ??
          batchById.get(editingStudent.batchId)?.days ??
          ''
        )
          .trim()
          .slice(0, 80),
        classTiming: editingStudent.classTiming.trim().slice(0, 100),
        monthlyFee,
        discount,
        scholarshipNote: (editingStudent.scholarshipNote || '').trim().slice(0, 200),
        netMonthlyFee: Math.max(0, monthlyFee - discount),
        status: editingStudent.status,
        updatedAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: 'student_updated',
        targetType: 'students',
        targetId: editingStudent.id,
        details: `Updated record for ${editingStudent.fullName.trim()} (${editingStudent.studentId}).`,
      });
      setEditingStudent(null);
      showToast('Student record updated.');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `students/${editingStudent.id}`);
    }
  };

  const handleConfirmDeactivateStudent = async () => {
    if (!deactivatingStudent) return;
    setLifecycleBusy(true);
    try {
      const reason = deactivationReason.trim().slice(0, 240);
      await updateDoc(doc(db, 'students', deactivatingStudent.id), {
        status: 'inactive',
        deactivatedReason: reason,
        deactivatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: 'student_deactivated',
        targetType: 'students',
        targetId: deactivatingStudent.id,
        details: `Deactivated student ${deactivatingStudent.fullName} (${deactivatingStudent.studentId})${reason ? ` — Reason: ${reason}` : ''}.`,
      });
      showToast(`${deactivatingStudent.fullName} deactivated. Portal access blocked and history preserved.`);
      setDeactivatingStudent(null);
      setDeactivationReason('');
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `students/${deactivatingStudent.id}`);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleReactivateStudent = async (s: Student) => {
    setLifecycleBusy(true);
    try {
      await updateDoc(doc(db, 'students', s.id), {
        status: 'active',
        deactivatedReason: '',
        deactivatedAt: null,
        updatedAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: 'student_reactivated',
        targetType: 'students',
        targetId: s.id,
        details: `Reactivated student ${s.fullName} (${s.studentId}).`,
      });
      showToast(`${s.fullName} reactivated. Student portal access restored.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `students/${s.id}`);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleConfirmDeleteStudent = async () => {
    if (!deletingStudent || !isOwner) return;
    const linked = getStudentLinkedCounts(deletingStudent);
    if (linked.attendance + linked.fees + linked.payments + linked.submissions > 0) {
      showToast('Cannot permanently delete a student with historical records. Deactivate instead.');
      return;
    }
    setLifecycleBusy(true);
    try {
      await deleteStudentDoc(deletingStudent.id);
      await logStaffActivity(auditActor, {
        action: 'student_deleted',
        targetType: 'students',
        targetId: deletingStudent.id,
        details: `Permanently deleted empty student record ${deletingStudent.fullName} (${deletingStudent.studentId}).`,
      });
      showToast(`Student record ${deletingStudent.studentId} permanently deleted.`);
      setDeletingStudent(null);
      if (viewingStudent?.id === deletingStudent.id) setViewingStudent(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete student record.');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const openAddCourseModal = () => {
    setEditingCourse(null);
    setCourseImageFile(null);
    setCourseError('');
    setCourseForm({
      title: '',
      code: '',
      category: 'Digital Skills',
      duration: '3 Months',
      schedule: 'Mon – Thu · 8:00 PM PKT',
      description: '',
      defaultFee: String(settings.defaultMonthlyFee || 2000),
      imageUrl: COURSE_IMAGES.web,
      status: 'active',
      admissionsOpen: true,
      allowCourseChange: false,
    });
    setCourseModalOpen(true);
  };

  const openEditCourseModal = (course: Course) => {
    setEditingCourse(course);
    setCourseImageFile(null);
    setCourseError('');
    setCourseForm({
      title: course.title,
      code: course.code,
      category: course.category || 'Digital Skills',
      duration: course.duration,
      schedule: course.schedule || '',
      description: course.description,
      defaultFee: String(course.defaultFee),
      imageUrl: course.imageUrl || COURSE_IMAGES.web,
      status: course.status,
      admissionsOpen: course.admissionsOpen !== false,
      allowCourseChange: Boolean(course.allowCourseChange),
    });
    setCourseModalOpen(true);
  };

  const handleSaveCourse = async (e: FormEvent) => {
    e.preventDefault();
    setCourseError('');
    const title = courseForm.title.trim();
    const code = courseForm.code.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '');
    if (title.length < 2) {
      setCourseError('Course title must be at least 2 characters.');
      return;
    }
    if (code.length < 2) {
      setCourseError('Course code must be at least 2 alphanumeric characters (e.g. WEB-101).');
      return;
    }
    if (courseForm.description.trim().length < 5) {
      setCourseError('Course description must be at least 5 characters.');
      return;
    }

    setCourseSaving(true);
    try {
      const targetCourseId = editingCourse
        ? editingCourse.id
        : code.toLowerCase().replace(/[^a-z0-9\-]/g, '') || generateDocId('crs');

      let imageUrl = courseForm.imageUrl.trim();
      let preparedCourseImage: Awaited<ReturnType<typeof prepareCourseImagePayload>> | null = null;
      if (courseImageFile) {
        preparedCourseImage = await prepareCourseImagePayload(courseImageFile);
        imageUrl = `${COURSE_IMAGE_SCHEME}${targetCourseId}`;
      } else if (imageUrl && !isValidCourseImageUrl(imageUrl)) {
        setCourseError('Course image URL must start with https:// or be an uploaded file.');
        setCourseSaving(false);
        return;
      }

      const payload = {
        title: title.slice(0, 120),
        code: code.slice(0, 24),
        category: courseForm.category.trim().slice(0, 60),
        duration: courseForm.duration.trim().slice(0, 60),
        schedule: courseForm.schedule.trim().slice(0, 120),
        description: courseForm.description.trim().slice(0, 800),
        defaultFee: Math.max(0, Math.round(Number(courseForm.defaultFee) || 0)),
        imageUrl: imageUrl || COURSE_IMAGES.web,
        status: courseForm.status,
        admissionsOpen: courseForm.admissionsOpen,
        allowCourseChange: courseForm.allowCourseChange,
      };

      const batch = writeBatch(db);
      if (editingCourse) {
        batch.update(doc(db, 'courses', targetCourseId), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'courses', targetCourseId), {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (preparedCourseImage) {
        const courseImgRef = doc(db, 'courseImages', targetCourseId);
        const existingImgSnap = editingCourse ? await getDoc(courseImgRef) : null;
        if (existingImgSnap && existingImgSnap.exists()) {
          batch.update(courseImgRef, {
            courseId: targetCourseId,
            mimeType: preparedCourseImage.mimeType,
            size: preparedCourseImage.size,
            dataUrl: preparedCourseImage.dataUrl,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(courseImgRef, {
            courseId: targetCourseId,
            mimeType: preparedCourseImage.mimeType,
            size: preparedCourseImage.size,
            dataUrl: preparedCourseImage.dataUrl,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      if (preparedCourseImage) {
        cacheCourseImageBlobUrl(targetCourseId, preparedCourseImage.dataUrl);
      }

      if (editingCourse) {
        await logStaffActivity(auditActor, {
          action: 'course_updated',
          targetType: 'courses',
          targetId: targetCourseId,
          details: `Updated course "${payload.title}" (${payload.code}) — Admissions ${payload.admissionsOpen ? 'Open' : 'Closed'}.`,
        });
        showToast('Course updated. Public website refreshed.');
      } else {
        await logStaffActivity(auditActor, {
          action: 'course_created',
          targetType: 'courses',
          targetId: targetCourseId,
          details: `Created course "${payload.title}" (${payload.code}).`,
        });
        showToast('Course added and published to the homepage.');
      }

      setCourseModalOpen(false);
      setEditingCourse(null);
      setCourseImageFile(null);
      await loadAll();
    } catch (err) {
      setCourseError(err instanceof Error ? err.message : 'Unable to save course.');
    } finally {
      setCourseSaving(false);
    }
  };

  const handleToggleCourseAdmissions = async (course: Course) => {
    const nextOpen = course.admissionsOpen === false;
    try {
      await updateDoc(doc(db, 'courses', course.id), {
        admissionsOpen: nextOpen,
        updatedAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: 'course_updated',
        targetType: 'courses',
        targetId: course.id,
        details: `Set admissions for "${course.title}" to ${nextOpen ? 'Open' : 'Closed'}.`,
      });
      showToast(`"${course.title}" admissions ${nextOpen ? 'opened' : 'closed'}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}`);
    }
  };

  const handleToggleCourseArchive = async (course: Course) => {
    const nextStatus = course.status === 'archived' ? 'active' : 'archived';
    setLifecycleBusy(true);
    try {
      await updateDoc(doc(db, 'courses', course.id), {
        status: nextStatus,
        ...(nextStatus === 'archived' ? { admissionsOpen: false } : {}),
        updatedAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: nextStatus === 'archived' ? 'course_archived' : 'course_restored',
        targetType: 'courses',
        targetId: course.id,
        details: `${nextStatus === 'archived' ? 'Archived' : 'Restored'} course "${course.title}" (${course.code}).`,
      });
      showToast(
        nextStatus === 'archived'
          ? `Course "${course.title}" archived and hidden from the public website.`
          : `Course "${course.title}" restored to active catalog.`
      );
      setDeletingCourse(null);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `courses/${course.id}`);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleConfirmDeleteCourse = async () => {
    if (!deletingCourse) return;
    const linked = getCourseLinkedCounts(deletingCourse);
    if (linked.students + linked.batches + linked.assignments + linked.admissions > 0) {
      showToast('This course has linked historical records. Archive it instead.');
      return;
    }
    setLifecycleBusy(true);
    try {
      await deleteCourseDoc(deletingCourse.id);
      await logStaffActivity(auditActor, {
        action: 'course_deleted',
        targetType: 'courses',
        targetId: deletingCourse.id,
        details: `Permanently deleted course "${deletingCourse.title}" (${deletingCourse.code}).`,
      });
      showToast(`Course "${deletingCourse.title}" deleted.`);
      setDeletingCourse(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete course.');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleConfirmDeleteSubmission = async () => {
    if (!deleteSubTarget) return;
    const target = deleteSubTarget;
    setDeleteSubBusy(true);
    try {
      await deleteDoc(doc(db, 'submissions', target.id));
      if (isSubmissionFileRef(target.fileUrl)) {
        try {
          await deleteDoc(doc(db, 'submissionFiles', target.id));
        } catch {
          // Ignore if fallback file doc is already missing
        }
      }
      await logStaffActivity(auditActor, {
        action: 'submission_deleted',
        targetType: 'submissions',
        targetId: target.id,
        details: `Deleted submission by ${target.studentName} (${target.studentId}) for "${target.assignmentTitle}".`,
      });
      setSubmissions((prev) => prev.filter((item) => item.id !== target.id));
      if (previewSub?.id === target.id) setPreviewSub(null);
      if (gradeTarget?.id === target.id) setGradeTarget(null);
      setDeleteSubTarget(null);
      showToast(`Submission from ${target.studentName} deleted.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete submission.');
    } finally {
      setDeleteSubBusy(false);
    }
  };

  const handleConvertAdmissionToStudent = (app: AdmissionApplication) => {
    setConvertingAdmissionId(app.id);
    setConvertingAdmissionPhotoUrl(app.photoUrl || '');
    const matchingBatches = batches.filter((b) => b.courseId === app.courseId);
    const chosenBatch =
      (app.batchId && matchingBatches.find((b) => b.id === app.batchId)) ||
      (app.batchId ? batches.find((b) => b.id === app.batchId) : undefined) ||
      matchingBatches[0];
    setNewSt({
      fullName: app.fullName,
      fatherName: app.fatherName,
      cnic: app.cnic,
      phone: app.whatsappNumber,
      dateOfBirth: app.dateOfBirth || '',
      registrationType: app.registrationType || 'course',
      loginEmail: '',
      courseId: app.courseId,
      batchId: chosenBatch?.id || '',
      classDays: app.classDays ?? chosenBatch?.days ?? '',
      classTiming: app.classTiming ?? chosenBatch?.timing ?? '',
      admissionDate: currentDateKey(),
      monthlyFee: String(app.courseFee),
      discount: '0',
      scholarshipNote: '',
      initialPassword: '',
      issueVoucher: true,
    });
    setAddStError('');
    setSection('add-student');
    showToast(`Pre-filled enrollment form for ${app.fullName}. Review and create account.`);
  };

  const openAddBatchModal = () => {
    setEditingBatch(null);
    setBatchForm({
      name: '',
      courseId: courses.find((c) => c.status === 'active')?.id || courses[0]?.id || '',
      timing: '8:00 PM – 9:30 PM PKT',
      days: 'Mon, Tue, Wed, Thu',
      instructor: '',
      startDate: currentDateKey(),
      status: 'active',
    });
    setBatchModalOpen(true);
  };

  const openEditBatchModal = (b: Batch) => {
    setEditingBatch(b);
    setBatchForm({
      name: b.name,
      courseId: b.courseId,
      timing: b.timing,
      days: b.days || '',
      instructor: b.instructor || '',
      startDate: b.startDate || currentDateKey(),
      status: b.status,
    });
    setBatchModalOpen(true);
  };

  const handleSaveBatch = async (e: FormEvent) => {
    e.preventDefault();
    const course = courses.find((c) => c.id === batchForm.courseId);
    if (!course) {
      showToast('Please select a course first.');
      return;
    }
    setLifecycleBusy(true);
    try {
      const payload = {
        name: batchForm.name.trim().slice(0, 120),
        courseId: course.id,
        courseName: course.title,
        timing: batchForm.timing.trim().slice(0, 100),
        days: batchForm.days.trim().slice(0, 80),
        instructor: batchForm.instructor.trim().slice(0, 120),
        startDate: batchForm.startDate,
        status: batchForm.status,
      };
      if (editingBatch) {
        await updateDoc(doc(db, 'batches', editingBatch.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        await logStaffActivity(auditActor, {
          action: 'batch_updated',
          targetType: 'batches',
          targetId: editingBatch.id,
          details: `Updated batch "${payload.name}" (${course.title}, status: ${payload.status}).`,
        });
        showToast('Batch updated.');
      } else {
        const id = generateDocId('bch');
        await setDoc(doc(db, 'batches', id), {
          ...payload,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await logStaffActivity(auditActor, {
          action: 'batch_created',
          targetType: 'batches',
          targetId: id,
          details: `Created batch "${payload.name}" for ${course.title}.`,
        });
        showToast('Batch created.');
      }
      setBatchModalOpen(false);
      setEditingBatch(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save batch.');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleSetBatchStatus = async (b: Batch, nextStatus: 'active' | 'archived' | 'completed') => {
    setLifecycleBusy(true);
    try {
      await updateDoc(doc(db, 'batches', b.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: nextStatus === 'archived' ? 'batch_archived' : 'batch_restored',
        targetType: 'batches',
        targetId: b.id,
        details: `Changed batch "${b.name}" status to ${nextStatus}.`,
      });
      showToast(
        nextStatus === 'archived'
          ? `Batch "${b.name}" archived. Student and attendance records preserved.`
          : `Batch "${b.name}" set to ${nextStatus}.`
      );
      setDeletingBatch(null);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `batches/${b.id}`);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const openTransferBatchModal = (sourceBatch: Batch) => {
    const enrolled = students.filter((s) => s.batchId === sourceBatch.id).map((s) => s.id);
    const defaultTarget = batches.find((b) => b.id !== sourceBatch.id && b.status === 'active')?.id || '';
    setTransferSourceBatch(sourceBatch);
    setTransferSelectedIds(enrolled);
    setTransferTargetBatchId(defaultTarget);
  };

  const handleTransferBatchStudents = async (e: FormEvent) => {
    e.preventDefault();
    if (!transferSourceBatch || !transferTargetBatchId || transferSelectedIds.length === 0) return;
    const targetBatch = batches.find((b) => b.id === transferTargetBatchId);
    if (!targetBatch) return;
    setLifecycleBusy(true);
    try {
      const toMove = students.filter((s) => transferSelectedIds.includes(s.id));
      const chunkSize = 400;
      for (let i = 0; i < toMove.length; i += chunkSize) {
        const wb = writeBatch(db);
        toMove.slice(i, i + chunkSize).forEach((s) => {
          wb.update(doc(db, 'students', s.id), {
            batchId: targetBatch.id,
            batchName: targetBatch.name,
            classDays: (targetBatch.days || '').trim().slice(0, 80),
            classTiming: targetBatch.timing,
            updatedAt: serverTimestamp(),
          });
        });
        await wb.commit();
      }
      await logStaffActivity(auditActor, {
        action: 'batch_students_transferred',
        targetType: 'batches',
        targetId: transferSourceBatch.id,
        details: `Transferred ${toMove.length} student(s) from "${transferSourceBatch.name}" to "${targetBatch.name}".`,
      });
      showToast(`Transferred ${toMove.length} student(s) to ${targetBatch.name}.`);
      setTransferSourceBatch(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to transfer students.');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleConfirmDeleteBatch = async () => {
    if (!deletingBatch) return;
    const linked = getBatchLinkedCounts(deletingBatch);
    if (linked.students + linked.assignments + linked.attendance > 0) {
      showToast('Batch has linked records. Transfer students or archive the batch instead.');
      return;
    }
    setLifecycleBusy(true);
    try {
      await deleteBatchDoc(deletingBatch.id);
      await logStaffActivity(auditActor, {
        action: 'batch_deleted',
        targetType: 'batches',
        targetId: deletingBatch.id,
        details: `Permanently deleted empty batch "${deletingBatch.name}".`,
      });
      showToast(`Batch "${deletingBatch.name}" deleted.`);
      setDeletingBatch(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete batch.');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleSaveAttendance = async () => {
    if (!user) return;
    setAttSaving(true);
    try {
      const targetStudents = students.filter(
        (s) => s.status === 'active' && (attBatchFilter === 'ALL' || s.batchId === attBatchFilter)
      );
      const batch = writeBatch(db);
      const month = attDate.slice(0, 7);
      let count = 0;
      for (const s of targetStudents) {
        const status = attDraft[s.studentId];
        if (!status) continue;
        const recId = `${s.studentId}_${attDate}`;
        const existing = attendance.find((a) => a.id === recId);
        if (existing) {
          batch.update(doc(db, 'attendance', recId), {
            status,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'attendance', recId), {
            studentId: s.studentId,
            authUid: s.authUid || '',
            studentName: s.fullName,
            courseId: s.courseId,
            batchId: s.batchId,
            date: attDate,
            month,
            status,
            note: '',
            markedBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        count += 1;
      }
      if (count > 0) {
        await batch.commit();
        await logStaffActivity(auditActor, {
          action: 'attendance_saved',
          targetType: 'attendance',
          targetId: attDate,
          details: `Saved attendance for ${count} student(s) on ${attDate}.`,
        });
        showToast(`Attendance saved for ${count} students (${attDate}).`);
        await loadAll();
      } else {
        showToast('Select status for at least one student before saving.');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'attendance');
    } finally {
      setAttSaving(false);
    }
  };

  const openAddAsgModal = () => {
    setEditingAsg(null);
    setAsgFile(null);
    setAsgForm({
      title: '',
      description: '',
      courseId: 'ALL',
      batchId: 'ALL',
      dueDate: currentDateKey(),
      maxMarks: '100',
    });
    setAsgModalOpen(true);
  };

  const openEditAsgModal = (a: Assignment) => {
    setEditingAsg(a);
    setAsgFile(null);
    setAsgForm({
      title: a.title,
      description: a.description,
      courseId: a.courseId,
      batchId: a.batchId,
      dueDate: a.dueDate,
      maxMarks: String(a.maxMarks),
    });
    setAsgModalOpen(true);
  };

  const handleSaveAssignment = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setAsgBusy(true);
    try {
      const targetAsgId = editingAsg ? editingAsg.id : generateDocId('asg');
      let attachmentUrl = editingAsg?.attachmentUrl || '';
      let attachmentName = editingAsg?.attachmentName || '';
      let preparedAsgFile: Awaited<ReturnType<typeof prepareAssignmentFilePayload>> | null = null;
      if (asgFile) {
        preparedAsgFile = await prepareAssignmentFilePayload(asgFile);
        attachmentUrl = `${ASSIGNMENT_FILE_SCHEME}${targetAsgId}`;
        attachmentName = preparedAsgFile.name;
      }
      const crs = courses.find((c) => c.id === asgForm.courseId);
      const bch = batches.find((b) => b.id === asgForm.batchId);
      const targetCourseId = crs?.id || 'ALL';
      const targetBatchId = bch?.id || 'ALL';
      const cleanTitle = asgForm.title.trim().slice(0, 160);

      if (editingAsg) {
        const batch = writeBatch(db);
        batch.update(doc(db, 'assignments', targetAsgId), {
          title: cleanTitle,
          description: asgForm.description.trim().slice(0, 2000),
          courseId: targetCourseId,
          courseName: crs?.title || 'All Courses',
          batchId: targetBatchId,
          batchName: bch?.name || 'All Batches',
          dueDate: asgForm.dueDate,
          maxMarks: Math.max(1, Math.round(Number(asgForm.maxMarks) || 100)),
          attachmentUrl,
          attachmentName,
          updatedAt: serverTimestamp(),
        });
        if (preparedAsgFile) {
          const asgFileRef = doc(db, 'assignmentFiles', targetAsgId);
          const existingFileSnap = await getDoc(asgFileRef);
          if (existingFileSnap.exists()) {
            batch.update(asgFileRef, {
              assignmentId: targetAsgId,
              fileName: preparedAsgFile.name,
              mimeType: preparedAsgFile.mimeType,
              fileType: preparedAsgFile.fileType,
              size: preparedAsgFile.size,
              dataUrl: preparedAsgFile.dataUrl,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(asgFileRef, {
              assignmentId: targetAsgId,
              fileName: preparedAsgFile.name,
              mimeType: preparedAsgFile.mimeType,
              fileType: preparedAsgFile.fileType,
              size: preparedAsgFile.size,
              dataUrl: preparedAsgFile.dataUrl,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
        if (preparedAsgFile) {
          cacheAssignmentFileBlobUrl(targetAsgId, preparedAsgFile.dataUrl);
        }
        await logStaffActivity(auditActor, {
          action: 'assignment_updated',
          targetType: 'assignments',
          targetId: targetAsgId,
          details: `Updated assignment "${cleanTitle}" (${bch?.name || 'All Batches'}).`,
        });
        setAsgModalOpen(false);
        setEditingAsg(null);
        setAsgFile(null);
        showToast('Assignment updated.');
        await loadAll();
        return;
      }

      const matchingStudents = students.filter(
        (s) =>
          s.status === 'active' &&
          Boolean(s.authUid) &&
          (targetCourseId === 'ALL' || s.courseId === targetCourseId) &&
          (targetBatchId === 'ALL' || s.batchId === targetBatchId)
      );

      const batch = writeBatch(db);
      batch.set(doc(db, 'assignments', targetAsgId), {
        title: cleanTitle,
        description: asgForm.description.trim().slice(0, 2000),
        courseId: targetCourseId,
        courseName: crs?.title || 'All Courses',
        batchId: targetBatchId,
        batchName: bch?.name || 'All Batches',
        dueDate: asgForm.dueDate,
        maxMarks: Math.max(1, Math.round(Number(asgForm.maxMarks) || 100)),
        attachmentUrl,
        attachmentName,
        status: 'active',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (preparedAsgFile) {
        batch.set(doc(db, 'assignmentFiles', targetAsgId), {
          assignmentId: targetAsgId,
          fileName: preparedAsgFile.name,
          mimeType: preparedAsgFile.mimeType,
          fileType: preparedAsgFile.fileType,
          size: preparedAsgFile.size,
          dataUrl: preparedAsgFile.dataUrl,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Notify only students belonging to the targeted course/batch
      matchingStudents.slice(0, 400).forEach((s) => {
        const ntfId = generateDocId('ntf');
        batch.set(doc(db, 'notifications', ntfId), {
          studentId: s.studentId,
          authUid: s.authUid,
          title: `New Assignment: ${cleanTitle}`.slice(0, 140),
          message: `Assignment "${cleanTitle}" has been posted for ${bch?.name || crs?.title || 'your batch'}. Submission deadline: ${asgForm.dueDate}.`.slice(0, 600),
          type: 'assignment',
          read: false,
          relatedId: targetAsgId,
          relatedType: 'assignment',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      });

      await batch.commit();
      if (preparedAsgFile) {
        cacheAssignmentFileBlobUrl(targetAsgId, preparedAsgFile.dataUrl);
      }
      await logStaffActivity(auditActor, {
        action: 'assignment_created',
        targetType: 'assignments',
        targetId: targetAsgId,
        details: `Published assignment "${cleanTitle}" (${bch?.name || 'All Batches'}), due ${asgForm.dueDate}.`,
      });

      setAsgModalOpen(false);
      setAsgFile(null);
      setAsgForm({ title: '', description: '', courseId: 'ALL', batchId: 'ALL', dueDate: currentDateKey(), maxMarks: '100' });
      showToast(
        matchingStudents.length > 0
          ? `Assignment published and ${matchingStudents.length} student(s) in this batch notified.`
          : 'Assignment published.'
      );
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save assignment.');
    } finally {
      setAsgBusy(false);
    }
  };

  const handleToggleAsgArchive = async (a: Assignment) => {
    const isArchived = (a.status || 'active') === 'archived';
    const nextStatus = isArchived ? 'active' : 'archived';
    setLifecycleBusy(true);
    try {
      await updateDoc(doc(db, 'assignments', a.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: nextStatus === 'archived' ? 'assignment_archived' : 'assignment_restored',
        targetType: 'assignments',
        targetId: a.id,
        details: `${nextStatus === 'archived' ? 'Archived' : 'Restored'} assignment "${a.title}".`,
      });
      showToast(
        nextStatus === 'archived'
          ? `Assignment "${a.title}" archived. Submissions and marks preserved.`
          : `Assignment "${a.title}" restored.`
      );
      setDeletingAsg(null);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `assignments/${a.id}`);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleConfirmDeleteAssignment = async () => {
    if (!deletingAsg) return;
    if (getAssignmentSubmissionCount(deletingAsg) > 0) {
      showToast('This assignment has student submissions. Archive it instead to preserve grades.');
      return;
    }
    setLifecycleBusy(true);
    try {
      await deleteAssignmentDoc(deletingAsg.id);
      await logStaffActivity(auditActor, {
        action: 'assignment_deleted',
        targetType: 'assignments',
        targetId: deletingAsg.id,
        details: `Permanently deleted assignment "${deletingAsg.title}".`,
      });
      showToast(`Assignment "${deletingAsg.title}" deleted.`);
      setDeletingAsg(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete assignment.');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleReviewSubmission = async (
    e: FormEvent,
    overrideStatus?: 'graded' | 'under_review' | 'needs_correction'
  ) => {
    e.preventDefault();
    if (!gradeTarget || !user || reviewBusy) return;
    const nextStatus = overrideStatus || gradeStatus;
    const cleanFeedback = gradeFeedback.trim().slice(0, 600);
    setReviewBusy(true);
    try {
      const updatePayload: Record<string, unknown> = {
        feedback: cleanFeedback,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      };
      let notifTitle = 'Submission Updated';
      let notifMessage = `Your submission for "${gradeTarget.assignmentTitle}" is now under review.`;
      let auditAction = 'submission_reviewed';
      let auditDetails = `Reviewed ${gradeTarget.studentName} on "${gradeTarget.assignmentTitle}" (status: ${nextStatus}).`;

      if (nextStatus === 'graded') {
        const marks = Math.max(0, Math.min(gradeTarget.maxMarks, Number(gradeMarks) || 0));
        updatePayload.marks = marks;
        notifTitle = 'Assignment Approved & Graded';
        notifMessage = `Your submission for "${gradeTarget.assignmentTitle}" scored ${marks}/${gradeTarget.maxMarks}.${cleanFeedback ? ` Feedback: ${cleanFeedback}` : ''}`.slice(0, 600);
        auditAction = 'submission_graded';
        auditDetails = `Approved & graded ${gradeTarget.studentName} on "${gradeTarget.assignmentTitle}": ${marks}/${gradeTarget.maxMarks}.`;
      } else if (nextStatus === 'needs_correction') {
        notifTitle = 'Assignment Correction Requested';
        notifMessage = `Your instructor requested corrections for "${gradeTarget.assignmentTitle}".${cleanFeedback ? ` Note: ${cleanFeedback}` : ' Please update and resubmit.'}`.slice(0, 600);
        auditAction = 'submission_correction_requested';
        auditDetails = `Requested corrections from ${gradeTarget.studentName} on "${gradeTarget.assignmentTitle}".`;
      }

      await updateDoc(doc(db, 'submissions', gradeTarget.id), updatePayload);
      await setDoc(doc(db, 'notifications', generateDocId('ntf')), {
        studentId: gradeTarget.studentId,
        authUid: gradeTarget.authUid,
        title: notifTitle,
        message: notifMessage,
        type: 'assignment',
        read: false,
        relatedId: gradeTarget.assignmentId,
        relatedType: 'assignment',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      await logStaffActivity(auditActor, {
        action: auditAction,
        targetType: 'submissions',
        targetId: gradeTarget.id,
        details: auditDetails,
      });
      setGradeTarget(null);
      showToast(
        nextStatus === 'graded'
          ? 'Submission approved, graded, and student notified.'
          : nextStatus === 'needs_correction'
          ? 'Correction requested and student notified.'
          : 'Submission marked Under Review.'
      );
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update submission.');
    } finally {
      setReviewBusy(false);
    }
  };

  const handleSeedCourses = async () => {
    await seedStarterCourses();
    await logStaffActivity(auditActor, {
      action: 'courses_seeded',
      targetType: 'courses',
      details: 'Loaded starter institute courses into Firestore.',
    });
    showToast('Starter institute courses added to Firestore.');
    await loadAll();
  };

  const handleLogout = async () => {
    await signOutUser();
    onNavigate('home');
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#06101F]/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Dark Navy Admin Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#0B192C] text-white flex flex-col transition-transform duration-200 lg:translate-x-0 lg:static lg:z-auto ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark className="w-8 h-8 shrink-0" inverted />
            <div className="min-w-0">
              <p className="font-display text-xs font-extrabold tracking-tight truncate">
                {INSTITUTE_NAME}
              </p>
              <p className="text-[11px] text-blue-300">Admin Panel</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-slate-300 hover:text-white"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-0.5 overflow-y-auto">
          {allowedNav.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-slate-300 hover:bg-[#102A43] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'admissions' && stats.pendingAdmissions > 0 && (
                  <span className="text-xs font-mono bg-blue-400 text-[#0B192C] font-bold px-1.5 py-0.5 rounded shrink-0">
                    {stats.pendingAdmissions}
                  </span>
                )}
                {item.id === 'payments' && stats.pendingPayments > 0 && (
                  <span className="text-xs font-mono bg-amber-500 text-[#0B192C] font-bold px-1.5 py-0.5 rounded shrink-0">
                    {stats.pendingPayments}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-slate-800">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-slate-300 hover:bg-[#102A43] hover:text-white"
          >
            <LogOut className="w-4 h-4" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-base sm:text-lg font-bold text-[#0B192C] truncate">
              {ADMIN_NAV.find((n) => n.id === section)?.label}
            </h1>
          </div>
          <div className="hidden sm:flex items-center gap-2.5 min-w-0">
            {staffRole && (
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${ROLE_META[staffRole].badgeClass}`}>
                {ROLE_META[staffRole].label}
              </span>
            )}
            <span className="text-xs font-mono text-slate-500 truncate max-w-[220px]">
              {user?.email}
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {toast && (
            <div className="mb-5 flex items-center gap-2.5 px-4 py-3 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{toast}</span>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5, 6].map((k) => (
                <div key={k} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {/* 1. DASHBOARD OVERVIEW */}
              {section === 'dashboard' && (
                <div className="space-y-6 animate-fade-up">
                  {courses.length === 0 && canManageBatches && (
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h3 className="font-display text-base font-bold text-[#0B192C]">
                          Quick Setup: Load Institute Courses
                        </h3>
                        <p className="text-sm text-slate-600">
                          Your database is ready. Add the 4 starter courses (Web Development, Graphic Design, Digital Marketing, Office/E-Commerce) in one click.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleSeedCourses}
                        className="px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap shrink-0"
                      >
                        Load Starter Courses
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {[
                      { label: 'Total Students', value: canSeeStudents ? stats.totalStudents : '—', sub: canSeeStudents ? `${stats.activeStudents} active` : 'Restricted' },
                      { label: 'Total Courses', value: stats.totalCourses, sub: `${batches.length} batches` },
                      { label: 'Today Attendance', value: canSeeAttendance ? `${stats.presentToday} P` : '—', sub: canSeeAttendance ? `${stats.absentToday} absent` : 'Restricted' },
                      { label: 'Monthly Fee Expected', value: canSeeFees ? formatPKR(stats.expectedFee) : '—', sub: canSeeFees ? formatMonthLabel(currentMonthKey()) : 'Restricted', mono: true },
                      { label: 'Total Fees Collected', value: canSeeFees ? formatPKR(stats.collectedFee) : '—', sub: canSeeFees ? 'Approved payments' : 'Restricted', mono: true, color: 'text-emerald-700' },
                      { label: 'Outstanding Fees', value: canSeeFees ? formatPKR(stats.outstandingFee) : '—', sub: canSeeFees ? `${stats.pendingPayments} pending review` : 'Restricted', mono: true, color: 'text-red-700' },
                    ].map((card) => (
                      <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-5">
                        <p className="text-xs font-medium text-slate-500">{card.label}</p>
                        <p className={`mt-2 font-mono tabular-nums text-2xl font-bold ${card.color || 'text-[#0B192C]'}`}>
                          {card.value}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">{card.sub}</p>
                      </div>
                    ))}
                  </div>

                  {/* Chart & Quick Actions */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5">
                      <h3 className="font-display text-base font-bold text-[#0B192C] mb-4">
                        Monthly Fee Expected vs Collected (PKR)
                      </h3>
                      {!canSeeFees ? (
                        <p className="py-16 text-center text-sm text-slate-500">
                          Fee analytics are visible only to staff with fee permissions.
                        </p>
                      ) : feeChartData.length === 0 ? (
                        <p className="py-16 text-center text-sm text-slate-500">
                          Generate monthly fees to view fee collection trends here.
                        </p>
                      ) : (
                        <div className="h-64">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={feeChartData}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                              <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                              <YAxis tick={{ fontSize: 12 }} />
                              <Tooltip />
                              <Bar dataKey="Expected" fill="#0B192C" radius={[4, 4, 0, 0]} />
                              <Bar dataKey="Collected" fill="#1D4ED8" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <h3 className="font-display text-base font-bold text-[#0B192C] mb-2">
                        Quick Actions
                      </h3>
                      {canAddStudents && (
                        <button
                          type="button"
                          onClick={() => setSection('add-student')}
                          className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg text-left"
                        >
                          + Enroll New Student
                        </button>
                      )}
                      {(can('viewFees') || canApprovePayments) && (
                        <button
                          type="button"
                          onClick={() => setSection('payments')}
                          className="w-full py-2.5 px-4 text-sm font-medium text-[#0B192C] border border-slate-200 hover:bg-slate-50 rounded-lg text-left"
                        >
                          Review Pending Payments ({stats.pendingPayments})
                        </button>
                      )}
                      {canMarkAttendance && (
                        <button
                          type="button"
                          onClick={() => setSection('attendance')}
                          className="w-full py-2.5 px-4 text-sm font-medium text-[#0B192C] border border-slate-200 hover:bg-slate-50 rounded-lg text-left"
                        >
                          Mark Today&apos;s Attendance
                        </button>
                      )}
                      {(can('viewFees') || canManageFees) && (
                        <button
                          type="button"
                          onClick={() => setSection('fees')}
                          className="w-full py-2.5 px-4 text-sm font-medium text-[#0B192C] border border-slate-200 hover:bg-slate-50 rounded-lg text-left"
                        >
                          Manage Monthly Fees
                        </button>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => setSection('staff')}
                          className="w-full py-2.5 px-4 text-sm font-medium text-[#0B192C] border border-slate-200 hover:bg-slate-50 rounded-lg text-left"
                        >
                          Manage Staff &amp; Permissions
                        </button>
                      )}
                      {canAccessSettings && (
                        <button
                          type="button"
                          onClick={() => setSection('settings')}
                          className="w-full py-2.5 px-4 text-sm font-medium text-[#0B192C] border border-slate-200 hover:bg-slate-50 rounded-lg text-left"
                        >
                          Configure JazzCash / EasyPaisa
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* 2. STUDENT MANAGEMENT */}
              {section === 'students' && canSeeStudents && (
                <div className="space-y-4 animate-fade-up">
                  <div className="space-y-3">
                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3 flex-1">
                        <div className="relative max-w-sm w-full">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={studentSearch}
                            onChange={(e) => setStudentSearch(e.target.value)}
                            placeholder="Search name, Student ID, CNIC, course..."
                            className="w-full pl-9 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                          />
                        </div>
                        <select
                          aria-label="Filter by course"
                          value={studentCourseFilter}
                          onChange={(e) => {
                            const nextCourse = e.target.value;
                            setStudentCourseFilter(nextCourse);
                            setStudentBatchFilter('ALL');
                            setStudentDaysFilter('ALL');
                            setStudentTimingFilter('ALL');
                          }}
                          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg min-w-[145px]"
                        >
                          <option value="ALL">All Courses</option>
                          {courses.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Filter by batch"
                          value={studentBatchFilter}
                          onChange={(e) => {
                            setStudentBatchFilter(e.target.value);
                            setStudentDaysFilter('ALL');
                            setStudentTimingFilter('ALL');
                          }}
                          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg min-w-[145px]"
                        >
                          <option value="ALL">All Batches</option>
                          {studentFilterBatches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Filter by class days"
                          value={studentDaysFilter}
                          onChange={(e) => setStudentDaysFilter(e.target.value)}
                          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg min-w-[135px]"
                        >
                          <option value="ALL">Class Days</option>
                          {studentClassDaysOptions.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Filter by class timing"
                          value={studentTimingFilter}
                          onChange={(e) => setStudentTimingFilter(e.target.value)}
                          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg min-w-[145px]"
                        >
                          <option value="ALL">Class Timing</option>
                          {studentClassTimingOptions.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                      {canAddStudents && (
                        <button
                          type="button"
                          onClick={() => setSection('add-student')}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg shrink-0"
                        >
                          <Plus className="w-4 h-4" />
                          Add Student
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
                        {(['all', 'active', 'inactive'] as const).map((tab) => (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => setStudentStatusFilter(tab)}
                            className={`px-3 py-1.5 rounded-md capitalize transition-colors ${
                              studentStatusFilter === tab
                                ? 'bg-[#0B192C] text-white'
                                : 'text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {tab === 'all'
                              ? `All (${students.length})`
                              : tab === 'active'
                              ? `Active (${students.filter((s) => s.status === 'active').length})`
                              : `Inactive (${students.filter((s) => s.status === 'inactive').length})`}
                          </button>
                        ))}
                      </div>
                      {(studentCourseFilter !== 'ALL' ||
                        studentBatchFilter !== 'ALL' ||
                        studentDaysFilter !== 'ALL' ||
                        studentTimingFilter !== 'ALL') && (
                        <button
                          type="button"
                          onClick={() => {
                            setStudentCourseFilter('ALL');
                            setStudentBatchFilter('ALL');
                            setStudentDaysFilter('ALL');
                            setStudentTimingFilter('ALL');
                          }}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline"
                        >
                          Clear dropdown filters
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    {filteredStudents.length === 0 ? (
                      <p className="p-8 text-sm text-slate-500 text-center">
                        No students found. Click &ldquo;Add Student&rdquo; to create the first student account.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-3 font-medium">Student</th>
                              <th className="px-4 py-3 font-medium">CNIC / Phone</th>
                              <th className="px-4 py-3 font-medium">Course / Batch</th>
                              <th className="px-4 py-3 font-medium text-right">Net Fee</th>
                              <th className="px-4 py-3 font-medium">Status</th>
                              <th className="px-4 py-3 font-medium text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredStudents.map((s) => (
                              <tr key={s.id}>
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-3">
                                    {isValidStudentPhotoUrl(s.photoUrl) ? (
                                      <button
                                        type="button"
                                        onClick={() => setFullPhotoStudent(s)}
                                        title="View full-size picture"
                                        className="w-8 h-8 rounded-full overflow-hidden border border-slate-200 bg-slate-100 shrink-0 hover:ring-2 hover:ring-blue-300"
                                      >
                                        <SubmissionFileThumb
                                          fileUrl={s.photoUrl}
                                          alt={s.fullName}
                                          className="w-full h-full object-cover"
                                        />
                                      </button>
                                    ) : (
                                      <div className="w-8 h-8 rounded-full bg-[#0B192C] text-white text-xs font-bold flex items-center justify-center shrink-0">
                                        {s.fullName.slice(0, 1).toUpperCase()}
                                      </div>
                                    )}
                                    <div>
                                      <p className="font-semibold text-[#0B192C]">{s.fullName}</p>
                                      <p className="text-xs font-mono text-slate-500">{s.studentId}</p>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-slate-700">
                                  <div>{s.cnic}</div>
                                  <div className="text-slate-500">{s.phone}</div>
                                </td>
                                <td className="px-4 py-3">
                                  <p className="text-slate-800">{s.courseName}</p>
                                  <p className="text-xs text-slate-500">
                                    {[
                                      s.batchName,
                                      s.classDays || batchById.get(s.batchId)?.days,
                                      s.classTiming,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                </td>
                                <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#0B192C]">
                                  {formatPKR(s.netMonthlyFee)}
                                  {s.discount > 0 && (
                                    <div className="text-[11px] text-emerald-700">-{formatPKR(s.discount)} off</div>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`text-xs font-semibold px-2 py-0.5 rounded ${
                                      s.status === 'active'
                                        ? 'bg-emerald-50 text-emerald-800'
                                        : 'bg-slate-100 text-slate-600'
                                    }`}
                                  >
                                    {s.status === 'active' ? 'Active' : 'Inactive'}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setViewingStudent(s)}
                                      title="View student profile"
                                      className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-blue-50 rounded-lg"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    {canEditStudents && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => setEditingStudent({ ...s })}
                                          title="Edit student"
                                          className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-slate-50 rounded-lg"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        {s.status === 'active' ? (
                                          <button
                                            type="button"
                                            disabled={lifecycleBusy}
                                            onClick={() => {
                                              setDeactivatingStudent(s);
                                              setDeactivationReason('');
                                            }}
                                            title="Deactivate student"
                                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                          >
                                            <UserX className="w-3.5 h-3.5" />
                                            Deactivate
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            disabled={lifecycleBusy}
                                            onClick={() => void handleReactivateStudent(s)}
                                            title="Reactivate student"
                                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                                          >
                                            <UserCheck className="w-3.5 h-3.5" />
                                            Reactivate
                                          </button>
                                        )}
                                      </>
                                    )}
                                    {isOwner && (
                                      <button
                                        type="button"
                                        disabled={lifecycleBusy}
                                        onClick={() => setDeletingStudent(s)}
                                        title="Delete student record (Owner only)"
                                        className="p-1.5 text-red-600 border border-red-200 hover:bg-red-50 rounded-lg"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 2a. ALL REGISTERED STUDENTS */}
              {section === 'all-registered-students' && canSeeStudents && (
                <AllRegisteredStudentsSection
                  students={students}
                  isOwner={isOwner}
                  canRevealCnic={isOwner || canEditStudents}
                  canResetPassword={isOwner}
                  vaultConfigured={vaultConfigured}
                  vaultStudentIds={vaultStudentIds}
                  vaultUnavailableReason={vaultUnavailableReason}
                  onViewProfile={(s) => setViewingStudent(s)}
                  onViewFullPicture={(s) => setFullPhotoStudent(s)}
                  onResetPassword={(s) => setResetPasswordStudent(s)}
                  onToast={showToast}
                />
              )}

              {/* 2b. ADMISSIONS */}
              {section === 'admissions' && (canSeeStudents || canAddStudents) && (
                <AdmissionsSection
                  admissions={courseAdmissions}
                  courses={courses}
                  batches={batches}
                  canManage={canAddStudents || canEditStudents}
                  canAddStudents={canAddStudents}
                  canDelete={canEditStudents || isOwner}
                  isOwner={isOwner}
                  actor={auditActor}
                  onRefresh={loadAll}
                  onToast={showToast}
                  onConvertToStudent={handleConvertAdmissionToStudent}
                />
              )}

              {/* 2c. DEMO REGISTRATIONS */}
              {section === 'demo-registrations' &&
                (canSeeStudents || canAddStudents || canManageBatches) && (
                  <DemoRegistrationsSection
                    legacyDemoAdmissions={demoAdmissions}
                    canManage={canManageBatches || canAddStudents || canEditStudents}
                    canDelete={canManageBatches || canEditStudents || isOwner}
                    isOwner={isOwner}
                    actor={auditActor}
                    onRefresh={loadAll}
                    onToast={showToast}
                  />
                )}

              {/* 3. ADD STUDENT */}
              {section === 'add-student' && canAddStudents && (
                <form
                  onSubmit={handleAddStudent}
                  className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-4xl space-y-5 animate-fade-up"
                >
                  {convertingAdmissionId && (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-sm text-[#0B192C]">
                      <span>
                        Converting an approved admission request into an official student account.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setConvertingAdmissionId(null);
                          setConvertingAdmissionPhotoUrl('');
                        }}
                        className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                      >
                        Unlink admission
                      </button>
                    </div>
                  )}
                  <div>
                    <h2 className="font-display text-xl font-bold text-[#0B192C]">
                      Enroll New Student
                    </h2>
                    <p className="text-sm text-slate-600">
                      A unique Student ID (e.g. {settings.studentIdPrefix || 'LEH'}-{new Date().getFullYear()}-001) will be generated automatically.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Student Full Name</label>
                      <input
                        type="text"
                        required
                        value={newSt.fullName}
                        onChange={(e) => setNewSt({ ...newSt, fullName: e.target.value })}
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Father Name</label>
                      <input
                        type="text"
                        required
                        value={newSt.fatherName}
                        onChange={(e) => setNewSt({ ...newSt, fatherName: e.target.value })}
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">CNIC / B-Form Number</label>
                      <input
                        type="text"
                        required
                        value={newSt.cnic}
                        onChange={(e) => setNewSt({ ...newSt, cnic: formatCnic(e.target.value) })}
                        placeholder="35202-1234567-1"
                        maxLength={15}
                        className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Phone / WhatsApp</label>
                      <input
                        type="tel"
                        required
                        value={newSt.phone}
                        onChange={(e) => setNewSt({ ...newSt, phone: e.target.value })}
                        placeholder="03001234567"
                        className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">
                        Date of Birth <span className="text-slate-400 font-normal">(optional)</span>
                      </label>
                      <input
                        type="date"
                        max={currentDateKey()}
                        value={newSt.dateOfBirth}
                        onChange={(e) => setNewSt({ ...newSt, dateOfBirth: e.target.value })}
                        className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                      />
                      {newSt.dateOfBirth && (() => {
                        const age = calculateAgeFromDob(newSt.dateOfBirth);
                        return age !== null ? (
                          <p className="mt-1 text-[11px] font-medium text-emerald-700">
                            Calculated Age: <span className="font-mono">{age}</span> years
                          </p>
                        ) : null;
                      })()}
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Course</label>
                      <select
                        required
                        value={newSt.courseId}
                        onChange={(e) => {
                          const nextCourseId = e.target.value;
                          const matching = batches.filter((b) => b.courseId === nextCourseId);
                          const nextBatch = matching[0];
                          setNewSt({
                            ...newSt,
                            courseId: nextCourseId,
                            batchId: nextBatch?.id || '',
                            classDays: nextBatch?.days || '',
                            classTiming: nextBatch?.timing || '',
                          });
                        }}
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Select course...</option>
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>{c.title}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Batch</label>
                      <select
                        value={newSt.batchId}
                        onChange={(e) => {
                          const nextBatchId = e.target.value;
                          const match = batches.find((b) => b.id === nextBatchId);
                          setNewSt({
                            ...newSt,
                            batchId: nextBatchId,
                            classDays: match?.days || '',
                            classTiming: match?.timing || '',
                          });
                        }}
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Default batch</option>
                        {(newSt.courseId
                          ? batches.filter((b) => b.courseId === newSt.courseId)
                          : batches
                        ).map((b) => (
                          <option key={b.id} value={b.id}>{b.name} ({b.timing})</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Class Days</label>
                      <input
                        type="text"
                        maxLength={80}
                        value={newSt.classDays}
                        onChange={(e) => setNewSt({ ...newSt, classDays: e.target.value })}
                        placeholder="e.g. Mon, Tue, Wed, Thu"
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Class Timing</label>
                      <input
                        type="text"
                        maxLength={100}
                        value={newSt.classTiming}
                        onChange={(e) => setNewSt({ ...newSt, classTiming: e.target.value })}
                        placeholder="e.g. 8:00 PM – 9:30 PM PKT"
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Admission Date</label>
                      <input
                        type="date"
                        required
                        value={newSt.admissionDate}
                        onChange={(e) => setNewSt({ ...newSt, admissionDate: e.target.value })}
                        className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Linked Google Email (optional)</label>
                      <input
                        type="email"
                        value={newSt.loginEmail}
                        onChange={(e) => setNewSt({ ...newSt, loginEmail: e.target.value })}
                        placeholder="student@gmail.com"
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Monthly Fee (PKR)</label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={newSt.monthlyFee}
                        onChange={(e) => setNewSt({ ...newSt, monthlyFee: e.target.value })}
                        className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Discount / Scholarship (PKR)</label>
                      <input
                        type="number"
                        min={0}
                        value={newSt.discount}
                        onChange={(e) => setNewSt({ ...newSt, discount: e.target.value })}
                        className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Scholarship / Waiver Note</label>
                      <input
                        type="text"
                        value={newSt.scholarshipNote}
                        onChange={(e) => setNewSt({ ...newSt, scholarshipNote: e.target.value })}
                        placeholder="Optional note"
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Initial Password (for CNIC login)</label>
                      <input
                        type="password"
                        minLength={6}
                        value={newSt.initialPassword}
                        onChange={(e) => setNewSt({ ...newSt, initialPassword: e.target.value })}
                        placeholder="Min 6 characters"
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-2">
                      <label className="block text-sm font-medium text-[#0B192C]">Student Photo (JPG/PNG, optional)</label>
                      {convertingAdmissionPhotoUrl && !newStPhoto && isValidStudentPhotoUrl(convertingAdmissionPhotoUrl) && (
                        <div className="flex items-center gap-3 p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                          <div className="w-12 h-12 rounded-lg overflow-hidden border border-slate-300 bg-white shrink-0">
                            <SubmissionFileThumb
                              fileUrl={convertingAdmissionPhotoUrl}
                              alt="Admission picture"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <span>
                            The applicant&apos;s uploaded admission picture will be copied automatically unless you choose a replacement below.
                          </span>
                        </div>
                      )}
                      <input
                        ref={newStPhotoInputRef}
                        type="file"
                        accept="image/jpeg,image/png"
                        onChange={(e) => setNewStPhoto(e.target.files?.[0] || null)}
                        className="w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-[#1D4ED8]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-sm">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newSt.issueVoucher}
                        onChange={(e) => setNewSt({ ...newSt, issueVoucher: e.target.checked })}
                        className="rounded border-slate-300 text-[#1D4ED8]"
                      />
                      <span>Issue {formatMonthLabel(currentMonthKey())} fee voucher immediately</span>
                    </label>
                    <span className="font-mono font-bold text-[#0B192C]">
                      Net: {formatPKR(Math.max(0, (Number(newSt.monthlyFee) || 0) - (Number(newSt.discount) || 0)))}/mo
                    </span>
                  </div>

                  {addStError && (
                    <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
                      {addStError}
                    </div>
                  )}

                  <div className="flex justify-end gap-3">
                    <button
                      type="submit"
                      disabled={addStBusy}
                      className="px-6 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                    >
                      {addStBusy ? 'Creating Student...' : 'Create Student Account'}
                    </button>
                  </div>
                </form>
              )}

              {/* 4. COURSES */}
              {section === 'courses' && canManageBatches && (
                <div className="space-y-4 animate-fade-up">
                  <div className="flex flex-wrap justify-between items-center gap-3">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
                      {(['active', 'archived', 'all'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setCourseStatusFilter(tab)}
                          className={`px-3 py-1.5 rounded-md capitalize transition-colors ${
                            courseStatusFilter === tab
                              ? 'bg-[#0B192C] text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {tab === 'all'
                            ? `All (${courses.length})`
                            : tab === 'active'
                            ? `Active (${courses.filter((c) => c.status === 'active').length})`
                            : `Archived (${courses.filter((c) => c.status === 'archived').length})`}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      {courses.length === 0 && (
                        <button
                          type="button"
                          onClick={handleSeedCourses}
                          className="px-4 py-2 text-sm font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg"
                        >
                          Load Starter Courses
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={openAddCourseModal}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                      >
                        <Plus className="w-4 h-4" />
                        Add Course
                      </button>
                    </div>
                  </div>
                  {filteredCourses.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                      <p className="text-sm text-slate-500">
                        {courseStatusFilter === 'archived'
                          ? 'No archived courses.'
                          : 'No active courses found. Add a course or load starter courses to publish them on the homepage.'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {filteredCourses.map((c) => {
                        const isOpen = c.admissionsOpen !== false;
                        const isArchived = c.status === 'archived';
                        const linked = getCourseLinkedCounts(c);
                        const imgSrc = isValidCourseImageUrl(c.imageUrl) ? c.imageUrl : COURSE_IMAGES.web;
                        return (
                          <div key={c.id} className={`bg-white border rounded-xl overflow-hidden flex flex-col ${isArchived ? 'border-slate-300 opacity-90' : 'border-slate-200'}`}>
                            <div className="relative h-36 bg-slate-100">
                              {isCourseImageRef(imgSrc) ? (
                                <SubmissionFileThumb
                                  fileUrl={imgSrc}
                                  alt={c.title}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <img src={imgSrc} alt={c.title} className="w-full h-full object-cover" />
                              )}
                              <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                                {isArchived && (
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-800 text-white">
                                    Archived
                                  </span>
                                )}
                                <span
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                                    isOpen && !isArchived
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : 'bg-slate-900/85 text-white border-slate-700'
                                  }`}
                                >
                                  {isOpen && !isArchived ? 'Admissions Open' : 'Closed'}
                                </span>
                              </div>
                            </div>
                            <div className="p-5 flex flex-col flex-1">
                              <p className="text-xs font-mono text-[#1D4ED8]">{c.code} · {c.duration}</p>
                              <h3 className="mt-1 font-display text-base font-bold text-[#0B192C]">{c.title}</h3>
                              <p className="mt-2 text-sm text-slate-600 line-clamp-3 flex-1">{c.description}</p>
                              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                                <span>{linked.students} student(s) · {linked.batches} batch(es)</span>
                                {c.allowCourseChange && <span>Course editable</span>}
                              </div>
                              <div className="mt-2 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                                <span className="font-mono text-sm font-semibold text-[#0B192C]">
                                  {formatPKR(c.defaultFee)}/mo
                                </span>
                              </div>
                              <div className="mt-3 flex items-center gap-1.5">
                                {!isArchived && (
                                  <button
                                    type="button"
                                    disabled={lifecycleBusy}
                                    onClick={() => handleToggleCourseAdmissions(c)}
                                    className={`flex-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border ${
                                      isOpen
                                        ? 'text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-200'
                                        : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                                    }`}
                                  >
                                    {isOpen ? 'Close Admissions' : 'Reopen Admissions'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={lifecycleBusy}
                                  onClick={() => void handleToggleCourseArchive(c)}
                                  className={`${isArchived ? 'flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold' : 'p-1.5'} border rounded-lg ${
                                    isArchived
                                      ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                                      : 'text-slate-600 hover:text-amber-700 border-slate-200 hover:bg-amber-50'
                                  }`}
                                  title={isArchived ? 'Restore course' : 'Archive course'}
                                >
                                  {isArchived ? (
                                    <>
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      Restore Course
                                    </>
                                  ) : (
                                    <Archive className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditCourseModal(c)}
                                  className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-slate-50 rounded-lg"
                                  title="Edit course"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingCourse(c)}
                                  className="p-1.5 text-red-600 border border-red-200 hover:bg-red-50 rounded-lg"
                                  title="Delete course"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 4b. FREE DEMO CLASSES */}
              {section === 'demo-classes' && canManageBatches && (
                <DemoClassesSection auditActor={auditActor} showToast={showToast} />
              )}

              {/* 5. BATCHES */}
              {section === 'batches' && (
                <div className="space-y-4 animate-fade-up">
                  <div className="flex flex-wrap justify-between items-center gap-3">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
                      {(['active', 'completed', 'archived', 'all'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setBatchStatusFilter(tab)}
                          className={`px-3 py-1.5 rounded-md capitalize transition-colors ${
                            batchStatusFilter === tab
                              ? 'bg-[#0B192C] text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {tab === 'all'
                            ? `All (${batches.length})`
                            : `${tab} (${batches.filter((b) => b.status === tab).length})`}
                        </button>
                      ))}
                    </div>
                    {canManageBatches && (
                      <button
                        type="button"
                        onClick={openAddBatchModal}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                      >
                        <Plus className="w-4 h-4" />
                        Add Batch
                      </button>
                    )}
                  </div>
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    {filteredBatches.length === 0 ? (
                      <p className="p-8 text-sm text-slate-500 text-center">
                        {batchStatusFilter === 'active'
                          ? 'No active batches yet.'
                          : `No ${batchStatusFilter} batches found.`}
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-3 font-medium">Batch Name</th>
                              <th className="px-4 py-3 font-medium">Course</th>
                              <th className="px-4 py-3 font-medium">Timing &amp; Days</th>
                              <th className="px-4 py-3 font-medium">Students</th>
                              <th className="px-4 py-3 font-medium">Status</th>
                              {canManageBatches && (
                                <th className="px-4 py-3 font-medium text-right">Actions</th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredBatches.map((b) => {
                              const linked = getBatchLinkedCounts(b);
                              const isArchived = b.status === 'archived';
                              return (
                                <tr key={b.id}>
                                  <td className="px-4 py-3">
                                    <p className="font-semibold text-[#0B192C]">{b.name}</p>
                                    {b.instructor && (
                                      <p className="text-xs text-slate-500">Instructor: {b.instructor}</p>
                                    )}
                                  </td>
                                  <td className="px-4 py-3 text-slate-700">{b.courseName}</td>
                                  <td className="px-4 py-3 text-xs text-slate-600">{b.timing} · {b.days || '—'}</td>
                                  <td className="px-4 py-3 text-xs font-mono text-slate-700">
                                    {linked.students} enrolled
                                  </td>
                                  <td className="px-4 py-3">
                                    <span
                                      className={`text-xs font-semibold px-2 py-0.5 rounded capitalize ${
                                        b.status === 'active'
                                          ? 'bg-emerald-50 text-emerald-800'
                                          : b.status === 'archived'
                                          ? 'bg-slate-200 text-slate-700'
                                          : 'bg-blue-50 text-blue-800'
                                      }`}
                                    >
                                      {b.status}
                                    </span>
                                  </td>
                                  {canManageBatches && (
                                    <td className="px-4 py-3 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1.5">
                                        {linked.students > 0 && (canEditStudents || isOwner) && (
                                          <button
                                            type="button"
                                            disabled={lifecycleBusy}
                                            onClick={() => openTransferBatchModal(b)}
                                            title="Transfer students to another batch"
                                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                                          >
                                            <ArrowRightLeft className="w-3.5 h-3.5" />
                                            Transfer
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => openEditBatchModal(b)}
                                          title="Edit batch"
                                          className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-slate-50 rounded-lg"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={lifecycleBusy}
                                          onClick={() =>
                                            void handleSetBatchStatus(b, isArchived ? 'active' : 'archived')
                                          }
                                          title={isArchived ? 'Restore batch' : 'Archive batch'}
                                          className={`p-1.5 border rounded-lg ${
                                            isArchived
                                              ? 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                                              : 'text-slate-600 hover:text-amber-700 border-slate-200 hover:bg-amber-50'
                                          }`}
                                        >
                                          {isArchived ? (
                                            <RotateCcw className="w-3.5 h-3.5" />
                                          ) : (
                                            <Archive className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={lifecycleBusy}
                                          onClick={() => setDeletingBatch(b)}
                                          title="Delete batch"
                                          className="p-1.5 text-red-600 border border-red-200 hover:bg-red-50 rounded-lg"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 6. ATTENDANCE */}
              {section === 'attendance' && canSeeAttendance && (
                <div className="space-y-4 animate-fade-up">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="date"
                        value={attDate}
                        onChange={(e) => setAttDate(e.target.value)}
                        className="px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                      />
                      <select
                        value={attBatchFilter}
                        onChange={(e) => setAttBatchFilter(e.target.value)}
                        className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="ALL">All Batches</option>
                        {batches.map((b) => (
                          <option key={b.id} value={b.id}>{b.name}</option>
                        ))}
                      </select>
                    </div>
                    {canMarkAttendance && (
                      <button
                        type="button"
                        disabled={attSaving}
                        onClick={handleSaveAttendance}
                        className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                      >
                        {attSaving ? 'Saving...' : 'Save Attendance'}
                      </button>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-4 py-3 font-medium">Student</th>
                            <th className="px-4 py-3 font-medium">Course</th>
                            <th className="px-4 py-3 font-medium">Mark Status ({attDate})</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {students
                            .filter((s) => s.status === 'active' && (attBatchFilter === 'ALL' || s.batchId === attBatchFilter))
                            .map((s) => (
                              <tr key={s.id}>
                                <td className="px-4 py-3">
                                  <p className="font-semibold text-[#0B192C]">{s.fullName}</p>
                                  <p className="text-xs font-mono text-slate-500">{s.studentId}</p>
                                </td>
                                <td className="px-4 py-3 text-slate-600">{s.courseName}</td>
                                <td className="px-4 py-3">
                                  <div className="flex flex-wrap gap-1.5">
                                    {(['present', 'absent', 'leave', 'late'] as AttendanceStatus[]).map((st) => {
                                      const active = attDraft[s.studentId] === st;
                                      const activeColors = {
                                        present: 'bg-emerald-700 text-white border-emerald-700',
                                        absent: 'bg-red-600 text-white border-red-600',
                                        leave: 'bg-blue-600 text-white border-blue-600',
                                        late: 'bg-amber-600 text-white border-amber-600',
                                      }[st];
                                      return (
                                        <button
                                          key={st}
                                          type="button"
                                          disabled={!canMarkAttendance}
                                          onClick={() => setAttDraft((prev) => ({ ...prev, [s.studentId]: st }))}
                                          className={`px-3 py-1 text-xs font-semibold rounded-md border capitalize transition-colors disabled:opacity-60 ${
                                            active ? activeColors : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                          }`}
                                        >
                                          {st}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* 7. ASSIGNMENTS */}
              {section === 'assignments' && canManageAssignments && (
                <div className="space-y-6 animate-fade-up">
                  <div className="flex flex-wrap justify-between items-center gap-3">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium">
                      {(['active', 'archived', 'all'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setAsgStatusFilter(tab)}
                          className={`px-3 py-1.5 rounded-md capitalize transition-colors ${
                            asgStatusFilter === tab
                              ? 'bg-[#0B192C] text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {tab === 'all'
                            ? `All (${assignments.length})`
                            : tab === 'active'
                            ? `Active (${assignments.filter((a) => (a.status || 'active') === 'active').length})`
                            : `Archived (${assignments.filter((a) => a.status === 'archived').length})`}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={openAddAsgModal}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                    >
                      <Plus className="w-4 h-4" />
                      Create Assignment
                    </button>
                  </div>

                  {filteredAssignments.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      {asgStatusFilter === 'archived' ? 'No archived assignments.' : 'No active assignments found.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {filteredAssignments.map((a) => {
                        const isArchived = a.status === 'archived';
                        const subCount = getAssignmentSubmissionCount(a);
                        return (
                          <div key={a.id} className={`bg-white border rounded-xl p-5 flex flex-col ${isArchived ? 'border-slate-300 opacity-90' : 'border-slate-200'}`}>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-xs text-slate-500">{a.courseName} · {a.batchName} · Due {a.dueDate}</p>
                                <div className="flex flex-wrap items-center gap-2 mt-1">
                                  <h3 className="font-display text-base font-bold text-[#0B192C]">{a.title}</h3>
                                  {isArchived && (
                                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                                      Archived
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openEditAsgModal(a)}
                                  title="Edit assignment"
                                  className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-slate-50 rounded-lg"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={lifecycleBusy}
                                  onClick={() => void handleToggleAsgArchive(a)}
                                  title={isArchived ? 'Restore assignment' : 'Archive assignment'}
                                  className={`p-1.5 border rounded-lg ${
                                    isArchived
                                      ? 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                                      : 'text-slate-600 hover:text-amber-700 border-slate-200 hover:bg-amber-50'
                                  }`}
                                >
                                  {isArchived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  disabled={lifecycleBusy}
                                  onClick={() => setDeletingAsg(a)}
                                  title="Delete assignment"
                                  className="p-1.5 text-red-600 border border-red-200 hover:bg-red-50 rounded-lg"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="mt-2 text-sm text-slate-600 line-clamp-2 flex-1">{a.description}</p>
                            <p className="mt-3 text-xs font-mono text-slate-500">
                              Max Marks: {a.maxMarks} · Submissions: {subCount}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                      <h3 className="font-display text-base font-bold text-[#0B192C]">
                        Student Submissions ({submissions.filter((s) => subAsgFilter === 'ALL' || s.assignmentId === subAsgFilter).length})
                      </h3>
                      <select
                        value={subAsgFilter}
                        onChange={(e) => setSubAsgFilter(e.target.value)}
                        className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg max-w-xs"
                      >
                        <option value="ALL">All Assignments ({submissions.length})</option>
                        {assignments.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.title} ({submissions.filter((s) => s.assignmentId === a.id).length})
                          </option>
                        ))}
                      </select>
                    </div>
                    {(() => {
                      const visibleSubs = submissions.filter(
                        (s) => subAsgFilter === 'ALL' || s.assignmentId === subAsgFilter
                      );
                      if (visibleSubs.length === 0) {
                        return (
                          <p className="p-6 text-sm text-slate-500">
                            No submissions received for this view yet.
                          </p>
                        );
                      }
                      return (
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                              <tr>
                                <th className="px-4 py-3 font-medium">Student</th>
                                <th className="px-4 py-3 font-medium">Assignment</th>
                                <th className="px-4 py-3 font-medium">Screenshot / File</th>
                                <th className="px-4 py-3 font-medium">Submitted</th>
                                <th className="px-4 py-3 font-medium">Status / Marks</th>
                                <th className="px-4 py-3 font-medium text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {visibleSubs.map((sub) => {
                                const isImg = isImageFile(sub.fileUrl, sub.fileType, sub.fileName);
                                const statusMeta = getSubmissionStatusMeta(sub.status);
                                return (
                                  <tr key={sub.id}>
                                    <td className="px-4 py-3">
                                      <p className="font-semibold text-[#0B192C]">{sub.studentName}</p>
                                      <p className="text-xs font-mono text-slate-500">{sub.studentId}</p>
                                    </td>
                                    <td className="px-4 py-3">
                                      <p className="text-slate-800 font-medium">{sub.assignmentTitle}</p>
                                      {sub.notes && (
                                        <p className="text-xs text-slate-500 line-clamp-1 max-w-[200px]">{sub.notes}</p>
                                      )}
                                    </td>
                                    <td className="px-4 py-3">
                                      <div className="flex items-center gap-2.5">
                                        {isImg && isValidSubmissionFileUrl(sub.fileUrl) ? (
                                          <button
                                            type="button"
                                            onClick={() => setPreviewSub(sub)}
                                            className="w-10 h-10 rounded border border-slate-200 overflow-hidden bg-slate-100 shrink-0 hover:ring-2 hover:ring-blue-300"
                                            title="Click to preview screenshot"
                                          >
                                            <SubmissionFileThumb
                                              fileUrl={sub.fileUrl}
                                              alt={sub.fileName}
                                              className="w-full h-full object-cover"
                                            />
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setPreviewSub(sub)}
                                            className="w-10 h-10 rounded border border-slate-200 bg-blue-50 text-[#1D4ED8] flex items-center justify-center shrink-0 hover:bg-blue-100"
                                            title="Preview file"
                                          >
                                            <FileText className="w-4 h-4" />
                                          </button>
                                        )}
                                        <div className="min-w-0">
                                          <button
                                            type="button"
                                            onClick={() => setPreviewSub(sub)}
                                            className="text-xs font-medium text-[#1D4ED8] hover:underline truncate max-w-[140px] block"
                                          >
                                            {sub.fileName}
                                          </button>
                                          <span className="text-[11px] text-slate-400">
                                            {isImg ? 'Image' : isPdfFile(sub.fileUrl, sub.fileType, sub.fileName) ? 'PDF' : 'File'}
                                          </span>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                                      <div>{sub.submissionDate || '—'}</div>
                                      <div className="text-slate-400">{sub.submissionTime || ''}</div>
                                    </td>
                                    <td className="px-4 py-3 whitespace-nowrap">
                                      <span className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded border ${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`}>
                                        {sub.status === 'graded'
                                          ? `${sub.marks}/${sub.maxMarks} · Approved`
                                          : statusMeta.label}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setPreviewSub(sub)}
                                          title="View screenshot / file"
                                          className="p-1.5 text-slate-600 hover:text-[#1D4ED8] border border-slate-200 hover:bg-blue-50 rounded-lg"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                        </button>
                                        {isValidSubmissionFileUrl(sub.fileUrl) && (
                                          <SubmissionFileActionLink
                                            fileUrl={sub.fileUrl}
                                            fileName={sub.fileName}
                                            mode="download"
                                            title="Download file"
                                            className="p-1.5 text-slate-600 hover:text-[#0B192C] border border-slate-200 hover:bg-slate-50 rounded-lg"
                                          >
                                            <Download className="w-3.5 h-3.5" />
                                          </SubmissionFileActionLink>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setGradeTarget(sub);
                                            setGradeMarks(sub.marks !== undefined ? String(sub.marks) : '');
                                            setGradeFeedback(sub.feedback || '');
                                            setGradeStatus(sub.status === 'needs_correction' || sub.status === 'resubmit' ? 'needs_correction' : 'graded');
                                          }}
                                          className="px-2.5 py-1 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                                        >
                                          {sub.status === 'graded' ? 'Update' : 'Review'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setDeleteSubTarget(sub)}
                                          title="Delete submission"
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          Delete
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* 8. FEES MANAGEMENT */}
              {section === 'fees' && (can('viewFees') || canManageFees) && (
                <FeesManagementSection
                  fees={fees}
                  students={students}
                  payments={payments}
                  settings={settings}
                  selectedMonth={selectedMonth}
                  canManageFees={canManageFees}
                  actor={auditActor}
                  onChangeMonth={setSelectedMonth}
                  onRefresh={loadAll}
                  onToast={showToast}
                />
              )}

              {/* 9. PAYMENT VERIFICATION */}
              {section === 'payments' && user && (can('viewFees') || canApprovePayments) && (
                <PaymentVerificationSection
                  payments={payments}
                  adminUid={user.uid}
                  canApprovePayments={canApprovePayments}
                  actor={auditActor}
                  onRefresh={loadAll}
                  onToast={showToast}
                />
              )}

              {/* 9b. PASSWORD RESET REQUESTS */}
              {section === 'password-resets' && user && (canSendNotifications || canEditStudents) && (
                <AdminPasswordResetsSection
                  resetRequests={resetRequests}
                  students={students}
                  adminUid={user.uid}
                  actor={auditActor}
                  canResetPassword={false}
                  onViewStudent={(st) => setViewingStudent(st)}
                  onRefresh={loadAll}
                  onToast={showToast}
                />
              )}

              {/* 10. NOTIFICATIONS */}
              {section === 'notifications' && user && canSendNotifications && (
                <AdminNotificationsSection
                  students={students}
                  fees={fees}
                  notifications={notifications}
                  resetRequests={resetRequests}
                  contactMessages={contactMessages}
                  adminUid={user.uid}
                  actor={auditActor}
                  onRefresh={loadAll}
                  onToast={showToast}
                />
              )}

              {/* 11. REPORTS */}
              {section === 'reports' && canAccessReports && (
                <ReportsSection
                  students={students}
                  attendance={attendance}
                  fees={fees}
                  payments={payments}
                  selectedMonth={selectedMonth}
                  onChangeMonth={setSelectedMonth}
                />
              )}

              {/* 12. STAFF MANAGEMENT (Owner Only) */}
              {section === 'staff' && isOwner && auditActor && (
                <StaffManagementSection
                  owner={auditActor}
                  isOwner={isOwner}
                  onToast={showToast}
                />
              )}

              {/* 13. INSTITUTE SETTINGS */}
              {section === 'settings' && canAccessSettings && (
                <InstituteSettingsSection
                  settings={settings}
                  actor={auditActor}
                  onSaved={(s) => setSettings(s)}
                  onToast={showToast}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Edit Student Modal */}
      <Modal
        open={Boolean(editingStudent)}
        onClose={() => setEditingStudent(null)}
        title="Edit Student Record"
        subtitle={editingStudent?.studentId}
        size="md"
      >
        {editingStudent && (
          <form onSubmit={handleSaveStudentEdit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={editingStudent.fullName}
                  onChange={(e) => setEditingStudent({ ...editingStudent, fullName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Father Name</label>
                <input
                  type="text"
                  required
                  value={editingStudent.fatherName}
                  onChange={(e) => setEditingStudent({ ...editingStudent, fatherName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Phone / WhatsApp</label>
                <input
                  type="text"
                  required
                  value={editingStudent.phone}
                  onChange={(e) => setEditingStudent({ ...editingStudent, phone: e.target.value })}
                  className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Date of Birth</label>
                <input
                  type="date"
                  max={currentDateKey()}
                  value={editingStudent.dateOfBirth || ''}
                  onChange={(e) => setEditingStudent({ ...editingStudent, dateOfBirth: e.target.value })}
                  className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Linked Google Email</label>
                <input
                  type="email"
                  value={editingStudent.loginEmail || ''}
                  onChange={(e) => setEditingStudent({ ...editingStudent, loginEmail: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Monthly Fee (PKR)</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editingStudent.monthlyFee}
                  onChange={(e) => setEditingStudent({ ...editingStudent, monthlyFee: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Discount (PKR)</label>
                <input
                  type="number"
                  min={0}
                  value={editingStudent.discount}
                  onChange={(e) => setEditingStudent({ ...editingStudent, discount: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Class Days</label>
                <input
                  type="text"
                  maxLength={80}
                  value={editingStudent.classDays ?? batchById.get(editingStudent.batchId)?.days ?? ''}
                  onChange={(e) => setEditingStudent({ ...editingStudent, classDays: e.target.value })}
                  placeholder="e.g. Mon, Tue, Wed, Thu"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Class Timing</label>
                <input
                  type="text"
                  value={editingStudent.classTiming}
                  onChange={(e) => setEditingStudent({ ...editingStudent, classTiming: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Status</label>
                <select
                  value={editingStudent.status}
                  onChange={(e) => setEditingStudent({ ...editingStudent, status: e.target.value as 'active' | 'inactive' })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingStudent(null)} className="px-4 py-2 text-sm border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg">Save Changes</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Add / Edit Course Modal */}
      <Modal
        open={courseModalOpen}
        onClose={() => {
          setCourseModalOpen(false);
          setEditingCourse(null);
        }}
        title={editingCourse ? 'Edit Course' : 'Add New Course'}
        subtitle={editingCourse ? editingCourse.code : 'Published active courses appear immediately on the public website.'}
        size="lg"
      >
        <form onSubmit={handleSaveCourse} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Course Title *</label>
              <input type="text" required value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Course Code *</label>
              <input
                type="text"
                required
                value={courseForm.code}
                onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value.toUpperCase() })}
                placeholder="WEB-101"
                className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Duration *</label>
              <input type="text" required value={courseForm.duration} onChange={(e) => setCourseForm({ ...courseForm, duration: e.target.value })} placeholder="3 Months" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Course Fee (PKR / month) *</label>
              <input type="number" min={0} required value={courseForm.defaultFee} onChange={(e) => setCourseForm({ ...courseForm, defaultFee: e.target.value })} className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
              <input type="text" value={courseForm.category} onChange={(e) => setCourseForm({ ...courseForm, category: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Visibility Status</label>
              <select
                value={courseForm.status}
                onChange={(e) => setCourseForm({ ...courseForm, status: e.target.value as 'active' | 'archived' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="active">Active (Visible on Homepage)</option>
                <option value="archived">Archived (Hidden)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Schedule</label>
            <input type="text" value={courseForm.schedule} onChange={(e) => setCourseForm({ ...courseForm, schedule: e.target.value })} placeholder="Mon – Thu · 8:00 PM PKT" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Description *</label>
            <textarea rows={3} required value={courseForm.description} onChange={(e) => setCourseForm({ ...courseForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>

          <div className="space-y-2 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <label className="block text-xs font-medium text-slate-700">Course Cover Image</label>
            <input
              type="text"
              value={courseForm.imageUrl}
              onChange={(e) => setCourseForm({ ...courseForm, imageUrl: e.target.value })}
              placeholder="https://... or upload an image below"
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            />
            <input
              type="file"
              accept="image/jpeg,image/png"
              onChange={(e) => setCourseImageFile(e.target.files?.[0] || null)}
              className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-[#1D4ED8]"
            />
            <div className="flex flex-wrap gap-2 pt-1">
              {[
                { label: 'Web Dev', url: COURSE_IMAGES.web },
                { label: 'Design', url: COURSE_IMAGES.design },
                { label: 'Marketing', url: COURSE_IMAGES.marketing },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setCourseImageFile(null);
                    setCourseForm({ ...courseForm, imageUrl: preset.url });
                  }}
                  className="text-[11px] font-medium px-2.5 py-1 bg-white border border-slate-200 hover:border-[#1D4ED8] rounded text-slate-700"
                >
                  Use {preset.label} Cover
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <label className="flex items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={courseForm.admissionsOpen}
                onChange={(e) => setCourseForm({ ...courseForm, admissionsOpen: e.target.checked })}
                className="rounded border-slate-300 text-[#1D4ED8]"
              />
              <span className="font-medium text-[#0B192C]">Admissions Open</span>
            </label>
            <label className="flex items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={courseForm.allowCourseChange}
                onChange={(e) => setCourseForm({ ...courseForm, allowCourseChange: e.target.checked })}
                className="rounded border-slate-300 text-[#1D4ED8]"
              />
              <span className="text-slate-700">Allow course change in form</span>
            </label>
          </div>

          {courseError && (
            <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {courseError}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setCourseModalOpen(false);
                setEditingCourse(null);
              }}
              className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={courseSaving}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
            >
              {courseSaving ? 'Saving...' : editingCourse ? 'Save Changes' : 'Save Course'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Student Modal */}
      <Modal
        open={Boolean(viewingStudent)}
        onClose={() => setViewingStudent(null)}
        title="Student Profile"
        subtitle={viewingStudent?.studentId}
        size="md"
      >
        {viewingStudent && (() => {
          const linked = getStudentLinkedCounts(viewingStudent);
          return (
            <div className="space-y-5 text-sm">
              <div className="flex items-center gap-4">
                {isValidStudentPhotoUrl(viewingStudent.photoUrl) ? (
                  <button
                    type="button"
                    onClick={() => setFullPhotoStudent(viewingStudent)}
                    title="View full-size picture"
                    className="w-16 h-16 rounded-full overflow-hidden border border-slate-200 bg-slate-100 shrink-0 hover:ring-2 hover:ring-blue-300"
                  >
                    <SubmissionFileThumb
                      fileUrl={viewingStudent.photoUrl}
                      alt={viewingStudent.fullName}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ) : (
                  <div className="w-16 h-16 rounded-full bg-[#0B192C] text-white text-xl font-bold flex items-center justify-center shrink-0">
                    {viewingStudent.fullName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div>
                  <h3 className="font-display text-lg font-bold text-[#0B192C]">{viewingStudent.fullName}</h3>
                  <p className="text-xs text-slate-500">Father: {viewingStudent.fatherName}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-block text-xs font-semibold px-2 py-0.5 rounded ${
                        viewingStudent.status === 'active'
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {viewingStudent.status === 'active' ? 'Active Account' : 'Deactivated'}
                    </span>
                    {isValidStudentPhotoUrl(viewingStudent.photoUrl) && (
                      <button
                        type="button"
                        onClick={() => setFullPhotoStudent(viewingStudent)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        View Full Size
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {viewingStudent.status === 'inactive' && viewingStudent.deactivatedReason && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                  <strong>Deactivation Reason:</strong> {viewingStudent.deactivatedReason}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
                <div><span className="text-slate-500 block">CNIC / B-Form</span><span className="font-mono font-semibold text-[#0B192C]">{viewingStudent.cnic}</span></div>
                <div><span className="text-slate-500 block">WhatsApp / Phone</span><span className="font-mono font-semibold text-[#0B192C]">{viewingStudent.whatsappNumber || viewingStudent.phone}</span></div>
                <div><span className="text-slate-500 block">Date of Birth</span><span className="font-mono text-slate-800">{viewingStudent.dateOfBirth ? formatDobDisplay(viewingStudent.dateOfBirth) : '—'}</span></div>
                <div><span className="text-slate-500 block">Age</span><span className="font-mono font-semibold text-[#0B192C]">{(() => { const a = resolveDisplayAge(viewingStudent.dateOfBirth, viewingStudent.age); return a !== null ? `${a} years` : '—'; })()}</span></div>
                <div><span className="text-slate-500 block">Course</span><span className="font-semibold text-[#0B192C]">{viewingStudent.courseName}</span></div>
                <div><span className="text-slate-500 block">Batch</span><span className="font-semibold text-[#0B192C]">{viewingStudent.batchName}</span></div>
                <div><span className="text-slate-500 block">Class Timing</span><span className="font-medium text-slate-800">{viewingStudent.classTiming}</span></div>
                <div><span className="text-slate-500 block">Net Monthly Fee</span><span className="font-mono font-semibold text-[#0B192C]">{formatPKR(viewingStudent.netMonthlyFee)}</span></div>
                <div><span className="text-slate-500 block">Admission Date</span><span className="font-mono text-slate-800">{viewingStudent.admissionDate}</span></div>
                <div><span className="text-slate-500 block">Registration Type</span><span className="text-slate-800">{viewingStudent.registrationType === 'demo' ? 'Demo Class' : 'Course Admission'}</span></div>
                <div className="col-span-2"><span className="text-slate-500 block">Linked Email</span><span className="text-slate-800 truncate block">{viewingStudent.loginEmail || '—'}</span></div>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center">
                {[
                  { label: 'Attendance', value: linked.attendance },
                  { label: 'Fee Vouchers', value: linked.fees },
                  { label: 'Payments', value: linked.payments },
                  { label: 'Submissions', value: linked.submissions },
                ].map((stat) => (
                  <div key={stat.label} className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <p className="font-mono text-base font-bold text-[#0B192C]">{stat.value}</p>
                    <p className="text-[11px] text-slate-500">{stat.label}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-1">
                {canEditStudents && (
                  <button
                    type="button"
                    onClick={() => {
                      const st = viewingStudent;
                      setViewingStudent(null);
                      setEditingStudent({ ...st });
                    }}
                    className="px-4 py-2 text-xs font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg"
                  >
                    Edit Record
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewingStudent(null)}
                  className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg"
                >
                  Close
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Manage Student Password Modal (Owner/Super Admin only) */}
      {user && isOwner && (
        <AdminResetPasswordModal
          open={Boolean(resetPasswordStudent)}
          onClose={() => setResetPasswordStudent(null)}
          student={resetPasswordStudent}
          adminUid={user.uid}
          actor={auditActor}
          onCompleted={loadAll}
          onToast={showToast}
        />
      )}

      {/* Deactivate Student Modal */}
      <Modal
        open={Boolean(deactivatingStudent)}
        onClose={() => setDeactivatingStudent(null)}
        title="Deactivate Student Account"
        subtitle={deactivatingStudent ? `${deactivatingStudent.fullName} (${deactivatingStudent.studentId})` : ''}
        size="md"
      >
        {deactivatingStudent && (
          <div className="space-y-4">
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900 space-y-1.5">
              <p className="font-semibold">Deactivating blocks portal access while keeping all history safe:</p>
              <ul className="list-disc pl-5 text-xs space-y-1">
                <li>Immediately blocks Student Portal login and signs out active sessions.</li>
                <li>Prevents new assignment submissions and active student services.</li>
                <li>Preserves all attendance, fee records, payment history, and submitted assignments.</li>
              </ul>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reason for deactivation (optional)
              </label>
              <input
                type="text"
                maxLength={240}
                value={deactivationReason}
                onChange={(e) => setDeactivationReason(e.target.value)}
                placeholder="e.g. Completed course, left institute, fee freeze..."
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => setDeactivatingStudent(null)}
                className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => void handleConfirmDeactivateStudent()}
                className="px-5 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-lg"
              >
                {lifecycleBusy ? 'Deactivating...' : 'Deactivate Student'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Student Confirmation Modal */}
      {(() => {
        const linked = deletingStudent ? getStudentLinkedCounts(deletingStudent) : null;
        const totalLinked = linked ? linked.attendance + linked.fees + linked.payments + linked.submissions : 0;
        const hasHistory = totalLinked > 0;
        return (
          <ConfirmActionModal
            open={Boolean(deletingStudent)}
            onClose={() => setDeletingStudent(null)}
            title="Delete Student Record"
            subtitle={deletingStudent ? `${deletingStudent.fullName} (${deletingStudent.studentId})` : ''}
            tone={hasHistory ? 'warning' : 'danger'}
            confirmDisabled={hasHistory}
            requireText="DELETE"
            busy={lifecycleBusy}
            description={
              hasHistory ? (
                <p>
                  <strong>{deletingStudent?.fullName}</strong> has historical institute records and{' '}
                  <strong>cannot be permanently deleted</strong>. Deactivate this account instead to revoke login access while keeping audit records intact.
                </p>
              ) : (
                <p>
                  Permanently remove the empty student profile for <strong>{deletingStudent?.fullName}</strong> ({deletingStudent?.studentId})? This action cannot be undone.
                </p>
              )
            }
            impactItems={
              linked
                ? [
                    `${linked.attendance} attendance record(s)`,
                    `${linked.fees} monthly fee voucher(s)`,
                    `${linked.payments} payment record(s)`,
                    `${linked.submissions} assignment submission(s)`,
                  ]
                : undefined
            }
            alternativeLabel={deletingStudent?.status === 'active' ? 'Deactivate Instead' : undefined}
            onAlternative={() => {
              const st = deletingStudent;
              setDeletingStudent(null);
              if (st) {
                setDeactivatingStudent(st);
                setDeactivationReason('');
              }
            }}
            confirmLabel="Permanently Delete"
            onConfirm={handleConfirmDeleteStudent}
          />
        );
      })()}

      {/* Delete Course Confirmation Modal */}
      {(() => {
        const linked = deletingCourse ? getCourseLinkedCounts(deletingCourse) : null;
        const hasLinked = linked
          ? linked.students + linked.batches + linked.assignments + linked.admissions > 0
          : false;
        return (
          <ConfirmActionModal
            open={Boolean(deletingCourse)}
            onClose={() => setDeletingCourse(null)}
            title="Delete Course"
            subtitle={deletingCourse ? `${deletingCourse.title} (${deletingCourse.code})` : ''}
            tone={hasLinked ? 'warning' : 'danger'}
            confirmDisabled={hasLinked}
            requireText="DELETE"
            busy={lifecycleBusy}
            description={
              hasLinked ? (
                <p>
                  <strong>{deletingCourse?.title}</strong> is linked to existing student, batch, assignment, or admission records and <strong>cannot be permanently deleted</strong>. Archive it instead to hide it from the public website while protecting historical records.
                </p>
              ) : (
                <p>
                  Permanently delete <strong>{deletingCourse?.title}</strong> ({deletingCourse?.code})? It will be removed from the public Courses section immediately.
                </p>
              )
            }
            impactItems={
              linked
                ? [
                    `${linked.students} enrolled/historical student(s)`,
                    `${linked.batches} batch(es)`,
                    `${linked.assignments} assignment(s)`,
                    `${linked.admissions} admission application(s)`,
                  ]
                : undefined
            }
            alternativeLabel={deletingCourse?.status === 'active' ? 'Archive Instead' : undefined}
            onAlternative={() => {
              if (deletingCourse) void handleToggleCourseArchive(deletingCourse);
            }}
            confirmLabel="Permanently Delete"
            onConfirm={handleConfirmDeleteCourse}
          />
        );
      })()}

      {/* Add / Edit Batch Modal */}
      <Modal
        open={batchModalOpen}
        onClose={() => {
          setBatchModalOpen(false);
          setEditingBatch(null);
        }}
        title={editingBatch ? 'Edit Batch' : 'Create Batch'}
        subtitle={editingBatch?.name}
        size="md"
      >
        <form onSubmit={handleSaveBatch} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Batch Name</label>
            <input type="text" required value={batchForm.name} onChange={(e) => setBatchForm({ ...batchForm, name: e.target.value })} placeholder="Batch 01 - Evening" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Course</label>
            <select required value={batchForm.courseId} onChange={(e) => setBatchForm({ ...batchForm, courseId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option value="">Select course...</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}{c.status === 'archived' ? ' (Archived)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Class Timing</label>
              <input type="text" required value={batchForm.timing} onChange={(e) => setBatchForm({ ...batchForm, timing: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Days</label>
              <input type="text" value={batchForm.days} onChange={(e) => setBatchForm({ ...batchForm, days: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Instructor</label>
              <input type="text" value={batchForm.instructor} onChange={(e) => setBatchForm({ ...batchForm, instructor: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Start Date</label>
              <input type="date" value={batchForm.startDate} onChange={(e) => setBatchForm({ ...batchForm, startDate: e.target.value })} className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>
          {editingBatch && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Batch Status</label>
              <select
                value={batchForm.status}
                onChange={(e) =>
                  setBatchForm({ ...batchForm, status: e.target.value as 'active' | 'completed' | 'archived' })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="active">Active</option>
                <option value="completed">Completed</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setBatchModalOpen(false);
                setEditingBatch(null);
              }}
              className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={lifecycleBusy}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] disabled:opacity-60 rounded-lg"
            >
              {lifecycleBusy ? 'Saving...' : editingBatch ? 'Save Changes' : 'Create Batch'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Transfer Batch Students Modal */}
      <Modal
        open={Boolean(transferSourceBatch)}
        onClose={() => setTransferSourceBatch(null)}
        title="Transfer Students to Another Batch"
        subtitle={transferSourceBatch ? `From: ${transferSourceBatch.name}` : ''}
        size="md"
      >
        {transferSourceBatch && (() => {
          const sourceStudents = students.filter((s) => s.batchId === transferSourceBatch.id);
          const targetOptions = batches.filter((b) => b.id !== transferSourceBatch.id && b.status === 'active');
          return (
            <form onSubmit={handleTransferBatchStudents} className="space-y-4">
              {targetOptions.length === 0 ? (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900">
                  No other active batches exist. Create a new active batch first before transferring students.
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Destination Active Batch</label>
                    <select
                      required
                      value={transferTargetBatchId}
                      onChange={(e) => setTransferTargetBatchId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select destination batch...</option>
                      {targetOptions.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} · {b.courseName} ({b.timing})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>Select students ({transferSelectedIds.length}/{sourceStudents.length})</span>
                      <button
                        type="button"
                        onClick={() =>
                          setTransferSelectedIds(
                            transferSelectedIds.length === sourceStudents.length
                              ? []
                              : sourceStudents.map((s) => s.id)
                          )
                        }
                        className="font-semibold text-[#1D4ED8] hover:underline"
                      >
                        {transferSelectedIds.length === sourceStudents.length ? 'Clear All' : 'Select All'}
                      </button>
                    </div>
                    <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {sourceStudents.map((s) => {
                        const checked = transferSelectedIds.includes(s.id);
                        return (
                          <label key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setTransferSelectedIds((prev) =>
                                  checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                                )
                              }
                              className="rounded border-slate-300 text-[#1D4ED8]"
                            />
                            <div className="min-w-0">
                              <p className="font-medium text-[#0B192C] truncate">{s.fullName}</p>
                              <p className="text-[11px] font-mono text-slate-500">{s.studentId} · {s.status}</p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    Historical attendance, fee vouchers, and assignment submissions remain preserved.
                  </p>
                </>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={lifecycleBusy}
                  onClick={() => setTransferSourceBatch(null)}
                  className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                {targetOptions.length > 0 && (
                  <button
                    type="submit"
                    disabled={lifecycleBusy || !transferTargetBatchId || transferSelectedIds.length === 0}
                    className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg"
                  >
                    {lifecycleBusy
                      ? 'Transferring...'
                      : `Transfer ${transferSelectedIds.length} Student(s)`}
                  </button>
                )}
              </div>
            </form>
          );
        })()}
      </Modal>

      {/* Delete Batch Confirmation Modal */}
      {(() => {
        const linked = deletingBatch ? getBatchLinkedCounts(deletingBatch) : null;
        const hasLinked = linked
          ? linked.students + linked.assignments + linked.attendance > 0
          : false;
        return (
          <ConfirmActionModal
            open={Boolean(deletingBatch)}
            onClose={() => setDeletingBatch(null)}
            title="Delete Batch"
            subtitle={deletingBatch?.name}
            tone={hasLinked ? 'warning' : 'danger'}
            confirmDisabled={hasLinked}
            requireText="DELETE"
            busy={lifecycleBusy}
            description={
              hasLinked ? (
                <div className="space-y-2">
                  <p>
                    <strong>{deletingBatch?.name}</strong> has linked students, assignments, or attendance records and <strong>cannot be permanently deleted</strong>.
                  </p>
                  {linked && linked.students > 0 && (canEditStudents || isOwner) && (
                    <button
                      type="button"
                      onClick={() => {
                        const b = deletingBatch;
                        setDeletingBatch(null);
                        if (b) openTransferBatchModal(b);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-white border border-blue-200 hover:bg-blue-50 rounded-lg"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      Transfer {linked.students} Student(s) to Another Batch
                    </button>
                  )}
                </div>
              ) : (
                <p>
                  Permanently delete empty batch <strong>{deletingBatch?.name}</strong>? This action cannot be undone.
                </p>
              )
            }
            impactItems={
              linked
                ? [
                    `${linked.students} enrolled student(s)`,
                    `${linked.assignments} assignment(s)`,
                    `${linked.attendance} historical attendance record(s)`,
                  ]
                : undefined
            }
            alternativeLabel={deletingBatch?.status !== 'archived' ? 'Archive Batch Instead' : undefined}
            onAlternative={() => {
              if (deletingBatch) void handleSetBatchStatus(deletingBatch, 'archived');
            }}
            confirmLabel="Permanently Delete"
            onConfirm={handleConfirmDeleteBatch}
          />
        );
      })()}

      {/* Create / Edit Assignment Modal */}
      <Modal
        open={asgModalOpen}
        onClose={() => {
          setAsgModalOpen(false);
          setEditingAsg(null);
        }}
        title={editingAsg ? 'Edit Assignment' : 'Create Assignment'}
        subtitle={editingAsg?.title}
        size="md"
      >
        <form onSubmit={handleSaveAssignment} className="space-y-4">
          <input type="text" required placeholder="Assignment title" value={asgForm.title} onChange={(e) => setAsgForm({ ...asgForm, title: e.target.value })} className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg" />
          <textarea rows={3} required placeholder="Instructions & requirements..." value={asgForm.description} onChange={(e) => setAsgForm({ ...asgForm, description: e.target.value })} className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg" />
          <div className="grid grid-cols-2 gap-4">
            <select value={asgForm.courseId} onChange={(e) => setAsgForm({ ...asgForm, courseId: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option value="ALL">All Courses</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
            <select value={asgForm.batchId} onChange={(e) => setAsgForm({ ...asgForm, batchId: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option value="ALL">All Batches</option>
              {batches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.status === 'archived' ? ' (Archived)' : ''}</option>)}
            </select>
            <input type="date" required value={asgForm.dueDate} onChange={(e) => setAsgForm({ ...asgForm, dueDate: e.target.value })} className="px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
            <input type="number" min={1} required value={asgForm.maxMarks} onChange={(e) => setAsgForm({ ...asgForm, maxMarks: e.target.value })} placeholder="Max Marks" className="px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              {editingAsg?.attachmentName
                ? `Replace Attachment (current: ${editingAsg.attachmentName})`
                : 'Attach File (PDF up to 600 KB or JPG/PNG image, optional)'}
            </label>
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setAsgFile(e.target.files?.[0] || null)} className="w-full text-sm text-slate-600" />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setAsgModalOpen(false);
                setEditingAsg(null);
              }}
              className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button type="submit" disabled={asgBusy} className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg">
              {asgBusy ? 'Saving...' : editingAsg ? 'Save Changes' : 'Publish Assignment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Assignment Confirmation Modal */}
      {(() => {
        const subCount = deletingAsg ? getAssignmentSubmissionCount(deletingAsg) : 0;
        const hasSubmissions = subCount > 0;
        return (
          <ConfirmActionModal
            open={Boolean(deletingAsg)}
            onClose={() => setDeletingAsg(null)}
            title="Delete Assignment"
            subtitle={deletingAsg?.title}
            tone={hasSubmissions ? 'warning' : 'danger'}
            confirmDisabled={hasSubmissions}
            requireText="DELETE"
            busy={lifecycleBusy}
            description={
              hasSubmissions ? (
                <p>
                  <strong>{deletingAsg?.title}</strong> has <strong>{subCount} student submission(s)</strong> and{' '}
                  <strong>cannot be permanently deleted</strong>. Archive it instead to hide it from new submissions while preserving all student work and marks.
                </p>
              ) : (
                <p>
                  Permanently delete assignment <strong>{deletingAsg?.title}</strong>? No student submissions are linked to it.
                </p>
              )
            }
            impactItems={[
              `${subCount} submitted student work record(s)`,
              'Graded marks and feedback remain untouched when archived.',
            ]}
            alternativeLabel={(deletingAsg?.status || 'active') === 'active' ? 'Archive Instead' : undefined}
            onAlternative={() => {
              if (deletingAsg) void handleToggleAsgArchive(deletingAsg);
            }}
            confirmLabel="Permanently Delete"
            onConfirm={handleConfirmDeleteAssignment}
          />
        );
      })()}

      {/* Preview Submission Screenshot / File Modal */}
      <Modal
        open={Boolean(previewSub)}
        onClose={() => setPreviewSub(null)}
        title="Submitted Assignment Preview"
        subtitle={previewSub ? `${previewSub.studentName} (${previewSub.studentId}) · ${previewSub.assignmentTitle}` : ''}
        size="lg"
      >
        {previewSub && (
          <div className="space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                File: <strong className="font-mono text-[#0B192C]">{previewSub.fileName}</strong>
                {previewSub.submissionDate ? ` · Submitted ${previewSub.submissionDate}` : ''}
                {previewSub.submissionTime ? ` at ${previewSub.submissionTime}` : ''}
              </span>
              <span className={`font-semibold px-2 py-0.5 rounded border ${getSubmissionStatusMeta(previewSub.status).bg} ${getSubmissionStatusMeta(previewSub.status).text} ${getSubmissionStatusMeta(previewSub.status).border}`}>
                {getSubmissionStatusMeta(previewSub.status).label}
              </span>
            </div>

            {previewSub.notes && (
              <div className="p-3 bg-blue-50/60 border border-blue-100 rounded-lg text-sm text-slate-700">
                <strong className="text-xs text-[#0B192C] block mb-0.5">Student Notes:</strong>
                {previewSub.notes}
              </div>
            )}

            <SubmissionFileViewer
              fileUrl={previewSub.fileUrl}
              fileName={previewSub.fileName}
              isImage={isImageFile(previewSub.fileUrl, previewSub.fileType, previewSub.fileName)}
              isPdf={isPdfFile(previewSub.fileUrl, previewSub.fileType, previewSub.fileName)}
              alt={`Submission by ${previewSub.studentName}`}
            />

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              {isValidSubmissionFileUrl(previewSub.fileUrl) && (
                <>
                  <SubmissionFileActionLink
                    fileUrl={previewSub.fileUrl}
                    fileName={previewSub.fileName}
                    mode="view"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Open in New Tab
                  </SubmissionFileActionLink>
                  <SubmissionFileActionLink
                    fileUrl={previewSub.fileUrl}
                    fileName={previewSub.fileName}
                    mode="download"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                  >
                    <Download className="w-4 h-4" />
                    Download File
                  </SubmissionFileActionLink>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  const s = previewSub;
                  setPreviewSub(null);
                  setGradeTarget(s);
                  setGradeMarks(s.marks !== undefined ? String(s.marks) : '');
                  setGradeFeedback(s.feedback || '');
                  setGradeStatus(s.status === 'needs_correction' || s.status === 'resubmit' ? 'needs_correction' : 'graded');
                }}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
              >
                Review &amp; Grade
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Review / Grade / Request Corrections Modal */}
      <Modal
        open={Boolean(gradeTarget)}
        onClose={() => !reviewBusy && setGradeTarget(null)}
        title="Review Assignment Submission"
        subtitle={gradeTarget ? `${gradeTarget.studentName} (${gradeTarget.studentId}) · ${gradeTarget.assignmentTitle}` : ''}
        size="lg"
      >
        {gradeTarget && (
          <form onSubmit={(e) => void handleReviewSubmission(e)} className="space-y-4">
            {isValidSubmissionFileUrl(gradeTarget.fileUrl) && (
              <div className="space-y-2">
                <SubmissionFileViewer
                  fileUrl={gradeTarget.fileUrl}
                  fileName={gradeTarget.fileName}
                  isImage={isImageFile(gradeTarget.fileUrl, gradeTarget.fileType, gradeTarget.fileName)}
                  isPdf={isPdfFile(gradeTarget.fileUrl, gradeTarget.fileType, gradeTarget.fileName)}
                  alt={gradeTarget.fileName}
                  imageClassName="max-h-64 rounded-lg object-contain"
                  iframeClassName="w-full h-56 border border-slate-200 rounded-xl bg-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span>
                    <strong className="font-mono text-[#0B192C]">{gradeTarget.fileName}</strong>
                    {gradeTarget.submissionDate ? ` · ${gradeTarget.submissionDate}` : ''}
                    {gradeTarget.submissionTime ? ` at ${gradeTarget.submissionTime}` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    <SubmissionFileActionLink
                      fileUrl={gradeTarget.fileUrl}
                      fileName={gradeTarget.fileName}
                      mode="view"
                      className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline font-medium"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Full View
                    </SubmissionFileActionLink>
                    <SubmissionFileActionLink
                      fileUrl={gradeTarget.fileUrl}
                      fileName={gradeTarget.fileName}
                      mode="download"
                      className="inline-flex items-center gap-1 text-slate-700 hover:underline font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </SubmissionFileActionLink>
                  </div>
                </div>
              </div>
            )}

            {gradeTarget.notes && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                <strong className="text-[#0B192C]">Student Description:</strong> {gradeTarget.notes}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Review Decision</label>
                <select
                  value={gradeStatus}
                  onChange={(e) => setGradeStatus(e.target.value as 'graded' | 'under_review' | 'needs_correction')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="graded">Approve &amp; Grade</option>
                  <option value="under_review">Mark Under Review</option>
                  <option value="needs_correction">Request Corrections</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Marks (out of {gradeTarget.maxMarks}){gradeStatus !== 'graded' ? ' — optional' : ''}
                </label>
                <input
                  type="number"
                  min={0}
                  max={gradeTarget.maxMarks}
                  required={gradeStatus === 'graded'}
                  value={gradeMarks}
                  onChange={(e) => setGradeMarks(e.target.value)}
                  placeholder={`0 - ${gradeTarget.maxMarks}`}
                  className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Feedback / Remarks{gradeStatus === 'needs_correction' ? ' (explain what to fix)' : ''}
              </label>
              <textarea
                rows={3}
                maxLength={600}
                required={gradeStatus === 'needs_correction'}
                value={gradeFeedback}
                onChange={(e) => setGradeFeedback(e.target.value)}
                placeholder={
                  gradeStatus === 'needs_correction'
                    ? 'Explain what corrections the student should make...'
                    : 'Instructor remarks...'
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={reviewBusy}
                onClick={() => setGradeTarget(null)}
                className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reviewBusy}
                className={`px-5 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-60 ${
                  gradeStatus === 'needs_correction'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : gradeStatus === 'graded'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-[#1D4ED8] hover:bg-[#1E40AF]'
                }`}
              >
                {reviewBusy
                  ? 'Saving...'
                  : gradeStatus === 'needs_correction'
                  ? 'Send Correction Request'
                  : gradeStatus === 'graded'
                  ? 'Approve & Save Grade'
                  : 'Save Under Review'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Submission Confirmation Modal */}
      <Modal
        open={Boolean(deleteSubTarget)}
        onClose={() => {
          if (!deleteSubBusy) setDeleteSubTarget(null);
        }}
        title="Delete Submission"
        subtitle={
          deleteSubTarget
            ? `${deleteSubTarget.studentName} (${deleteSubTarget.studentId}) · ${deleteSubTarget.assignmentTitle}`
            : undefined
        }
        size="sm"
      >
        {deleteSubTarget && (
          <div className="space-y-4">
            <p className="text-sm text-[#0B192C] font-medium">
              Are you sure you want to delete this submission?
            </p>
            <p className="text-xs text-slate-600">
              This will permanently remove <strong>{deleteSubTarget.studentName}</strong>&apos;s uploaded file ({deleteSubTarget.fileName}). The assignment and other students&apos; submissions will not be affected.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleteSubBusy}
                onClick={() => setDeleteSubTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteSubBusy}
                onClick={() => void handleConfirmDeleteSubmission()}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60"
              >
                {deleteSubBusy ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Full-Size Student Picture Modal */}
      <Modal
        open={Boolean(fullPhotoStudent)}
        onClose={() => setFullPhotoStudent(null)}
        title="Student Picture"
        subtitle={fullPhotoStudent ? `${fullPhotoStudent.fullName} · ${fullPhotoStudent.studentId}` : undefined}
        size="md"
      >
        {fullPhotoStudent && isValidStudentPhotoUrl(fullPhotoStudent.photoUrl) && (
          <div className="space-y-4">
            <SubmissionFileViewer
              fileUrl={fullPhotoStudent.photoUrl}
              fileName={`${fullPhotoStudent.fullName}.jpg`}
              isImage={true}
              isPdf={false}
              alt={fullPhotoStudent.fullName}
              imageClassName="max-h-[70vh] w-auto rounded-lg object-contain mx-auto"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <SubmissionFileActionLink
                fileUrl={fullPhotoStudent.photoUrl}
                fileName={`${fullPhotoStudent.fullName.replace(/[^a-zA-Z0-9_\-]/g, '_')}.jpg`}
                mode="view"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 rounded-lg"
              />
              <button
                type="button"
                onClick={() => setFullPhotoStudent(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
