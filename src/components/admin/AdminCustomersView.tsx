import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Ban, CheckCircle2, Search, UserCheck, X } from 'lucide-react';
import { db } from '../../firebase';
import type { ActorAccessContext, Order, UserProfile } from '../../types';
import { OperationType, handleFirestoreError } from '../../lib/firestoreError';
import { formatCurrency, formatDateTime } from '../../lib/format';
import { recordAuditLog, touchMemberLastActive } from '../../lib/teamOperations';

interface AdminCustomersViewProps {
  customers: UserProfile[];
  orders: Order[];
  access: ActorAccessContext;
}

export const AdminCustomersView: React.FC<AdminCustomersViewProps> = ({
  customers,
  orders,
  access,
}) => {
  const [search, setSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<UserProfile | null>(null);
  const [togglingUid, setTogglingUid] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (c.role === 'admin') return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      );
    });
  }, [customers, search]);

  const getCustomerStats = (uid: string) => {
    const custOrders = orders.filter((o) => o.customerId === uid);
    const spent = custOrders
      .filter((o) => o.status === 'Completed' && o.paymentStatus === 'Paid')
      .reduce((s, o) => s + o.totalAmount, 0);
    return { count: custOrders.length, spent, orders: custOrders };
  };

  const handleToggleBlock = async (cust: UserProfile) => {
    setTogglingUid(cust.uid);
    try {
      const nextBlocked = !cust.isBlocked;
      await updateDoc(doc(db, 'users', cust.uid), {
        isBlocked: nextBlocked,
        updatedAt: serverTimestamp(),
      });
      void recordAuditLog({
        actor: { uid: access.uid, name: access.name, roleLabel: access.roleLabel },
        action: 'CUSTOMER_BLOCK_TOGGLED',
        summary: `${nextBlocked ? 'Blocked' : 'Unblocked'} customer ${cust.fullName} (${cust.mobile})`,
        targetId: cust.uid,
        targetName: cust.fullName,
      });
      void touchMemberLastActive(access.uid);
      if (selectedCustomer?.uid === cust.uid) {
        setSelectedCustomer({ ...cust, isBlocked: nextBlocked });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${cust.uid}`);
    } finally {
      setTogglingUid(null);
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Customer Directory</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Search registered customers by name or mobile number, inspect order history, or block/unblock access
        </p>
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search customer name or mobile number..."
          className="w-full rounded-lg border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-10 text-center text-xs text-slate-500">No customers found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 uppercase">
                  <th className="py-3 px-4">Customer Name</th>
                  <th className="py-3 px-4">Mobile</th>
                  <th className="py-3 px-4 text-right">Orders</th>
                  <th className="py-3 px-4 text-right">Paid Spend</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((c) => {
                  const st = getCustomerStats(c.uid);
                  return (
                    <tr key={c.uid} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{c.fullName}</p>
                        {c.email && <p className="text-[11px] text-slate-500">{c.email}</p>}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700">{c.mobile}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{st.count}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                        {formatCurrency(st.spent)}
                      </td>
                      <td className="py-3 px-4">
                        {c.isBlocked ? (
                          <span className="text-red-700 font-semibold">Blocked</span>
                        ) : (
                          <span className="text-emerald-800 font-medium">Active</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedCustomer(c)}
                            className="px-2.5 py-1.5 rounded border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            History
                          </button>
                          <button
                            type="button"
                            disabled={togglingUid === c.uid}
                            onClick={() => handleToggleBlock(c)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded border text-xs font-medium ${
                              c.isBlocked
                                ? 'border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                                : 'border-red-200 text-red-700 hover:bg-red-50'
                            }`}
                          >
                            {c.isBlocked ? (
                              <>
                                <UserCheck className="w-3.5 h-3.5" /> Unblock
                              </>
                            ) : (
                              <>
                                <Ban className="w-3.5 h-3.5" /> Block
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Customer Detail & Order History Modal */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">{selectedCustomer.fullName}</h3>
                <p className="text-xs text-slate-500 font-mono">{selectedCustomer.mobile}</p>
              </div>
              <button type="button" onClick={() => setSelectedCustomer(null)} className="p-1.5 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
                <span>
                  Status:{' '}
                  <strong className={selectedCustomer.isBlocked ? 'text-red-700' : 'text-emerald-800'}>
                    {selectedCustomer.isBlocked ? 'Blocked' : 'Active'}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => handleToggleBlock(selectedCustomer)}
                  className="font-semibold underline text-slate-800"
                >
                  {selectedCustomer.isBlocked ? 'Unblock Customer' : 'Block Customer'}
                </button>
              </div>

              <h4 className="text-xs font-semibold text-slate-500 uppercase">Order History</h4>
              {getCustomerStats(selectedCustomer.uid).orders.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No orders placed yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {getCustomerStats(selectedCustomer.uid).orders.map((o) => (
                    <div key={o.id} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-mono font-bold text-[#0F5132]">{o.orderNumber}</p>
                        <p className="text-slate-500">{formatDateTime(o.createdAt)}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono font-bold text-slate-900 tabular-nums">
                          {formatCurrency(o.totalAmount)}
                        </p>
                        <p className="text-slate-600 inline-flex items-center gap-1">
                          {o.status === 'Completed' && <CheckCircle2 className="w-3 h-3 text-[#0F5132]" />}
                          {o.status}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
