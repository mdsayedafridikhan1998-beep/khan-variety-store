import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, PackageCheck, RotateCcw, Search, X } from 'lucide-react';
import type { ActorAccessContext, Order, OrderStatus, ShopSettings } from '../../types';
import { downloadOrderSlipPDF, formatCurrency, formatDateTime } from '../../lib/format';
import { formatReadableFirebaseError } from '../../lib/productUnits';
import { hasPerm } from '../../lib/permissions';
import { updateOrderByOwner } from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';

interface AdminOrdersViewProps {
  orders: Order[];
  shop: ShopSettings;
  actorId: string;
  access: ActorAccessContext;
}

const ORDER_FILTERS: Array<'All' | OrderStatus> = [
  'All',
  'Pending',
  'Accepted',
  'Preparing',
  'Ready for Pickup',
  'Completed',
  'Rejected',
  'Cancelled',
];

export const AdminOrdersView: React.FC<AdminOrdersViewProps> = ({
  orders,
  shop,
  actorId,
  access,
}) => {
  const actor: ActorAuditInfo = {
    uid: access.uid,
    name: access.name,
    roleLabel: access.roleLabel,
  };
  const canManageOrders = hasPerm(access, 'manageOrders');
  const [statusFilter, setStatusFilter] = useState<'All' | OrderStatus>('All');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'All' && o.status !== statusFilter) return false;
      if (
        q &&
        !o.orderNumber.toLowerCase().includes(q) &&
        !o.customerName.toLowerCase().includes(q) &&
        !o.customerMobile.includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [orders, statusFilter, search]);

  const runAction = async (
    order: Order,
    opts: { newStatus?: OrderStatus; markPaid?: boolean; restockItems?: boolean }
  ) => {
    setError(null);
    setBusyId(order.id);
    try {
      await updateOrderByOwner({ order, actorId, actor, shopSettings: shop, ...opts });
      if (detailOrder?.id === order.id) {
        setDetailOrder(null);
      }
    } catch (err: unknown) {
      setError(formatReadableFirebaseError(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Online Pickup Orders</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Accept, prepare, mark ready for shop pickup, confirm cash payment, and complete orders
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">{error}</div>
      )}

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Order ID, customer name, or mobile..."
            className="w-full rounded-lg border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {ORDER_FILTERS.map((st) => {
          const count = st === 'All' ? orders.length : orders.filter((o) => o.status === st).length;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] ${
                statusFilter === st
                  ? 'bg-[#0F5132] text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {st} ({count})
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <PackageCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-700">No orders in this status</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((order) => {
            const isBusy = busyId === order.id;
            return (
              <div
                key={order.id}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="text-sm font-mono font-bold text-[#0F5132] tabular-nums">
                        {order.orderNumber}
                      </span>
                      <span className="text-xs font-semibold text-slate-800">{order.status}</span>
                      <span
                        className={`text-xs font-semibold ${
                          order.paymentStatus === 'Paid' ? 'text-emerald-800' : 'text-amber-700'
                        }`}
                      >
                        Cash: {order.paymentStatus}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      {order.customerName} · <span className="font-mono">{order.customerMobile}</span> ·{' '}
                      {formatDateTime(order.createdAt)}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-lg font-bold text-slate-900 font-mono tabular-nums">
                      {formatCurrency(order.totalAmount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => downloadOrderSlipPDF(order, shop)}
                      className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                      title="Download Pickup Slip PDF"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailOrder(order)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      Items ({order.items.length})
                    </button>
                  </div>
                </div>

                {/* Items summary line */}
                <div className="text-xs text-slate-600 border-t border-slate-100 pt-3 flex flex-wrap gap-x-4 gap-y-1">
                  {order.items.map((it, idx) => (
                    <span key={idx}>
                      {it.productName} × {it.quantity} {it.unitLabel || it.unit}
                    </span>
                  ))}
                  {order.note && <span className="text-amber-800">Note: &ldquo;{order.note}&rdquo;</span>}
                </div>

                {/* Owner Action Bar */}
                {canManageOrders && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  {order.status === 'Pending' && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runAction(order, { newStatus: 'Accepted' })}
                        className="px-3.5 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0c4228] disabled:opacity-50"
                      >
                        Accept Order
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runAction(order, { newStatus: 'Rejected', restockItems: true })}
                        className="px-3.5 py-2 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-50"
                      >
                        Reject &amp; Restock
                      </button>
                    </>
                  )}

                  {order.status === 'Accepted' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => runAction(order, { newStatus: 'Preparing' })}
                      className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
                    >
                      Start Preparing
                    </button>
                  )}

                  {order.status === 'Preparing' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => runAction(order, { newStatus: 'Ready for Pickup' })}
                      className="px-3.5 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0c4228] disabled:opacity-50"
                    >
                      Mark Ready for Pickup
                    </button>
                  )}

                  {order.paymentStatus === 'Unpaid' &&
                    !['Rejected', 'Cancelled'].includes(order.status) && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runAction(order, { markPaid: true })}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-700/30 bg-emerald-50 text-emerald-900 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Confirm Cash Received
                      </button>
                    )}

                  {['Accepted', 'Preparing', 'Ready for Pickup'].includes(order.status) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        runAction(order, {
                          newStatus: 'Completed',
                          markPaid: order.paymentStatus === 'Unpaid',
                        })
                      }
                      className="px-3.5 py-2 rounded-lg bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0c4228] disabled:opacity-50"
                    >
                      {order.paymentStatus === 'Paid' ? 'Complete Order' : 'Confirm Cash & Complete'}
                    </button>
                  )}

                  {(order.status === 'Cancelled' || order.status === 'Rejected') && !order.restocked && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => runAction(order, { restockItems: true })}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restock Cancelled Items
                    </button>
                  )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Order Detail Modal */}
      {detailOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold font-mono text-slate-900">{detailOrder.orderNumber}</h3>
                <p className="text-xs text-slate-500">
                  {detailOrder.customerName} ({detailOrder.customerMobile})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrder(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 max-h-[65vh] overflow-y-auto">
              {detailOrder.items.map((item, idx) => (
                <div key={idx} className="flex justify-between text-sm border-b border-slate-100 pb-2">
                  <div>
                    <p className="font-medium text-slate-900">{item.productName}</p>
                    <p className="text-xs text-slate-500 font-mono">
                      {item.quantity} × {item.unitLabel || item.unit} @ {formatCurrency(item.sellingPrice)}
                    </p>
                  </div>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatCurrency(item.lineTotal)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between pt-2 font-bold text-base">
                <span>Total (Cash Only)</span>
                <span className="font-mono tabular-nums">{formatCurrency(detailOrder.totalAmount)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
