import React, { useMemo, useState } from 'react';
import { Check, Clock, PackageCheck, ShoppingBag, X } from 'lucide-react';
import type { Order, OrderStatus, Product, ShopSettings } from '../../types';
import {
  getDisplayOrderItemName,
  getDisplayUnitLabel,
  type ShopLanguage,
} from '../../lib/bilingualDisplay';
import { formatCurrency, formatDateTime } from '../../lib/format';
import { formatReadableFirebaseError } from '../../lib/productUnits';
import { cancelCustomerOrder } from '../../lib/storeOperations';

interface CustomerOrdersViewProps {
  orders: Order[];
  products: Product[];
  shop: ShopSettings;
  language: ShopLanguage;
  isSignedIn: boolean;
  onRequireAuth: () => void;
}

const PROGRESS_STEPS: OrderStatus[] = ['Pending', 'Accepted', 'Preparing', 'Ready for Pickup', 'Completed'];

export const CustomerOrdersView: React.FC<CustomerOrdersViewProps> = ({
  orders,
  products,
  shop,
  language,
  isSignedIn,
  onRequireAuth,
}) => {
  const [tab, setTab] = useState<'current' | 'previous'>('current');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const allowCancel = shop.orderSettings?.allowCustomerCancelPending !== false;
  const isBn = language === 'bn';

  const currentOrders = useMemo(
    () => orders.filter((o) => !['Completed', 'Rejected', 'Cancelled'].includes(o.status)),
    [orders]
  );

  const previousOrders = useMemo(
    () => orders.filter((o) => ['Completed', 'Rejected', 'Cancelled'].includes(o.status)),
    [orders]
  );

  const activeList = tab === 'current' ? currentOrders : previousOrders;

  const handleCancel = async (order: Order) => {
    setError(null);
    setCancellingId(order.id);
    try {
      await cancelCustomerOrder(order);
      setSelectedOrder(null);
    } catch (err: unknown) {
      setError(formatReadableFirebaseError(err));
    } finally {
      setCancellingId(null);
    }
  };

  if (!isSignedIn) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center max-w-lg mx-auto my-8">
        <PackageCheck className="w-10 h-10 text-[#0F5132] mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-stone-900">
          {isBn ? 'আপনার অর্ডার দেখতে সাইন ইন করুন' : 'Sign in to view your orders'}
        </h2>
        <p className="mt-1.5 text-sm text-stone-600">
          {isBn
            ? 'পিকআপের অবস্থা দেখুন এবং আগের কেনাকাটার তালিকা পর্যালোচনা করুন।'
            : 'Track pickup readiness, inspect itemized receipts, and view your past purchases.'}
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="mt-5 px-5 py-2.5 rounded-lg bg-[#0F5132] text-white text-sm font-medium hover:bg-[#0c4228]"
        >
          {isBn ? 'সাইন ইন / রেজিস্টার' : 'Sign In / Register'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-24 lg:pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">{isBn ? 'আমার অর্ডার' : 'My Orders'}</h1>
          <p className="text-sm text-stone-500 mt-0.5">
            {isBn
              ? `${shop.shopName}-এ পিকআপের অবস্থা দেখুন`
              : `Track live store pickup status from ${shop.shopName}`}
          </p>
        </div>

        <div className="inline-flex p-1 bg-stone-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('current')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'current' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {isBn ? `চলতি অর্ডার (${currentOrders.length})` : `Current Orders (${currentOrders.length})`}
          </button>
          <button
            type="button"
            onClick={() => setTab('previous')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'previous' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            {isBn ? `আগের অর্ডার (${previousOrders.length})` : `Previous Orders (${previousOrders.length})`}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">{error}</div>
      )}

      {activeList.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center">
          <ShoppingBag className="w-10 h-10 text-stone-300 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-stone-900">
            {tab === 'current'
              ? isBn
                ? 'কোনো চলতি পিকআপ অর্ডার নেই'
                : 'No active pickup orders'
              : isBn
                ? 'এখনো কোনো আগের অর্ডার নেই'
                : 'No previous orders yet'}
          </h3>
          <p className="mt-1 text-sm text-stone-500">
            {isBn
              ? 'দোকান থেকে পিকআপ অর্ডার করলে এখানে তার লাইভ আপডেট দেখা যাবে।'
              : 'When you place a store pickup order, its status will update live here.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {activeList.map((order) => {
            const stepIndex = PROGRESS_STEPS.indexOf(order.status);
            const isTerminalNegative = order.status === 'Rejected' || order.status === 'Cancelled';

            return (
              <div
                key={order.id}
                className="rounded-2xl border border-stone-200 bg-white p-5 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-mono font-semibold text-[#0F5132] tabular-nums">
                        {order.orderNumber}
                      </p>
                      <p className="text-xs text-stone-500 mt-0.5">{formatDateTime(order.createdAt)}</p>
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        order.status === 'Completed' || order.status === 'Ready for Pickup'
                          ? 'text-emerald-800'
                          : isTerminalNegative
                            ? 'text-red-700'
                            : 'text-amber-800'
                      }`}
                    >
                      {order.status}
                    </span>
                  </div>

                  {/* Stepper for active/completed flow */}
                  {!isTerminalNegative && (
                    <div className="pt-1">
                      <div className="flex items-center justify-between gap-1">
                        {PROGRESS_STEPS.map((step, i) => {
                          const done = stepIndex >= i;
                          return (
                            <div key={step} className="flex-1 flex flex-col items-center gap-1">
                              <div
                                className={`w-full h-1.5 rounded-full ${
                                  done ? 'bg-[#0F5132]' : 'bg-stone-200'
                                }`}
                              />
                              <span className="text-[10px] text-stone-500 text-center leading-tight hidden sm:block">
                                {step}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="border-t border-stone-100 pt-3 space-y-1.5 text-xs text-stone-700">
                    {order.items.slice(0, 3).map((item, idx) => (
                      <div key={idx} className="flex justify-between gap-2">
                        <span className="truncate">
                          {getDisplayOrderItemName(item, products, language)} × {item.quantity}{' '}
                          {getDisplayUnitLabel(item.unitLabel || item.unit, language)}
                        </span>
                        <span className="font-mono tabular-nums shrink-0">
                          {formatCurrency(item.lineTotal)}
                        </span>
                      </div>
                    ))}
                    {order.items.length > 3 && (
                      <p className="text-stone-400">+{order.items.length - 3} more items</p>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-stone-100 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-stone-500">
                      {order.deliveryMethod} · {order.paymentStatus}
                    </p>
                    <p className="text-base font-bold text-stone-900 font-mono tabular-nums">
                      {formatCurrency(order.totalAmount)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {order.status === 'Pending' && allowCancel && (
                      <button
                        type="button"
                        disabled={cancellingId === order.id}
                        onClick={() => handleCancel(order)}
                        className="px-3 py-2 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 min-h-[38px]"
                      >
                        {cancellingId === order.id ? (isBn ? 'বাতিল হচ্ছে...' : 'Cancelling...') : isBn ? 'বাতিল' : 'Cancel'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedOrder(order)}
                      className="px-3.5 py-2 rounded-lg border border-stone-200 text-xs font-medium text-stone-800 hover:bg-stone-50 min-h-[38px]"
                    >
                      {isBn ? 'বিস্তারিত' : 'Details'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Order Detail Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-stone-200 shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-stone-100">
              <div>
                <h3 className="text-base font-bold text-stone-900 font-mono tabular-nums">
                  {selectedOrder.orderNumber}
                </h3>
                <p className="text-xs text-stone-500">{formatDateTime(selectedOrder.createdAt)}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-2 text-stone-500 hover:text-stone-900 rounded-lg"
                aria-label="Close order details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              <div className="flex items-center justify-between rounded-xl bg-stone-50 border border-stone-200 p-3.5 text-xs">
                <div className="flex items-center gap-2 font-medium text-stone-800">
                  {selectedOrder.status === 'Completed' ? (
                    <Check className="w-4 h-4 text-[#0F5132]" />
                  ) : (
                    <Clock className="w-4 h-4 text-amber-700" />
                  )}
                  <span>Status: {selectedOrder.status}</span>
                </div>
                <span className="font-semibold text-stone-700">
                  Cash Payment: {selectedOrder.paymentStatus}
                </span>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
                  {isBn ? 'পণ্য তালিকা' : 'Items'}
                </h4>
                <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl overflow-hidden">
                  {selectedOrder.items.map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between px-4 py-3 text-sm">
                      <div>
                        <p className="font-medium text-stone-900">
                          {getDisplayOrderItemName(item, products, language)}
                        </p>
                        <p className="text-xs text-stone-500 font-mono tabular-nums">
                          {item.quantity} × {getDisplayUnitLabel(item.unitLabel || item.unit, language)} @{' '}
                          {formatCurrency(item.sellingPrice)}
                        </p>
                      </div>
                      <span className="font-mono font-semibold tabular-nums text-stone-900">
                        {formatCurrency(item.lineTotal)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {selectedOrder.note && (
                <div className="text-xs text-stone-600">
                  <strong>{isBn ? 'আপনার নোট:' : 'Your Note:'}</strong> {selectedOrder.note}
                </div>
              )}

              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-1">
                <p className="font-semibold">SHOP PICKUP ONLY — {shop.shopName}</p>
                <p>{shop.address} · Contact: {shop.contact}</p>
                <p>Payment must be made in cash when collecting your order.</p>
                {shop.pickupInstructions?.trim() && (
                  <p className="pt-0.5 text-amber-900">{shop.pickupInstructions}</p>
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-stone-100 flex items-center justify-between bg-stone-50">
              <div>
                <p className="text-xs text-stone-500">{isBn ? 'সর্বমোট' : 'Order Total'}</p>
                <p className="text-lg font-bold text-stone-900 font-mono tabular-nums">
                  {formatCurrency(selectedOrder.totalAmount)}
                </p>
              </div>
              {selectedOrder.status === 'Pending' && allowCancel && (
                <button
                  type="button"
                  disabled={cancellingId === selectedOrder.id}
                  onClick={() => handleCancel(selectedOrder)}
                  className="px-4 py-2 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50"
                >
                  {cancellingId === selectedOrder.id
                    ? isBn
                      ? 'বাতিল হচ্ছে...'
                      : 'Cancelling...'
                    : isBn
                      ? 'পেন্ডিং অর্ডার বাতিল করুন'
                      : 'Cancel Pending Order'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
