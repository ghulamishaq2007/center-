import {
  Bell,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  CreditCard,
  FileBarChart2,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  UserCog,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createUserWithEmailAndPassword, signOut as secondarySignOut } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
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
  AdminNotificationsSection,
  FeesManagementSection,
  InstituteSettingsSection,
  PaymentVerificationSection,
  ReportsSection,
} from '../components/admin/AdminPaymentsAndReports';
import { StaffManagementSection } from '../components/admin/StaffManagementSection';
import { useAuth } from '../context/AuthContext';
import {
  OperationType,
  db,
  handleFirestoreError,
  secondaryAuth,
  uploadFileSecurely,
} from '../lib/firebase';
import {
  DEFAULT_SETTINGS,
  loadInstituteSettings,
  seedStarterCourses,
} from '../lib/firestoreService';
import { ROLE_META } from '../lib/staffConfig';
import { logStaffActivity } from '../lib/staffService';
import type {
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
  COURSE_IMAGES,
  INSTITUTE_NAME,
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
  isValidHttpOrUploadUrl,
} from '../lib/utils';

type AdminSection =
  | 'dashboard'
  | 'students'
  | 'add-student'
  | 'courses'
  | 'batches'
  | 'attendance'
  | 'assignments'
  | 'fees'
  | 'payments'
  | 'notifications'
  | 'reports'
  | 'settings'
  | 'staff';

const ADMIN_NAV: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'students', label: 'Student Management', icon: Users },
  { id: 'add-student', label: 'Add Student', icon: UserPlus },
  { id: 'courses', label: 'Courses', icon: BookOpen },
  { id: 'batches', label: 'Batches', icon: Layers },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
  { id: 'assignments', label: 'Assignments', icon: BookOpen },
  { id: 'fees', label: 'Fees Management', icon: CreditCard },
  { id: 'payments', label: 'Payment Verification', icon: ShieldCheck },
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

  // Student search & edit
  const [studentSearch, setStudentSearch] = useState('');
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);

  // Add Student form
  const [newSt, setNewSt] = useState({
    fullName: '',
    fatherName: '',
    cnic: '',
    phone: '',
    loginEmail: '',
    courseId: '',
    batchId: '',
    admissionDate: currentDateKey(),
    monthlyFee: '2000',
    discount: '0',
    scholarshipNote: '',
    initialPassword: '',
    issueVoucher: true,
  });
  const [newStPhoto, setNewStPhoto] = useState<File | null>(null);
  const [addStBusy, setAddStBusy] = useState(false);
  const [addStError, setAddStError] = useState('');

  // Courses form
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [courseForm, setCourseForm] = useState({
    title: '',
    code: '',
    category: 'Digital Skills',
    duration: '3 Months',
    schedule: 'Mon – Thu · 8:00 PM PKT',
    description: '',
    defaultFee: '2000',
  });

  // Batches form
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchForm, setBatchForm] = useState({
    name: '',
    courseId: '',
    timing: '8:00 PM – 9:30 PM PKT',
    days: 'Mon, Tue, Wed, Thu',
    instructor: '',
    startDate: currentDateKey(),
  });

  // Attendance marker state
  const [attDate, setAttDate] = useState(currentDateKey());
  const [attBatchFilter, setAttBatchFilter] = useState('ALL');
  const [attDraft, setAttDraft] = useState<Record<string, AttendanceStatus>>({});
  const [attSaving, setAttSaving] = useState(false);

  // Assignments form & grading
  const [asgModalOpen, setAsgModalOpen] = useState(false);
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
  const [gradeTarget, setGradeTarget] = useState<Submission | null>(null);
  const [gradeMarks, setGradeMarks] = useState('');
  const [gradeFeedback, setGradeFeedback] = useState('');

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
        case 'students':
          return canSeeStudents;
        case 'add-student':
          return canAddStudents;
        case 'courses':
          return canManageBatches;
        case 'attendance':
          return canSeeAttendance;
        case 'assignments':
          return canManageAssignments;
        case 'fees':
          return can('viewFees') || canManageFees;
        case 'payments':
          return can('viewFees') || canApprovePayments;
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

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [
        cfg,
        cSnap,
        bSnap,
        asgSnap,
        stSnap,
        aSnap,
        subSnap,
        feeSnap,
        paySnap,
        nSnap,
        rSnap,
        mSnap,
      ] = await Promise.all([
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
        canSendNotifications ? getDocs(query(collection(db, 'passwordResetRequests'), limit(100))) : Promise.resolve(null),
        canSendNotifications ? getDocs(query(collection(db, 'contactMessages'), limit(100))) : Promise.resolve(null),
      ]);

      setSettings(cfg);
      setCourses(cSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Course, 'id'>) })));
      setBatches(bSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Batch, 'id'>) })));
      setAssignments(asgSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Assignment, 'id'>) })));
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
    } catch (err) {
      console.error('Admin load error:', err);
      showToast('Some data could not be loaded. Check database permissions.');
    } finally {
      setLoading(false);
    }
  }, [user, canSeeStudents, canSeeAttendance, canManageAssignments, canSeeFees, canSendNotifications]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
    };
  }, [students, courses, attendance, fees, payments]);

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

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.studentId.toLowerCase().includes(q) ||
        s.cnic.includes(q) ||
        s.courseName.toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  const handleAddStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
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
      let photoUrl = '';
      if (newStPhoto) {
        const uploaded = await uploadFileSecurely(newStPhoto, 'photo');
        photoUrl = uploaded.url;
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

      const batch = writeBatch(db);
      batch.set(doc(db, 'students', newId), {
        studentId: newId,
        authUid,
        fullName: newSt.fullName.trim().slice(0, 120),
        fatherName: newSt.fatherName.trim().slice(0, 120),
        cnic: formatCnic(cnicDigits),
        cnicDigits,
        loginEmail: newSt.loginEmail.trim().toLowerCase().slice(0, 160),
        phone: newSt.phone.trim().slice(0, 24),
        courseId: selectedCourse?.id || 'general',
        courseName: selectedCourse?.title || 'General Program',
        batchId: selectedBatch?.id || 'batch-1',
        batchName: selectedBatch?.name || 'Default Batch',
        classTiming: selectedBatch?.timing || selectedCourse?.schedule || 'Live Online',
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

      await batch.commit();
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
        loginEmail: '',
        courseId: courses[0]?.id || '',
        batchId: '',
        admissionDate: currentDateKey(),
        monthlyFee: String(settings.defaultMonthlyFee || 2000),
        discount: '0',
        scholarshipNote: '',
        initialPassword: '',
        issueVoucher: true,
      });
      setNewStPhoto(null);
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
      await updateDoc(doc(db, 'students', editingStudent.id), {
        fullName: editingStudent.fullName.trim().slice(0, 120),
        fatherName: editingStudent.fatherName.trim().slice(0, 120),
        phone: editingStudent.phone.trim().slice(0, 24),
        loginEmail: (editingStudent.loginEmail || '').trim().toLowerCase().slice(0, 160),
        courseName: editingStudent.courseName.trim().slice(0, 120),
        batchName: editingStudent.batchName.trim().slice(0, 120),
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

  const toggleStudentStatus = async (s: Student) => {
    const nextStatus = s.status === 'active' ? 'inactive' : 'active';
    await updateDoc(doc(db, 'students', s.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await logStaffActivity(auditActor, {
      action: 'student_status_changed',
      targetType: 'students',
      targetId: s.id,
      details: `Marked student ${s.fullName} (${s.studentId}) as ${nextStatus}.`,
    });
    showToast(`${s.fullName} marked as ${nextStatus}.`);
    await loadAll();
  };

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    const id = courseForm.code.trim().toLowerCase().replace(/[^a-z0-9\-]/g, '') || generateDocId('crs');
    await setDoc(doc(db, 'courses', id), {
      title: courseForm.title.trim().slice(0, 120),
      code: courseForm.code.trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '').slice(0, 24) || 'CRS-100',
      category: courseForm.category.trim().slice(0, 60),
      duration: courseForm.duration.trim().slice(0, 60),
      schedule: courseForm.schedule.trim().slice(0, 120),
      description: courseForm.description.trim().slice(0, 800),
      defaultFee: Math.max(0, Math.round(Number(courseForm.defaultFee) || 2000)),
      imageUrl: COURSE_IMAGES.web,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logStaffActivity(auditActor, {
      action: 'course_created',
      targetType: 'courses',
      targetId: id,
      details: `Created course "${courseForm.title.trim()}" (${courseForm.code.trim().toUpperCase()}).`,
    });
    setCourseModalOpen(false);
    setCourseForm({
      title: '',
      code: '',
      category: 'Digital Skills',
      duration: '3 Months',
      schedule: 'Mon – Thu · 8:00 PM PKT',
      description: '',
      defaultFee: String(settings.defaultMonthlyFee || 2000),
    });
    showToast('Course added.');
    await loadAll();
  };

  const handleCreateBatch = async (e: FormEvent) => {
    e.preventDefault();
    const course = courses.find((c) => c.id === batchForm.courseId);
    if (!course) {
      showToast('Please select a course first.');
      return;
    }
    const id = generateDocId('bch');
    await setDoc(doc(db, 'batches', id), {
      name: batchForm.name.trim().slice(0, 120),
      courseId: course.id,
      courseName: course.title,
      timing: batchForm.timing.trim().slice(0, 100),
      days: batchForm.days.trim().slice(0, 80),
      instructor: batchForm.instructor.trim().slice(0, 120),
      startDate: batchForm.startDate,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logStaffActivity(auditActor, {
      action: 'batch_created',
      targetType: 'batches',
      targetId: id,
      details: `Created batch "${batchForm.name.trim()}" for ${course.title}.`,
    });
    setBatchModalOpen(false);
    showToast('Batch created.');
    await loadAll();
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

  const handleCreateAssignment = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setAsgBusy(true);
    try {
      let attachmentUrl = '';
      let attachmentName = '';
      if (asgFile) {
        const up = await uploadFileSecurely(asgFile, 'assignment');
        attachmentUrl = up.url;
        attachmentName = up.name;
      }
      const crs = courses.find((c) => c.id === asgForm.courseId);
      const bch = batches.find((b) => b.id === asgForm.batchId);
      const targetCourseId = crs?.id || 'ALL';
      const targetBatchId = bch?.id || 'ALL';
      const cleanTitle = asgForm.title.trim().slice(0, 160);
      const id = generateDocId('asg');

      const matchingStudents = students.filter(
        (s) =>
          s.status === 'active' &&
          Boolean(s.authUid) &&
          (targetCourseId === 'ALL' || s.courseId === targetCourseId) &&
          (targetBatchId === 'ALL' || s.batchId === targetBatchId)
      );

      const batch = writeBatch(db);
      batch.set(doc(db, 'assignments', id), {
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
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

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
          relatedId: id,
          relatedType: 'assignment',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      });

      await batch.commit();
      await logStaffActivity(auditActor, {
        action: 'assignment_created',
        targetType: 'assignments',
        targetId: id,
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
      showToast(err instanceof Error ? err.message : 'Unable to publish assignment.');
    } finally {
      setAsgBusy(false);
    }
  };

  const handleGradeSubmission = async (e: FormEvent) => {
    e.preventDefault();
    if (!gradeTarget || !user) return;
    const marks = Math.max(0, Math.min(gradeTarget.maxMarks, Number(gradeMarks) || 0));
    await updateDoc(doc(db, 'submissions', gradeTarget.id), {
      marks,
      feedback: gradeFeedback.trim().slice(0, 600),
      status: 'graded',
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'notifications', generateDocId('ntf')), {
      studentId: gradeTarget.studentId,
      authUid: gradeTarget.authUid,
      title: 'Assignment Graded',
      message: `Your submission for "${gradeTarget.assignmentTitle}" scored ${marks}/${gradeTarget.maxMarks}.`,
      type: 'assignment',
      read: false,
      relatedId: gradeTarget.assignmentId,
      relatedType: 'assignment',
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    });
    await logStaffActivity(auditActor, {
      action: 'submission_graded',
      targetType: 'submissions',
      targetId: gradeTarget.id,
      details: `Graded ${gradeTarget.studentName} on "${gradeTarget.assignmentTitle}": ${marks}/${gradeTarget.maxMarks}.`,
    });
    setGradeTarget(null);
    showToast('Submission graded and student notified.');
    await loadAll();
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
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
                    {canAddStudents && (
                      <button
                        type="button"
                        onClick={() => setSection('add-student')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                      >
                        <Plus className="w-4 h-4" />
                        Add Student
                      </button>
                    )}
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
                                    {isValidHttpOrUploadUrl(s.photoUrl) ? (
                                      <img
                                        src={s.photoUrl}
                                        alt={s.fullName}
                                        referrerPolicy="no-referrer"
                                        className="w-8 h-8 rounded-full object-cover border border-slate-200"
                                      />
                                    ) : (
                                      <div className="w-8 h-8 rounded-full bg-[#0B192C] text-white text-xs font-bold flex items-center justify-center">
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
                                  <p className="text-xs text-slate-500">{s.batchName} · {s.classTiming}</p>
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
                                <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                                  {canEditStudents ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => setEditingStudent({ ...s })}
                                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => toggleStudentStatus(s)}
                                        className="text-xs font-medium text-slate-600 hover:text-red-700"
                                      >
                                        {s.status === 'active' ? 'Deactivate' : 'Activate'}
                                      </button>
                                    </>
                                  ) : (
                                    <span className="text-xs text-slate-400">View only</span>
                                  )}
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

              {/* 3. ADD STUDENT */}
              {section === 'add-student' && canAddStudents && (
                <form
                  onSubmit={handleAddStudent}
                  className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-4xl space-y-5 animate-fade-up"
                >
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
                        placeholder="0300-0000000"
                        className="w-full px-3.5 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Course</label>
                      <select
                        required
                        value={newSt.courseId}
                        onChange={(e) => setNewSt({ ...newSt, courseId: e.target.value })}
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
                        onChange={(e) => setNewSt({ ...newSt, batchId: e.target.value })}
                        className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Default batch</option>
                        {batches.map((b) => (
                          <option key={b.id} value={b.id}>{b.name} ({b.timing})</option>
                        ))}
                      </select>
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
                    <div className="sm:col-span-2">
                      <label className="block text-sm font-medium text-[#0B192C] mb-1">Student Photo (JPG/PNG, optional)</label>
                      <input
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
                  <div className="flex justify-between items-center">
                    <p className="text-sm text-slate-600">Courses automatically appear on the public homepage.</p>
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
                        onClick={() => setCourseModalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                      >
                        <Plus className="w-4 h-4" />
                        Add Course
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {courses.map((c) => (
                      <div key={c.id} className="bg-white border border-slate-200 rounded-xl p-5">
                        <p className="text-xs font-mono text-[#1D4ED8]">{c.code} · {c.duration}</p>
                        <h3 className="mt-1 font-display text-base font-bold text-[#0B192C]">{c.title}</h3>
                        <p className="mt-2 text-sm text-slate-600">{c.description}</p>
                        <p className="mt-4 pt-3 border-t border-slate-100 font-mono text-sm font-semibold text-[#0B192C]">
                          Default Fee: {formatPKR(c.defaultFee)}/mo
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 5. BATCHES */}
              {section === 'batches' && (
                <div className="space-y-4 animate-fade-up">
                  {canManageBatches && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setBatchModalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                      >
                        <Plus className="w-4 h-4" />
                        Add Batch
                      </button>
                    </div>
                  )}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    {batches.length === 0 ? (
                      <p className="p-8 text-sm text-slate-500 text-center">No batches created yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-3 font-medium">Batch Name</th>
                              <th className="px-4 py-3 font-medium">Course</th>
                              <th className="px-4 py-3 font-medium">Timing &amp; Days</th>
                              <th className="px-4 py-3 font-medium">Instructor</th>
                              <th className="px-4 py-3 font-medium">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {batches.map((b) => (
                              <tr key={b.id}>
                                <td className="px-4 py-3 font-semibold text-[#0B192C]">{b.name}</td>
                                <td className="px-4 py-3 text-slate-700">{b.courseName}</td>
                                <td className="px-4 py-3 text-xs text-slate-600">{b.timing} · {b.days || '—'}</td>
                                <td className="px-4 py-3 text-slate-700">{b.instructor || '—'}</td>
                                <td className="px-4 py-3 capitalize text-xs font-medium text-emerald-700">{b.status}</td>
                              </tr>
                            ))}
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
                  <div className="flex justify-between items-center">
                    <p className="text-sm text-slate-600">Create assignments and review student submissions.</p>
                    <button
                      type="button"
                      onClick={() => setAsgModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                    >
                      <Plus className="w-4 h-4" />
                      Create Assignment
                    </button>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {assignments.map((a) => (
                      <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-5">
                        <p className="text-xs text-slate-500">{a.courseName} · {a.batchName} · Due {a.dueDate}</p>
                        <h3 className="mt-1 font-display text-base font-bold text-[#0B192C]">{a.title}</h3>
                        <p className="mt-2 text-sm text-slate-600 line-clamp-2">{a.description}</p>
                        <p className="mt-3 text-xs font-mono text-slate-500">
                          Max Marks: {a.maxMarks} · Submissions: {submissions.filter((s) => s.assignmentId === a.id).length}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200">
                      <h3 className="font-display text-base font-bold text-[#0B192C]">Student Submissions</h3>
                    </div>
                    {submissions.length === 0 ? (
                      <p className="p-6 text-sm text-slate-500">No submissions received yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="px-4 py-3 font-medium">Student</th>
                              <th className="px-4 py-3 font-medium">Assignment</th>
                              <th className="px-4 py-3 font-medium">File</th>
                              <th className="px-4 py-3 font-medium">Marks</th>
                              <th className="px-4 py-3 font-medium text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {submissions.map((sub) => (
                              <tr key={sub.id}>
                                <td className="px-4 py-3">
                                  <p className="font-semibold text-[#0B192C]">{sub.studentName}</p>
                                  <p className="text-xs font-mono text-slate-500">{sub.studentId}</p>
                                </td>
                                <td className="px-4 py-3 text-slate-800">{sub.assignmentTitle}</td>
                                <td className="px-4 py-3">
                                  <a
                                    href={sub.fileUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-xs font-medium text-[#1D4ED8] hover:underline"
                                  >
                                    {sub.fileName}
                                  </a>
                                </td>
                                <td className="px-4 py-3 font-mono">
                                  {sub.status === 'graded' ? `${sub.marks}/${sub.maxMarks}` : 'Pending'}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setGradeTarget(sub);
                                      setGradeMarks(sub.marks !== undefined ? String(sub.marks) : '');
                                      setGradeFeedback(sub.feedback || '');
                                    }}
                                    className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                                  >
                                    {sub.status === 'graded' ? 'Update Grade' : 'Grade'}
                                  </button>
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
                <label className="block text-xs font-medium text-slate-600 mb-1">Phone</label>
                <input
                  type="text"
                  required
                  value={editingStudent.phone}
                  onChange={(e) => setEditingStudent({ ...editingStudent, phone: e.target.value })}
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

      {/* Add Course Modal */}
      <Modal open={courseModalOpen} onClose={() => setCourseModalOpen(false)} title="Add New Course" size="md">
        <form onSubmit={handleCreateCourse} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Course Title</label>
              <input type="text" required value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Course Code</label>
              <input type="text" required value={courseForm.code} onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value.toUpperCase() })} placeholder="WEB-101" className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Duration</label>
              <input type="text" required value={courseForm.duration} onChange={(e) => setCourseForm({ ...courseForm, duration: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Default Fee (PKR)</label>
              <input type="number" min={0} required value={courseForm.defaultFee} onChange={(e) => setCourseForm({ ...courseForm, defaultFee: e.target.value })} className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Schedule</label>
            <input type="text" value={courseForm.schedule} onChange={(e) => setCourseForm({ ...courseForm, schedule: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
            <textarea rows={3} required value={courseForm.description} onChange={(e) => setCourseForm({ ...courseForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCourseModalOpen(false)} className="px-4 py-2 text-sm border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg">Save Course</button>
          </div>
        </form>
      </Modal>

      {/* Add Batch Modal */}
      <Modal open={batchModalOpen} onClose={() => setBatchModalOpen(false)} title="Create Batch" size="md">
        <form onSubmit={handleCreateBatch} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Batch Name</label>
            <input type="text" required value={batchForm.name} onChange={(e) => setBatchForm({ ...batchForm, name: e.target.value })} placeholder="Batch 01 - Evening" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Course</label>
            <select required value={batchForm.courseId} onChange={(e) => setBatchForm({ ...batchForm, courseId: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option value="">Select course...</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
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
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBatchModalOpen(false)} className="px-4 py-2 text-sm border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg">Create Batch</button>
          </div>
        </form>
      </Modal>

      {/* Create Assignment Modal */}
      <Modal open={asgModalOpen} onClose={() => setAsgModalOpen(false)} title="Create Assignment" size="md">
        <form onSubmit={handleCreateAssignment} className="space-y-4">
          <input type="text" required placeholder="Assignment title" value={asgForm.title} onChange={(e) => setAsgForm({ ...asgForm, title: e.target.value })} className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg" />
          <textarea rows={3} required placeholder="Instructions & requirements..." value={asgForm.description} onChange={(e) => setAsgForm({ ...asgForm, description: e.target.value })} className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg" />
          <div className="grid grid-cols-2 gap-4">
            <select value={asgForm.courseId} onChange={(e) => setAsgForm({ ...asgForm, courseId: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option value="ALL">All Courses</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
            <select value={asgForm.batchId} onChange={(e) => setAsgForm({ ...asgForm, batchId: e.target.value })} className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
              <option value="ALL">All Batches</option>
              {batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <input type="date" required value={asgForm.dueDate} onChange={(e) => setAsgForm({ ...asgForm, dueDate: e.target.value })} className="px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
            <input type="number" min={1} required value={asgForm.maxMarks} onChange={(e) => setAsgForm({ ...asgForm, maxMarks: e.target.value })} placeholder="Max Marks" className="px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Attach File (PDF, image, DOC/DOCX, optional)</label>
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onChange={(e) => setAsgFile(e.target.files?.[0] || null)} className="w-full text-sm text-slate-600" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAsgModalOpen(false)} className="px-4 py-2 text-sm border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" disabled={asgBusy} className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg">
              {asgBusy ? 'Publishing...' : 'Publish Assignment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Grade Submission Modal */}
      <Modal open={Boolean(gradeTarget)} onClose={() => setGradeTarget(null)} title="Grade Submission" subtitle={gradeTarget ? `${gradeTarget.studentName} · ${gradeTarget.assignmentTitle}` : ''} size="sm">
        <form onSubmit={handleGradeSubmission} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Marks (out of {gradeTarget?.maxMarks})</label>
            <input type="number" min={0} max={gradeTarget?.maxMarks || 100} required value={gradeMarks} onChange={(e) => setGradeMarks(e.target.value)} className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Feedback</label>
            <textarea rows={3} value={gradeFeedback} onChange={(e) => setGradeFeedback(e.target.value)} placeholder="Instructor remarks..." className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setGradeTarget(null)} className="px-4 py-2 text-sm border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg">Save Grade</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
