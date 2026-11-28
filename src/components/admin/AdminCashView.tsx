import React, { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Clock } from 'lucide-react';
import type { ActorAccessContext, OfflineSale, Order } from '../../types';
import {
  formatCurrency,
  formatDateTime,
  isSameDay,
  isWithinLastDays,
  toDate,
} from '../../lib/format';
import { hasPerm } from '../../lib/permissions';
import { updateOrderByOwner } from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';

interface AdminCashViewProps {
  orders: Order[];
  offlineSales: OfflineSale[];
  actorId: string;
  access: ActorAccessContext;
}

export const AdminCashView: React.FC<AdminCashViewProps> = ({
  orders,
  offlineSales,
  actorId,
  access,
}) => {
  const actor: ActorAuditInfo = {
    uid: access.uid,
    name: access.name,
    roleLabel: access.roleLabel,
  };
  const canManageOrders = hasPerm(access, 'manageOrders');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const summary = useMemo(() => {
    const now = new Date();
    const paidOnline = orders.filter((o) => o.status === 'Completed' && o.paymentStatus === 'Paid');
    const unpaidOnline = orders.filter(
      (o) => o.paymentStatus === 'Unpaid' && !['Rejected', 'Cancelled'].includes(o.status)
    );

    const totalOnline = paidOnline.reduce((s, o) => s + o.totalAmount, 0);
    const totalOffline = offlineSales.reduce((s, o) => s + o.totalAmount, 0);

    const todayOnline = paidOnline
      .filter((o) => isSameDay(toDate(o.paidAt || o.createdAt), now))
      .reduce((s, o) => s + o.totalAmount, 0);
    const todayOffline = offlineSales
      .filter((o) => isSameDay(toDate(o.createdAt), now))
      .reduce((s, o) => s + o.totalAmount, 0);

    const weeklyOnline = paidOnline
      .filter((o) => isWithinLastDays(toDate(o.paidAt || o.createdAt), 7))
      .reduce((s, o) => s + o.totalAmount, 0);
    const weeklyOffline = offlineSales
      .filter((o) => isWithinLastDays(toDate(o.createdAt), 7))
      .reduce((s, o) => s + o.totalAmount, 0);

    const monthlyOnline = paidOnline
      .filter((o) => {
        const d = toDate(o.paidAt || o.createdAt);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((s, o) => s + o.totalAmount, 0);
    const monthlyOffline = offlineSales
      .filter((o) => {
        const d = toDate(o.createdAt);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((s, o) => s + o.totalAmount, 0);

    return {
      paidOnlineCount: paidOnline.length,
      offlineCount: offlineSales.length,
      totalOnline,
      totalOffline,
      todayCash: todayOnline + todayOffline,
      weeklyCash: weeklyOnline + weeklyOffline,
      monthlyCash: monthlyOnline + monthlyOffline,
      unpaidOnline,
      unpaidTotal: unpaidOnline.reduce((s, o) => s + o.totalAmount, 0),
    };
  }, [orders, offlineSales]);

  const paymentHistory = useMemo(() => {
    const entries: Array<{
      id: string;
      channel: 'Online Pickup' | 'Offline POS';
      reference: string;
      party: string;
      amount: number;
      date: Date;
    }> = [];

    if (historyFilter !== 'offline') {
      orders
        .filter((o) => o.status === 'Completed' && o.paymentStatus === 'Paid')
        .forEach((o) => {
          entries.push({
            id: o.id,
            channel: 'Online Pickup',
            reference: o.orderNumber,
            party: `${o.customerName} (${o.customerMobile})`,
            amount: o.totalAmount,
            date: toDate(o.paidAt || o.updatedAt || o.createdAt),
          });
        });
    }

    if (historyFilter !== 'online') {
      offlineSales.forEach((s) => {
        entries.push({
          id: s.id,
          channel: 'Offline POS',
          reference: s.saleNumber,
          party: s.customerName || 'Walk-in Cash Customer',
          amount: s.totalAmount,
          date: toDate(s.createdAt),
        });
      });
    }

    return entries.sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [orders, offlineSales, historyFilter]);

  const handleConfirmCash = async (order: Order) => {
    setConfirmingId(order.id);
    try {
      await updateOrderByOwner({
        order,
        actorId,
        actor,
        markPaid: true,
        newStatus: order.status === 'Ready for Pickup' ? 'Completed' : undefined,
      });
    } finally {
      setConfirmingId(null);
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Cash Collection</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Only completed and paid orders count toward collected revenue; online and offline records remain separate
        </p>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Completed Online ({summary.paidOnlineCount})</p>
          <p className="mt-1.5 text-xl font-bold text-[#0F5132] font-mono tabular-nums">
            {formatCurrency(summary.totalOnline)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Offline POS ({summary.offlineCount})</p>
          <p className="mt-1.5 text-xl font-bold text-[#0F5132] font-mono tabular-nums">
            {formatCurrency(summary.totalOffline)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Today&apos;s Cash Collection</p>
          <p className="mt-1.5 text-xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(summary.todayCash)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Weekly Collection (7d)</p>
          <p className="mt-1.5 text-xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(summary.weeklyCash)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Monthly Collection</p>
          <p className="mt-1.5 text-xl font-bold text-slate-900 font-mono tabular-nums">
            {formatCurrency(summary.monthlyCash)}
          </p>
        </div>
      </div>

      {/* Unpaid Online Orders */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Unpaid Online Orders ({summary.unpaidOnline.length})
            </h2>
          </div>
          <span className="text-xs font-mono font-bold text-amber-800 tabular-nums">
            Pending Cash: {formatCurrency(summary.unpaidTotal)}
          </span>
        </div>

        {summary.unpaidOnline.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">All active pickup orders are settled.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {summary.unpaidOnline.map((o) => (
              <div key={o.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-mono font-bold text-slate-900">
                    {o.orderNumber} <span className="font-sans font-medium text-amber-700">· {o.status}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {o.customerName} ({o.customerMobile}) · {formatDateTime(o.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold text-sm tabular-nums">{formatCurrency(o.totalAmount)}</span>
                  {canManageOrders && (
                    <button
                      type="button"
                      disabled={confirmingId === o.id}
                      onClick={() => handleConfirmCash(o)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0c4228] disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {confirmingId === o.id ? 'Saving...' : 'Confirm Cash'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Payment History */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Banknote className="w-4 h-4 text-[#0F5132]" />
            <h2 className="text-sm font-semibold text-slate-900">Collected Cash Payment History</h2>
          </div>

          <div className="inline-flex p-1 bg-slate-100 rounded-lg self-start">
            {(['all', 'online', 'offline'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setHistoryFilter(f)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                  historyFilter === f ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {f === 'all' ? 'All Cash' : f === 'online' ? 'Online Orders' : 'Offline POS'}
              </button>
            ))}
          </div>
        </div>

        {paymentHistory.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">No collected cash transactions yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 uppercase">
                  <th className="py-2.5 px-4">Date &amp; Time</th>
                  <th className="py-2.5 px-4">Channel</th>
                  <th className="py-2.5 px-4">Reference</th>
                  <th className="py-2.5 px-4">Customer</th>
                  <th className="py-2.5 px-4 text-right">Cash Collected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paymentHistory.map((row) => (
                  <tr key={`${row.channel}-${row.id}`} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap font-mono tabular-nums">
                      {formatDateTime(row.date)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-800">{row.channel}</td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#0F5132]">{row.reference}</td>
                    <td className="py-2.5 px-4 text-slate-700">{row.party}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {formatCurrency(row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
