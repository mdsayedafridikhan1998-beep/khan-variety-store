import React, { useEffect, useRef, useState } from 'react';
import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  type ConfirmationResult,
  type User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { AlertCircle, CheckCircle2, Phone, ShieldCheck, X } from 'lucide-react';
import { auth, db, googleProvider } from '../firebase';
import { OperationType, handleFirestoreError } from '../lib/firestoreError';
import { APP_NAME } from '../lib/format';
import { AppLogo } from './AppLogo';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  needsProfileCompletion: boolean;
  shopName: string;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  needsProfileCompletion,
  shopName,
}) => {
  const [authTab, setAuthTab] = useState<'otp' | 'google'>('otp');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const formatPhoneE164 = (raw: string) => {
    const cleaned = raw.replace(/\s+/g, '');
    if (cleaned.startsWith('+')) return cleaned;
    const digits = cleaned.replace(/\D/g, '');
    return `+91${digits}`;
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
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

    setLoading(true);
    try {
      if (!recaptchaRef.current) {
        recaptchaRef.current = new RecaptchaVerifier(auth, recaptchaContainerId, {
          size: 'invisible',
        });
      }
      const phoneE164 = formatPhoneE164(mobile);
      const result = await signInWithPhoneNumber(auth, phoneE164, recaptchaRef.current);
      setConfirmation(result);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const message = err instanceof Error ? err.message : String(err);
      if (
        code.includes('operation-not-allowed') ||
        code.includes('invalid-app-credential') ||
        code.includes('captcha-check-failed') ||
        message.includes('CONFIGURATION_NOT_FOUND')
      ) {
        setPhoneAuthMissingHint(true);
        setError(
          'Mobile OTP is not yet enabled in Firebase Console (Authentication -> Sign-in method -> Phone). You can sign in immediately with Google below and save your mobile number.'
        );
      } else {
        setError(message);
      }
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
    if (!confirmation) return;
    setError(null);
    if (otpCode.trim().length < 6) {
      setError('Enter the 6-digit OTP code sent to your mobile.');
      return;
    }
    setLoading(true);
    try {
      const cred = await confirmation.confirm(otpCode.trim());
      await saveCustomerProfile(cred.user);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Invalid OTP code.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      // App.tsx listener will detect if profile exists or needs completion
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const saveCustomerProfile = async (targetUser: User) => {
    const cleanName = fullName.trim().slice(0, 100);
    const cleanMobile = mobile.trim().slice(0, 20);
    if (cleanName.length < 2) {
      throw new Error('Please enter your full name.');
    }
    if (cleanMobile.replace(/\D/g, '').length < 7) {
      throw new Error('Please enter a valid mobile number.');
    }
    try {
      await setDoc(doc(db, 'users', targetUser.uid), {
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-stone-200 shadow-xl overflow-hidden">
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

        <div className="p-6">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <div>
                <p>{error}</p>
                {phoneAuthMissingHint && (
                  <button
                    type="button"
                    onClick={() => setAuthTab('google')}
                    className="mt-2 font-semibold underline text-red-900"
                  >
                    Switch to instant Google Sign-In
                  </button>
                )}
              </div>
            </div>
          )}

          {needsProfileCompletion && currentUser ? (
            <form onSubmit={handleCompleteOnboarding} className="space-y-4">
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Signed in as {currentUser.email || currentUser.phoneNumber}</span>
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
                disabled={loading}
                className="w-full rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
              >
                {loading ? 'Saving Profile...' : 'Save & Continue Shopping'}
              </button>
            </form>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-1 p-1 bg-stone-100 rounded-lg mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('otp');
                    setError(null);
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
                    setAuthTab('google');
                    setError(null);
                  }}
                  className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    authTab === 'google' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Google / Team Login
                </button>
              </div>

              {authTab === 'otp' ? (
                !confirmation ? (
                  <form onSubmit={handleSendOtp} className="space-y-4">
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
                      disabled={loading}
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
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
                    >
                      {loading ? 'Verifying...' : 'Verify & Create Account'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmation(null)}
                      className="w-full text-xs text-stone-600 hover:text-stone-900 py-1"
                    >
                      Change mobile number
                    </button>
                  </form>
                )
              ) : (
                <div className="space-y-4">
                  <p className="text-xs text-stone-600 leading-relaxed">
                    Sign in securely with Google to {APP_NAME}. Invited staff, managers, and the shop owner will automatically unlock the Control Panel for {shopName}.
                  </p>
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-3 rounded-lg border border-stone-300 bg-white py-2.5 px-4 text-sm font-medium text-stone-900 hover:bg-stone-50 disabled:opacity-50 min-h-[44px]"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#0F5132]" />
                    {loading ? 'Connecting...' : 'Continue with Google'}
                  </button>
                </div>
              )}

              <div className="mt-5 pt-4 border-t border-stone-100 text-center">
                <button
                  type="button"
                  onClick={() => setAuthTab(authTab === 'otp' ? 'google' : 'otp')}
                  className="text-xs text-stone-500 hover:text-stone-800"
                >
                  {authTab === 'otp'
                    ? 'Prefer Google Sign-In or Owner / Team Login?'
                    : 'Register or activate invite using Mobile OTP instead'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
