import React, { useEffect, useRef, useState } from 'react';
import {
  RecaptchaVerifier,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { AlertCircle, CheckCircle2, Mail, Phone, RefreshCw, X } from 'lucide-react';
import { auth, db } from '../firebase';
import { isNativeCapacitor, registerBackAction } from '../lib/capacitorBridge';
import { OperationType, handleFirestoreError } from '../lib/firestoreError';
import { APP_NAME } from '../lib/format';
import {
  formatGoogleAuthError,
  formatPhoneAuthError,
  sendNativePhoneOtp,
  signInWithGoogleUnified,
  signOutUnified,
  verifyNativePhoneOtp,
} from '../lib/nativeAuth';
import { AppLogo } from './AppLogo';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  needsProfileCompletion: boolean;
  shopName: string;
}

const GoogleMark: React.FC = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
    />
  </svg>
);

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  needsProfileCompletion,
  shopName,
}) => {
  const inNativeApp = isNativeCapacitor();
  const [authTab, setAuthTab] = useState<'otp' | 'email'>('otp');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [nativeVerificationId, setNativeVerificationId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [phoneAuthMissingHint, setPhoneAuthMissingHint] = useState(false);

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const recaptchaContainerId = 'khan-store-recaptcha';

  useEffect(() => {
    if (currentUser?.displayName && !fullName) {
      setFullName(currentUser.displayName);
    }
    if (currentUser?.phoneNumber && !mobile) {
      setMobile(currentUser.phoneNumber.replace(/^\+91/, ''));
    }
  }, [currentUser, fullName, mobile]);

  useEffect(() => {
    if (!isOpen || needsProfileCompletion) return;
    return registerBackAction(() => {
      onClose();
      return true;
    });
  }, [isOpen, needsProfileCompletion, onClose]);

  useEffect(() => {
    return () => {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore cleanup error
        }
        recaptchaRef.current = null;
      }
    };
  }, []);

  if (!isOpen) return null;

  const isAnyBusy = loading || googleLoading;
  const hasPendingOtp = Boolean(confirmation || nativeVerificationId);

  const isEmailUnverifiedUser = Boolean(
    currentUser && !currentUser.emailVerified && !currentUser.phoneNumber
  );

  const formatPhoneE164 = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, '');
    if (cleaned.startsWith('+')) return cleaned;
    const digits = cleaned.replace(/\D/g, '');
    return `+91${digits}`;
  };

  const saveCustomerProfile = async (targetUser: User) => {
    const userRef = doc(db, 'users', targetUser.uid);
    try {
      const existingSnap = await getDoc(userRef);
      if (existingSnap.exists()) {
        // Preserve existing customer/owner profile, role, and permissions without duplicating or overwriting
        return;
      }
    } catch {
      // Proceed to create if read check was unavailable before creation
    }

    const cleanName = (fullName.trim() || targetUser.displayName || '').slice(0, 100);
    const cleanMobile = mobile.trim().slice(0, 20);
    if (cleanName.length < 2) {
      throw new Error('Please enter your full name.');
    }
    if (cleanMobile.replace(/\D/g, '').length < 7) {
      throw new Error('Please enter a valid mobile number.');
    }
    try {
      await setDoc(userRef, {
        uid: targetUser.uid,
        fullName: cleanName,
        mobile: cleanMobile,
        email: targetUser.email || '',
        role: 'customer',
        isBlocked: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${targetUser.uid}`);
    }
  };

  const sendWebOtpWithRecaptcha = async (phoneE164: string) => {
    if (!recaptchaRef.current) {
      recaptchaRef.current = new RecaptchaVerifier(auth, recaptchaContainerId, {
        size: 'invisible',
      });
    }
    const result = await signInWithPhoneNumber(auth, phoneE164, recaptchaRef.current);
    setConfirmation(result);
    setNativeVerificationId(null);
  };

  const handleSendOtp = async (e?: React.FormEvent, isResend = false) => {
    e?.preventDefault();
    setError(null);
    setInfoMsg(null);
    setPhoneAuthMissingHint(false);

    if (fullName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    const digits = mobile.replace(/\D/g, '');
    if (digits.length < 10) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }

    const phoneE164 = formatPhoneE164(mobile);
    setLoading(true);
    try {
      if (inNativeApp) {
        try {
          const nativeRes = await sendNativePhoneOtp(phoneE164, isResend);
          if (nativeRes.mode === 'auto-verified') {
            await saveCustomerProfile(nativeRes.user);
            onClose();
            return;
          }
          setNativeVerificationId(nativeRes.verificationId);
          setConfirmation(null);
          if (isResend) {
            setInfoMsg(`Verification code re-sent to ${phoneE164}.`);
          }
          return;
        } catch (nativeErr: unknown) {
          const nativeCode = (nativeErr as { code?: string })?.code || '';
          const nativeMsg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr);
          // Fallback to Web reCAPTCHA only if instant verification produced no code
          if (nativeCode === 'auth/instant-verification-fallback' || nativeMsg.includes('NATIVE_INSTANT_VERIFIED')) {
            await sendWebOtpWithRecaptcha(phoneE164);
            return;
          }
          throw nativeErr;
        }
      } else {
        await sendWebOtpWithRecaptcha(phoneE164);
        if (isResend) {
          setInfoMsg(`Verification code re-sent to ${phoneE164}.`);
        }
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const message = err instanceof Error ? err.message : String(err);
      if (
        code.includes('operation-not-allowed') ||
        code.includes('invalid-app-credential') ||
        code.includes('app-not-authorized') ||
        code.includes('captcha-check-failed') ||
        code.includes('unauthorized-domain') ||
        message.includes('CONFIGURATION_NOT_FOUND') ||
        message.toLowerCase().includes('play integrity')
      ) {
        setPhoneAuthMissingHint(true);
      }
      setError(formatPhoneAuthError(err, inNativeApp));
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore
        }
        recaptchaRef.current = null;
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmation && !nativeVerificationId) return;
    setError(null);
    setInfoMsg(null);
    if (otpCode.trim().length < 6) {
      setError('Enter the 6-digit OTP code sent to your mobile.');
      return;
    }
    setLoading(true);
    try {
      let verifiedUser: User;
      if (nativeVerificationId) {
        verifiedUser = await verifyNativePhoneOtp(nativeVerificationId, otpCode);
      } else if (confirmation) {
        const cred = await confirmation.confirm(otpCode.trim());
        verifiedUser = cred.user;
      } else {
        throw new Error('OTP session expired. Please request a new code.');
      }
      await saveCustomerProfile(verifiedUser);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('invalid-verification-code')) {
        setError('Incorrect 6-digit OTP code. Please check the SMS and try again.');
      } else if (msg.toLowerCase().includes('code-expired') || msg.toLowerCase().includes('session-expired')) {
        setError('OTP code expired. Tap "Resend OTP" to request a fresh code.');
      } else {
        setError(msg || 'Invalid OTP code.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMsg(null);
    setPhoneAuthMissingHint(false);
    setGoogleLoading(true);
    try {
      const result = await signInWithGoogleUnified();
      if (result.cancelled) {
        return;
      }
      // App.tsx auth/profile/team listeners will automatically load existing profile/roles
      // or transition to profile completion if first-time customer.
    } catch (err: unknown) {
      setError(formatGoogleAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const cleanEmail = emailInput.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (passwordInput.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      if (emailMode === 'signin') {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, passwordInput);
        if (!cred.user.emailVerified) {
          await sendEmailVerification(cred.user);
          setInfoMsg(
            `Verification link sent to ${cleanEmail}. Please verify your email inbox, then tap "I've Verified — Refresh".`
          );
        }
      } else {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, passwordInput);
        await sendEmailVerification(cred.user);
        setInfoMsg(
          `Account created! We sent a verification email to ${cleanEmail}. Verify it and tap "I've Verified — Refresh".`
        );
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code.includes('operation-not-allowed')) {
        setError(
          'Email/Password sign-in is not enabled yet in Firebase Console (Authentication -> Sign-in method -> Email/Password).'
        );
      } else if (code.includes('invalid-credential') || code.includes('wrong-password')) {
        setError('Invalid email or password. Use "Forgot?" if needed.');
      } else if (code.includes('email-already-in-use')) {
        setError('An account already exists with this email. Switch to Sign In or Continue with Google.');
      } else {
        setError(err instanceof Error ? err.message : 'Email sign-in failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setInfoMsg(null);
    const cleanEmail = emailInput.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Enter your email address first to receive a password reset link.');
      return;
    }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setInfoMsg(`Password reset email sent to ${cleanEmail}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send reset email.');
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshEmailVerification = async () => {
    if (!currentUser) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await currentUser.reload();
      await currentUser.getIdToken(true);
      if (auth.currentUser?.emailVerified) {
        setInfoMsg('Email verified! Complete your profile below to continue.');
      } else {
        setError('Email is still unverified. Check your inbox/spam folder and open the verification link.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not refresh verification status.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!currentUser) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await sendEmailVerification(currentUser);
      setInfoMsg(`Verification email re-sent to ${currentUser.email}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not send verification email.');
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setError(null);
    setLoading(true);
    try {
      await saveCustomerProfile(currentUser);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-md rounded-2xl bg-white border border-stone-200 shadow-xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-100">
          <div className="flex items-center gap-3 min-w-0">
            <AppLogo size="sm" />
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-stone-900 truncate">
                {needsProfileCompletion ? 'Complete Customer Profile' : `Welcome to ${APP_NAME}`}
              </h2>
              <p className="text-xs text-stone-500 mt-0.5 truncate">
                {needsProfileCompletion
                  ? `${APP_NAME} · Save name & mobile for ${shopName}`
                  : `Sign in or create your account for ${shopName}`}
              </p>
            </div>
          </div>
          {!needsProfileCompletion && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-stone-500 hover:text-stone-900 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="p-6 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <div>
                <p>{error}</p>
                {phoneAuthMissingHint && (
                  <button
                    type="button"
                    onClick={() => setAuthTab('email')}
                    className="mt-2 font-semibold underline text-red-900"
                  >
                    Switch to Email &amp; Password
                  </button>
                )}
              </div>
            </div>
          )}

          {infoMsg && (
            <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#0F5132]" />
              <p>{infoMsg}</p>
            </div>
          )}

          {needsProfileCompletion && currentUser ? (
            isEmailUnverifiedUser ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 space-y-1.5">
                  <p className="font-semibold">Verify your email to continue</p>
                  <p>
                    Signed in as <strong>{currentUser.email}</strong>. Security rules require verified email or phone before creating your store profile.
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={isAnyBusy}
                    onClick={handleRefreshEmailVerification}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
                  >
                    <RefreshCw className="w-4 h-4" />
                    I&apos;ve Verified — Refresh
                  </button>
                  <button
                    type="button"
                    disabled={isAnyBusy}
                    onClick={handleResendVerification}
                    className="w-full rounded-lg border border-stone-300 bg-white py-2.5 text-xs font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-50 min-h-[40px]"
                  >
                    Resend Verification Email
                  </button>
                  <button
                    type="button"
                    disabled={isAnyBusy}
                    onClick={() => void signOutUnified()}
                    className="w-full text-xs text-stone-500 hover:text-stone-900 py-1.5"
                  >
                    Sign out and use another account
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCompleteOnboarding} className="space-y-4">
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 min-w-0 truncate">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span className="truncate">Signed in as {currentUser.email || currentUser.phoneNumber}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void signOutUnified()}
                    className="text-[11px] font-medium text-emerald-950 underline shrink-0"
                  >
                    Switch
                  </button>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. MD Sayed Khan"
                    className="w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm focus:border-[#0F5132] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">Mobile Number</label>
                  <input
                    type="tel"
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="10-digit mobile number"
                    className="w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isAnyBusy}
                  className="w-full rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
                >
                  {loading ? 'Saving Profile...' : 'Save & Continue Shopping'}
                </button>
              </form>
            )
          ) : (
            <>
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={isAnyBusy}
                  className="w-full flex items-center justify-center gap-3 rounded-lg border border-stone-300 bg-white py-2.5 px-4 text-sm font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50 min-h-[44px] shadow-2xs"
                >
                  <GoogleMark />
                  {googleLoading ? 'Opening Google Account...' : 'Continue with Google'}
                </button>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-stone-200" />
                  <span className="mx-3 shrink text-[11px] font-medium uppercase tracking-wider text-stone-400">
                    or continue with
                  </span>
                  <div className="flex-grow border-t border-stone-200" />
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 bg-stone-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('otp');
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      authTab === 'otp' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Mobile OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('email');
                      setError(null);
                      setInfoMsg(null);
                    }}
                    className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      authTab === 'email' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Email &amp; Password
                  </button>
                </div>
              </div>

              <div className="mt-4">
                {authTab === 'otp' ? (
                  !hasPendingOtp ? (
                    <form onSubmit={(e) => void handleSendOtp(e, false)} className="space-y-4">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1.5">Full Name</label>
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Enter your full name"
                          className="w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm focus:border-[#0F5132] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1.5">Mobile Number</label>
                        <div className="flex">
                          <span className="inline-flex items-center px-3 rounded-l-lg border border-r-0 border-stone-300 bg-stone-50 text-xs font-mono text-stone-600">
                            +91
                          </span>
                          <input
                            type="tel"
                            required
                            value={mobile}
                            onChange={(e) => setMobile(e.target.value)}
                            placeholder="9876543210"
                            className="w-full rounded-r-lg border border-stone-300 px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none"
                          />
                        </div>
                      </div>
                      <div id={recaptchaContainerId} />
                      <button
                        type="submit"
                        disabled={isAnyBusy}
                        className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
                      >
                        <Phone className="w-4 h-4" />
                        {loading ? 'Sending OTP...' : 'Send Verification OTP'}
                      </button>
                      <p className="text-[11px] text-stone-500 text-center">
                        Invited team members using mobile OTP will activate Owner Panel access automatically after verifying.
                      </p>
                    </form>
                  ) : (
                    <form onSubmit={handleVerifyOtp} className="space-y-4">
                      <p className="text-xs text-stone-600">
                        Enter the 6-digit verification code sent to <strong>{formatPhoneE164(mobile)}</strong>.
                      </p>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1.5">6-Digit OTP</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          required
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value)}
                          placeholder="123456"
                          className="w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-center text-lg tracking-widest font-mono tabular-nums focus:border-[#0F5132] focus:outline-none"
                        />
                      </div>
                      <div id={recaptchaContainerId} />
                      <button
                        type="submit"
                        disabled={isAnyBusy}
                        className="w-full rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
                      >
                        {loading ? 'Verifying...' : 'Verify & Continue'}
                      </button>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          disabled={isAnyBusy}
                          onClick={() => void handleSendOtp(undefined, true)}
                          className="text-[#0F5132] font-medium hover:underline py-1"
                        >
                          Resend OTP
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmation(null);
                            setNativeVerificationId(null);
                            setOtpCode('');
                          }}
                          className="text-stone-600 hover:text-stone-900 py-1"
                        >
                          Change mobile number
                        </button>
                      </div>
                    </form>
                  )
                ) : (
                  <form onSubmit={handleEmailAuthSubmit} className="space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-stone-700 flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-[#0F5132]" />
                        {emailMode === 'signin' ? 'Sign in with Email' : 'Create Email Account'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode(emailMode === 'signin' ? 'signup' : 'signin');
                          setError(null);
                          setInfoMsg(null);
                        }}
                        className="text-[#0F5132] font-medium hover:underline"
                      >
                        {emailMode === 'signin' ? 'Create account' : 'Already have an account?'}
                      </button>
                    </div>
                    <input
                      type="email"
                      required
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                    />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Password (min 6 characters)"
                      className="w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                    />
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={isAnyBusy}
                        className="flex-1 rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
                      >
                        {loading
                          ? 'Please wait...'
                          : emailMode === 'signin'
                            ? 'Sign In with Email'
                            : 'Register with Email'}
                      </button>
                      {emailMode === 'signin' && (
                        <button
                          type="button"
                          disabled={isAnyBusy}
                          onClick={handlePasswordReset}
                          className="text-xs text-stone-600 hover:text-stone-900 px-2.5 py-2 whitespace-nowrap"
                        >
                          Forgot?
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </div>

              <p className="mt-4 pt-3 border-t border-stone-100 text-[11px] text-stone-500 text-center leading-relaxed">
                Invited staff, managers, and the shop owner will automatically unlock the Control Panel for {shopName} after signing in.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
