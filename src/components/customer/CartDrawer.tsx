import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Minus, Plus, ShoppingBag, Store, Trash2, X } from 'lucide-react';
import type { CartItem, ShopSettings, UserProfile } from '../../types';
import {
  getDisplayProductName,
  getDisplayUnitLabel,
  type ShopLanguage,
} from '../../lib/bilingualDisplay';
import { formatCurrency } from '../../lib/format';
import {
  computeCartSubtotal,
  formatReadableFirebaseError,
  getCartItemKey,
  getMaxPurchasablePacks,
  resolveProductUnitSelection,
} from '../../lib/productUnits';
import { placeCustomerOrder } from '../../lib/storeOperations';
import { StoreImage } from '../StoreImage';

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  cart: CartItem[];
  resolvedImages?: Record<string, string>;
  shop: ShopSettings;
  userProfile: UserProfile | null;
  language: ShopLanguage;
  onUpdateQty: (productId: string, qty: number, unitOptionId?: string) => void;
  onRemoveItem: (productId: string, unitOptionId?: string) => void;
  onClearCart: () => void;
  onRequireAuth: () => void;
  onOrderSuccess: (orderNumber: string) => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  onClose,
  cart,
  resolvedImages = {},
  shop,
  userProfile,
  language,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onRequireAuth,
  onOrderSuccess,
}) => {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placedOrderNumber, setPlacedOrderNumber] = useState<string | null>(null);

  if (!isOpen) return null;

  const isBn = language === 'bn';
  const subtotal = computeCartSubtotal(cart);
  const minOrderAmount = shop.orderSettings?.minOrderAmount || 0;
  const belowMinOrder = minOrderAmount > 0 && subtotal < minOrderAmount;

  const handleCheckout = async () => {
    setError(null);
    if (!userProfile) {
      onRequireAuth();
      return;
    }
    if (userProfile.isBlocked) {
      setError('Your account is currently blocked from placing orders. Please contact the store.');
      return;
    }
    if (!shop.isOpen) {
      setError('The store is currently closed for online pickup orders.');
      return;
    }
    if (belowMinOrder) {
      setError(`Minimum pickup order amount is ${formatCurrency(minOrderAmount)}.`);
      return;
    }
    setSubmitting(true);
    try {
      const result = await placeCustomerOrder({
        customerId: userProfile.uid,
        customerName: userProfile.fullName,
        customerMobile: userProfile.mobile,
        cartItems: cart,
        note,
        shopSettings: shop,
      });
      setPlacedOrderNumber(result.orderNumber);
      setNote('');
      onClearCart();
    } catch (err: unknown) {
      setError(formatReadableFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-md bg-white h-full flex flex-col border-l border-stone-200 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-[#0F5132]" />
            <h2 className="text-base font-semibold text-stone-900">
              {isBn ? 'আপনার পিকআপ কার্ট' : 'Your Pickup Cart'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setPlacedOrderNumber(null);
              setError(null);
              onClose();
            }}
            className="p-2 text-stone-500 hover:text-stone-900 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="Close cart"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {placedOrderNumber ? (
          <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-100 text-[#0F5132] flex items-center justify-center mb-4">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-bold text-stone-900">
              {isBn ? 'অর্ডার সফলভাবে সম্পন্ন হয়েছে' : 'Order Placed Successfully'}
            </h3>
            <p className="mt-2 text-xs text-stone-500 uppercase tracking-wider">
              {isBn ? 'অর্ডার নম্বর' : 'Order ID'}
            </p>
            <p className="mt-1 text-lg font-mono font-semibold text-[#0F5132] tabular-nums">
              {placedOrderNumber}
            </p>
            <div className="mt-5 w-full rounded-xl border border-amber-200 bg-amber-50 p-4 text-left text-xs text-amber-950 space-y-1">
              <p className="font-semibold">SHOP PICKUP ONLY.</p>
              <p>
                {isBn
                  ? `অনুগ্রহ করে সরাসরি ${shop.shopName} থেকে আপনার অর্ডার সংগ্রহ করুন।`
                  : `Please collect your order directly from ${shop.shopName}.`}
              </p>
              <p>
                {isBn
                  ? 'অর্ডার সংগ্রহের সময় নগদ টাকা (Cash) প্রদান করতে হবে।'
                  : 'Payment must be made in cash when collecting your order.'}
              </p>
              {shop.pickupInstructions?.trim() && (
                <p className="pt-1 text-amber-900">{shop.pickupInstructions}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                const ordNum = placedOrderNumber;
                setPlacedOrderNumber(null);
                onOrderSuccess(ordNum);
              }}
              className="mt-6 w-full rounded-lg bg-[#0F5132] py-3 text-sm font-medium text-white hover:bg-[#0c4228] min-h-[44px]"
            >
              {isBn ? 'অর্ডার ট্র্যাক করুন' : 'Track My Order'}
            </button>
          </div>
        ) : cart.length === 0 ? (
          <div className="flex-1 p-6 flex flex-col items-center justify-center text-center">
            <ShoppingBag className="w-12 h-12 text-stone-300 mb-3" />
            <h3 className="text-base font-semibold text-stone-900">
              {isBn ? 'আপনার কার্ট খালি' : 'Your cart is empty'}
            </h3>
            <p className="mt-1 text-sm text-stone-500">
              {isBn
                ? `${shop.shopName} থেকে দোকান পিকআপের জন্য প্রয়োজনীয় পণ্য যোগ করুন।`
                : `Add groceries and essentials from ${shop.shopName} for store pickup.`}
            </p>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              {cart.map(({ product, selectedUnit, quantity }) => {
                const unitOpt = resolveProductUnitSelection(product, selectedUnit?.id);
                const maxPacks = getMaxPurchasablePacks(product.stock, unitOpt);
                const key = getCartItemKey(product.id, unitOpt);
                const displayName = getDisplayProductName(product, language);
                const displayUnit = getDisplayUnitLabel(unitOpt.label, language);
                return (
                  <div
                    key={key}
                    className="flex gap-3.5 pb-4 border-b border-stone-100 last:border-b-0"
                  >
                    <div className="w-16 h-16 rounded-xl overflow-hidden bg-stone-100 shrink-0">
                      <StoreImage
                        src={(product.imageUrl && product.imageUrl.trim()) || resolvedImages[product.id] || ''}
                        alt={displayName}
                        fallbackLabel={displayName}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-sm font-semibold text-stone-900 truncate">{displayName}</h4>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(product.id, unitOpt.id)}
                          className="p-1 text-stone-400 hover:text-red-700"
                          aria-label={`Remove ${displayName}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-xs text-stone-500 font-mono tabular-nums mt-0.5">
                        {formatCurrency(unitOpt.sellingPrice)} · {displayUnit}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between">
                        <div className="inline-flex items-center border border-stone-200 rounded-lg">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(product.id, quantity - 1, unitOpt.id)}
                            className="w-8 h-8 flex items-center justify-center text-stone-700 hover:bg-stone-50"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center text-xs font-mono font-semibold tabular-nums">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            disabled={quantity >= maxPacks}
                            onClick={() => onUpdateQty(product.id, quantity + 1, unitOpt.id)}
                            className="w-8 h-8 flex items-center justify-center text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <span className="text-sm font-semibold text-stone-900 font-mono tabular-nums">
                          {formatCurrency(unitOpt.sellingPrice * quantity)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="pt-2">
                <label className="block text-xs font-medium text-stone-700 mb-1.5">
                  {isBn ? 'পিকআপ নোট (ঐচ্ছিক)' : 'Pickup Note (Optional)'}
                </label>
                <input
                  type="text"
                  maxLength={250}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={isBn ? 'যেমন: সন্ধ্যা ৬টার দিকে নেব' : 'e.g. Will pick up around 6 PM'}
                  className="w-full rounded-lg border border-stone-200 px-3 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                />
              </div>

              {/* Mandatory Shop Pickup & Cash Only Notice */}
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-1.5 text-xs text-amber-950">
                <div className="flex items-center gap-2 font-bold text-amber-900">
                  <Store className="w-4 h-4" />
                  <span>SHOP PICKUP ONLY.</span>
                </div>
                <p>
                  {isBn
                    ? `অনুগ্রহ করে সরাসরি ${shop.shopName} থেকে আপনার অর্ডার সংগ্রহ করুন।`
                    : `Please collect your order directly from ${shop.shopName}.`}
                </p>
                <p className="font-medium">
                  {isBn
                    ? 'অর্ডার সংগ্রহের সময় নগদ টাকা (Cash) প্রদান করতে হবে।'
                    : 'Payment must be made in cash when collecting your order.'}
                </p>
                {shop.pickupInstructions?.trim() && (
                  <p className="text-amber-900">{shop.pickupInstructions}</p>
                )}
                <p className="text-amber-800 pt-1">
                  {isBn ? 'ঠিকানা:' : 'Address:'} {shop.address} · {isBn ? 'যোগাযোগ:' : 'Contact:'}{' '}
                  {shop.contact}
                </p>
              </div>
            </div>

            <div className="border-t border-stone-200 p-5 bg-stone-50/70 space-y-3 pb-safe">
              {belowMinOrder && (
                <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Add {formatCurrency(minOrderAmount - subtotal)} more to meet the minimum pickup order of{' '}
                  {formatCurrency(minOrderAmount)}.
                </p>
              )}
              <div className="flex items-center justify-between text-sm">
                <span className="text-stone-600">
                  {isBn ? 'মোট নগদ প্রদেয়' : 'Total Payable in Cash'}
                </span>
                <span className="text-lg font-bold text-stone-900 font-mono tabular-nums">
                  {formatCurrency(subtotal)}
                </span>
              </div>
              <button
                type="button"
                disabled={submitting || !shop.isOpen || belowMinOrder}
                onClick={handleCheckout}
                className="w-full rounded-lg bg-[#0F5132] py-3 text-sm font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[46px]"
              >
                {submitting
                  ? isBn
                    ? 'অর্ডার নিশ্চিত হচ্ছে...'
                    : 'Confirming Pickup Order...'
                  : !userProfile
                    ? isBn
                      ? 'অর্ডার করতে সাইন ইন করুন'
                      : 'Sign In to Place Pickup Order'
                    : !shop.isOpen
                      ? isBn
                        ? 'দোকান এখন বন্ধ'
                        : 'Store Currently Closed'
                      : belowMinOrder
                        ? `Minimum Order ${formatCurrency(minOrderAmount)}`
                        : isBn
                          ? `অর্ডার নিশ্চিত করুন · ${formatCurrency(subtotal)}`
                          : `Confirm Pickup Order · ${formatCurrency(subtotal)}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
