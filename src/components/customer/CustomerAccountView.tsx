import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { AlertCircle, CheckCircle2, LogOut, ShieldAlert } from 'lucide-react';
import { db } from '../../firebase';
import type { UserProfile } from '../../types';
import { OperationType, handleFirestoreError } from '../../lib/firestoreError';
import { APP_NAME } from '../../lib/format';
import { signOutUnified } from '../../lib/nativeAuth';
import { AppLogo } from '../AppLogo';
import { PWAInstallButton } from '../PWAInstallButton';

interface CustomerAccountViewProps {
  userProfile: UserProfile | null;
  shopName: string;
  isAdmin: boolean;
  roleLabel?: string;
  onRequireAuth: () => void;
  onEnterAdminPanel: () => void;
}

export const CustomerAccountView: React.FC<CustomerAccountViewProps> = ({
  userProfile,
  shopName,
  isAdmin,
  roleLabel,
  onRequireAuth,
  onEnterAdminPanel,
}) => {
  const [fullName, setFullName] = useState(userProfile?.fullName || '');
  const [mobile, setMobile] = useState(userProfile?.mobile || '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (userProfile) {
      setFullName(userProfile.fullName || '');
      setMobile(userProfile.mobile || '');
    }
  }, [userProfile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) return;
    setError(null);
    setSavedMsg(null);
    if (fullName.trim().length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (mobile.replace(/\D/g, '').length < 7) {
      setError('Please enter a valid mobile number.');
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', userProfile.uid), {
        fullName: fullName.trim().slice(0, 100),
        mobile: mobile.trim().slice(0, 20),
        updatedAt: serverTimestamp(),
      });
      setSavedMsg('Profile updated successfully.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userProfile.uid}`);
    } finally {
      setSaving(false);
    }
  };

  if (!userProfile) {
    return (
      <div className="max-w-md mx-auto my-8 rounded-2xl border border-stone-200 bg-white p-8 text-center space-y-4">
        <AppLogo size="lg" className="mx-auto" />
        <h2 className="text-lg font-semibold text-stone-900">Welcome to {APP_NAME}</h2>
        <p className="text-sm text-stone-600">
          Sign in or register with your name and mobile number to manage your profile and place pickup orders at {shopName}.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="w-full rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] min-h-[44px]"
        >
          Sign In / Register
        </button>
        <div className="pt-2">
          <PWAInstallButton variant="full" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto space-y-6 pb-24 lg:pb-12">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Account & Profile</h1>
        <p className="text-sm text-stone-500 mt-0.5">Manage your contact details for store pickup</p>
      </div>

      {userProfile.isBlocked && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Account Restricted</p>
            <p className="text-xs mt-0.5">
              Your account has been restricted by the shop owner. Contact {shopName} for assistance.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={handleSave} className="rounded-2xl border border-stone-200 bg-white p-6 space-y-4">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {savedMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{savedMsg}</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-stone-700 mb-1.5">Full Name</label>
          <input
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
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
            className="w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none"
          />
        </div>

        {userProfile.email && (
          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1.5">Email Address</label>
            <input
              type="text"
              disabled
              value={userProfile.email}
              className="w-full rounded-lg border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-sm text-stone-500"
            />
          </div>
        )}

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-lg bg-[#0F5132] py-2.5 text-sm font-medium text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
        >
          {saving ? 'Saving Changes...' : 'Save Profile Changes'}
        </button>
      </form>

      {isAdmin && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-emerald-950">
              {roleLabel && roleLabel !== 'Super Admin'
                ? `Team Panel Access · ${roleLabel}`
                : 'Authorized Shop Owner'}
            </p>
            <p className="text-xs text-emerald-800 mt-0.5">
              {roleLabel && roleLabel !== 'Super Admin'
                ? `Open ${APP_NAME} Control Panel with your assigned permissions.`
                : 'Open the Super Admin Dashboard for POS, stock, orders, team access, and reports.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onEnterAdminPanel}
            className="px-4 py-2.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold whitespace-nowrap shrink-0 hover:bg-[#0c4228]"
          >
            {roleLabel && roleLabel !== 'Super Admin' ? 'Open Control Panel' : 'Open Owner Panel'}
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <PWAInstallButton variant="full" />
        <button
          type="button"
          onClick={() => void signOutUnified()}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white py-2.5 px-4 text-sm font-medium text-stone-800 hover:bg-stone-50 min-h-[44px]"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </div>
  );
};
