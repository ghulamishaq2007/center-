import type {
  AssignableStaffRole,
  StaffPermissionKey,
  StaffPermissions,
  StaffRole,
} from './types';

export const ADMIN_ACCESS_DENIED_MSG =
  'Access Denied. Your email is not authorized to access the Admin Panel.';

export const STAFF_DEACTIVATED_MSG =
  'Access Denied. Your staff account has been deactivated by the Owner.';

/**
 * Bijective, Firestore-safe document ID encoding for lowercase email addresses.
 * Must stay strictly synchronized with `staffEmailKey()` in firestore.rules.
 */
export function staffEmailKey(rawEmail: string): string {
  return rawEmail
    .trim()
    .toLowerCase()
    .replace(/_/g, '_u_')
    .replace(/-/g, '_d_')
    .replace(/\./g, '_p_')
    .replace(/\+/g, '_k_')
    .replace(/@/g, '_a_');
}

export const ALL_PERMISSION_KEYS: StaffPermissionKey[] = [
  'viewStudents',
  'addStudents',
  'editStudents',
  'manageBatches',
  'viewAttendance',
  'markAttendance',
  'manageAssignments',
  'viewFees',
  'manageFees',
  'approvePayments',
  'sendNotifications',
  'accessReports',
  'accessSettings',
];

export const PERMISSION_CATALOG: Array<{
  key: StaffPermissionKey;
  label: string;
  description: string;
  group: 'Students & Academics' | 'Fees & Payments' | 'Administration';
}> = [
  {
    key: 'viewStudents',
    label: 'View Students',
    description: 'Browse student profiles, IDs, courses, and contact details.',
    group: 'Students & Academics',
  },
  {
    key: 'addStudents',
    label: 'Add Students',
    description: 'Enroll new admissions and issue initial monthly vouchers.',
    group: 'Students & Academics',
  },
  {
    key: 'editStudents',
    label: 'Edit Students',
    description: 'Update student records, discounts, and active/inactive status.',
    group: 'Students & Academics',
  },
  {
    key: 'manageBatches',
    label: 'Manage Batches',
    description: 'Create and manage courses, batches, schedules, and instructors.',
    group: 'Students & Academics',
  },
  {
    key: 'viewAttendance',
    label: 'View Attendance',
    description: 'View daily and monthly student attendance records.',
    group: 'Students & Academics',
  },
  {
    key: 'markAttendance',
    label: 'Mark Attendance',
    description: 'Mark and update Present, Absent, Leave, and Late attendance.',
    group: 'Students & Academics',
  },
  {
    key: 'manageAssignments',
    label: 'Manage Assignments',
    description: 'Publish batch assignments, view progress, and grade submissions.',
    group: 'Students & Academics',
  },
  {
    key: 'viewFees',
    label: 'View Fees',
    description: 'View monthly fee ledgers, balances, and payment history.',
    group: 'Fees & Payments',
  },
  {
    key: 'manageFees',
    label: 'Manage Fees',
    description: 'Generate monthly vouchers, edit fee amounts, and apply discounts.',
    group: 'Fees & Payments',
  },
  {
    key: 'approvePayments',
    label: 'Approve Payments',
    description: 'Review JazzCash / EasyPaisa proofs and approve or reject payments.',
    group: 'Fees & Payments',
  },
  {
    key: 'sendNotifications',
    label: 'Notifications & Inquiries',
    description: 'Send announcements, fee reminders, and handle inquiries/resets.',
    group: 'Administration',
  },
  {
    key: 'accessReports',
    label: 'Access Reports',
    description: 'View and export monthly student, attendance, and fee CSV reports.',
    group: 'Administration',
  },
  {
    key: 'accessSettings',
    label: 'Access Settings',
    description: 'Modify institute details and JazzCash / EasyPaisa account settings.',
    group: 'Administration',
  },
];

export const EMPTY_PERMISSIONS: StaffPermissions = {
  viewStudents: false,
  addStudents: false,
  editStudents: false,
  manageBatches: false,
  viewAttendance: false,
  markAttendance: false,
  manageAssignments: false,
  viewFees: false,
  manageFees: false,
  approvePayments: false,
  sendNotifications: false,
  accessReports: false,
  accessSettings: false,
};

export const FULL_OWNER_PERMISSIONS: StaffPermissions = {
  viewStudents: true,
  addStudents: true,
  editStudents: true,
  manageBatches: true,
  viewAttendance: true,
  markAttendance: true,
  manageAssignments: true,
  viewFees: true,
  manageFees: true,
  approvePayments: true,
  sendNotifications: true,
  accessReports: true,
  accessSettings: true,
};

export const DEFAULT_ROLE_PERMISSIONS: Record<AssignableStaffRole, StaffPermissions> = {
  manager: {
    ...EMPTY_PERMISSIONS,
    viewStudents: true,
    addStudents: true,
    editStudents: true,
    manageBatches: true,
    viewAttendance: true,
    markAttendance: true,
    manageAssignments: true,
    sendNotifications: true,
  },
  receptionist: {
    ...EMPTY_PERMISSIONS,
    viewStudents: true,
    addStudents: true,
    viewAttendance: true,
  },
  accountant: {
    ...EMPTY_PERMISSIONS,
    viewStudents: true,
    viewFees: true,
    manageFees: true,
    accessReports: true,
  },
};

export const ROLE_META: Record<
  StaffRole,
  { label: string; summary: string; badgeClass: string }
> = {
  owner: {
    label: 'Owner (Super Admin)',
    summary: 'Full access to every feature, staff account, role, and setting.',
    badgeClass: 'bg-[#0B192C] text-white border-[#0B192C]',
  },
  manager: {
    label: 'Manager',
    summary: 'Students, admissions, batches, attendance, assignments, and progress.',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  receptionist: {
    label: 'Receptionist',
    summary: 'Student info, new admissions, batch schedules, and attendance view.',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  accountant: {
    label: 'Accountant',
    summary: 'Student fees, payment records, reports, and optional proof approval.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export function sanitizePermissions(input?: Partial<StaffPermissions>): StaffPermissions {
  const out: StaffPermissions = { ...EMPTY_PERMISSIONS };
  for (const key of ALL_PERMISSION_KEYS) {
    out[key] = Boolean(input?.[key]);
  }
  return out;
}

export function countEnabledPermissions(perms?: Partial<StaffPermissions>): number {
  if (!perms) return 0;
  return ALL_PERMISSION_KEYS.reduce((acc, k) => acc + (perms[k] ? 1 : 0), 0);
}
