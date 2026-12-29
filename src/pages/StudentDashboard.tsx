import {
  Bell,
  BookOpen,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Printer,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BrandMark } from '../components/BrandMark';
import { FeeReceiptModal } from '../components/FeeReceiptModal';
import { Modal } from '../components/Modal';
import {
  SubmissionFileActionLink,
  SubmissionFileThumb,
  SubmissionFileViewer,
} from '../components/SubmissionFileLink';
import { useAuth } from '../context/AuthContext';
import {
  OperationType,
  db,
  handleFirestoreError,
  isFirebaseStorageAvailable,
  uploadToFirebaseStorage,
} from '../lib/firebase';
import { loadInstituteSettings, submitManualPaymentProof } from '../lib/firestoreService';
import { clearStudentPasswordVaultEntry } from '../lib/passwordVault';
import {
  uploadPaymentProofToFirestore,
  uploadSubmissionFileToFirestore,
} from '../lib/submissionFiles';
import type {
  AppRoute,
  Assignment,
  AttendanceRecord,
  FeeRecord,
  InstituteSettings,
  NotificationItem,
  Payment,
  PaymentMethod,
  Submission,
} from '../lib/types';
import {
  INSTITUTE_NAME,
  currentDateKey,
  currentMonthKey,
  formatFileSize,
  formatMonthLabel,
  formatPKR,
  formatTimestampDateTime,
  generateDocId,
  getSubmissionStatusMeta,
  isImageFile,
  isPdfFile,
  getAttendanceStatusMeta,
  getFeeStatusMeta,
  getPaymentStatusMeta,
  isSubmissionFileRef,
  isValidHttpOrUploadUrl,
  isValidStudentPhotoUrl,
  isValidSubmissionFileUrl,
  maskCnic,
} from '../lib/utils';
import { formatDobDisplay, resolveDisplayAge } from '../lib/validation';

function getNotificationTypeLabel(type: NotificationItem['type']): string {
  switch (type) {
    case 'assignment':
      return 'Assignment';
    case 'fee':
      return 'Fee Reminder';
    case 'payment':
      return 'Payment Update';
    case 'attendance':
      return 'Attendance Alert';
    default:
      return 'Announcement';
  }
}

type StudentSection =
  | 'dashboard'
  | 'profile'
  | 'attendance'
  | 'assignments'
  | 'fees'
  | 'payments'
  | 'notifications';

const NAV_ITEMS: Array<{ id: StudentSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'profile', label: 'My Profile', icon: User },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
  { id: 'assignments', label: 'Assignments', icon: BookOpen },
  { id: 'fees', label: 'Monthly Fees', icon: CreditCard },
  { id: 'payments', label: 'Payment History', icon: History },
  { id: 'notifications', label: 'Notifications', icon: Bell },
];

export function StudentDashboard({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  const { user, student, refreshStudentProfile, signOutUser } = useAuth();
  const [section, setSection] = useState<StudentSection>('dashboard');
  const [currentTempPwd, setCurrentTempPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmNewPwd, setConfirmNewPwd] = useState('');
  const [pwdChangeBusy, setPwdChangeBusy] = useState(false);
  const [pwdChangeError, setPwdChangeError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState('');

  // Data state
  const [settings, setSettings] = useState<InstituteSettings | null>(null);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [personalNotifs, setPersonalNotifs] = useState<NotificationItem[]>([]);
  const [broadcastNotifs, setBroadcastNotifs] = useState<NotificationItem[]>([]);
  const [readBroadcastIds, setReadBroadcastIds] = useState<Set<string>>(() => new Set());
  const [bellOpen, setBellOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [highlightedAssignmentId, setHighlightedAssignmentId] = useState<string | null>(null);
  const [highlightedFeeId, setHighlightedFeeId] = useState<string | null>(null);
  const bellRef = useRef<HTMLDivElement | null>(null);

  // UI state
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey());
  const [showFullCnic, setShowFullCnic] = useState(false);
  const [receiptFee, setReceiptFee] = useState<FeeRecord | null>(null);
  const [viewScreenshot, setViewScreenshot] = useState<Payment | null>(null);

  // Manual Payment Modal state
  const [payFee, setPayFee] = useState<FeeRecord | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('jazzcash');
  const [payAmount, setPayAmount] = useState('');
  const [payTxId, setPayTxId] = useState('');
  const [payDate, setPayDate] = useState(currentDateKey());
  const [payFile, setPayFile] = useState<File | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const payInFlightRef = useRef(false);
  const [payProgress, setPayProgress] = useState<number | null>(null);
  const [payError, setPayError] = useState('');
  const [paySuccess, setPaySuccess] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Assignment Submission Modal state
  const [submitAssignment, setSubmitAssignment] = useState<Assignment | null>(null);
  const [submitNotes, setSubmitNotes] = useState('');
  const [submitFile, setSubmitFile] = useState<File | null>(null);
  const [submitPreviewUrl, setSubmitPreviewUrl] = useState<string | null>(null);
  const [submitBusy, setSubmitBusy] = useState(false);
  const submitInFlightRef = useRef(false);
  const [submitProgress, setSubmitProgress] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState<{
    assignmentTitle: string;
    submissionDate: string;
    submissionTime: string;
    fileName: string;
    fileUrl: string;
    statusLabel: string;
  } | null>(null);

  useEffect(() => {
    if (!submitFile || !submitFile.type.startsWith('image/')) {
      setSubmitPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(submitFile);
    setSubmitPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [submitFile]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 4000);
  };

  const loadAll = useCallback(async () => {
    if (!user || !student) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const uid = user.uid;
      const [
        cfg,
        attSnap,
        asgSnap,
        subSnap,
        feeSnap,
        paySnap,
      ] = await Promise.all([
        loadInstituteSettings(),
        getDocs(query(collection(db, 'attendance'), where('authUid', '==', uid), limit(200))),
        getDocs(query(collection(db, 'assignments'), limit(100))),
        getDocs(query(collection(db, 'submissions'), where('authUid', '==', uid), limit(100))),
        getDocs(query(collection(db, 'feeRecords'), where('authUid', '==', uid), limit(60))),
        getDocs(query(collection(db, 'payments'), where('authUid', '==', uid), limit(100))),
      ]);

      setSettings(cfg);
      const attList = attSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
        .sort((a, b) => b.date.localeCompare(a.date));
      setAttendance(attList);

      const submittedIds = new Set(
        subSnap.docs.map((d) => (d.data() as Omit<Submission, 'id'>).assignmentId)
      );
      const allAsg = asgSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Assignment, 'id'>) }))
        .filter(
          (a) =>
            (a.status !== 'archived' || submittedIds.has(a.id)) &&
            (a.courseId === 'ALL' || a.courseId === student.courseId) &&
            (a.batchId === 'ALL' || a.batchId === student.batchId)
        )
        .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
      setAssignments(allAsg);

      setSubmissions(
        subSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
      );

      setFees(
        feeSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<FeeRecord, 'id'>) }))
          .sort((a, b) => b.month.localeCompare(a.month))
      );

      setPayments(
        paySnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Payment, 'id'>) }))
          .sort((a, b) => (b.paymentDate || '').localeCompare(a.paymentDate || ''))
      );
    } catch (err) {
      setErrorMsg('Unable to load your student records right now. Please refresh.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [user, student]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Real-time Firestore listeners for personal notifications, broadcasts, and read receipts
  const uid = user?.uid;
  const studentCode = student?.studentId;
  useEffect(() => {
    if (!uid || !studentCode) return;

    const personalQ = query(
      collection(db, 'notifications'),
      where('authUid', '==', uid),
      limit(80)
    );
    const broadcastQ = query(
      collection(db, 'notifications'),
      where('authUid', '==', 'ALL'),
      limit(40)
    );
    const readsQ = query(
      collection(db, 'notificationReads'),
      where('authUid', '==', uid),
      limit(120)
    );

    const unsubPersonal = onSnapshot(
      personalQ,
      (snapshot) => {
        setPersonalNotifs(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<NotificationItem, 'id'>),
          }))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'notifications');
      }
    );

    const unsubBroadcast = onSnapshot(
      broadcastQ,
      (snapshot) => {
        setBroadcastNotifs(
          snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<NotificationItem, 'id'>),
          }))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'notifications');
      }
    );

    const unsubReads = onSnapshot(
      readsQ,
      (snapshot) => {
        const nextSet = new Set<string>();
        snapshot.docs.forEach((d) => {
          const data = d.data() as { notificationId?: string };
          if (data.notificationId) nextSet.add(data.notificationId);
        });
        setReadBroadcastIds(nextSet);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'notificationReads');
      }
    );

    return () => {
      unsubPersonal();
      unsubBroadcast();
      unsubReads();
    };
  }, [uid, studentCode]);

  // Merge and sort notifications whenever personal or broadcast streams update
  useEffect(() => {
    const map = new Map<string, NotificationItem>();
    [...personalNotifs, ...broadcastNotifs].forEach((n) => map.set(n.id, n));
    const merged = Array.from(map.values())
      .filter((n) => !n.archived)
      .sort((a, b) => {
        const at = (a.createdAt as { seconds?: number })?.seconds || Date.now() / 1000;
        const bt = (b.createdAt as { seconds?: number })?.seconds || Date.now() / 1000;
        return bt - at;
      });
    setNotifications(merged);
  }, [personalNotifs, broadcastNotifs]);

  // Close header notification dropdown on outside click or Escape key
  useEffect(() => {
    if (!bellOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBellOpen(false);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [bellOpen]);

  // Derived KPI metrics
  const attendanceStats = useMemo(() => {
    const monthRecords = attendance.filter((r) => r.month === selectedMonth);
    const total = monthRecords.length;
    const present = monthRecords.filter((r) => r.status === 'present').length;
    const late = monthRecords.filter((r) => r.status === 'late').length;
    const leave = monthRecords.filter((r) => r.status === 'leave').length;
    const absent = monthRecords.filter((r) => r.status === 'absent').length;
    const pct = total > 0 ? Math.round(((present + late) / total) * 100) : 0;

    const allTotal = attendance.length;
    const allPresent = attendance.filter((r) => r.status === 'present' || r.status === 'late').length;
    const overallPct = allTotal > 0 ? Math.round((allPresent / allTotal) * 100) : 0;

    return { monthRecords, total, present, late, leave, absent, pct, overallPct };
  }, [attendance, selectedMonth]);

  const submissionByAsg = useMemo(() => {
    const m = new Map<string, Submission>();
    submissions.forEach((s) => m.set(s.assignmentId, s));
    return m;
  }, [submissions]);

  const pendingAssignmentsCount = useMemo(
    () => assignments.filter((a) => !submissionByAsg.has(a.id)).length,
    [assignments, submissionByAsg]
  );

  const currentFee = useMemo(() => {
    const thisMonth = fees.find((f) => f.month === currentMonthKey());
    return thisMonth || fees[0] || null;
  }, [fees]);

  const isNotificationRead = useCallback(
    (item: NotificationItem) =>
      item.authUid === 'ALL' ? readBroadcastIds.has(item.id) : Boolean(item.read),
    [readBroadcastIds]
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !isNotificationRead(n)).length,
    [notifications, isNotificationRead]
  );

  const unreadAssignmentCount = useMemo(
    () => notifications.filter((n) => !isNotificationRead(n) && n.type === 'assignment').length,
    [notifications, isNotificationRead]
  );

  const unreadFeeCount = useMemo(
    () =>
      notifications.filter(
        (n) => !isNotificationRead(n) && (n.type === 'fee' || n.type === 'payment')
      ).length,
    [notifications, isNotificationRead]
  );

  // Calendar builder for selectedMonth
  const calendarDays = useMemo(() => {
    const [yStr, mStr] = selectedMonth.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const firstDay = new Date(year, monthIdx, 1).getDay();
    const totalDays = new Date(year, monthIdx + 1, 0).getDate();
    const recordMap = new Map<string, AttendanceRecord>();
    attendanceStats.monthRecords.forEach((r) => recordMap.set(r.date, r));
    const cells: Array<{ day: number | null; date: string; record?: AttendanceRecord }> = [];
    for (let i = 0; i < firstDay; i += 1) {
      cells.push({ day: null, date: `pad-${i}` });
    }
    for (let d = 1; d <= totalDays; d += 1) {
      const dateStr = `${selectedMonth}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, date: dateStr, record: recordMap.get(dateStr) });
    }
    return cells;
  }, [selectedMonth, attendanceStats.monthRecords]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      showToast('Copy unavailable on this browser. Please select and copy manually.');
    }
  };

  const openPayModal = (fee: FeeRecord) => {
    setPayFee(fee);
    setPayMethod('jazzcash');
    setPayAmount(String(fee.remainingFee > 0 ? fee.remainingFee : fee.totalFee));
    setPayTxId('');
    setPayDate(currentDateKey());
    setPayFile(null);
    setPayError('');
    setPaySuccess('');
  };

  const handlePaymentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (payInFlightRef.current || payBusy || !payFee || !student || !user) return;
    setPayError('');
    setPaySuccess('');
    setPayProgress(null);

    if (student.status !== 'active') {
      setPayError('Your student account is inactive. Payment submissions are disabled.');
      return;
    }

    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setPayError('Please enter a valid payment amount greater than 0.');
      return;
    }
    if (amt > payFee.remainingFee && payFee.remainingFee > 0) {
      setPayError(`Amount cannot exceed the remaining balance of ${formatPKR(payFee.remainingFee)}.`);
      return;
    }
    if (payTxId.trim().length < 4) {
      setPayError('Please enter the JazzCash or EasyPaisa Transaction ID.');
      return;
    }
    if (!payFile) {
      setPayError('Please upload your payment confirmation screenshot (JPG, JPEG, PNG, or PDF).');
      return;
    }
    if (payFile.size === 0) {
      setPayError('The selected file is empty. Please choose another file.');
      return;
    }
    if (payFile.size > 5 * 1024 * 1024) {
      setPayError('Payment screenshot must be 5 MB or smaller.');
      return;
    }
    const payExt = payFile.name.toLowerCase().split('.').pop() || '';
    const payMime = (payFile.type || '').toLowerCase();
    if (
      !['jpg', 'jpeg', 'png', 'pdf'].includes(payExt) &&
      !['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'].includes(payMime)
    ) {
      setPayError('Only JPG, JPEG, PNG, and PDF files are allowed for payment proof.');
      return;
    }

    payInFlightRef.current = true;
    setPayBusy(true);
    setPayProgress(10);
    try {
      const paymentId = generateDocId('pay');
      const storageReady = await isFirebaseStorageAvailable();
      let uploaded: {
        url: string;
        name: string;
        mimeType?: string;
        size?: number;
        storagePath?: string;
      };
      if (storageReady) {
        uploaded = await uploadToFirebaseStorage({
          file: payFile,
          folder: 'payment-proofs',
          studentId: student.studentId,
          recordId: paymentId,
          maxBytes: 5 * 1024 * 1024,
          onProgress: setPayProgress,
        });
      } else {
        setPayProgress(35);
        uploaded = await uploadPaymentProofToFirestore({
          paymentId,
          studentId: student.studentId,
          authUid: user.uid,
          file: payFile,
        });
        setPayProgress(85);
      }
      await submitManualPaymentProof({
        paymentId,
        fee: payFee,
        student,
        authUid: user.uid,
        method: payMethod,
        amount: amt,
        transactionId: payTxId,
        paymentDate: payDate,
        screenshotUrl: uploaded.url,
        screenshotName: uploaded.name,
        screenshotMimeType: uploaded.mimeType,
        screenshotSize: uploaded.size,
        screenshotStoragePath: uploaded.storagePath,
      });
      setPayProgress(100);
      setPaySuccess(
        'Payment proof submitted successfully. Your payment will remain Pending Review until the admin approves it.'
      );
      setPayFile(null);
      await loadAll();
    } catch (err) {
      setPayError(
        err instanceof Error
          ? err.message
          : 'Could not submit payment proof. Please try again.'
      );
    } finally {
      payInFlightRef.current = false;
      setPayBusy(false);
      setPayProgress(null);
    }
  };

  const validateSubmissionFile = (file: File): string | null => {
    const ext = file.name.toLowerCase().split('.').pop() || '';
    const allowedExt = ['jpg', 'jpeg', 'png', 'pdf'];
    const allowedMime = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
    if (!allowedExt.includes(ext) && !allowedMime.includes((file.type || '').toLowerCase())) {
      return 'Only JPG, JPEG, PNG, and PDF files are allowed.';
    }
    if (file.size === 0) {
      return 'The selected file is empty. Please choose another file.';
    }
    if (file.size > 8 * 1024 * 1024) {
      return 'File size must be 8 MB or smaller.';
    }
    return null;
  };

  const handleSelectSubmissionFile = (file: File | null) => {
    setSubmitError('');
    if (!file) {
      setSubmitFile(null);
      return;
    }
    const validationErr = validateSubmissionFile(file);
    if (validationErr) {
      setSubmitFile(null);
      setSubmitError(validationErr);
      return;
    }
    setSubmitFile(file);
  };

  const handleAssignmentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitInFlightRef.current || submitBusy || !submitAssignment || !student || !user) return;
    setSubmitError('');
    setSubmitSuccess(null);

    if (student.status !== 'active') {
      setSubmitError('Your student account is inactive. Assignment submissions are disabled.');
      return;
    }
    if (!submitFile) {
      setSubmitError('Please attach your completed assignment screenshot or PDF file.');
      return;
    }
    const validationErr = validateSubmissionFile(submitFile);
    if (validationErr) {
      setSubmitError(validationErr);
      return;
    }

    const existingSub = submissionByAsg.get(submitAssignment.id);
    if (existingSub?.status === 'graded') {
      setSubmitError('This assignment has already been graded and locked.');
      return;
    }
    if (submitAssignment.status === 'archived' && !existingSub) {
      setSubmitError('This assignment has been archived and is no longer accepting submissions.');
      return;
    }
    const batchMatches =
      submitAssignment.batchId === 'ALL' || submitAssignment.batchId === student.batchId;
    const courseMatches =
      submitAssignment.courseId === 'ALL' || submitAssignment.courseId === student.courseId;
    if (!batchMatches || !courseMatches) {
      setSubmitError(
        `This assignment is not assigned to your active batch (${student.batchName}). Please contact the institute admin.`
      );
      return;
    }

    submitInFlightRef.current = true;
    setSubmitBusy(true);
    setSubmitProgress(10);
    let stage: 'upload' | 'save' = 'upload';
    try {
      const subId = existingSub?.id || `${submitAssignment.id}_${student.studentId}`;
      const storageReady = await isFirebaseStorageAvailable();
      let uploaded: {
        url: string;
        name: string;
        mimeType: string;
        fileType: 'image' | 'pdf' | 'document';
        size: number;
      };
      if (storageReady) {
        uploaded = await uploadToFirebaseStorage({
          file: submitFile,
          folder: 'assignment-submissions',
          studentId: student.studentId,
          recordId: submitAssignment.id,
          maxBytes: 8 * 1024 * 1024,
          onProgress: setSubmitProgress,
        });
      } else {
        setSubmitProgress(35);
        uploaded = await uploadSubmissionFileToFirestore({
          submissionId: `${submitAssignment.id}_${student.studentId}`,
          assignmentId: submitAssignment.id,
          studentId: student.studentId,
          authUid: user.uid,
          courseId: student.courseId,
          batchId: student.batchId,
          file: submitFile,
          existingFileExists: Boolean(existingSub && isSubmissionFileRef(existingSub.fileUrl)),
        });
        setSubmitProgress(85);
      }
      stage = 'save';
      const now = new Date();
      const submissionDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const submissionTime = now.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
      const nextStatus = 'under_review' as const;

      if (existingSub) {
        await updateDoc(doc(db, 'submissions', subId), {
          fileUrl: uploaded.url,
          fileName: uploaded.name,
          fileType: uploaded.mimeType,
          submissionDate,
          submissionTime,
          notes: submitNotes.trim().slice(0, 600),
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'submissions', subId), {
          assignmentId: submitAssignment.id,
          assignmentTitle: submitAssignment.title,
          studentId: student.studentId,
          authUid: user.uid,
          studentName: student.fullName,
          courseId: student.courseId,
          batchId: student.batchId,
          fileUrl: uploaded.url,
          fileName: uploaded.name,
          fileType: uploaded.mimeType,
          submissionDate,
          submissionTime,
          notes: submitNotes.trim().slice(0, 600),
          status: nextStatus,
          maxMarks: submitAssignment.maxMarks,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      setSubmitSuccess({
        assignmentTitle: submitAssignment.title,
        submissionDate,
        submissionTime,
        fileName: uploaded.name,
        fileUrl: uploaded.url,
        statusLabel: 'Under Review',
      });
      setSubmitFile(null);
      setSubmitNotes('');
      showToast('Your assignment has been submitted successfully!');
      await loadAll();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'Unable to submit assignment. Please try again.';
      console.error('Assignment submission failed:', {
        stage,
        code,
        assignmentId: submitAssignment.id,
        assignmentBatchId: submitAssignment.batchId,
        assignmentCourseId: submitAssignment.courseId,
        studentDocId: student.id,
        studentId: student.studentId,
        studentBatchId: student.batchId,
        studentCourseId: student.courseId,
        studentStatus: student.status,
        error: msg,
      });

      if (code === 'permission-denied' || msg.toLowerCase().includes('permission') || msg.trim().startsWith('{')) {
        if (stage === 'upload') {
          setSubmitError(
            'Permission denied while uploading your assignment file. Please ensure your account is active, the file is a valid JPG/PNG/PDF, and this assignment belongs to your enrolled batch.'
          );
        } else {
          setSubmitError(
            'Permission denied while saving your submission record. Please ensure your student account is active and this assignment belongs to your active batch.'
          );
        }
      } else {
        setSubmitError(msg);
      }
    } finally {
      submitInFlightRef.current = false;
      setSubmitBusy(false);
      setSubmitProgress(null);
    }
  };

  const markNotificationRead = useCallback(
    async (item: NotificationItem) => {
      if (!user || !student || isNotificationRead(item)) return;
      if (item.authUid === 'ALL') {
        const readId = `${user.uid}_${item.id}`.slice(0, 128);
        setReadBroadcastIds((prev) => {
          const next = new Set(prev);
          next.add(item.id);
          return next;
        });
        try {
          await setDoc(doc(db, 'notificationReads', readId), {
            authUid: user.uid,
            studentId: student.studentId,
            notificationId: item.id,
            readAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `notificationReads/${readId}`);
        }
        return;
      }

      setPersonalNotifs((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, read: true } : n))
      );
      try {
        await updateDoc(doc(db, 'notifications', item.id), { read: true });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `notifications/${item.id}`);
      }
    },
    [user, student, isNotificationRead]
  );

  const markAllNotificationsRead = useCallback(async () => {
    if (!user || !student || unreadCount === 0) return;
    setMarkingAll(true);
    const unreadItems = notifications.filter((n) => !isNotificationRead(n));
    try {
      const chunkSize = 400;
      for (let i = 0; i < unreadItems.length; i += chunkSize) {
        const batch = writeBatch(db);
        unreadItems.slice(i, i + chunkSize).forEach((item) => {
          if (item.authUid === 'ALL') {
            const readId = `${user.uid}_${item.id}`.slice(0, 128);
            batch.set(doc(db, 'notificationReads', readId), {
              authUid: user.uid,
              studentId: student.studentId,
              notificationId: item.id,
              readAt: serverTimestamp(),
            });
          } else {
            batch.update(doc(db, 'notifications', item.id), { read: true });
          }
        });
        await batch.commit();
      }
      setPersonalNotifs((prev) => prev.map((n) => ({ ...n, read: true })));
      setReadBroadcastIds((prev) => {
        const next = new Set(prev);
        unreadItems
          .filter((n) => n.authUid === 'ALL')
          .forEach((n) => next.add(n.id));
        return next;
      });
      showToast('All notifications marked as read.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'notifications');
    } finally {
      setMarkingAll(false);
    }
  }, [user, student, notifications, unreadCount, isNotificationRead]);

  const openNotificationItem = useCallback(
    async (item: NotificationItem) => {
      setBellOpen(false);
      await markNotificationRead(item);
      if (item.type === 'assignment' || item.relatedType === 'assignment') {
        setSection('assignments');
        if (item.relatedId) {
          setHighlightedAssignmentId(item.relatedId);
          window.setTimeout(() => setHighlightedAssignmentId(null), 5000);
        }
      } else if (
        item.type === 'fee' ||
        item.type === 'payment' ||
        item.relatedType === 'fee' ||
        item.relatedType === 'payment'
      ) {
        setSection('fees');
        if (item.relatedId) {
          setHighlightedFeeId(item.relatedId);
          window.setTimeout(() => setHighlightedFeeId(null), 5000);
        }
      } else if (item.type === 'attendance') {
        setSection('attendance');
      } else {
        setSection('notifications');
      }
    },
    [markNotificationRead]
  );

  const handleLogout = async () => {
    await signOutUser();
    onNavigate('home');
  };

  if (!student) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-6">
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full text-center">
          <h2 className="font-display text-xl font-bold text-[#0B192C]">
            Student Profile Not Found
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            No student record is linked to this login. Please contact the institute administration.
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-5 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] rounded-lg"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  const initials = student.fullName
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#06101F]/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#0B192C] text-white flex flex-col transition-transform duration-200 lg:translate-x-0 lg:static lg:z-auto ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark className="w-8 h-8 shrink-0" inverted />
            <span className="font-display text-sm font-extrabold tracking-tight truncate">
              {INSTITUTE_NAME}
            </span>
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

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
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
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-slate-300 hover:bg-[#102A43] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>
                    {item.label}
                    {item.id === 'notifications' && unreadCount > 0 ? ` (${unreadCount})` : ''}
                  </span>
                </span>
                {item.id === 'notifications' && unreadCount > 0 && (
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span className="w-2 h-2 rounded-full bg-[#DC2626]" aria-hidden="true" />
                    <span className="text-[11px] font-mono font-semibold bg-[#DC2626] text-white px-1.5 py-0.5 rounded-full min-w-[20px] text-center">
                      {unreadCount}
                    </span>
                  </span>
                )}
                {item.id === 'assignments' && unreadAssignmentCount > 0 && (
                  <span className="flex items-center gap-1 shrink-0">
                    <span className="w-2 h-2 rounded-full bg-[#DC2626]" aria-hidden="true" />
                    <span className="text-[11px] font-mono font-semibold bg-[#DC2626] text-white px-1.5 py-0.5 rounded-full min-w-[20px] text-center">
                      {unreadAssignmentCount}
                    </span>
                  </span>
                )}
                {item.id === 'fees' && unreadFeeCount > 0 && (
                  <span className="flex items-center gap-1 shrink-0">
                    <span className="w-2 h-2 rounded-full bg-[#DC2626]" aria-hidden="true" />
                    <span className="text-[11px] font-mono font-semibold bg-[#DC2626] text-white px-1.5 py-0.5 rounded-full min-w-[20px] text-center">
                      {unreadFeeCount}
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-300 hover:bg-[#102A43] hover:text-white transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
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
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold text-[#0B192C] truncate">
                {NAV_ITEMS.find((n) => n.id === section)?.label}
              </h1>
              <p className="text-xs text-slate-500 font-mono truncate">
                {student.studentId} · {student.courseName}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="relative" ref={bellRef}>
              <button
                type="button"
                onClick={() => setBellOpen((v) => !v)}
                className="relative p-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                aria-label="Open notifications dropdown"
                aria-expanded={bellOpen}
              >
                <Bell className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 text-[10px] font-mono font-semibold text-white bg-[#DC2626] rounded-full flex items-center justify-center">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden z-50 animate-fade-up">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-[#0B192C]">
                      Notifications{unreadCount > 0 ? ` (${unreadCount})` : ''}
                    </h3>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        disabled={markingAll}
                        onClick={() => void markAllNotificationsRead()}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline disabled:opacity-50"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-6 text-sm text-slate-500 text-center">
                        No notifications yet.
                      </p>
                    ) : (
                      notifications.slice(0, 6).map((n) => {
                        const isUnread = !isNotificationRead(n);
                        return (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => void openNotificationItem(n)}
                            className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                              isUnread ? 'bg-blue-50/70' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#1D4ED8]">
                                  {getNotificationTypeLabel(n.type)}
                                </p>
                                <p className={`text-sm mt-0.5 truncate ${isUnread ? 'font-bold text-[#0B192C]' : 'font-medium text-slate-800'}`}>
                                  {n.title}
                                </p>
                              </div>
                              {isUnread && (
                                <span className="w-2 h-2 rounded-full bg-[#DC2626] mt-1.5 shrink-0" aria-label="Unread" />
                              )}
                            </div>
                            <p className="text-xs text-slate-600 mt-1 line-clamp-2">{n.message}</p>
                            <p className="text-[11px] text-slate-400 mt-1 font-mono">
                              {formatTimestampDateTime(n.createdAt)}
                            </p>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setBellOpen(false);
                        setSection('notifications');
                      }}
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                    >
                      View all notifications
                    </button>
                    <button
                      type="button"
                      onClick={() => setBellOpen(false)}
                      className="text-xs text-slate-500 hover:text-slate-800"
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSection('profile')}
              className="flex items-center gap-2.5 pl-1 pr-2 py-1 rounded-lg hover:bg-slate-100 transition-colors"
            >
              {isValidHttpOrUploadUrl(student.photoUrl) ? (
                <img
                  src={student.photoUrl}
                  alt={student.fullName}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover border border-slate-200"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#0B192C] text-white text-xs font-bold flex items-center justify-center">
                  {initials}
                </div>
              )}
              <span className="hidden sm:block text-sm font-medium text-[#0B192C] max-w-[140px] truncate">
                {student.fullName}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {toast && (
            <div className="mb-5 flex items-center gap-2.5 px-4 py-3 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{toast}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-5 p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((k) => (
                <div key={k} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {/* 1. DASHBOARD OVERVIEW */}
              {section === 'dashboard' && (
                <div className="space-y-6 animate-fade-up">
                  {/* Welcome banner */}
                  <div className="bg-[#0B192C] text-white rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                    <div className="flex items-center gap-4">
                      {isValidStudentPhotoUrl(student.photoUrl) ? (
                        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden border-2 border-blue-400/50 bg-slate-800 shrink-0">
                          <SubmissionFileThumb
                            fileUrl={student.photoUrl}
                            alt={student.fullName}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#1D4ED8] text-white font-display text-xl font-bold flex items-center justify-center shrink-0">
                          {initials}
                        </div>
                      )}
                      <div>
                        <p className="text-xs font-medium text-blue-300">Welcome back</p>
                        <h2 className="font-display text-xl sm:text-2xl font-bold">
                          {student.fullName}
                        </h2>
                        <p className="mt-1 text-xs sm:text-sm text-slate-300">
                          <span className="font-mono">{student.studentId}</span> · {student.courseName} · {student.batchName}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-400 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{student.classTiming}</span>
                        </p>
                      </div>
                    </div>

                    {currentFee && currentFee.status !== 'paid' && currentFee.status !== 'under_review' && (
                      <button
                        type="button"
                        onClick={() => openPayModal(currentFee)}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#2563EB] rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <CreditCard className="w-4 h-4" />
                        Pay Monthly Fee
                      </button>
                    )}
                  </div>

                  {/* KPI cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs font-medium text-slate-500">Attendance Rate</p>
                      <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0B192C]">
                        {attendanceStats.overallPct}%
                      </p>
                      <div className="mt-3 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#1D4ED8] rounded-full"
                          style={{ width: `${attendanceStats.overallPct}%` }}
                        />
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        {attendance.length} recorded sessions
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs font-medium text-slate-500">Total Assignments</p>
                      <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0B192C]">
                        {assignments.length}
                      </p>
                      <p className="mt-2 text-xs text-slate-500">
                        {submissions.length} submitted so far
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs font-medium text-slate-500">Pending Assignments</p>
                      <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0B192C]">
                        {pendingAssignmentsCount}
                      </p>
                      <button
                        type="button"
                        onClick={() => setSection('assignments')}
                        className="mt-2 text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        View assignments
                      </button>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs font-medium text-slate-500">Monthly Fee Status</p>
                      {currentFee ? (
                        <>
                          <p className={`mt-2 text-base font-bold ${getFeeStatusMeta(currentFee.status).text}`}>
                            {getFeeStatusMeta(currentFee.status).label}
                          </p>
                          <p className="mt-1 font-mono tabular-nums text-xs text-slate-600">
                            {currentFee.monthLabel} · Bal: {formatPKR(currentFee.remainingFee)}
                          </p>
                          <button
                            type="button"
                            onClick={() => setSection('fees')}
                            className="mt-2 text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            Manage fees
                          </button>
                        </>
                      ) : (
                        <p className="mt-2 text-sm text-slate-600">No voucher issued yet</p>
                      )}
                    </div>
                  </div>

                  {/* Two-column summary */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Recent Notifications */}
                    <section className="bg-white border border-slate-200 rounded-xl p-5">
                      <div className="flex items-center justify-between gap-2 mb-4">
                        <h3 className="font-display text-base font-bold text-[#0B192C]">
                          Recent Notifications
                          {unreadCount > 0 ? ` (${unreadCount} unread)` : ''}
                        </h3>
                        <div className="flex items-center gap-3 shrink-0">
                          {unreadCount > 0 && (
                            <button
                              type="button"
                              disabled={markingAll}
                              onClick={() => void markAllNotificationsRead()}
                              className="text-xs font-medium text-slate-600 hover:text-[#1D4ED8] disabled:opacity-50"
                            >
                              Mark all read
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSection('notifications')}
                            className="text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            See all
                          </button>
                        </div>
                      </div>
                      {notifications.length === 0 ? (
                        <p className="text-sm text-slate-500 py-4">No notifications yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {notifications.slice(0, 5).map((n) => {
                            const isUnread = !isNotificationRead(n);
                            return (
                              <button
                                key={n.id}
                                type="button"
                                onClick={() => void openNotificationItem(n)}
                                className={`w-full text-left p-3 rounded-lg border transition-colors ${
                                  isUnread
                                    ? 'bg-blue-50/80 border-blue-200 hover:bg-blue-50'
                                    : 'bg-white border-slate-100 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-semibold text-[#1D4ED8]">
                                      {getNotificationTypeLabel(n.type)}
                                    </p>
                                    <p className={`text-sm mt-0.5 ${isUnread ? 'font-bold text-[#0B192C]' : 'font-semibold text-slate-800'}`}>
                                      {n.title}
                                    </p>
                                  </div>
                                  {isUnread && (
                                    <span className="w-2 h-2 rounded-full bg-[#DC2626] mt-1.5 shrink-0" aria-label="Unread" />
                                  )}
                                </div>
                                <p className="text-xs text-slate-600 mt-1 line-clamp-2">{n.message}</p>
                                <p className="text-[11px] text-slate-400 mt-1 font-mono">
                                  {formatTimestampDateTime(n.createdAt)}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </section>

                    {/* Upcoming Assignments */}
                    <section className="bg-white border border-slate-200 rounded-xl p-5">
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="font-display text-base font-bold text-[#0B192C]">
                          Active Assignments
                        </h3>
                        <button
                          type="button"
                          onClick={() => setSection('assignments')}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline"
                        >
                          See all
                        </button>
                      </div>
                      {assignments.length === 0 ? (
                        <p className="text-sm text-slate-500 py-4">No assignments posted yet.</p>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {assignments.slice(0, 4).map((a) => {
                            const sub = submissionByAsg.get(a.id);
                            return (
                              <div key={a.id} className="py-3 flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#0B192C] truncate">{a.title}</p>
                                  <p className="text-xs text-slate-500">
                                    Due: {a.dueDate} · {a.maxMarks} marks
                                  </p>
                                </div>
                                <span
                                  className={`text-xs font-medium px-2 py-1 rounded shrink-0 ${
                                    sub?.status === 'graded'
                                      ? 'bg-emerald-50 text-emerald-800'
                                      : sub
                                      ? 'bg-blue-50 text-blue-800'
                                      : 'bg-orange-50 text-orange-800'
                                  }`}
                                >
                                  {sub?.status === 'graded'
                                    ? `${sub.marks}/${a.maxMarks}`
                                    : sub
                                    ? 'Submitted'
                                    : 'Pending'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}

              {/* 2. MY PROFILE */}
              {section === 'profile' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 animate-fade-up">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-5 pb-6 border-b border-slate-200">
                    {isValidStudentPhotoUrl(student.photoUrl) ? (
                      <div className="w-20 h-20 rounded-full overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                        <SubmissionFileThumb
                          fileUrl={student.photoUrl}
                          alt={student.fullName}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ) : (
                      <div className="w-20 h-20 rounded-full bg-[#0B192C] text-white font-display text-2xl font-bold flex items-center justify-center shrink-0">
                        {initials}
                      </div>
                    )}
                    <div>
                      <h2 className="font-display text-2xl font-bold text-[#0B192C]">
                        {student.fullName}
                      </h2>
                      <p className="text-sm text-slate-600 font-mono mt-0.5">{student.studentId}</p>
                      <p className="mt-1 text-xs font-medium text-emerald-800">
                        Account Status: {student.status === 'active' ? 'Active' : 'Inactive'}
                      </p>
                    </div>
                  </div>

                  <dl className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-5 text-sm">
                    {[
                      { label: 'Full Name', value: student.fullName },
                      { label: 'Father Name', value: student.fatherName },
                      { label: 'Student ID', value: student.studentId, mono: true },
                      { label: 'WhatsApp / Phone Number', value: student.whatsappNumber || student.phone, mono: true },
                      ...(student.dateOfBirth
                        ? [{ label: 'Date of Birth', value: formatDobDisplay(student.dateOfBirth), mono: true }]
                        : []),
                      ...(() => {
                        const age = resolveDisplayAge(student.dateOfBirth, student.age);
                        return age !== null
                          ? [{ label: 'Age', value: `${age} years`, mono: true }]
                          : [];
                      })(),
                      ...(student.registrationType
                        ? [{
                            label: 'Registration Type',
                            value: student.registrationType === 'demo' ? 'Demo Class' : 'Course Admission',
                          }]
                        : []),
                      { label: 'Course Name', value: student.courseName },
                      { label: 'Batch', value: student.batchName },
                      { label: 'Admission Date', value: student.admissionDate, mono: true },
                      { label: 'Class Timing', value: student.classTiming },
                      { label: 'Monthly Fee (after discount)', value: formatPKR(student.netMonthlyFee), mono: true },
                    ].map((f) => (
                      <div key={f.label}>
                        <dt className="text-xs font-medium text-slate-500">{f.label}</dt>
                        <dd className={`mt-1 font-medium text-[#0B192C] ${f.mono ? 'font-mono tabular-nums' : ''}`}>
                          {f.value}
                        </dd>
                      </div>
                    ))}
                    <div>
                      <dt className="text-xs font-medium text-slate-500">CNIC / B-Form</dt>
                      <dd className="mt-1 flex items-center gap-2 font-mono font-medium text-[#0B192C]">
                        <span>{showFullCnic ? student.cnic : maskCnic(student.cnic)}</span>
                        <button
                          type="button"
                          onClick={() => setShowFullCnic((v) => !v)}
                          className="p-1 text-slate-500 hover:text-[#1D4ED8]"
                          aria-label={showFullCnic ? 'Mask CNIC' : 'Show CNIC'}
                        >
                          {showFullCnic ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </dd>
                    </div>
                  </dl>

                  <p className="mt-8 pt-5 border-t border-slate-100 text-xs text-slate-500">
                    Official student information can only be edited by the {INSTITUTE_NAME} administrator. Contact admissions if any detail requires correction.
                  </p>
                </div>
              )}

              {/* 3. ATTENDANCE */}
              {section === 'attendance' && (
                <div className="space-y-6 animate-fade-up">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h2 className="font-display text-xl font-bold text-[#0B192C]">
                        Attendance Record
                      </h2>
                      <p className="text-sm text-slate-600">
                        Daily and monthly summary for {formatMonthLabel(selectedMonth)}.
                      </p>
                    </div>
                    <input
                      type="month"
                      value={selectedMonth}
                      onChange={(e) => setSelectedMonth(e.target.value)}
                      className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono"
                    />
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                    {[
                      { label: 'Monthly %', value: `${attendanceStats.pct}%`, cls: 'text-[#1D4ED8]' },
                      { label: 'Present', value: attendanceStats.present, cls: 'text-emerald-700' },
                      { label: 'Absent', value: attendanceStats.absent, cls: 'text-red-700' },
                      { label: 'Leave', value: attendanceStats.leave, cls: 'text-blue-700' },
                      { label: 'Late', value: attendanceStats.late, cls: 'text-amber-700' },
                    ].map((s) => (
                      <div key={s.label} className="bg-white border border-slate-200 rounded-xl p-4">
                        <p className="text-xs text-slate-500">{s.label}</p>
                        <p className={`mt-1 font-mono tabular-nums text-2xl font-semibold ${s.cls}`}>
                          {s.value}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Monthly Calendar */}
                  <div className="bg-white border border-slate-200 rounded-xl p-5">
                    <h3 className="font-display text-base font-bold text-[#0B192C] mb-4">
                      {formatMonthLabel(selectedMonth)} Calendar
                    </h3>
                    <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-medium text-slate-500 mb-2">
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                        <div key={d} className="py-1">{d}</div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {calendarDays.map((cell) => {
                        if (cell.day === null) {
                          return <div key={cell.date} className="aspect-square" />;
                        }
                        const meta = cell.record ? getAttendanceStatusMeta(cell.record.status) : null;
                        return (
                          <div
                            key={cell.date}
                            title={cell.record ? `${cell.date}: ${meta?.label}${cell.record.note ? ` — ${cell.record.note}` : ''}` : cell.date}
                            className={`aspect-square rounded-lg border flex flex-col items-center justify-center text-xs ${
                              meta
                                ? `${meta.bg} ${meta.text} border-slate-200`
                                : 'bg-slate-50 text-slate-500 border-slate-100'
                            }`}
                          >
                            <span className="font-mono font-semibold">{cell.day}</span>
                            {meta && <span className="text-[10px] font-semibold mt-0.5">{meta.short}</span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Daily Log */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200">
                      <h3 className="font-display text-base font-bold text-[#0B192C]">Daily Log</h3>
                    </div>
                    {attendanceStats.monthRecords.length === 0 ? (
                      <p className="p-6 text-sm text-slate-500">No attendance marked for this month.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                            <tr>
                              <th className="px-5 py-3 font-medium">Date</th>
                              <th className="px-5 py-3 font-medium">Status</th>
                              <th className="px-5 py-3 font-medium">Note</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {attendanceStats.monthRecords.map((r) => {
                              const meta = getAttendanceStatusMeta(r.status);
                              return (
                                <tr key={r.id}>
                                  <td className="px-5 py-3 font-mono text-[#0B192C]">{r.date}</td>
                                  <td className="px-5 py-3">
                                    <span className={`text-xs font-semibold px-2 py-0.5 rounded ${meta.bg} ${meta.text}`}>
                                      {meta.label}
                                    </span>
                                  </td>
                                  <td className="px-5 py-3 text-slate-600">{r.note || '—'}</td>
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

              {/* 4. ASSIGNMENTS */}
              {section === 'assignments' && (
                <div className="space-y-4 animate-fade-up">
                  {assignments.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                      <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
                      <h3 className="mt-3 font-display text-base font-bold text-[#0B192C]">
                        No Assignments Yet
                      </h3>
                      <p className="mt-1 text-sm text-slate-500">
                        Assignments published for {student.courseName} will appear here.
                      </p>
                    </div>
                  ) : (
                    assignments.map((a) => {
                      const sub = submissionByAsg.get(a.id);
                      const statusMeta = sub ? getSubmissionStatusMeta(sub.status) : null;
                      const needsFix = sub?.status === 'needs_correction' || sub?.status === 'resubmit';
                      return (
                        <article
                          key={a.id}
                          className={`bg-white border rounded-xl p-5 sm:p-6 transition-colors ${
                            highlightedAssignmentId === a.id
                              ? 'border-[#1D4ED8] ring-2 ring-blue-200 bg-blue-50/30'
                              : needsFix
                              ? 'border-amber-300'
                              : 'border-slate-200'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                            <div>
                              <p className="text-xs text-slate-500 font-medium">
                                {a.courseName} · {a.batchName} · Due {a.dueDate}
                              </p>
                              <h3 className="mt-1 font-display text-lg font-bold text-[#0B192C]">
                                {a.title}
                              </h3>
                            </div>
                            <span
                              className={`text-xs font-semibold px-2.5 py-1 rounded-md self-start whitespace-nowrap shrink-0 border ${
                                statusMeta
                                  ? `${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`
                                  : 'bg-orange-50 text-orange-800 border-orange-200'
                              }`}
                            >
                              {sub?.status === 'graded'
                                ? `Graded: ${sub.marks}/${a.maxMarks}`
                                : statusMeta
                                ? statusMeta.label
                                : 'Pending Submission'}
                            </span>
                          </div>

                          <p className="mt-3 text-sm text-slate-600 whitespace-pre-line">
                            {a.description}
                          </p>

                          {sub && (
                            <div className="mt-4 p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
                              <div className="space-y-0.5">
                                <p className="font-semibold text-[#0B192C]">
                                  Submitted File: <span className="font-mono font-normal">{sub.fileName}</span>
                                </p>
                                <p className="text-slate-500">
                                  {sub.submissionDate
                                    ? `Submitted on ${sub.submissionDate}${sub.submissionTime ? ` at ${sub.submissionTime}` : ''}`
                                    : sub.updatedAt
                                    ? `Submitted on ${formatTimestampDateTime(sub.updatedAt)}`
                                    : 'Submission recorded'}
                                </p>
                              </div>
                              {isValidSubmissionFileUrl(sub.fileUrl) && (
                                <div className="flex items-center gap-2">
                                  <SubmissionFileActionLink
                                    fileUrl={sub.fileUrl}
                                    fileName={sub.fileName}
                                    mode="view"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-[#1D4ED8] bg-white border border-blue-200 hover:bg-blue-50 rounded-md"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    View
                                  </SubmissionFileActionLink>
                                  <SubmissionFileActionLink
                                    fileUrl={sub.fileUrl}
                                    fileName={sub.fileName}
                                    mode="download"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Download
                                  </SubmissionFileActionLink>
                                </div>
                              )}
                            </div>
                          )}

                          {sub?.feedback && (
                            <div className={`mt-3 p-3.5 border rounded-lg text-sm ${needsFix ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}>
                              <p className={`text-xs font-semibold ${needsFix ? 'text-amber-900' : 'text-[#0B192C]'}`}>
                                {needsFix ? 'Instructor Requested Corrections' : 'Instructor Feedback'}
                              </p>
                              <p className={`mt-1 ${needsFix ? 'text-amber-900' : 'text-slate-700'}`}>{sub.feedback}</p>
                            </div>
                          )}

                          <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-3">
                              {isValidHttpOrUploadUrl(a.attachmentUrl) && (
                                <a
                                  href={a.attachmentUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B192C] border border-slate-300 hover:bg-slate-50 rounded-lg"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  Download Task File
                                </a>
                              )}
                            </div>

                            {sub?.status !== 'graded' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSubmitAssignment(a);
                                  setSubmitNotes(sub?.notes || '');
                                  setSubmitFile(null);
                                  setSubmitError('');
                                  setSubmitSuccess(null);
                                }}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                {needsFix ? 'Resubmit Assignment' : sub ? 'Replace Submission' : 'Upload Assignment'}
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              )}

              {/* 5. MONTHLY FEES */}
              {section === 'fees' && (
                <div className="space-y-5 animate-fade-up">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-xl font-bold text-[#0B192C]">
                        Monthly Fees
                      </h2>
                      <p className="text-sm text-slate-600">
                        Partial payments are supported. Remaining Fee = Total Fee - Approved Payments.
                      </p>
                    </div>
                  </div>

                  {/* Status Color Legend */}
                  <div className="flex flex-wrap gap-3 text-xs font-medium">
                    <span className="px-2.5 py-1 rounded bg-red-50 text-red-800 border border-red-200">Unpaid</span>
                    <span className="px-2.5 py-1 rounded bg-orange-50 text-orange-800 border border-orange-200">Partially Paid</span>
                    <span className="px-2.5 py-1 rounded bg-blue-50 text-blue-800 border border-blue-200">Payment Under Review</span>
                    <span className="px-2.5 py-1 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">Fully Paid</span>
                  </div>

                  {fees.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                      <CreditCard className="w-8 h-8 text-slate-400 mx-auto" />
                      <h3 className="mt-3 font-display text-base font-bold text-[#0B192C]">
                        No Fee Vouchers Issued Yet
                      </h3>
                      <p className="mt-1 text-sm text-slate-500">
                        Once the administrator generates monthly fee vouchers, they will appear here.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {fees.map((fee) => {
                        const meta = getFeeStatusMeta(fee.status);
                        return (
                          <div
                            key={fee.id}
                            className={`bg-white border rounded-xl p-5 sm:p-6 transition-colors ${
                              highlightedFeeId === fee.id
                                ? 'border-[#1D4ED8] ring-2 ring-blue-200 bg-blue-50/30'
                                : 'border-slate-200'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                              <div>
                                <h3 className="font-display text-lg font-bold text-[#0B192C]">
                                  {fee.monthLabel}
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  Due Date: <span className="font-mono">{fee.dueDate}</span>
                                  {fee.scholarshipNote ? ` · ${fee.scholarshipNote}` : ''}
                                </p>
                              </div>
                              <span
                                className={`self-start px-3 py-1 rounded-md border text-xs font-semibold ${meta.bg} ${meta.text} ${meta.border}`}
                              >
                                {meta.label}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4">
                              <div>
                                <p className="text-xs text-slate-500">Base Fee</p>
                                <p className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-[#0B192C]">
                                  {formatPKR(fee.baseFee)}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs text-slate-500">Discount</p>
                                <p className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-emerald-700">
                                  -{formatPKR(fee.discount)}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs text-slate-500">Approved Paid</p>
                                <p className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-emerald-800">
                                  {formatPKR(fee.approvedPaid)}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs text-slate-500">Remaining Fee</p>
                                <p className="mt-0.5 font-mono tabular-nums text-base font-bold text-[#0B192C]">
                                  {formatPKR(fee.remainingFee)}
                                </p>
                              </div>
                            </div>

                            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-end gap-3">
                              <button
                                type="button"
                                onClick={() => setReceiptFee(fee)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-[#0B192C] border border-slate-300 hover:bg-slate-50 rounded-lg"
                              >
                                <Printer className="w-4 h-4" />
                                Print Receipt
                              </button>
                              {fee.status !== 'paid' && fee.remainingFee > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openPayModal(fee)}
                                  className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
                                >
                                  <CreditCard className="w-4 h-4" />
                                  Pay Fees
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 6. PAYMENT HISTORY */}
              {section === 'payments' && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden animate-fade-up">
                  <div className="px-5 py-4 border-b border-slate-200">
                    <h2 className="font-display text-lg font-bold text-[#0B192C]">
                      Payment History
                    </h2>
                  </div>
                  {payments.length === 0 ? (
                    <p className="p-8 text-sm text-slate-500 text-center">
                      No payment proofs submitted yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-5 py-3 font-medium">Month</th>
                            <th className="px-5 py-3 font-medium">Method</th>
                            <th className="px-5 py-3 font-medium">Transaction ID</th>
                            <th className="px-5 py-3 font-medium text-right">Amount</th>
                            <th className="px-5 py-3 font-medium">Status</th>
                            <th className="px-5 py-3 font-medium">Proof</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {payments.map((p) => {
                            const meta = getPaymentStatusMeta(p.status);
                            return (
                              <tr key={p.id}>
                                <td className="px-5 py-3.5 text-[#0B192C] font-medium">
                                  {p.monthLabel}
                                  <div className="text-xs text-slate-500 font-mono">{p.paymentDate}</div>
                                </td>
                                <td className="px-5 py-3.5 text-slate-700">
                                  {p.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'}
                                </td>
                                <td className="px-5 py-3.5 font-mono text-xs text-[#0B192C]">
                                  {p.transactionId}
                                </td>
                                <td className="px-5 py-3.5 text-right font-mono tabular-nums font-semibold text-[#0B192C]">
                                  {formatPKR(p.amount)}
                                </td>
                                <td className="px-5 py-3.5">
                                  <span className={`text-xs font-semibold px-2 py-1 rounded ${meta.bg} ${meta.text}`}>
                                    {meta.label}
                                  </span>
                                  {p.rejectionReason && (
                                    <p className="mt-1 text-xs text-red-700 max-w-xs">
                                      {p.rejectionReason}
                                    </p>
                                  )}
                                </td>
                                <td className="px-5 py-3.5">
                                  <button
                                    type="button"
                                    onClick={() => setViewScreenshot(p)}
                                    className="text-xs font-medium text-[#1D4ED8] hover:underline"
                                  >
                                    View
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* 7. NOTIFICATIONS */}
              {section === 'notifications' && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden animate-fade-up">
                  <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-bold text-[#0B192C]">
                        Notifications
                        {unreadCount > 0 ? ` (${unreadCount} unread)` : ''}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Updates appear automatically in real time. Click any notification to mark it read and open the linked item.
                      </p>
                    </div>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        disabled={markingAll}
                        onClick={() => void markAllNotificationsRead()}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors shrink-0"
                      >
                        {markingAll ? 'Updating...' : 'Mark All as Read'}
                      </button>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <p className="p-8 text-sm text-slate-500 text-center">
                      No notifications at this time.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {notifications.map((n) => {
                        const isUnread = !isNotificationRead(n);
                        return (
                          <div
                            key={n.id}
                            className={`p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 transition-colors ${
                              isUnread ? 'bg-blue-50/60' : 'bg-white'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => void openNotificationItem(n)}
                              className="text-left flex-1 min-w-0"
                            >
                              <div className="flex items-center gap-2 text-xs text-slate-500">
                                {isUnread && (
                                  <span className="w-2 h-2 rounded-full bg-[#DC2626] shrink-0" aria-label="Unread" />
                                )}
                                <span className="font-semibold text-[#1D4ED8]">
                                  {getNotificationTypeLabel(n.type)}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">{formatTimestampDateTime(n.createdAt)}</span>
                                <span aria-hidden="true">·</span>
                                <span className={isUnread ? 'font-semibold text-[#DC2626]' : 'text-slate-400'}>
                                  {isUnread ? 'Unread' : 'Read'}
                                </span>
                              </div>
                              <p className={`mt-1 text-sm ${isUnread ? 'font-bold text-[#0B192C]' : 'font-semibold text-slate-800'}`}>
                                {n.title}
                              </p>
                              <p className="mt-1 text-sm text-slate-600">{n.message}</p>
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              {isUnread && (
                                <button
                                  type="button"
                                  onClick={() => void markNotificationRead(n)}
                                  className="px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-white border border-blue-200 hover:bg-blue-50 rounded-lg"
                                >
                                  Mark as Read
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* MANUAL PAYMENT MODAL */}
      <Modal
        open={Boolean(payFee)}
        onClose={() => setPayFee(null)}
        title="Submit Manual Fee Payment"
        subtitle={payFee ? `${payFee.monthLabel} · Remaining Balance: ${formatPKR(payFee.remainingFee)}` : ''}
        size="lg"
      >
        {payFee && (
          paySuccess ? (
            <div className="py-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="font-display text-lg font-bold text-[#0B192C]">
                Proof Submitted
              </h3>
              <p className="text-sm text-slate-700 max-w-md mx-auto leading-relaxed">
                {paySuccess}
              </p>
              <button
                type="button"
                onClick={() => setPayFee(null)}
                className="px-6 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
              >
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={handlePaymentSubmit} className="space-y-5">
              {/* Payment Method Selector */}
              <div className="grid grid-cols-2 gap-3">
                {(['jazzcash', 'easypaisa'] as PaymentMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPayMethod(m)}
                    className={`p-3.5 rounded-xl border text-left transition-colors ${
                      payMethod === m
                        ? 'border-[#1D4ED8] bg-blue-50'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <p className="font-display text-sm font-bold text-[#0B192C]">
                      {m === 'jazzcash' ? 'JazzCash' : 'EasyPaisa'}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">Manual mobile transfer</p>
                  </button>
                ))}
              </div>

              {/* Dynamic Institute Account Info (configurable in Admin Settings) */}
              <div className="p-4 bg-[#0B192C] text-white rounded-xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-blue-300">Account Title</p>
                    <p className="text-sm font-semibold">
                      {payMethod === 'jazzcash'
                        ? settings?.jazzCashTitle || 'Not configured yet'
                        : settings?.easyPaisaTitle || 'Not configured yet'}
                    </p>
                  </div>
                  <div className="sm:text-right">
                    <p className="text-xs text-blue-300">Amount to Pay</p>
                    <p className="font-mono tabular-nums text-base font-bold">
                      {formatPKR(Number(payAmount) || payFee.remainingFee)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-700">
                  <div>
                    <p className="text-xs text-blue-300">
                      {payMethod === 'jazzcash' ? 'JazzCash Account Number' : 'EasyPaisa Account Number'}
                    </p>
                    <p className="font-mono text-lg font-semibold tracking-wide">
                      {payMethod === 'jazzcash'
                        ? settings?.jazzCashNumber || '03702389854'
                        : settings?.easyPaisaNumber || '03702389854'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        payMethod === 'jazzcash'
                          ? settings?.jazzCashNumber || '03702389854'
                          : settings?.easyPaisaNumber || '03702389854',
                        payMethod
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B192C] bg-white hover:bg-slate-100 rounded-lg shrink-0"
                  >
                    {copiedKey === payMethod ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === payMethod ? 'Copied' : 'Copy Number'}
                  </button>
                </div>
              </div>

              {settings?.paymentInstructions && (
                <p className="text-xs text-slate-600 leading-relaxed">
                  {settings.paymentInstructions}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                    Amount Paid (PKR)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={payFee.remainingFee > 0 ? payFee.remainingFee : payFee.totalFee}
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full px-3.5 py-2.5 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                  Transaction ID (TID)
                </label>
                <input
                  type="text"
                  required
                  value={payTxId}
                  onChange={(e) => setPayTxId(e.target.value)}
                  placeholder="Enter exact TID from SMS / receipt"
                  className="w-full px-3.5 py-2.5 font-mono text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                  Upload Payment Screenshot (JPG, PNG, or PDF · max 5 MB)
                </label>
                <label className="flex flex-col items-center justify-center gap-2 px-4 py-5 border-2 border-dashed border-slate-300 rounded-xl hover:border-[#1D4ED8] hover:bg-blue-50/40 cursor-pointer transition-colors">
                  <Upload className="w-5 h-5 text-[#1D4ED8]" />
                  <span className="text-sm font-medium text-[#0B192C]">
                    {payFile ? payFile.name : 'Choose Screenshot File'}
                  </span>
                  <span className="text-xs text-slate-500">
                    JPG, PNG, or PDF receipt image
                  </span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                    disabled={payBusy}
                    className="hidden"
                    onChange={(e) => setPayFile(e.target.files?.[0] || null)}
                  />
                </label>
              </div>

              {payBusy && payProgress !== null && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Uploading payment proof...</span>
                    <span className="font-mono font-semibold text-[#1D4ED8]">{payProgress}%</span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#1D4ED8] transition-all duration-150"
                      style={{ width: `${payProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {payError && (
                <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
                  {payError}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={payBusy}
                  onClick={() => setPayFee(null)}
                  className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={payBusy}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
                >
                  {payBusy ? 'Uploading & Submitting...' : 'Submit Payment Proof'}
                </button>
              </div>
            </form>
          )
        )}
      </Modal>

      {/* ASSIGNMENT SUBMISSION MODAL */}
      <Modal
        open={Boolean(submitAssignment)}
        onClose={() => {
          if (submitBusy) return;
          setSubmitAssignment(null);
          setSubmitSuccess(null);
          setSubmitFile(null);
          setSubmitError('');
        }}
        title={submitSuccess ? 'Submission Confirmed' : 'Upload Completed Assignment'}
        subtitle={submitAssignment?.title}
        size="md"
      >
        {submitSuccess ? (
          <div className="space-y-4">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-3 text-emerald-900">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-sm">Your assignment has been submitted successfully!</p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Your instructor can now view and review your uploaded file in the Admin Panel.
                </p>
              </div>
            </div>
            <dl className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Assignment</dt>
                <dd className="font-semibold text-[#0B192C] text-right">{submitSuccess.assignmentTitle}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Submission Date</dt>
                <dd className="font-mono text-[#0B192C]">
                  {submitSuccess.submissionDate} · {submitSuccess.submissionTime}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Uploaded File</dt>
                <dd className="font-mono text-xs text-[#1D4ED8] truncate max-w-[220px]">
                  <SubmissionFileActionLink
                    fileUrl={submitSuccess.fileUrl}
                    fileName={submitSuccess.fileName}
                    mode="view"
                    className="hover:underline"
                  >
                    {submitSuccess.fileName}
                  </SubmissionFileActionLink>
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                    {submitSuccess.statusLabel}
                  </span>
                </dd>
              </div>
            </dl>
            <div className="flex justify-end gap-2 pt-1">
              <SubmissionFileActionLink
                fileUrl={submitSuccess.fileUrl}
                fileName={submitSuccess.fileName}
                mode="view"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-[#1D4ED8] border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded-lg"
              >
                <ExternalLink className="w-4 h-4" />
                View File
              </SubmissionFileActionLink>
              <button
                type="button"
                onClick={() => {
                  setSubmitAssignment(null);
                  setSubmitSuccess(null);
                }}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleAssignmentSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                Assignment Screenshot or File (JPG, JPEG, PNG, PDF · max 8 MB)
              </label>
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                disabled={submitBusy}
                onChange={(e) => handleSelectSubmissionFile(e.target.files?.[0] || null)}
                className="w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-[#1D4ED8] hover:file:bg-blue-100"
              />
            </div>

            {submitFile && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-3">
                {submitPreviewUrl && isImageFile(undefined, submitFile.type, submitFile.name) ? (
                  <img
                    src={submitPreviewUrl}
                    alt="Selected screenshot preview"
                    className="w-14 h-14 object-cover rounded border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded bg-blue-50 text-[#1D4ED8] flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1 text-xs">
                  <p className="font-semibold text-[#0B192C] truncate">{submitFile.name}</p>
                  <p className="text-slate-500 mt-0.5">
                    {isPdfFile(undefined, submitFile.type, submitFile.name) ? 'PDF Document' : 'Image Screenshot'} · {formatFileSize(submitFile.size)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitBusy}
                  onClick={() => setSubmitFile(null)}
                  className="p-1 text-slate-400 hover:text-red-600"
                  aria-label="Remove selected file"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-[#0B192C] mb-1.5">
                Description / Notes (optional)
              </label>
              <textarea
                rows={3}
                maxLength={600}
                disabled={submitBusy}
                value={submitNotes}
                onChange={(e) => setSubmitNotes(e.target.value)}
                placeholder="Add comments or description of your completed assignment..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
              />
            </div>
            {submitBusy && submitProgress !== null && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-600">
                  <span>Uploading assignment file...</span>
                  <span className="font-mono font-semibold text-[#1D4ED8]">{submitProgress}%</span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1D4ED8] transition-all duration-150"
                    style={{ width: `${submitProgress}%` }}
                  />
                </div>
              </div>
            )}
            {submitError && (
              <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {submitError}
              </div>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={submitBusy}
                onClick={() => setSubmitAssignment(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitBusy || !submitFile}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
              >
                {submitBusy ? 'Uploading & Saving...' : 'Submit Assignment'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* SCREENSHOT PREVIEW */}
      <Modal
        open={Boolean(viewScreenshot)}
        onClose={() => setViewScreenshot(null)}
        title="Payment Proof Screenshot"
        subtitle={viewScreenshot ? `TID: ${viewScreenshot.transactionId} · ${formatPKR(viewScreenshot.amount)}` : ''}
        size="lg"
      >
        {viewScreenshot && (
          <div className="space-y-4">
            <SubmissionFileViewer
              fileUrl={viewScreenshot.screenshotUrl}
              fileName={viewScreenshot.screenshotName}
              isImage={!isPdfFile(viewScreenshot.screenshotUrl, viewScreenshot.screenshotMimeType, viewScreenshot.screenshotName)}
              isPdf={isPdfFile(viewScreenshot.screenshotUrl, viewScreenshot.screenshotMimeType, viewScreenshot.screenshotName)}
              alt="Payment screenshot proof"
              imageClassName="max-h-[520px] mx-auto rounded-lg object-contain"
              iframeClassName="w-full h-[500px] border border-slate-200 rounded-lg bg-white"
            />
            <div className="flex justify-end">
              <SubmissionFileActionLink
                fileUrl={viewScreenshot.screenshotUrl}
                fileName={viewScreenshot.screenshotName}
                mode="view"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-[#1D4ED8] border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                <ExternalLink className="w-4 h-4" />
                Open Full File
              </SubmissionFileActionLink>
            </div>
          </div>
        )}
      </Modal>

      {/* PRINTABLE FEE RECEIPT */}
      <FeeReceiptModal
        open={Boolean(receiptFee)}
        onClose={() => setReceiptFee(null)}
        fee={receiptFee}
        student={student}
        payments={payments}
        contactPhone={settings?.contactPhone}
        contactEmail={settings?.contactEmail}
      />

      {/* MANDATORY PASSWORD CHANGE AFTER ADMIN RESET */}
      <Modal
        open={Boolean(student?.mustChangePassword)}
        onClose={() => {
          // Non-dismissible until temporary password is changed or student signs out
        }}
        title="Change Temporary Password"
        subtitle="Your password was reset by an administrator. Set a new private password to continue."
        size="sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!user || !student || pwdChangeBusy) return;
            setPwdChangeError('');
            if (newPwd.length < 8) {
              setPwdChangeError('New password must be at least 8 characters long.');
              return;
            }
            if (newPwd !== confirmNewPwd) {
              setPwdChangeError('New password and confirmation do not match.');
              return;
            }
            if (newPwd === currentTempPwd) {
              setPwdChangeError('Please choose a new password different from the temporary password.');
              return;
            }
            setPwdChangeBusy(true);
            try {
              if (!user.email) {
                throw new Error('This account does not support email/password updates.');
              }
              const cred = EmailAuthProvider.credential(user.email, currentTempPwd);
              await reauthenticateWithCredential(user, cred);
              await updatePassword(user, newPwd);
              await clearStudentPasswordVaultEntry({ user, studentId: student.studentId });
              await updateDoc(doc(db, 'students', student.id), {
                mustChangePassword: false,
                updatedAt: serverTimestamp(),
              });
              setCurrentTempPwd('');
              setNewPwd('');
              setConfirmNewPwd('');
              await refreshStudentProfile();
              setToast('Your password has been updated securely.');
              window.setTimeout(() => setToast(''), 4000);
            } catch (err) {
              const code = (err as { code?: string })?.code || '';
              if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
                setPwdChangeError('Current temporary password is incorrect.');
              } else if (code === 'auth/weak-password') {
                setPwdChangeError('Please choose a stronger password (at least 8 characters).');
              } else {
                setPwdChangeError(
                  err instanceof Error ? err.message : 'Unable to update password right now.'
                );
              }
            } finally {
              setPwdChangeBusy(false);
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1">
              Temporary Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentTempPwd}
              onChange={(e) => setCurrentTempPwd(e.target.value)}
              placeholder="Enter temporary password"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1">
              New Password (min 8 characters)
            </label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              placeholder="Create a new private password"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#0B192C] mb-1">
              Confirm New Password
            </label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmNewPwd}
              onChange={(e) => setConfirmNewPwd(e.target.value)}
              placeholder="Re-enter your new password"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30 focus:border-[#1D4ED8]"
            />
          </div>
          {pwdChangeError && (
            <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {pwdChangeError}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                void signOutUser().then(() => onNavigate('student-login'));
              }}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-[#0B192C] border border-slate-200 rounded-lg"
            >
              Sign Out
            </button>
            <button
              type="submit"
              disabled={pwdChangeBusy}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
            >
              {pwdChangeBusy ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
