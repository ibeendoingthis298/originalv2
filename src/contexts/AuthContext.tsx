import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL, googleProvider } from '../firebase';
import {
  checkAdminDocExists,
  createUserProfile,
  deleteAllUserFirestoreData,
  fetchUserProfile,
  updateUserProfile,
} from '../services/firestoreData';
import type { QualificationCode, UserProfileRecord } from '../types/vault';

interface AuthContextValue {
  user: User | null;
  profile: UserProfileRecord | null;
  loading: boolean;
  isAdmin: boolean;
  emailVerified: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  registerWithEmail: (email: string, password: string, displayName: string) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  sendVerificationEmail: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  refreshUserState: () => Promise<void>;
  logout: () => Promise<void>;
  savePreferences: (patch: {
    displayName?: string;
    qualification?: QualificationCode;
    selectedSubjects?: string[];
    onboardingCompleted?: boolean;
    theme?: 'light' | 'dark';
  }) => Promise<void>;
  deleteAccountAndData: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in or resetting your password.';
    case 'auth/weak-password':
      return 'Choose a stronger password (at least 6 characters).';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in this Firebase project. Use Google Sign-In or enable Email/Password in Firebase Console.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/requires-recent-login':
      return 'For security, please sign out and sign in again before deleting your account.';
    default:
      return err instanceof Error ? err.message : 'Authentication request failed.';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const hydrateUserProfile = useCallback(async (firebaseUser: User) => {
    const emailLower = (firebaseUser.email || '').toLowerCase();
    const verified = Boolean(firebaseUser.emailVerified);

    if (verified) {
      try {
        let existing = await fetchUserProfile(firebaseUser.uid);
        if (!existing) {
          await createUserProfile({
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || emailLower.split('@')[0] || 'Student',
            theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          });
          existing = await fetchUserProfile(firebaseUser.uid);
        }
        setProfile(existing);
      } catch (err) {
        console.error('Unable to load user profile:', err);
      }

      const bootstrapped = emailLower === BOOTSTRAPPED_ADMIN_EMAIL;
      if (bootstrapped) {
        setIsAdmin(true);
      } else {
        const hasAdminDoc = await checkAdminDocExists(firebaseUser.uid);
        setIsAdmin(hasAdminDoc);
      }
    } else {
      setProfile(null);
      setIsAdmin(false);
    }
  }, []);

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      return;
    }
    void setPersistence(auth, browserLocalPersistence).catch(() => {});
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await hydrateUserProfile(nextUser);
      } else {
        setProfile(null);
        setIsAdmin(false);
      }
      setLoading(false);
    });
    return () => unsub();
  }, [hydrateUserProfile]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user) {
        await hydrateUserProfile(cred.user);
      }
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, [hydrateUserProfile]);

  const registerWithEmail = useCallback(async (email: string, password: string, displayName: string) => {
    setAuthError(null);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (displayName.trim()) {
        await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 100) });
      }
      await sendEmailVerification(cred.user);
      setUser(cred.user);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        if (cred.user) {
          await hydrateUserProfile(cred.user);
        }
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [hydrateUserProfile]
  );

  const sendVerificationEmail = useCallback(async () => {
    setAuthError(null);
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const refreshUserState = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setUser(auth.currentUser);
    await hydrateUserProfile(auth.currentUser);
  }, [hydrateUserProfile]);

  const logout = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
    setProfile(null);
    setIsAdmin(false);
  }, []);

  const savePreferences = useCallback(
    async (patch: {
      displayName?: string;
      qualification?: QualificationCode;
      selectedSubjects?: string[];
      onboardingCompleted?: boolean;
      theme?: 'light' | 'dark';
    }) => {
      if (!auth.currentUser || !auth.currentUser.emailVerified) return;
      await updateUserProfile(auth.currentUser.uid, patch);
      const updated = await fetchUserProfile(auth.currentUser.uid);
      if (updated) {
        setProfile(updated);
      }
    },
    []
  );

  const deleteAccountAndData = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) return;
    try {
      if (current.emailVerified) {
        await deleteAllUserFirestoreData(current.uid);
      }
      await deleteUser(current);
      setProfile(null);
      setIsAdmin(false);
      setUser(null);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) return null;
    try {
      return await auth.currentUser.getIdToken();
    } catch {
      return null;
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        isAdmin,
        emailVerified: Boolean(user?.emailVerified),
        authError,
        clearAuthError,
        signInWithGoogle,
        registerWithEmail,
        loginWithEmail,
        sendVerificationEmail,
        sendPasswordReset,
        refreshUserState,
        logout,
        savePreferences,
        deleteAccountAndData,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
