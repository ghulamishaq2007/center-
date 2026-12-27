import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signOut as secondarySignOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  OperationType,
  db,
  handleFirestoreError,
  secondaryAuth,
} from './firebase';
import { sanitizePermissions, staffEmailKey } from './staffConfig';
import type {
  AssignableStaffRole,
  StaffAuditLog,
  StaffMember,
  StaffPermissions,
  StaffRole,
} from './types';
import { SUPER_ADMIN_EMAIL, generateDocId } from './utils';

export interface AuditActor {
  uid: string;
  email: string;
  name: string;
  role: StaffRole;
}

export async function logStaffActivity(
  actor: AuditActor | null | undefined,
  entry: {
    action: string;
    targetType: string;
    targetId?: string;
    details: string;
  }
): Promise<void> {
  if (!actor || !actor.uid || !actor.email) return;
  try {
    const id = generateDocId('log');
    await setDoc(doc(db, 'staffAuditLogs', id), {
      actorUid: actor.uid.slice(0, 128),
      actorEmail: actor.email.trim().toLowerCase().slice(0, 160),
      actorName: (actor.name || actor.email).trim().slice(0, 120),
      actorRole: actor.role,
      action: entry.action.trim().slice(0, 80),
      targetType: entry.targetType.trim().slice(0, 60),
      targetId: (entry.targetId || '').trim().slice(0, 128),
      details: entry.details.trim().slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.error('Audit log error:', err);
  }
}

export async function fetchStaffList(): Promise<StaffMember[]> {
  try {
    const snap = await getDocs(query(collection(db, 'staff'), limit(150)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<StaffMember, 'id'>) }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'staff');
  }
}

export async function fetchStaffAuditLogs(): Promise<StaffAuditLog[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'staffAuditLogs'), orderBy('createdAt', 'desc'), limit(200))
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StaffAuditLog, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'staffAuditLogs');
  }
}

export async function createOrAuthorizeStaff(params: {
  owner: AuditActor;
  fullName: string;
  email: string;
  role: AssignableStaffRole;
  permissions: StaffPermissions;
  status: 'active' | 'inactive';
  initialPassword?: string;
}): Promise<{ id: string; authNote: string }> {
  const email = params.email.trim().toLowerCase();
  const fullName = params.fullName.trim().slice(0, 120);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid staff email address.');
  }
  if (email.length > 100) {
    throw new Error('Email address must be 100 characters or fewer.');
  }
  if (email === SUPER_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('The Owner email is already the Super Admin and cannot be added as staff.');
  }
  if (fullName.length < 2) {
    throw new Error('Please enter the staff member’s full name.');
  }
  if (params.initialPassword && params.initialPassword.length < 6) {
    throw new Error('Initial password must be at least 6 characters.');
  }

  let authUid = '';
  let authNote = '';

  if (params.initialPassword) {
    try {
      const cred = await createUserWithEmailAndPassword(
        secondaryAuth,
        email,
        params.initialPassword
      );
      authUid = cred.user.uid;
      try {
        await sendEmailVerification(cred.user);
        authNote =
          ' Login account created and a verification email was sent. Staff must verify their email once before accessing the Admin Panel.';
      } catch {
        authNote =
          ' Login account created. Ask the staff member to verify their email address before signing in.';
      }
      await secondarySignOut(secondaryAuth);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        authNote =
          ' An authentication account already exists for this email. The staff member can sign in with their existing password or Google account.';
      } else if (code === 'auth/operation-not-allowed') {
        authNote =
          ' Email/Password sign-in is not yet enabled in Firebase Console. Staff can sign in using Google with this email immediately, or enable Email/Password in Firebase Authentication.';
      } else {
        throw new Error(
          err instanceof Error ? err.message : 'Unable to create staff authentication account.'
        );
      }
    }
  } else {
    authNote =
      ' Staff email authorized. They can sign in with Google immediately using this email address.';
  }

  const key = staffEmailKey(email);
  const permissions = sanitizePermissions(params.permissions);

  try {
    await setDoc(doc(db, 'staff', key), {
      email,
      authUid,
      fullName,
      role: params.role,
      status: params.status,
      permissions,
      createdBy: params.owner.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `staff/${key}`);
  }

  await logStaffActivity(params.owner, {
    action: 'staff_created',
    targetType: 'staff',
    targetId: key,
    details: `Authorized ${fullName} (${email}) as ${params.role} with status ${params.status}.`,
  });

  return { id: key, authNote };
}

export async function updateStaffMember(params: {
  owner: AuditActor;
  staff: StaffMember;
  fullName: string;
  role: AssignableStaffRole;
  permissions: StaffPermissions;
  status: 'active' | 'inactive';
}): Promise<void> {
  const cleanName = params.fullName.trim().slice(0, 120);
  if (cleanName.length < 2) {
    throw new Error('Staff name must be at least 2 characters.');
  }
  const permissions = sanitizePermissions(params.permissions);
  try {
    await updateDoc(doc(db, 'staff', params.staff.id), {
      fullName: cleanName,
      role: params.role,
      permissions,
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `staff/${params.staff.id}`);
  }

  await logStaffActivity(params.owner, {
    action: 'staff_updated',
    targetType: 'staff',
    targetId: params.staff.id,
    details: `Updated ${cleanName} (${params.staff.email}): role=${params.role}, status=${params.status}.`,
  });
}

export async function toggleStaffStatus(params: {
  owner: AuditActor;
  staff: StaffMember;
  nextStatus: 'active' | 'inactive';
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'staff', params.staff.id), {
      status: params.nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `staff/${params.staff.id}`);
  }

  await logStaffActivity(params.owner, {
    action: params.nextStatus === 'active' ? 'staff_activated' : 'staff_deactivated',
    targetType: 'staff',
    targetId: params.staff.id,
    details: `${params.nextStatus === 'active' ? 'Activated' : 'Deactivated'} staff access for ${params.staff.fullName} (${params.staff.email}).`,
  });
}

export async function revokeStaffMember(params: {
  owner: AuditActor;
  staff: StaffMember;
}): Promise<void> {
  try {
    await deleteDoc(doc(db, 'staff', params.staff.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `staff/${params.staff.id}`);
  }

  await logStaffActivity(params.owner, {
    action: 'staff_revoked',
    targetType: 'staff',
    targetId: params.staff.id,
    details: `Permanently revoked Admin Panel access for ${params.staff.fullName} (${params.staff.email}).`,
  });
}
