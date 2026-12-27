import {
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  auth,
  db,
  googleProvider,
  testConnection,
} from '../lib/firebase';
import {
  ADMIN_ACCESS_DENIED_MSG,
  FULL_OWNER_PERMISSIONS,
  STAFF_DEACTIVATED_MSG,
  sanitizePermissions,
  staffEmailKey,
} from '../lib/staffConfig';
import { logStaffActivity, type AuditActor } from '../lib/staffService';
import type {
  StaffMember,
  StaffPermissionKey,
  StaffPermissions,
  StaffRole,
  Student,
} from '../lib/types';
import {
  SUPER_ADMIN_EMAIL,
  cleanCnicDigits,
  cnicToSyntheticEmail,
} from '../lib/utils';

export type UserRole = 'guest' | 'admin' | 'student' | 'unassigned';

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  role: UserRole;
  staffRole: StaffRole | null;
  staffProfile: StaffMember | null;
  isOwner: boolean;
  permissions: StaffPermissions | null;
  auditActor: AuditActor | null;
  can: (permission: StaffPermissionKey) => boolean;
  student: Student | null;
  authError: string;
  needsEmailVerification: boolean;
  pendingVerifyUser: User | null;
  clearAuthError: () => void;
  signInAdminWithGoogle: () => Promise<boolean>;
  signInAdminWithEmail: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string; needsVerification?: boolean; needsProviderEnable?: boolean }>;
  sendAdminPasswordReset: (email: string) => Promise<{ ok: boolean; message: string }>;
  resendPendingVerificationEmail: () => Promise<{ ok: boolean; message: string }>;
  signInStudentWithCnic: (cnic: string, password: string) => Promise<{ ok: boolean; error?: string; needsProviderEnable?: boolean }>;
  signInStudentWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  signOutUser: () => Promise<void>;
  refreshStudentProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface ResolvedAuth {
  role: UserRole;
  staffRole: StaffRole | null;
  staffProfile: StaffMember | null;
  student: Student | null;
  deactivatedStaff?: boolean;
  unverifiedStaff?: boolean;
}

async function resolveUserRoleAndProfile(firebaseUser: User): Promise<ResolvedAuth> {
  const emailLower = (firebaseUser.email || '').trim().toLowerCase();

  // 1. Check sole verified Owner / Super Admin email
  if (firebaseUser.emailVerified && emailLower === SUPER_ADMIN_EMAIL.toLowerCase()) {
    return {
      role: 'admin',
      staffRole: 'owner',
      staffProfile: null,
      student: null,
    };
  }

  // 2. Check authorized staff registry (strictly requires verified email)
  if (firebaseUser.emailVerified && emailLower) {
    try {
      const key = staffEmailKey(emailLower);
      const staffRef = doc(db, 'staff', key);
      const staffSnap = await getDoc(staffRef);
      if (staffSnap.exists()) {
        const data = staffSnap.data() as Omit<StaffMember, 'id'>;
        if (data.email.toLowerCase() === emailLower) {
          if (data.status !== 'active') {
            return {
              role: 'unassigned',
              staffRole: null,
              staffProfile: null,
              student: null,
              deactivatedStaff: true,
            };
          }
          // Bind authUid on first verified sign-in or refresh lastLoginAt
          let nextAuthUid = data.authUid;
          if (!data.authUid || data.authUid === firebaseUser.uid) {
            try {
              const payload: Record<string, unknown> = {
                lastLoginAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              };
              if (!data.authUid) {
                payload.authUid = firebaseUser.uid;
                nextAuthUid = firebaseUser.uid;
              }
              await updateDoc(staffRef, payload);
            } catch {
              // Non-fatal; proceed with authorized read state
            }
          }
          return {
            role: 'admin',
            staffRole: data.role,
            staffProfile: {
              id: staffSnap.id,
              ...data,
              authUid: nextAuthUid,
              permissions: sanitizePermissions(data.permissions),
            },
            student: null,
          };
        }
      }
    } catch {
      // Not an authorized staff account, continue to student lookup
    }
  }

  // 3. Look up student by authUid
  try {
    const byUidSnap = await getDocs(
      query(collection(db, 'students'), where('authUid', '==', firebaseUser.uid), limit(1))
    );
    if (!byUidSnap.empty) {
      const d = byUidSnap.docs[0];
      return {
        role: 'student',
        staffRole: null,
        staffProfile: null,
        student: { id: d.id, ...(d.data() as Omit<Student, 'id'>) },
      };
    }
  } catch {
    // Fallback to loginEmail match
  }

  // 4. Look up pre-registered Google email and bind authUid once
  if (firebaseUser.emailVerified && emailLower) {
    try {
      const byEmailSnap = await getDocs(
        query(collection(db, 'students'), where('loginEmail', '==', emailLower), limit(1))
      );
      if (!byEmailSnap.empty) {
        const d = byEmailSnap.docs[0];
        const data = d.data() as Omit<Student, 'id'>;
        let finalAuthUid = data.authUid;
        if (!data.authUid) {
          try {
            await updateDoc(doc(db, 'students', d.id), {
              authUid: firebaseUser.uid,
              updatedAt: serverTimestamp(),
            });
            finalAuthUid = firebaseUser.uid;
          } catch {
            // Keep existing profile readable
          }
        }
        return {
          role: 'student',
          staffRole: null,
          staffProfile: null,
          student: { id: d.id, ...data, authUid: finalAuthUid },
        };
      }
    } catch {
      // No linked student found
    }
  }

  return {
    role: 'unassigned',
    staffRole: null,
    staffProfile: null,
    student: null,
    unverifiedStaff: !firebaseUser.emailVerified && Boolean(emailLower),
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<UserRole>('guest');
  const [staffRole, setStaffRole] = useState<StaffRole | null>(null);
  const [staffProfile, setStaffProfile] = useState<StaffMember | null>(null);
  const [student, setStudent] = useState<Student | null>(null);
  const [authError, setAuthError] = useState('');
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [pendingVerifyUser, setPendingVerifyUser] = useState<User | null>(null);

  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (!fbUser) {
        setRole('guest');
        setStaffRole(null);
        setStaffProfile(null);
        setStudent(null);
        setAuthReady(true);
        return;
      }
      const resolved = await resolveUserRoleAndProfile(fbUser);
      if (resolved.deactivatedStaff) {
        await signOut(auth);
        setRole('guest');
        setStaffRole(null);
        setStaffProfile(null);
        setStudent(null);
        setAuthError(STAFF_DEACTIVATED_MSG);
        setAuthReady(true);
        return;
      }
      if (resolved.role === 'student' && resolved.student?.status === 'inactive') {
        await signOut(auth);
        setRole('guest');
        setStaffRole(null);
        setStaffProfile(null);
        setStudent(null);
        setAuthError(
          'Your student account has been deactivated by the institute administration. Please contact admissions for assistance.'
        );
        setAuthReady(true);
        return;
      }
      setRole(resolved.role);
      setStaffRole(resolved.staffRole);
      setStaffProfile(resolved.staffProfile);
      setStudent(resolved.student);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Real-time staff status & permissions watcher — revokes access immediately when deactivated or deleted
  const activeStaffDocId = staffRole && staffRole !== 'owner' ? staffProfile?.id : undefined;
  useEffect(() => {
    if (!activeStaffDocId || !user) return;
    const unsub = onSnapshot(
      doc(db, 'staff', activeStaffDocId),
      async (snap) => {
        if (!snap.exists()) {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setAuthError('Access Denied. Your staff authorization has been revoked by the Owner.');
          return;
        }
        const data = snap.data() as Omit<StaffMember, 'id'>;
        if (data.status !== 'active') {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setAuthError(STAFF_DEACTIVATED_MSG);
          return;
        }
        setStaffRole(data.role);
        setStaffProfile({
          id: snap.id,
          ...data,
          permissions: sanitizePermissions(data.permissions),
        });
      },
      async () => {
        await signOut(auth);
        setRole('guest');
        setStaffRole(null);
        setStaffProfile(null);
        setAuthError(STAFF_DEACTIVATED_MSG);
      }
    );
    return () => unsub();
  }, [activeStaffDocId, user]);

  // Real-time student account status watcher — locks out portal immediately if deactivated or deleted
  const activeStudentDocId = role === 'student' ? student?.id : undefined;
  useEffect(() => {
    if (!activeStudentDocId || !user) return;
    const unsub = onSnapshot(
      doc(db, 'students', activeStudentDocId),
      async (snap) => {
        if (!snap.exists()) {
          await signOut(auth);
          setRole('guest');
          setStudent(null);
          setAuthError('Your student account is no longer active. Please contact the institute.');
          return;
        }
        const data = snap.data() as Omit<Student, 'id'>;
        if (data.status === 'inactive') {
          await signOut(auth);
          setRole('guest');
          setStudent(null);
          setAuthError(
            'Your student account has been deactivated by the institute administration. Please contact admissions for assistance.'
          );
          return;
        }
        setStudent({ id: snap.id, ...data });
      },
      async () => {
        await signOut(auth);
        setRole('guest');
        setStudent(null);
      }
    );
    return () => unsub();
  }, [activeStudentDocId, user]);

  const isOwner = role === 'admin' && staffRole === 'owner';

  const permissions = useMemo<StaffPermissions | null>(() => {
    if (role !== 'admin') return null;
    if (staffRole === 'owner') return FULL_OWNER_PERMISSIONS;
    if (staffProfile) return sanitizePermissions(staffProfile.permissions);
    return null;
  }, [role, staffRole, staffProfile]);

  const can = useCallback(
    (permission: StaffPermissionKey): boolean => {
      if (role !== 'admin') return false;
      if (staffRole === 'owner') return true;
      return Boolean(permissions?.[permission]);
    },
    [role, staffRole, permissions]
  );

  const auditActor = useMemo<AuditActor | null>(() => {
    if (role !== 'admin' || !user || !user.email || !staffRole) return null;
    return {
      uid: user.uid,
      email: user.email,
      name: staffRole === 'owner' ? 'Owner (Super Admin)' : staffProfile?.fullName || user.email,
      role: staffRole,
    };
  }, [role, user, staffRole, staffProfile]);

  const clearAuthError = useCallback(() => {
    setAuthError('');
    setNeedsEmailVerification(false);
  }, []);

  const refreshStudentProfile = useCallback(async () => {
    if (!auth.currentUser) return;
    const resolved = await resolveUserRoleAndProfile(auth.currentUser);
    setRole(resolved.role);
    setStaffRole(resolved.staffRole);
    setStaffProfile(resolved.staffProfile);
    setStudent(resolved.student);
  }, []);

  const signInAdminWithGoogle = useCallback(async (): Promise<boolean> => {
    setAuthError('');
    setNeedsEmailVerification(false);
    setPendingVerifyUser(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const resolved = await resolveUserRoleAndProfile(cred.user);
      if (resolved.deactivatedStaff) {
        await signOut(auth);
        setRole('guest');
        setStaffRole(null);
        setStaffProfile(null);
        setStudent(null);
        setAuthError(STAFF_DEACTIVATED_MSG);
        return false;
      }
      if (resolved.role !== 'admin' || !resolved.staffRole) {
        await signOut(auth);
        setRole('guest');
        setStaffRole(null);
        setStaffProfile(null);
        setStudent(null);
        setAuthError(ADMIN_ACCESS_DENIED_MSG);
        return false;
      }
      setRole(resolved.role);
      setStaffRole(resolved.staffRole);
      setStaffProfile(resolved.staffProfile);
      setStudent(null);

      await logStaffActivity(
        {
          uid: cred.user.uid,
          email: cred.user.email || '',
          name:
            resolved.staffRole === 'owner'
              ? 'Owner (Super Admin)'
              : resolved.staffProfile?.fullName || cred.user.email || '',
          role: resolved.staffRole,
        },
        {
          action: 'login',
          targetType: 'auth',
          details: `Signed into Admin Panel via Google (${resolved.staffRole}).`,
        }
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (msg.includes('popup-closed-by-user')) {
        setAuthError('Sign-in window was closed before completing.');
      } else {
        setAuthError('Unable to sign in with Google. Please try again.');
      }
      return false;
    }
  }, []);

  const signInAdminWithEmail = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{ ok: boolean; error?: string; needsVerification?: boolean; needsProviderEnable?: boolean }> => {
      setAuthError('');
      setNeedsEmailVerification(false);
      setPendingVerifyUser(null);

      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return { ok: false, error: 'Please enter a valid email address.' };
      }
      if (!password || password.length < 6) {
        return { ok: false, error: 'Please enter your password (minimum 6 characters).' };
      }

      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        if (!cred.user.emailVerified) {
          setPendingVerifyUser(cred.user);
          setNeedsEmailVerification(true);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          const msg =
            'Please verify your email address using the link sent to your inbox before accessing the Admin Panel.';
          setAuthError(msg);
          return { ok: false, error: msg, needsVerification: true };
        }

        const resolved = await resolveUserRoleAndProfile(cred.user);
        if (resolved.deactivatedStaff) {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setStudent(null);
          setAuthError(STAFF_DEACTIVATED_MSG);
          return { ok: false, error: STAFF_DEACTIVATED_MSG };
        }
        if (resolved.role !== 'admin' || !resolved.staffRole) {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setStudent(null);
          setAuthError(ADMIN_ACCESS_DENIED_MSG);
          return { ok: false, error: ADMIN_ACCESS_DENIED_MSG };
        }

        setRole(resolved.role);
        setStaffRole(resolved.staffRole);
        setStaffProfile(resolved.staffProfile);
        setStudent(null);

        await logStaffActivity(
          {
            uid: cred.user.uid,
            email: cred.user.email || cleanEmail,
            name:
              resolved.staffRole === 'owner'
                ? 'Owner (Super Admin)'
                : resolved.staffProfile?.fullName || cleanEmail,
            role: resolved.staffRole,
          },
          {
            action: 'login',
            targetType: 'auth',
            details: `Signed into Admin Panel via Email & Password (${resolved.staffRole}).`,
          }
        );

        return { ok: true };
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/operation-not-allowed') {
          return {
            ok: false,
            needsProviderEnable: true,
            error:
              'Email/Password sign-in requires enabling Email/Password in Firebase Authentication console. Authorized users can also sign in with Google above.',
          };
        }
        if (
          code === 'auth/invalid-credential' ||
          code === 'auth/user-not-found' ||
          code === 'auth/wrong-password'
        ) {
          return { ok: false, error: 'Invalid email address or password.' };
        }
        if (code === 'auth/too-many-requests') {
          return {
            ok: false,
            error: 'Too many failed attempts. Please wait a few minutes and try again.',
          };
        }
        return { ok: false, error: 'Unable to sign in right now. Please try again.' };
      }
    },
    []
  );

  const sendAdminPasswordReset = useCallback(
    async (email: string): Promise<{ ok: boolean; message: string }> => {
      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return { ok: false, message: 'Please enter a valid email address first.' };
      }
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
        return {
          ok: true,
          message:
            'If an account exists for that email, a password reset link has been sent to its inbox.',
        };
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/invalid-email') {
          return { ok: false, message: 'Please enter a valid email address.' };
        }
        return {
          ok: true,
          message:
            'If an account exists for that email, a password reset link has been sent to its inbox.',
        };
      }
    },
    []
  );

  const resendPendingVerificationEmail = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const target = pendingVerifyUser || auth.currentUser;
    if (!target) {
      return { ok: false, message: 'Please sign in first to resend your verification email.' };
    }
    try {
      await sendEmailVerification(target);
      await signOut(auth);
      setPendingVerifyUser(null);
      setNeedsEmailVerification(false);
      return {
        ok: true,
        message: 'Verification email sent. Please open the link in your inbox, then sign in again.',
      };
    } catch {
      return {
        ok: false,
        message: 'Unable to send verification email right now. Please wait a minute and try again.',
      };
    }
  }, [pendingVerifyUser]);

  const signInStudentWithCnic = useCallback(
    async (
      cnic: string,
      password: string
    ): Promise<{ ok: boolean; error?: string; needsProviderEnable?: boolean }> => {
      setAuthError('');
      const digits = cleanCnicDigits(cnic);
      if (digits.length !== 13) {
        return { ok: false, error: 'Please enter a valid 13-digit CNIC / B-Form number.' };
      }
      if (!password || password.length < 6) {
        return { ok: false, error: 'Please enter your password (minimum 6 characters).' };
      }

      try {
        const email = cnicToSyntheticEmail(digits);
        const cred = await signInWithEmailAndPassword(auth, email, password);
        const resolved = await resolveUserRoleAndProfile(cred.user);
        setRole(resolved.role);
        setStaffRole(resolved.staffRole);
        setStaffProfile(resolved.staffProfile);
        setStudent(resolved.student);

        if (resolved.role !== 'student' || !resolved.student) {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setStudent(null);
          return {
            ok: false,
            error: 'No student profile is linked to this CNIC. Please contact the institute admin.',
          };
        }
        if (resolved.student.status === 'inactive') {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setStudent(null);
          return {
            ok: false,
            error: 'Your student account is currently deactivated. Please contact the administration.',
          };
        }
        return { ok: true };
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/operation-not-allowed') {
          return {
            ok: false,
            needsProviderEnable: true,
            error:
              'CNIC/Password sign-in requires enabling Email/Password in Firebase Authentication console. You can also sign in using your registered Google account below.',
          };
        }
        if (
          code === 'auth/invalid-credential' ||
          code === 'auth/user-not-found' ||
          code === 'auth/wrong-password'
        ) {
          return { ok: false, error: 'Invalid CNIC / B-Form number or password.' };
        }
        if (code === 'auth/too-many-requests') {
          return {
            ok: false,
            error: 'Too many failed attempts. Please wait a few minutes and try again.',
          };
        }
        return { ok: false, error: 'Unable to sign in right now. Please try again.' };
      }
    },
    []
  );

  const signInStudentWithGoogle = useCallback(
    async (): Promise<{ ok: boolean; error?: string }> => {
      setAuthError('');
      try {
        const cred = await signInWithPopup(auth, googleProvider);
        const resolved = await resolveUserRoleAndProfile(cred.user);
        setRole(resolved.role);
        setStaffRole(resolved.staffRole);
        setStaffProfile(resolved.staffProfile);
        setStudent(resolved.student);
        if (resolved.role === 'admin') {
          return { ok: true };
        }
        if (resolved.role !== 'student' || !resolved.student) {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setStudent(null);
          return {
            ok: false,
            error:
              'No enrolled student account is linked to this Google email. Only the admin can create student accounts.',
          };
        }
        if (resolved.student.status === 'inactive') {
          await signOut(auth);
          setRole('guest');
          setStaffRole(null);
          setStaffProfile(null);
          setStudent(null);
          return {
            ok: false,
            error: 'Your student account is currently deactivated. Please contact the institute.',
          };
        }
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('popup-closed-by-user')) {
          return { ok: false, error: 'Sign-in window was closed.' };
        }
        return { ok: false, error: 'Google sign-in failed. Please try again.' };
      }
    },
    []
  );

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setRole('guest');
    setStaffRole(null);
    setStaffProfile(null);
    setStudent(null);
    setAuthError('');
    setNeedsEmailVerification(false);
    setPendingVerifyUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        role,
        staffRole,
        staffProfile,
        isOwner,
        permissions,
        auditActor,
        can,
        student,
        authError,
        needsEmailVerification,
        pendingVerifyUser,
        clearAuthError,
        signInAdminWithGoogle,
        signInAdminWithEmail,
        sendAdminPasswordReset,
        resendPendingVerificationEmail,
        signInStudentWithCnic,
        signInStudentWithGoogle,
        signOutUser,
        refreshStudentProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
