import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { auth, googleProvider } from '../firebase';
import { isNativeCapacitor } from './capacitorBridge';

export interface UnifiedGoogleSignInResult {
  cancelled: boolean;
  user: User | null;
}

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
    return 'Native Google Sign-In is not configured in this APK yet. Register com.aahanshop.app with SHA-1/SHA-256 in Firebase Console, place google-services.json in android/app/, and rebuild.';
  }
  if (/\b10:\s*|\bapiexception:\s*10\b|developer_error/.test(lower)) {
    return 'Google Sign-In OAuth mismatch (Error 10: DEVELOPER_ERROR). Ensure SHA-1/SHA-256 of the APK signing keystore and com.aahanshop.app are added in Firebase Console and google-services.json is up to date.';
  }
  if (lower.includes('network') || lower.includes('network-request-failed') || /\b7:\s*|\bapiexception:\s*7\b/.test(lower)) {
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
      'Google Sign-In did not return an ID token. Verify google-services.json includes the Web OAuth client ID and matching Android SHA-1.'
    );
  }

  const firebaseCredential = GoogleAuthProvider.credential(idToken);
  const userCredential = await signInWithCredential(auth, firebaseCredential);
  return { cancelled: false, user: userCredential.user };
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
