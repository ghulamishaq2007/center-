export interface AdminUser {
  uid: string;
  email: string;
  name: string;
  role: 'super_admin' | 'admin';
  createdAt?: unknown;
}

export interface InstituteSettings {
  instituteName: string;
  motto: string;
  defaultMonthlyFee: number;
  dueDayOfMonth: number;
  jazzCashTitle: string;
  jazzCashNumber: string;
  easyPaisaTitle: string;
  easyPaisaNumber: string;
  paymentInstructions?: string;
  contactPhone: string;
  contactEmail: string;
  address?: string;
  studentIdPrefix?: string;
  minAge?: number;
  maxAge?: number;
  updatedAt?: unknown;
}

export interface PublicInfo {
  instituteName: string;
  motto: string;
  contactPhone: string;
  contactEmail: string;
  address?: string;
  supportHours?: string;
  minAge?: number;
  maxAge?: number;
  updatedAt?: unknown;
}

export interface Course {
  id: string;
  title: string;
  code: string;
  category?: string;
  duration: string;
  schedule?: string;
  description: string;
  defaultFee: number;
  imageUrl?: string;
  status: 'active' | 'archived';
  admissionsOpen?: boolean;
  allowCourseChange?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Batch {
  id: string;
  name: string;
  courseId: string;
  courseName: string;
  timing: string;
  days?: string;
  instructor?: string;
  startDate?: string;
  status: 'active' | 'completed' | 'archived';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Student {
  id: string;
  studentId: string;
  authUid: string;
  fullName: string;
  fatherName: string;
  cnic: string;
  cnicDigits: string;
  loginEmail?: string;
  phone: string;
  courseId: string;
  courseName: string;
  batchId: string;
  batchName: string;
  classDays?: string;
  classTiming: string;
  admissionDate: string;
  monthlyFee: number;
  discount: number;
  scholarshipNote?: string;
  netMonthlyFee: number;
  photoUrl?: string;
  dateOfBirth?: string;
  age?: number;
  whatsappNumber?: string;
  registrationType?: RegistrationType;
  status: 'active' | 'inactive';
  deactivatedReason?: string;
  deactivatedAt?: unknown;
  mustChangePassword?: boolean;
  passwordResetAt?: unknown;
  passwordResetBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AttendanceStatus = 'present' | 'absent' | 'leave' | 'late';

export interface AttendanceRecord {
  id: string;
  studentId: string;
  authUid: string;
  studentName: string;
  courseId?: string;
  batchId?: string;
  date: string;
  month: string;
  status: AttendanceStatus;
  note?: string;
  markedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Assignment {
  id: string;
  title: string;
  description: string;
  courseId: string;
  courseName: string;
  batchId: string;
  batchName: string;
  dueDate: string;
  maxMarks: number;
  attachmentUrl?: string;
  attachmentName?: string;
  status?: 'active' | 'archived';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SubmissionStatus = 'submitted' | 'under_review' | 'graded' | 'resubmit' | 'needs_correction';

export interface Submission {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  studentId: string;
  authUid: string;
  studentName: string;
  courseId?: string;
  batchId?: string;
  fileUrl: string;
  fileName: string;
  fileType?: string;
  submissionDate?: string;
  submissionTime?: string;
  notes?: string;
  status: SubmissionStatus;
  marks?: number;
  maxMarks: number;
  feedback?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FeeStatus = 'unpaid' | 'partially_paid' | 'under_review' | 'paid';

export interface FeeRecord {
  id: string;
  studentId: string;
  authUid: string;
  studentName: string;
  courseName?: string;
  batchName?: string;
  month: string;
  year: number;
  monthLabel: string;
  baseFee: number;
  discount: number;
  scholarshipNote?: string;
  totalFee: number;
  approvedPaid: number;
  remainingFee: number;
  dueDate: string;
  status: FeeStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type PaymentMethod = 'jazzcash' | 'easypaisa';
export type PaymentStatus = 'under_review' | 'approved' | 'rejected';

export interface Payment {
  id: string;
  feeId: string;
  studentId: string;
  authUid: string;
  studentName: string;
  courseName: string;
  month: string;
  monthLabel: string;
  method: PaymentMethod;
  amount: number;
  transactionId: string;
  transactionIdKey: string;
  paymentDate: string;
  screenshotUrl: string;
  screenshotName: string;
  screenshotMimeType?: string;
  screenshotSize?: number;
  screenshotStoragePath?: string;
  status: PaymentStatus;
  rejectionReason: string;
  reviewedBy: string;
  reviewedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationItem {
  id: string;
  studentId: string;
  authUid: string;
  title: string;
  message: string;
  type: 'payment' | 'assignment' | 'fee' | 'attendance' | 'general';
  read: boolean;
  archived?: boolean;
  relatedId?: string;
  relatedType?: 'assignment' | 'fee' | 'payment' | 'general';
  createdBy: string;
  createdAt?: unknown;
}

export interface PasswordResetRequest {
  id: string;
  cnic: string;
  phone?: string;
  note?: string;
  status: 'pending' | 'resolved';
  studentId?: string;
  studentName?: string;
  adminNote?: string;
  resolvedAt?: unknown;
  resolvedBy?: string;
  resolvedByName?: string;
  resetActionAt?: unknown;
  resetActionBy?: string;
  resetActionByName?: string;
  createdAt?: unknown;
}

export interface ContactMessage {
  id: string;
  name: string;
  phone: string;
  email?: string;
  message: string;
  status: 'new' | 'replied';
  createdAt?: unknown;
}

export type StaffRole = 'owner' | 'manager' | 'receptionist' | 'accountant';
export type AssignableStaffRole = Exclude<StaffRole, 'owner'>;

export interface StaffPermissions {
  viewStudents: boolean;
  addStudents: boolean;
  editStudents: boolean;
  manageBatches: boolean;
  viewAttendance: boolean;
  markAttendance: boolean;
  manageAssignments: boolean;
  viewFees: boolean;
  manageFees: boolean;
  approvePayments: boolean;
  sendNotifications: boolean;
  accessReports: boolean;
  accessSettings: boolean;
}

export type StaffPermissionKey = keyof StaffPermissions;

export interface StaffMember {
  id: string;
  email: string;
  authUid: string;
  fullName: string;
  role: AssignableStaffRole;
  status: 'active' | 'inactive';
  permissions: StaffPermissions;
  createdBy: string;
  lastLoginAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorName: string;
  actorRole: StaffRole;
  action: string;
  targetType: string;
  targetId?: string;
  details: string;
  createdAt?: unknown;
}

export type AdmissionStatus = 'pending' | 'contacted' | 'approved' | 'rejected' | 'archived';
export type RegistrationType = 'course' | 'demo';
export type PhotoVerificationStatus =
  | 'pending_review'
  | 'flagged'
  | 'approved'
  | 'rejected'
  | 'reupload_requested';

export interface AdmissionApplication {
  id: string;
  registrationType?: RegistrationType;
  fullName: string;
  fatherName: string;
  cnic: string;
  cnicDigits: string;
  whatsappNumber: string;
  dateOfBirth?: string;
  age?: number;
  courseId: string;
  courseName: string;
  courseFee: number;
  batchId?: string;
  batchName?: string;
  classDays?: string;
  classTiming?: string;
  education: string;
  address?: string;
  emergencyContact?: string;
  photoUrl?: string;
  photoStatus?: PhotoVerificationStatus;
  photoFlags?: string;
  photoQualitySummary?: string;
  photoVerificationNote?: string;
  photoReuploadRequested?: boolean;
  photoReviewedBy?: string;
  photoReviewedAt?: unknown;
  status: AdmissionStatus;
  adminNote?: string;
  convertedStudentId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DemoClassStatus = 'published' | 'unpublished';

export interface DemoClass {
  id: string;
  courseName: string;
  description: string;
  imageUrl?: string;
  demoDate: string;
  startTime: string;
  endTime: string;
  status: DemoClassStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DemoRegistration {
  id: string;
  registrationType?: 'demo';
  demoClassId: string;
  courseName: string;
  demoDate?: string;
  startTime?: string;
  endTime?: string;
  studentName: string;
  fullName?: string;
  fatherName?: string;
  cnic?: string;
  cnicDigits?: string;
  whatsappNumber: string;
  whatsappDigits: string;
  dateOfBirth?: string;
  age?: number;
  education?: string;
  address?: string;
  emergencyContact?: string;
  photoUrl?: string;
  photoStatus?: PhotoVerificationStatus;
  photoFlags?: string;
  photoQualitySummary?: string;
  photoVerificationNote?: string;
  photoReuploadRequested?: boolean;
  photoReviewedBy?: string;
  photoReviewedAt?: unknown;
  status?: AdmissionStatus;
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AppRoute = 'home' | 'demo-classes' | 'student-login' | 'admin-login' | 'student-dashboard' | 'admin-dashboard';
