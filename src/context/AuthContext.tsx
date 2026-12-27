import {
  onAuthStateChanged,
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
  useState,
  type ReactNode,
} from 'react';
import {
  auth,
  db,
  googleProvider,
  testConnection,
} from '../lib/firebase';
import type { Student } from '../lib/types';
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
  student: Student | null;
  authError: string;
  clearAuthError: () => void;
  signInAdminWithGoogle: () => Promise<boolean>;
  signInStudentWithCnic: (cnic: string, password: string) => Promise<{ ok: boolean; error?: string; needsProviderEnable?: boolean }>;
  signInStudentWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  signOutUser: () => Promise<void>;
  refreshStudentProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function resolveUserRoleAndProfile(
  firebaseUser: User
): Promise<{ role: UserRole; student: Student | null }> {
  // 1. Check verified super-admin email
  if (
    firebaseUser.emailVerified &&
    firebaseUser.email &&
    firebaseUser.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()
  ) {
    return { role: 'admin', student: null };
  }

  // 2. Check trusted admins registry
  if (firebaseUser.emailVerified) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
      if (adminSnap.exists()) {
        return { role: 'admin', student: null };
      }
    } catch {
      // Not an admin, proceed to student lookup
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
        student: { id: d.id, ...(d.data() as Omit<Student, 'id'>) },
      };
    }
  } catch {
    // Fallback to loginEmail match
  }

  // 4. Look up pre-registered Google email and bind authUid once
  if (firebaseUser.emailVerified && firebaseUser.email) {
    try {
      const emailLower = firebaseUser.email.toLowerCase();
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
          student: { id: d.id, ...data, authUid: finalAuthUid },
        };
      }
    } catch {
      // No linked student found
    }
  }

  return { role: 'unassigned', student: null };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<UserRole>('guest');
  const [student, setStudent] = useState<Student | null>(null);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (!fbUser) {
        setRole('guest');
        setStudent(null);
        setAuthReady(true);
        return;
      }
      const resolved = await resolveUserRoleAndProfile(fbUser);
      setRole(resolved.role);
      setStudent(resolved.student);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const clearAuthError = useCallback(() => setAuthError(''), []);

  const refreshStudentProfile = useCallback(async () => {
    if (!auth.currentUser) return;
    const resolved = await resolveUserRoleAndProfile(auth.currentUser);
    setRole(resolved.role);
    setStudent(resolved.student);
  }, []);

  const signInAdminWithGoogle = useCallback(async (): Promise<boolean> => {
    setAuthError('');
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const resolved = await resolveUserRoleAndProfile(cred.user);
      setRole(resolved.role);
      setStudent(resolved.student);
      if (resolved.role !== 'admin') {
        await signOut(auth);
        setRole('guest');
        setStudent(null);
        setAuthError(
          'This Google account does not have administrator access. Please sign in with the authorized institute admin account.'
        );
        return false;
      }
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
        setStudent(resolved.student);

        if (resolved.role !== 'student' || !resolved.student) {
          await signOut(auth);
          setRole('guest');
          setStudent(null);
          return {
            ok: false,
            error: 'No student profile is linked to this CNIC. Please contact the institute admin.',
          };
        }
        if (resolved.student.status === 'inactive') {
          await signOut(auth);
          setRole('guest');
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
        setStudent(resolved.student);
        if (resolved.role === 'admin') {
          return { ok: true };
        }
        if (resolved.role !== 'student' || !resolved.student) {
          await signOut(auth);
          setRole('guest');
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
    setStudent(null);
    setAuthError('');
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        role,
        student,
        authError,
        clearAuthError,
        signInAdminWithGoogle,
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
