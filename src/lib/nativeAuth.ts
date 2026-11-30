import {
  GoogleAuthProvider,
  PhoneAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import type { PluginListenerHandle } from '@capacitor/core';
import { auth, googleProvider } from '../firebase';
import { isNativeCapacitor } from './capacitorBridge';

export interface UnifiedGoogleSignInResult {
  cancelled: boolean;
  user: User | null;
}

export type NativePhoneOtpResult =
  | { mode: 'code-sent'; verificationId: string }
  | { mode: 'auto-verified'; user: User };

function getErrorText(err: unknown): { code: string; message: string } {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const message = err instanceof Error ? err.message : String(err || '');
  return { code, message };
}

function isUserCancelledGoogleError(code: string, message: string): boolean {
  const lowerCode = code.toLowerCase();
  const lowerMsg = message.toLowerCase();
  if (lowerMsg.includes('reauth')) {
    return false;
  }
  return (
    lowerCode.includes('popup-closed-by-user') ||
    lowerCode.includes('cancelled-popup-request') ||
    lowerCode.includes('canceled') ||
    lowerCode.includes('cancelled') ||
    lowerMsg.includes('popup-closed-by-user') ||
    lowerMsg.includes('user canceled') ||
    lowerMsg.includes('user cancelled') ||
    lowerMsg.includes('getcredentialcancellationexception') ||
    lowerMsg.includes('activity is cancelled') ||
    /\b12501\b/.test(message)
  );
}

function shouldRetryLegacyGoogleSignIn(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('reauth failed') ||
    lower.includes('account reauth failed') ||
    lower.includes('[16]') ||
    lower.includes('credential manager') ||
    lower.includes('getcredentialunsupportedexception') ||
    lower.includes('no credentials available') ||
    lower.includes('nocredentialexception') ||
    lower.includes('cannot find a matching credential')
  );
}

export function formatGoogleAuthError(err: unknown): string {
  const { code, message } = getErrorText(err);
  const lower = `${code} ${message}`.toLowerCase();

  if (lower.includes('will_be_overridden') || lower.includes('default_web_client_id')) {
    return 'Native Google Sign-In requires google-services.json for com.aahanshop.app in android/app/ with your APK SHA-1 and SHA-256 registered in Firebase Console.';
  }
  if (lower.includes('reauth failed') || lower.includes('[16]')) {
    return 'Google Sign-In failed ([16] Account reauth failed). Ensure google-services.json for com.aahanshop.app (with your APK SHA-1 and SHA-256 registered in Firebase Console) is included in the APK build, and verify the OAuth Consent Screen allows your account.';
  }
  if (/\b10:\s*|\bapiexception:\s*10\b|developer_error|\b12500\b/.test(lower)) {
    return 'Google Sign-In OAuth mismatch (Error 10/12500). Register the APK SHA-1 & SHA-256 fingerprints for com.aahanshop.app in Firebase Console and rebuild with the updated google-services.json.';
  }
  if (
    lower.includes('network') ||
    lower.includes('network-request-failed') ||
    /\b7:\s*|\bapiexception:\s*7\b/.test(lower)
  ) {
    return 'Network error while connecting to Google Sign-In. Check your internet connection and try again.';
  }
  if (lower.includes('account-exists-with-different-credential')) {
    return 'An account already exists with this email using a different sign-in method. Sign in with your original method first.';
  }
  if (lower.includes('user-disabled')) {
    return 'This account has been disabled in Firebase Authentication.';
  }
  if (lower.includes('no credentials available') || lower.includes('nocredentialexception')) {
    return 'No Google account was found on this device. Add a Google account in Android Settings or sign in using Email & Password or Mobile OTP.';
  }
  return message || 'Google Sign-In failed. Please try again.';
}

export async function signInWithGoogleUnified(): Promise<UnifiedGoogleSignInResult> {
  if (!isNativeCapacitor()) {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return { cancelled: false, user: cred.user };
    } catch (err) {
      const { code, message } = getErrorText(err);
      if (isUserCancelledGoogleError(code, message)) {
        return { cancelled: true, user: null };
      }
      throw err;
    }
  }

  let nativeResult;
  try {
    nativeResult = await FirebaseAuthentication.signInWithGoogle({
      skipNativeAuth: true,
      useCredentialManager: true,
    });
  } catch (err) {
    const { code, message } = getErrorText(err);
    if (isUserCancelledGoogleError(code, message)) {
      return { cancelled: true, user: null };
    }
    if (shouldRetryLegacyGoogleSignIn(message)) {
      try {
        nativeResult = await FirebaseAuthentication.signInWithGoogle({
          skipNativeAuth: true,
          useCredentialManager: false,
        });
      } catch (fallbackErr) {
        const fb = getErrorText(fallbackErr);
        if (isUserCancelledGoogleError(fb.code, fb.message)) {
          return { cancelled: true, user: null };
        }
        throw fallbackErr;
      }
    } else {
      throw err;
    }
  }

  const idToken = nativeResult?.credential?.idToken;
  if (!idToken) {
    throw new Error(
      'Google Sign-In did not return an ID token. Verify google-services.json includes the Web OAuth client ID (client_type: 3) and matching Android SHA-1.'
    );
  }

  const firebaseCredential = GoogleAuthProvider.credential(idToken);
  const userCredential = await signInWithCredential(auth, firebaseCredential);
  return { cancelled: false, user: userCredential.user };
}

export async function sendNativePhoneOtp(
  phoneE164: string,
  resend = false
): Promise<NativePhoneOtpResult> {
  const handles: PluginListenerHandle[] = [];
  let settled = false;
  let lastVerificationId = '';

  const cleanup = async () => {
    await Promise.all(
      handles.map((h) =>
        h.remove().catch(() => undefined)
      )
    );
  };

  return new Promise<NativePhoneOtpResult>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      void cleanup();
      reject(new Error('Phone verification timed out. Please check your connection and try again.'));
    }, 65000);

    const finishResolve = (res: NativePhoneOtpResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      void cleanup();
      resolve(res);
    };

    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      void cleanup();
      reject(err);
    };

    void (async () => {
      try {
        handles.push(
          await FirebaseAuthentication.addListener('phoneCodeSent', (event) => {
            lastVerificationId = event.verificationId;
            finishResolve({ mode: 'code-sent', verificationId: event.verificationId });
          })
        );

        handles.push(
          await FirebaseAuthentication.addListener('phoneVerificationFailed', (event) => {
            const err = new Error(event.message || 'Android phone verification failed.');
            (err as { code?: string }).code = event.code;
            finishReject(err);
          })
        );

        handles.push(
          await FirebaseAuthentication.addListener('phoneVerificationCompleted', async (event) => {
            if (event.verificationCode && lastVerificationId) {
              try {
                const phoneCred = PhoneAuthProvider.credential(
                  lastVerificationId,
                  event.verificationCode
                );
                const userCred = await signInWithCredential(auth, phoneCred);
                finishResolve({ mode: 'auto-verified', user: userCred.user });
              } catch (signInErr) {
                finishReject(signInErr);
              }
            } else {
              // Play Services instant verification does not expose an SMS code to sync with Web SDK.
              const instantErr = new Error('NATIVE_INSTANT_VERIFIED_NEEDS_FALLBACK');
              (instantErr as { code?: string }).code = 'auth/instant-verification-fallback';
              finishReject(instantErr);
            }
          })
        );

        await FirebaseAuthentication.signInWithPhoneNumber({
          phoneNumber: phoneE164,
          skipNativeAuth: true,
          resendCode: resend,
          timeout: 60,
        });
      } catch (err) {
        finishReject(err);
      }
    })();
  });
}

export async function verifyNativePhoneOtp(
  verificationId: string,
  otpCode: string
): Promise<User> {
  const phoneCredential = PhoneAuthProvider.credential(verificationId, otpCode.trim());
  const userCredential = await signInWithCredential(auth, phoneCredential);
  return userCredential.user;
}

export function formatPhoneAuthError(err: unknown, inNativeApp: boolean): string {
  const { code, message } = getErrorText(err);
  const lower = `${code} ${message}`.toLowerCase();

  if (lower.includes('operation-not-allowed') || lower.includes('configuration_not_found')) {
    return 'Phone authentication is not enabled yet in Firebase Console (Authentication -> Sign-in method -> Phone).';
  }
  if (lower.includes('invalid-phone-number')) {
    return 'Invalid mobile number format. Enter a valid 10-digit Indian mobile number or include country code (e.g. +91...).';
  }
  if (lower.includes('too-many-requests') || lower.includes('quota-exceeded')) {
    return 'Too many OTP requests or Firebase SMS daily quota reached. Please wait and try again later.';
  }
  if (
    lower.includes('invalid-app-credential') ||
    lower.includes('app-not-authorized') ||
    lower.includes('play integrity') ||
    lower.includes('missing-client-identifier') ||
    lower.includes('captcha-check-failed') ||
    lower.includes('unauthorized-domain')
  ) {
    return inNativeApp
      ? 'Android Phone Auth could not verify app integrity. Register BOTH SHA-1 and SHA-256 fingerprints for com.aahanshop.app in Firebase Console, enable Google Play Integrity / Phone provider, and rebuild the APK with google-services.json.'
      : 'Mobile OTP could not verify on this domain. Ensure Phone sign-in is enabled and this domain is in Firebase Authorized Domains.';
  }
  if (lower.includes('network')) {
    return 'Network error while requesting SMS OTP. Check your internet connection and try again.';
  }
  return message || 'Failed to send verification OTP. Please try again.';
}

export async function signOutUnified(): Promise<void> {
  await signOut(auth);
  if (isNativeCapacitor()) {
    try {
      await FirebaseAuthentication.signOut();
    } catch {
      // Best-effort native Credential Manager state clear
    }
  }
}
