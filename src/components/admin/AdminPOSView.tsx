import React, { useMemo, useState } from 'react';
import { CheckCircle2, Download, Minus, Plus, Printer, Search, ShoppingBag, Trash2, X } from 'lucide-react';
import type {
  ActorAccessContext,
  CartItem,
  OfflineSale,
  Product,
  ProductUnitOption,
  ShopSettings,
} from '../../types';
import {
  downloadOfflineReceiptPDF,
  formatCurrency,
  formatDateTime,
} from '../../lib/format';
import { hasPerm } from '../../lib/permissions';
import {
  computeCartSubtotal,
  formatReadableFirebaseError,
  getCartItemKey,
  getEffectiveProductUnitOptions,
  getMaxPurchasablePacks,
  resolveProductUnitSelection,
} from '../../lib/productUnits';
import { createOfflineSale } from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';
import { StoreImage } from '../StoreImage';

interface AdminPOSViewProps {
  products: Product[];
  offlineSales: OfflineSale[];
  shop: ShopSettings;
  actorId: string;
  access: ActorAccessContext;
}

export const AdminPOSView: React.FC<AdminPOSViewProps> = ({
  products,
  offlineSales,
  shop,
  actorId,
  access,
}) => {
  const actor: ActorAuditInfo = {
    uid: access.uid,
    name: access.name,
    roleLabel: access.roleLabel,
  };
  const canCreateSale = hasPerm(access, 'createOfflineSales');
  const [search, setSearch] = useState('');
  const [selectedUnits, setSelectedUnits] = useState<Record<string, string>>({});
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cashReceived, setCashReceived] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptSale, setReceiptSale] = useState<OfflineSale | null>(null);

  const availableProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(
      (p) =>
        !p.isArchived &&
        (!q ||
          p.name.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q))
    );
  }, [products, search]);

  const totalAmount = useMemo(() => computeCartSubtotal(cart), [cart]);

  const cashNum = Number(cashReceived) || 0;
  const changeDue = cashNum >= totalAmount ? Number((cashNum - totalAmount).toFixed(2)) : 0;

  const getChosenUnit = (product: Product): ProductUnitOption =>
    resolveProductUnitSelection(product, selectedUnits[product.id]);

  const addToPosCart = (product: Product, unitOverride?: ProductUnitOption) => {
    const unitOpt = unitOverride || getChosenUnit(product);
    const maxPacks = getMaxPurchasablePacks(product.stock, unitOpt);
    if (maxPacks <= 0) return;

    setError(null);
    const key = getCartItemKey(product.id, unitOpt);
    setCart((prev) => {
      const existing = prev.find((i) => getCartItemKey(i.product.id, i.selectedUnit) === key);
      if (existing) {
        if (existing.quantity >= maxPacks) return prev;
        return prev.map((i) =>
          getCartItemKey(i.product.id, i.selectedUnit) === key
            ? { ...i, product, selectedUnit: unitOpt, quantity: i.quantity + 1 }
            : i
        );
      }
      return [...prev, { product, selectedUnit: unitOpt, quantity: 1 }];
    });
  };

  const updatePosQty = (productId: string, qty: number, unitOptionId?: string) => {
    const key = getCartItemKey(productId, unitOptionId);
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => getCartItemKey(i.product.id, i.selectedUnit) !== key));
      return;
    }
    setCart((prev) =>
      prev.map((i) => {
        if (getCartItemKey(i.product.id, i.selectedUnit) !== key) return i;
        const unitOpt = resolveProductUnitSelection(i.product, i.selectedUnit?.id);
        const maxPacks = Math.max(1, getMaxPurchasablePacks(i.product.stock, unitOpt));
        return { ...i, selectedUnit: unitOpt, quantity: Math.min(qty, maxPacks) };
      })
    );
  };

  const handleCompleteSale = async () => {
    setError(null);
    if (cart.length === 0) {
      setError('Add at least one product to the POS cart.');
      return;
    }
    const received = cashReceived === '' ? totalAmount : Number(cashReceived);
    if (!Number.isFinite(received) || received < totalAmount) {
      setError(`Cash received must be at least ${formatCurrency(totalAmount)}.`);
      return;
    }

    setSaving(true);
    try {
      const res = await createOfflineSale({
        items: cart,
        cashReceived: received,
        customerName,
        customerMobile,
        actorId,
        actor,
      });

      const completedSale: OfflineSale = {
        id: res.saleId,
        saleNumber: res.saleNumber,
        customerName: customerName.trim(),
        customerMobile: customerMobile.trim(),
        items: cart.map((c) => {
          const unitOpt = resolveProductUnitSelection(c.product, c.selectedUnit?.id);
          return {
            productId: c.product.id,
            productName: c.product.name,
            unit: unitOpt.unit,
            unitOptionId: unitOpt.id,
            unitLabel: unitOpt.label,
            stockDeduct: unitOpt.stockDeduct,
            quantity: c.quantity,
            sellingPrice: unitOpt.sellingPrice,
            purchaseCost: Number((c.product.purchaseCost * unitOpt.stockDeduct).toFixed(2)),
            lineTotal: Number((unitOpt.sellingPrice * c.quantity).toFixed(2)),
          };
        }),
        totalAmount: res.totalAmount,
        cashReceived: received,
        changeGiven: res.changeGiven,
        paymentMethod: 'Cash',
        createdBy: actorId,
        createdAt: new Date(),
      };

      setReceiptSale(completedSale);
      setCart([]);
      setCashReceived('');
      setCustomerName('');
      setCustomerMobile('');
    } catch (err: unknown) {
      setError(formatReadableFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Simple Offline POS</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Tap product cards and unit packs to record counter cash sales, deduct stock automatically, and print receipts
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Product Cards */}
        <div className="lg:col-span-7 space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search product by name, category, or barcode..."
              className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 py-2.5 text-sm focus:border-[#0F5132] focus:outline-none min-h-[44px]"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {availableProducts.map((p) => {
              const unitOptions = getEffectiveProductUnitOptions(p);
              const chosen = getChosenUnit(p);
              const maxPacks = getMaxPurchasablePacks(p.stock, chosen);
              const out = maxPacks <= 0;

              return (
                <div
                  key={p.id}
                  className={`rounded-xl border border-slate-200 bg-white p-3 flex flex-col justify-between gap-2 ${
                    out ? 'opacity-60' : 'hover:border-[#0F5132]'
                  }`}
                >
                  <button
                    type="button"
                    disabled={out}
                    onClick={() => addToPosCart(p, chosen)}
                    className="text-left flex flex-col gap-2 disabled:cursor-not-allowed"
                  >
                    <div className="aspect-[4/3] w-full rounded-lg overflow-hidden bg-slate-100">
                      <StoreImage src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-900 line-clamp-2">{p.name}</p>
                      <div className="mt-1 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-[#0F5132] tabular-nums">
                          {formatCurrency(chosen.sellingPrice)}
                        </span>
                        <span className={`text-[11px] font-mono tabular-nums ${out ? 'text-red-600' : 'text-slate-500'}`}>
                          {p.stock} {p.unit}
                        </span>
                      </div>
                    </div>
                  </button>

                  {unitOptions.length > 1 && (
                    <div className="flex flex-wrap gap-1 pt-1 border-t border-slate-100">
                      {unitOptions.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setSelectedUnits((prev) => ({ ...prev, [p.id]: opt.id }))
                          }
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                            chosen.id === opt.id
                              ? 'border-[#0F5132] bg-emerald-50 text-[#0F5132]'
                              : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: POS Sales Cart */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4 lg:sticky lg:top-20">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-[#0F5132]" />
              POS Counter Cart ({cart.length})
            </h2>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setCart([])}
                className="text-xs text-red-600 hover:underline"
              >
                Clear
              </button>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{error}</div>
          )}

          {cart.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              Select product cards on the left to build a cash sale.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {cart.map(({ product, selectedUnit, quantity }) => {
                const unitOpt = resolveProductUnitSelection(product, selectedUnit?.id);
                const maxPacks = Math.max(1, getMaxPurchasablePacks(product.stock, unitOpt));
                const key = getCartItemKey(product.id, unitOpt);
                return (
                  <div key={key} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 truncate">{product.name}</p>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {formatCurrency(unitOpt.sellingPrice)} · {unitOpt.label}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updatePosQty(product.id, quantity - 1, unitOpt.id)}
                        className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-50"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        step="1"
                        min="1"
                        max={maxPacks}
                        value={quantity}
                        onChange={(e) => updatePosQty(product.id, Number(e.target.value), unitOpt.id)}
                        className="w-12 text-center text-xs font-mono font-semibold border border-slate-200 rounded py-1 tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={quantity >= maxPacks}
                        onClick={() => updatePosQty(product.id, quantity + 1, unitOpt.id)}
                        className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center hover:bg-slate-50 disabled:opacity-40"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updatePosQty(product.id, 0, unitOpt.id)}
                        className="p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-3 pt-3 border-t border-slate-100">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name (optional)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-[#0F5132] focus:outline-none"
              />
              <input
                type="tel"
                value={customerMobile}
                onChange={(e) => setCustomerMobile(e.target.value)}
                placeholder="Mobile (optional)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-600">Total Bill</span>
              <span className="text-xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrency(totalAmount)}
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Cash Received (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={cashReceived}
                onChange={(e) => setCashReceived(e.target.value)}
                placeholder={totalAmount > 0 ? String(totalAmount) : '0'}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none"
              />
            </div>

            {cashNum >= totalAmount && totalAmount > 0 && (
              <div className="flex items-center justify-between text-xs text-emerald-800 bg-emerald-50 rounded-lg px-3 py-2">
                <span>Change to Return</span>
                <span className="font-mono font-bold tabular-nums">{formatCurrency(changeDue)}</span>
              </div>
            )}

            <button
              type="button"
              disabled={!canCreateSale || saving || cart.length === 0}
              onClick={handleCompleteSale}
              className="w-full rounded-lg bg-[#0F5132] py-3 text-sm font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px]"
            >
              {saving ? 'Saving Sale & Updating Stock...' : 'Complete Cash Sale & Generate Receipt'}
            </button>
          </div>
        </div>
      </div>

      {/* Recent Offline Sales */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Offline POS Receipts</h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">{offlineSales.length} sales</span>
        </div>
        {offlineSales.length === 0 ? (
          <p className="p-8 text-center text-xs text-slate-500">No offline POS sales recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500 uppercase">
                  <th className="py-2.5 px-4">Receipt #</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Customer</th>
                  <th className="py-2.5 px-4 text-right">Items</th>
                  <th className="py-2.5 px-4 text-right">Total</th>
                  <th className="py-2.5 px-4 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {offlineSales.slice(0, 15).map((sale) => (
                  <tr key={sale.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#0F5132] tabular-nums">
                      {sale.saleNumber}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                      {formatDateTime(sale.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-800">{sale.customerName || 'Walk-in Customer'}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{sale.items.length}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">
                      {formatCurrency(sale.totalAmount)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setReceiptSale(sale)}
                        className="text-xs font-medium text-[#0F5132] hover:underline"
                      >
                        View / Print
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Printable & PDF Receipt Modal */}
      {receiptSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 no-print">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="w-4 h-4" /> Sale Saved
              </span>
              <button
                type="button"
                onClick={() => setReceiptSale(null)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 print-area font-mono text-xs text-slate-900 space-y-3">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <h3 className="text-base font-bold">{shop.shopName}</h3>
                <p>{shop.address}</p>
                <p>Ph: {shop.contact}</p>
              </div>

              <div className="space-y-0.5 text-[11px]">
                <p>Receipt: {receiptSale.saleNumber}</p>
                <p>Date: {formatDateTime(receiptSale.createdAt)}</p>
                {receiptSale.customerName && <p>Customer: {receiptSale.customerName}</p>}
              </div>

              <div className="border-t border-b border-dashed border-slate-300 py-2 space-y-1.5">
                {receiptSale.items.map((item, idx) => (
                  <div key={idx} className="flex justify-between gap-2">
                    <span className="truncate">
                      {item.productName} × {item.quantity} ({item.unitLabel || item.unit})
                    </span>
                    <span className="tabular-nums shrink-0">{formatCurrency(item.lineTotal)}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <div className="flex justify-between font-bold text-sm">
                  <span>TOTAL</span>
                  <span className="tabular-nums">{formatCurrency(receiptSale.totalAmount)}</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span>Cash Received</span>
                  <span className="tabular-nums">{formatCurrency(receiptSale.cashReceived)}</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span>Change Given</span>
                  <span className="tabular-nums">{formatCurrency(receiptSale.changeGiven)}</span>
                </div>
              </div>

              <p className="text-center text-[11px] pt-2 border-t border-dashed border-slate-300">
                Thank you for shopping at {shop.shopName}!
              </p>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 grid grid-cols-2 gap-2.5 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                <Printer className="w-4 h-4" />
                Print Receipt
              </button>
              <button
                type="button"
                onClick={() => downloadOfflineReceiptPDF(receiptSale, shop)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] py-2.5 text-xs font-semibold text-white hover:bg-[#0c4228]"
              >
                <Download className="w-4 h-4" />
                Download PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
