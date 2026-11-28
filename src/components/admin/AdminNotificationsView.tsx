import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { getToken } from 'firebase/messaging';
import { AlertTriangle, Bell, BellRing, Check, CheckCheck, Info, PackageX, ShoppingBag } from 'lucide-react';
import { db, firebaseDiagnostics, getFirebaseMessaging } from '../../firebase';
import type { ActorAccessContext, AppNotification } from '../../types';
import { OperationType, handleFirestoreError } from '../../lib/firestoreError';
import { formatDateTime } from '../../lib/format';
import { touchMemberLastActive } from '../../lib/teamOperations';

interface AdminNotificationsViewProps {
  notifications: AppNotification[];
  ownerUid: string;
  access?: ActorAccessContext;
}

export const AdminNotificationsView: React.FC<AdminNotificationsViewProps> = ({
  notifications,
  ownerUid,
  access,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [fcmStatus, setFcmStatus] = useState<string | null>(null);
  const [enablingPush, setEnablingPush] = useState(false);

  const visible = filter === 'unread' ? notifications.filter((n) => !n.isRead) : notifications;
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markRead = async (id: string) => {
    try {
      await updateDoc(doc(db, 'notifications', id), { isRead: true });
      if (access) void touchMemberLastActive(access.uid);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
    }
  };

  const markAllRead = async () => {
    const unread = notifications.filter((n) => !n.isRead);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      unread.slice(0, 400).forEach((n) => {
        batch.update(doc(db, 'notifications', n.id), { isRead: true });
      });
      await batch.commit();
      if (access) void touchMemberLastActive(access.uid);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'notifications');
    }
  };

  const handleEnablePush = async () => {
    setFcmStatus(null);
    setEnablingPush(true);
    try {
      if (typeof Notification === 'undefined') {
        setFcmStatus('Browser notifications are not supported on this device.');
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setFcmStatus('Notification permission was denied in the browser.');
        return;
      }
      const messaging = await getFirebaseMessaging();
      if (!messaging) {
        setFcmStatus('Firebase Cloud Messaging is not supported in this browser context.');
        return;
      }
      const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
      if (!vapidKey) {
        setFcmStatus(
          'Browser permission granted for local alerts. To enable background FCM Web Push tokens, set VITE_FIREBASE_VAPID_KEY from Firebase Console -> Project Settings -> Cloud Messaging.'
        );
        return;
      }
      const swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
      const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: swReg });
      if (token) {
        await setDoc(
          doc(db, 'users', ownerUid),
          {
            fcmToken: token,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        setFcmStatus('Firebase Cloud Messaging push token registered successfully.');
      }
    } catch (err: unknown) {
      setFcmStatus(err instanceof Error ? err.message : 'Unable to register FCM push token.');
    } finally {
      setEnablingPush(false);
    }
  };

  const getIcon = (type: AppNotification['type']) => {
    if (type === 'new_order') return <ShoppingBag className="w-4 h-4 text-[#0F5132]" />;
    if (type === 'order_cancelled') return <AlertTriangle className="w-4 h-4 text-amber-700" />;
    if (type === 'out_of_stock') return <PackageX className="w-4 h-4 text-red-700" />;
    if (type === 'low_stock') return <AlertTriangle className="w-4 h-4 text-amber-700" />;
    return <Info className="w-4 h-4 text-slate-600" />;
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Live Notifications</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Real-time alerts for new pickup orders, cancellations, low stock, and out-of-stock products
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            disabled={enablingPush}
            onClick={handleEnablePush}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <BellRing className="w-4 h-4 text-[#0F5132]" />
            {enablingPush ? 'Configuring...' : 'Enable Push Notifications'}
          </button>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllRead}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0c4228]"
            >
              <CheckCheck className="w-4 h-4" />
              Mark All Read ({unreadCount})
            </button>
          )}
        </div>
      </div>

      {fcmStatus && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
          {fcmStatus}
        </div>
      )}

      {!firebaseDiagnostics.hasVapidKey && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
          <strong>FCM Push Configuration Note:</strong> Live in-dashboard notifications work immediately via Cloud Firestore real-time sync. For background OS push notifications via Firebase Cloud Messaging, add <code className="font-mono">VITE_FIREBASE_VAPID_KEY</code> in Secrets and deploy <code className="font-mono">functions/src/index.ts</code>.
        </div>
      )}

      <div className="inline-flex p-1 bg-slate-100 rounded-lg">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
            filter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          All ({notifications.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
            filter === 'unread' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {visible.length === 0 ? (
          <div className="p-10 text-center">
            <Bell className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-500">No notifications in this view.</p>
          </div>
        ) : (
          visible.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex items-start justify-between gap-4 ${n.isRead ? 'bg-white' : 'bg-emerald-50/40'}`}
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                  {getIcon(n.type)}
                </div>
                <div>
                  <p className={`text-sm ${n.isRead ? 'font-medium text-slate-800' : 'font-bold text-slate-900'}`}>
                    {n.title}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                  <p className="text-[11px] text-slate-400 mt-1 font-mono">{formatDateTime(n.createdAt)}</p>
                </div>
              </div>

              {!n.isRead && (
                <button
                  type="button"
                  onClick={() => markRead(n.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  Read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
