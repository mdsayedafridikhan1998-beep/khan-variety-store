import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckSquare,
  EyeOff,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACTIVE_ORDER_STATUSES,
  type Category,
  type OfflineSale,
  type Order,
  type Product,
  type ShopSettings,
} from '../../types';
import { formatCurrency } from '../../lib/format';
import {
  archiveOrRestoreProduct,
  batchArchiveOrRestoreProducts,
  batchPermanentlyDeleteProducts,
  batchSetProductsAvailability,
  permanentlyDeleteProduct,
  setProductAvailability,
} from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';
import { StoreImage } from '../StoreImage';

interface RemoveItemsPanelProps {
  products: Product[];
  categories: Category[];
  orders: Order[];
  offlineSales: OfflineSale[];
  shop?: ShopSettings;
  actor: ActorAuditInfo;
  canEditProducts: boolean;
  canDeleteProducts: boolean;
  onBack: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type RemoveFilter = 'active' | 'safe' | 'history' | 'archived';

interface UsageInfo {
  activeOrdersCount: number;
  historicalOrdersCount: number;
  offlineSalesCount: number;
  hasAnyHistory: boolean;
}

export const RemoveItemsPanel: React.FC<RemoveItemsPanelProps> = ({
  products,
  categories,
  orders,
  offlineSales,
  shop,
  actor,
  canEditProducts,
  canDeleteProducts,
  onBack,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [filterMode, setFilterMode] = useState<RemoveFilter>('active');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  // Permanent Delete Confirmation Modal
  const [deleteConfirmTargets, setDeleteConfirmTargets] = useState<Product[] | null>(null);
  const [blockedHistoryTargets, setBlockedHistoryTargets] = useState<Product[]>([]);
  const [archiveBlockedToo, setArchiveBlockedToo] = useState(true);
  const [modalError, setModalError] = useState<string | null>(null);

  const usageMap = useMemo(() => {
    const map = new Map<string, UsageInfo>();
    for (const p of products) {
      map.set(p.id, {
        activeOrdersCount: 0,
        historicalOrdersCount: 0,
        offlineSalesCount: 0,
        hasAnyHistory: false,
      });
    }
    for (const order of orders) {
      const isActive = ACTIVE_ORDER_STATUSES.includes(order.status);
      const seen = new Set<string>();
      for (const item of order.items) {
        if (seen.has(item.productId)) continue;
        seen.add(item.productId);
        const info = map.get(item.productId);
        if (info) {
          info.historicalOrdersCount += 1;
          if (isActive) info.activeOrdersCount += 1;
          info.hasAnyHistory = true;
        }
      }
    }
    for (const sale of offlineSales) {
      const seen = new Set<string>();
      for (const item of sale.items) {
        if (seen.has(item.productId)) continue;
        seen.add(item.productId);
        const info = map.get(item.productId);
        if (info) {
          info.offlineSalesCount += 1;
          info.hasAnyHistory = true;
        }
      }
    }
    return map;
  }, [products, orders, offlineSales]);

  const counts = useMemo(() => {
    const active = products.filter((p) => !p.isArchived);
    const archived = products.filter((p) => p.isArchived);
    const safe = active.filter((p) => !(usageMap.get(p.id)?.hasAnyHistory));
    const history = active.filter((p) => Boolean(usageMap.get(p.id)?.hasAnyHistory));
    return {
      active: active.length,
      safe: safe.length,
      history: history.length,
      archived: archived.length,
    };
  }, [products, usageMap]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const usage = usageMap.get(p.id);
      if (filterMode === 'archived') {
        if (!p.isArchived) return false;
      } else {
        if (p.isArchived) return false;
        if (filterMode === 'safe' && usage?.hasAnyHistory) return false;
        if (filterMode === 'history' && !usage?.hasAnyHistory) return false;
      }
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.categoryName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, usageMap, filterMode, catFilter, search]);

  const selectedProducts = useMemo(
    () => products.filter((p) => selectedIds.includes(p.id)),
    [products, selectedIds]
  );

  const selectedActive = selectedProducts.filter((p) => !p.isArchived);
  const selectedArchived = selectedProducts.filter((p) => p.isArchived);
  const selectedPublished = selectedActive.filter((p) => p.isPublished);
  const selectedSafeToDelete = selectedProducts.filter(
    (p) => !(usageMap.get(p.id)?.hasAnyHistory)
  );
  const selectedWithHistory = selectedProducts.filter(
    (p) => Boolean(usageMap.get(p.id)?.hasAnyHistory)
  );

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((p) => selectedIds.includes(p.id));

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const visibleSet = new Set(filtered.map((p) => p.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const next = new Set(selectedIds);
      for (const p of filtered) next.add(p.id);
      setSelectedIds(Array.from(next));
    }
  };

  const openPermanentDeletePrompt = (targets: Product[]) => {
    const safe = targets.filter((p) => !(usageMap.get(p.id)?.hasAnyHistory));
    const blocked = targets.filter((p) => Boolean(usageMap.get(p.id)?.hasAnyHistory));
    setModalError(null);
    setDeleteConfirmTargets(safe);
    setBlockedHistoryTargets(blocked);
    setArchiveBlockedToo(true);
  };

  const handleHideSelected = async () => {
    if (selectedPublished.length === 0) return;
    setBusy(true);
    try {
      const count = await batchSetProductsAvailability(selectedPublished, false, actor);
      setSelectedIds([]);
      onNotify(`Hid ${count} product(s) from the customer shopping page.`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to hide selected products.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveSelected = async () => {
    if (selectedActive.length === 0) return;
    setBusy(true);
    try {
      const count = await batchArchiveOrRestoreProducts(selectedActive, true, false, actor);
      setSelectedIds([]);
      onNotify(
        `Archived ${count} product(s). Removed from customer storefront while preserving order history.`
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to archive selected products.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreSelected = async () => {
    if (selectedArchived.length === 0) return;
    setBusy(true);
    try {
      const count = await batchArchiveOrRestoreProducts(selectedArchived, false, true, actor);
      setSelectedIds([]);
      onNotify(`Restored ${count} archived product(s) back to active products.`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to restore selected products.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleSingleHide = async (p: Product) => {
    setBusy(true);
    try {
      await setProductAvailability(p.id, false, actor, p.name);
      onNotify(`Hid "${p.name}" from the customer shopping page.`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to hide product.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleSingleArchive = async (p: Product) => {
    setBusy(true);
    try {
      await archiveOrRestoreProduct(p.id, true, false, actor, p.name);
      setSelectedIds((prev) => prev.filter((id) => id !== p.id));
      onNotify(`Archived "${p.name}". Order records and sales history remain intact.`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to archive product.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleSingleRestore = async (p: Product) => {
    setBusy(true);
    try {
      await archiveOrRestoreProduct(p.id, false, true, actor, p.name);
      setSelectedIds((prev) => prev.filter((id) => id !== p.id));
      onNotify(`Restored "${p.name}" to the active catalog.`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : 'Failed to restore product.', true);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!deleteConfirmTargets) return;
    setModalError(null);
    setBusy(true);
    try {
      let deletedCount = 0;
      let archivedCount = 0;

      if (deleteConfirmTargets.length === 1) {
        await permanentlyDeleteProduct(deleteConfirmTargets[0], products, actor, {
          orders,
          offlineSales,
          shopSettings: shop,
        });
        deletedCount = 1;
      } else if (deleteConfirmTargets.length > 1) {
        deletedCount = await batchPermanentlyDeleteProducts(deleteConfirmTargets, {
          allProducts: products,
          orders,
          offlineSales,
          shopSettings: shop,
          actor,
        });
      }

      const toArchive = blockedHistoryTargets.filter((p) => !p.isArchived);
      if (archiveBlockedToo && toArchive.length > 0 && (canEditProducts || canDeleteProducts)) {
        archivedCount = await batchArchiveOrRestoreProducts(toArchive, true, false, actor);
      }

      setDeleteConfirmTargets(null);
      setBlockedHistoryTargets([]);
      setSelectedIds([]);

      if (deletedCount > 0 && archivedCount > 0) {
        onNotify(
          `Permanently deleted ${deletedCount} unused item(s) and archived ${archivedCount} item(s) with order history.`
        );
      } else if (deletedCount > 0) {
        onNotify(`Permanently deleted ${deletedCount} product(s) from Firestore & Storage.`);
      } else if (archivedCount > 0) {
        onNotify(`Archived ${archivedCount} product(s) while keeping previous order history intact.`);
      }
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Unable to complete removal.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Remove Item Header */}
      <div className="rounded-2xl border border-red-200 bg-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5132] hover:underline mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to All Products
          </button>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Remove Item</h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Select one or multiple products to hide from customers, archive items with order history, restore archived items, or permanently delete unused products.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-lg bg-slate-100 px-3 py-2 font-medium text-slate-700">
            Safe to delete: <strong className="font-mono">{counts.safe}</strong>
          </span>
          <span className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 font-medium text-amber-900">
            With order history: <strong className="font-mono">{counts.history}</strong>
          </span>
        </div>
      </div>

      {/* Search, Category Filter & Safety Filter Tabs */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
          <div className="flex flex-1 gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search any product by name..."
                className="w-full rounded-lg border border-slate-200 bg-white pl-10 pr-4 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
              />
            </div>

            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              aria-label="Filter by category"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 min-h-[42px]"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
            {(
              [
                { id: 'active', label: `All Active (${counts.active})` },
                { id: 'safe', label: `Safe to Delete (${counts.safe})` },
                { id: 'history', label: `Order History (${counts.history})` },
                { id: 'archived', label: `Archived (${counts.archived})` },
              ] as Array<{ id: RemoveFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilterMode(tab.id);
                  setSelectedIds([]);
                }}
                className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] border transition-colors ${
                  filterMode === tab.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Multi-Select Toolbar */}
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 min-h-[38px]"
            >
              {allFilteredSelected ? (
                <CheckSquare className="w-4 h-4 text-[#0F5132]" />
              ) : (
                <Square className="w-4 h-4 text-slate-500" />
              )}
              {allFilteredSelected ? 'Deselect All Shown' : `Select All Shown (${filtered.length})`}
            </button>

            <span className="text-xs text-slate-600">
              <strong className="font-mono text-slate-900">{selectedProducts.length}</strong> selected
              {selectedProducts.length > 0 && (
                <span className="text-slate-500">
                  {' '}
                  · {selectedSafeToDelete.length} safe to delete · {selectedWithHistory.length} with order history
                </span>
              )}
            </span>

            {selectedProducts.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-xs text-slate-500 hover:text-slate-900 underline"
              >
                Clear
              </button>
            )}
          </div>

          {selectedProducts.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {canEditProducts && selectedPublished.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleHideSelected}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 min-h-[38px]"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  Hide Selected ({selectedPublished.length})
                </button>
              )}

              {(canEditProducts || canDeleteProducts) && selectedActive.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleArchiveSelected}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 min-h-[38px]"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Archive Selected ({selectedActive.length})
                </button>
              )}

              {canEditProducts && selectedArchived.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRestoreSelected}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 min-h-[38px]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Selected ({selectedArchived.length})
                </button>
              )}

              {canDeleteProducts && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openPermanentDeletePrompt(selectedProducts)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 min-h-[38px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Permanently
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Product List */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          No products match your search or filter.
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-4 w-10">
                      <button
                        type="button"
                        onClick={toggleSelectAllFiltered}
                        aria-label="Toggle select all"
                        className="text-slate-600 hover:text-slate-900"
                      >
                        {allFilteredSelected ? (
                          <CheckSquare className="w-4 h-4 text-[#0F5132]" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </th>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4 text-right">Price &amp; Stock</th>
                    <th className="py-3 px-4">Order Safety</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filtered.map((p) => {
                    const usage = usageMap.get(p.id);
                    const checked = selectedIds.includes(p.id);
                    const hasHistory = Boolean(usage?.hasAnyHistory);
                    return (
                      <tr
                        key={p.id}
                        className={checked ? 'bg-red-50/40' : 'hover:bg-slate-50/70'}
                      >
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => toggleSelectOne(p.id)}
                            aria-label={`Select ${p.name}`}
                            className="p-1 text-slate-600 hover:text-slate-900"
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-[#0F5132]" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-11 h-11 rounded-lg overflow-hidden bg-slate-100 border border-slate-200/70 shrink-0">
                              <StoreImage
                                src={p.imageUrl}
                                alt={p.name}
                                fallbackLabel={p.name}
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 truncate max-w-[230px]">
                                {p.name}
                              </p>
                              <p className="text-xs text-slate-500">
                                {p.categoryName} ·{' '}
                                <span
                                  className={
                                    p.isArchived
                                      ? 'text-slate-500'
                                      : p.isPublished
                                        ? 'text-[#0F5132] font-medium'
                                        : 'text-amber-700 font-medium'
                                  }
                                >
                                  {p.isArchived ? 'Archived' : p.isPublished ? 'Published' : 'Hidden'}
                                </span>
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                          <p className="font-bold text-slate-900">{formatCurrency(p.sellingPrice)}</p>
                          <p className={p.stock <= 0 ? 'text-red-700 font-semibold' : 'text-slate-500'}>
                            {p.stock <= 0 ? 'Out of Stock' : `${p.stock} ${p.unit}`}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          {usage && usage.activeOrdersCount > 0 ? (
                            <span className="font-semibold text-red-700">
                              Active Orders ({usage.activeOrdersCount}) · Archive / Hide Only
                            </span>
                          ) : hasHistory ? (
                            <span className="font-semibold text-amber-800">
                              {usage?.historicalOrdersCount || 0} orders, {usage?.offlineSalesCount || 0} POS · Archive Only
                            </span>
                          ) : (
                            <span className="font-semibold text-[#0F5132]">
                              No Order History · Safe to Delete
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {!p.isArchived && p.isPublished && canEditProducts && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleSingleHide(p)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 font-medium"
                              >
                                <EyeOff className="w-3.5 h-3.5" />
                                Hide
                              </button>
                            )}
                            {p.isArchived ? (
                              canEditProducts && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleSingleRestore(p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 font-semibold"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Restore
                                </button>
                              )
                            ) : (
                              (canEditProducts || canDeleteProducts) && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleSingleArchive(p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100 font-semibold"
                                >
                                  <Archive className="w-3.5 h-3.5" />
                                  Archive
                                </button>
                              )
                            )}
                            {canDeleteProducts && !hasHistory && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openPermanentDeletePrompt([p])}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:hidden">
            {filtered.map((p) => {
              const usage = usageMap.get(p.id);
              const checked = selectedIds.includes(p.id);
              const hasHistory = Boolean(usage?.hasAnyHistory);
              return (
                <div
                  key={p.id}
                  className={`rounded-xl border p-4 space-y-3 ${
                    checked ? 'border-[#0F5132] bg-emerald-50/30' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => toggleSelectOne(p.id)}
                      aria-label={`Select ${p.name}`}
                      className="pt-1 text-slate-600"
                    >
                      {checked ? (
                        <CheckSquare className="w-5 h-5 text-[#0F5132]" />
                      ) : (
                        <Square className="w-5 h-5" />
                      )}
                    </button>
                    <div className="w-14 h-14 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                      <StoreImage
                        src={p.imageUrl}
                        alt={p.name}
                        fallbackLabel={p.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 line-clamp-2">{p.name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {formatCurrency(p.sellingPrice)} ·{' '}
                        {p.stock <= 0 ? 'Out of Stock' : `${p.stock} ${p.unit}`}
                      </p>
                      <p
                        className={`text-[11px] font-semibold mt-1 ${
                          hasHistory ? 'text-amber-800' : 'text-[#0F5132]'
                        }`}
                      >
                        {hasHistory
                          ? `Has order history (${(usage?.historicalOrdersCount || 0) + (usage?.offlineSalesCount || 0)}) · Archive Only`
                          : 'No order history · Safe to Delete'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                    {!p.isArchived && p.isPublished && canEditProducts && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSingleHide(p)}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-700 min-h-[40px]"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        Hide
                      </button>
                    )}
                    {p.isArchived ? (
                      canEditProducts && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSingleRestore(p)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 py-2 text-xs font-semibold text-emerald-900 min-h-[40px]"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Restore
                        </button>
                      )
                    ) : (
                      (canEditProducts || canDeleteProducts) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSingleArchive(p)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-200 bg-amber-50 py-2 text-xs font-semibold text-amber-900 min-h-[40px]"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          Archive
                        </button>
                      )
                    )}
                    {canDeleteProducts && !hasHistory && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openPermanentDeletePrompt([p])}
                        className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-red-600 py-2 text-xs font-semibold text-white min-h-[40px]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Permanently
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Permanent Deletion Confirmation Modal */}
      {deleteConfirmTargets !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2 text-slate-900">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                <h2 className="text-base font-bold">Confirm Permanent Deletion</h2>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteConfirmTargets(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {modalError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {modalError}
                </div>
              )}

              {deleteConfirmTargets.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-slate-900">
                    {deleteConfirmTargets.length === 1
                      ? 'Are you sure you want to permanently delete this product?'
                      : `Are you sure you want to permanently delete these ${deleteConfirmTargets.length} products?`}
                  </p>
                  <ul className="max-h-32 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 text-xs text-slate-700">
                    {deleteConfirmTargets.map((p) => (
                      <li key={p.id} className="truncate font-medium">
                        • {p.name} ({formatCurrency(p.sellingPrice)})
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-slate-500">
                    Unused Firebase Storage photos will also be safely cleaned up when no other product references them.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-slate-700">
                  None of the selected products can be permanently deleted because they are linked to customer orders or POS sales history.
                </p>
              )}

              {blockedHistoryTargets.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
                  <p className="font-semibold">
                    Protected by Order History ({blockedHistoryTargets.length} item(s))
                  </p>
                  <p>
                    {blockedHistoryTargets.map((p) => p.name).join(', ')} have previous order or POS sales records and will NOT be permanently deleted so invoices and sales reports stay intact.
                  </p>
                  {blockedHistoryTargets.some((p) => !p.isArchived) && (
                    <label className="flex items-center gap-2 font-medium pt-1">
                      <input
                        type="checkbox"
                        checked={archiveBlockedToo}
                        onChange={(e) => setArchiveBlockedToo(e.target.checked)}
                        className="rounded border-amber-400 text-[#0F5132]"
                      />
                      Archive these items instead (hides from customer store)
                    </label>
                  )}
                </div>
              )}

              <div className="pt-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDeleteConfirmTargets(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
                >
                  Cancel
                </button>
                {(deleteConfirmTargets.length > 0 ||
                  (archiveBlockedToo && blockedHistoryTargets.some((p) => !p.isArchived))) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleConfirmPermanentDelete}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold text-white disabled:opacity-50 min-h-[40px] ${
                      deleteConfirmTargets.length > 0
                        ? 'bg-red-600 hover:bg-red-700'
                        : 'bg-amber-700 hover:bg-amber-800'
                    }`}
                  >
                    {busy
                      ? 'Processing...'
                      : deleteConfirmTargets.length > 0
                        ? 'Yes, Delete Permanently'
                        : 'Archive Protected Items'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
