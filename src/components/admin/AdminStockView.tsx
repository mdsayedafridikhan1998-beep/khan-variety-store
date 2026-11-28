import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Minus,
  PackageX,
  Plus,
  Search,
  Sliders,
  X,
} from 'lucide-react';
import {
  MANUAL_STOCK_REASONS,
  type ActorAccessContext,
  type InventoryTransaction,
  type Product,
  type StockAdjustmentReason,
} from '../../types';
import { formatCurrency, formatDateTime } from '../../lib/format';
import { formatReadableFirebaseError } from '../../lib/productUnits';
import { hasPerm } from '../../lib/permissions';
import { adjustProductStock } from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';
import type { StockQuickMode } from './AdminDashboardView';
import { StoreImage } from '../StoreImage';

interface AdminStockViewProps {
  products: Product[];
  transactions: InventoryTransaction[];
  actorId: string;
  access: ActorAccessContext;
  onAddProduct: () => void;
  stockIntent?: { mode: StockQuickMode; nonce: number };
}

export const AdminStockView: React.FC<AdminStockViewProps> = ({
  products,
  transactions,
  actorId,
  access,
  onAddProduct,
  stockIntent,
}) => {
  const actor: ActorAuditInfo = {
    uid: access.uid,
    name: access.name,
    roleLabel: access.roleLabel,
  };
  const canAddStock = hasPerm(access, 'addStock');
  const canReduceStock = hasPerm(access, 'reduceStock');
  const canAddProducts = hasPerm(access, 'addProducts');
  const [tab, setTab] = useState<'controls' | 'history'>('controls');
  const [search, setSearch] = useState('');
  const [filterAlert, setFilterAlert] = useState<'all' | 'low' | 'out'>('all');
  const [quickBanner, setQuickBanner] = useState<'add' | 'reduce' | 'out' | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [adjustModal, setAdjustModal] = useState<{
    product: Product;
    mode: 'add' | 'reduce' | 'set';
  } | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState<StockAdjustmentReason>('Offline Sale');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!stockIntent || stockIntent.nonce === 0) return;
    setTab('controls');
    if (stockIntent.mode === 'out') {
      setFilterAlert('out');
      setQuickBanner('out');
    } else if (stockIntent.mode === 'add') {
      setFilterAlert('all');
      setQuickBanner('add');
    } else if (stockIntent.mode === 'reduce') {
      setFilterAlert('all');
      setQuickBanner('reduce');
    } else {
      setFilterAlert('all');
      setQuickBanner(null);
    }
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
  }, [stockIntent]);

  const showFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg((cur) => (cur === msg ? null : cur)), 3800);
  };

  const activeProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (p.isArchived) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      if (filterAlert === 'out') return p.stock <= 0;
      if (filterAlert === 'low') return p.stock > 0 && p.stock <= p.lowStockThreshold;
      return true;
    });
  }, [products, search, filterAlert]);

  const lowCount = products.filter((p) => !p.isArchived && p.stock > 0 && p.stock <= p.lowStockThreshold).length;
  const outCount = products.filter((p) => !p.isArchived && p.stock <= 0).length;

  const openAdjust = (product: Product, mode: 'add' | 'reduce' | 'set') => {
    setAdjustModal({ product, mode });
    setQuantity(mode === 'set' ? String(product.stock) : '1');
    setReason(mode === 'add' ? 'New Purchase' : mode === 'reduce' ? 'Offline Sale' : 'Stock Correction');
    setNote('');
    setError(null);
  };

  const handleConfirmAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustModal) return;
    setError(null);
    const val = Number(quantity);
    if (!Number.isFinite(val) || val < 0 || (adjustModal.mode !== 'set' && val <= 0)) {
      setError('Enter a valid positive quantity.');
      return;
    }

    setSaving(true);
    try {
      const targetProd = adjustModal.product;
      const res = await adjustProductStock({
        productId: targetProd.id,
        mode: adjustModal.mode,
        quantity: val,
        reason,
        note,
        actorId,
        actor,
      });
      setAdjustModal(null);
      showFeedback(
        res.newStock === 0
          ? `Updated "${targetProd.name}" to 0 ${targetProd.unit} — automatically marked Out of Stock.`
          : `Updated "${targetProd.name}" stock: ${res.previousStock} -> ${res.newStock} ${targetProd.unit}.`
      );
    } catch (err: unknown) {
      setError(formatReadableFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Manual Stock Management</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Adjust inventory for offline shop sales, new stock arrivals, or corrections with full audit logs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {canAddProducts && (
            <button
              type="button"
              onClick={onAddProduct}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c4228] min-h-[40px] whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Product
            </button>
          )}
          <div className="inline-flex p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('controls')}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'controls' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Stock Controls
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Inventory History ({transactions.length})
            </button>
          </div>
        </div>
      </div>

      {feedbackMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#0F5132] shrink-0" />
            {feedbackMsg}
          </span>
          <button type="button" onClick={() => setFeedbackMsg(null)} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {quickBanner && tab === 'controls' && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            quickBanner === 'add'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : quickBanner === 'reduce'
                ? 'border-amber-200 bg-amber-50 text-amber-950'
                : 'border-red-200 bg-red-50 text-red-950'
          }`}
        >
          <span>
            {quickBanner === 'add'
              ? 'Add Stock Mode: Search a product below and click "+ Add" to increase stock.'
              : quickBanner === 'reduce'
                ? 'Reduce Stock Mode: Search a product below and click "- Reduce" to deduct stock.'
                : 'Showing Out-of-Stock items (0 quantity). Click "+ Add" on any item to restock.'}
          </span>
          <button
            type="button"
            onClick={() => setQuickBanner(null)}
            className="p-1 opacity-75 hover:opacity-100"
            aria-label="Dismiss mode banner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Warning Summary */}
      {(lowCount > 0 || outCount > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {lowCount > 0 && (
            <button
              type="button"
              onClick={() => setFilterAlert(filterAlert === 'low' ? 'all' : 'low')}
              className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2.5 text-amber-900 text-xs font-medium">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  <strong>LOW STOCK WARNING:</strong> {lowCount} products running low
                </span>
              </div>
              <span className="text-xs underline text-amber-900">
                {filterAlert === 'low' ? 'Show All' : 'Filter'}
              </span>
            </button>
          )}
          {outCount > 0 && (
            <button
              type="button"
              onClick={() => setFilterAlert(filterAlert === 'out' ? 'all' : 'out')}
              className="rounded-xl border border-red-200 bg-red-50 p-3.5 flex items-center justify-between text-left"
            >
              <div className="flex items-center gap-2.5 text-red-900 text-xs font-medium">
                <PackageX className="w-4 h-4 text-red-700 shrink-0" />
                <span>
                  <strong>OUT OF STOCK:</strong> {outCount} products unavailable
                </span>
              </div>
              <span className="text-xs underline text-red-900">
                {filterAlert === 'out' ? 'Show All' : 'Filter'}
              </span>
            </button>
          )}
        </div>
      )}

      {tab === 'controls' ? (
        <>
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search product by name..."
                className="w-full rounded-lg border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
              />
            </div>

            <div className="flex items-center gap-1.5">
              {(['all', 'low', 'out'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilterAlert(f)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                    filterAlert === f
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {f === 'all' ? 'All Items' : f === 'low' ? 'Low Stock' : 'Out of Stock'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {activeProducts.map((p) => {
              const isOut = p.stock <= 0;
              const isLow = p.stock > 0 && p.stock <= p.lowStockThreshold;
              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-100 shrink-0">
                      <StoreImage src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-slate-900 truncate">{p.name}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {formatCurrency(p.sellingPrice)} / {p.unit}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <span
                          className={`text-sm font-bold font-mono tabular-nums ${
                            isOut ? 'text-red-700' : isLow ? 'text-amber-700' : 'text-[#0F5132]'
                          }`}
                        >
                          {p.stock} {p.unit}
                        </span>
                        {isOut && (
                          <span className="text-[11px] font-bold text-red-700 uppercase">OUT OF STOCK</span>
                        )}
                        {isLow && (
                          <span className="text-[11px] font-bold text-amber-700 uppercase">LOW STOCK</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {canAddStock && (
                      <button
                        type="button"
                        onClick={() => openAdjust(p, 'add')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 py-2 px-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 min-h-[40px]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    )}
                    {canReduceStock && (
                      <button
                        type="button"
                        disabled={p.stock <= 0}
                        onClick={() => openAdjust(p, 'reduce')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-amber-50 border border-amber-200 py-2 px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40 min-h-[40px]"
                      >
                        <Minus className="w-3.5 h-3.5" />
                        Reduce
                      </button>
                    )}
                    {canAddStock && canReduceStock && (
                      <button
                        type="button"
                        onClick={() => openAdjust(p, 'set')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-white border border-slate-200 py-2 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        Edit
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          {transactions.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">No inventory adjustments recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-4">Date &amp; Time</th>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4 text-right">Previous</th>
                    <th className="py-3 px-4 text-right">Added</th>
                    <th className="py-3 px-4 text-right">Reduced</th>
                    <th className="py-3 px-4 text-right">New Stock</th>
                    <th className="py-3 px-4">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap font-mono tabular-nums">
                        {formatDateTime(tx.createdAt)}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {tx.productName} <span className="text-slate-400">({tx.unit})</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                        {tx.previousStock}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                        {tx.addedQuantity > 0 ? `+${tx.addedQuantity}` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700 font-semibold">
                        {tx.reducedQuantity > 0 ? `-${tx.reducedQuantity}` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                        {tx.newStock}
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        <span className="font-medium">{tx.reason}</span>
                        {tx.note && <span className="text-slate-400 ml-1.5">· {tx.note}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {adjustModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {adjustModal.mode === 'add'
                    ? 'Add Stock (+)'
                    : adjustModal.mode === 'reduce'
                      ? 'Reduce Stock (-)'
                      : 'Edit Exact Stock'}
                </h2>
                <p className="text-xs text-slate-500">{adjustModal.product.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustModal(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmAdjust} className="p-5 space-y-4">
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {error}
                </div>
              )}

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs flex justify-between">
                <span className="text-slate-600">Current Stock</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {adjustModal.product.stock} {adjustModal.product.unit}
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {adjustModal.mode === 'set'
                    ? `New Exact Stock (${adjustModal.product.unit})`
                    : `Quantity to ${adjustModal.mode === 'add' ? 'Add' : 'Reduce'} (${adjustModal.product.unit})`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={adjustModal.mode === 'set' ? '0' : '0.01'}
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Adjustment</label>
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value as StockAdjustmentReason)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white focus:border-[#0F5132] focus:outline-none"
                >
                  {MANUAL_STOCK_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Note (Optional)</label>
                <input
                  type="text"
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Supplier invoice #, shelf note..."
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustModal(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#0F5132] text-xs font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50"
                >
                  {saving ? 'Updating...' : 'Save Stock Update'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
