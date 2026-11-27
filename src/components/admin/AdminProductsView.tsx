import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Camera,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  FolderPlus,
  ImagePlus,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ACTIVE_ORDER_STATUSES,
  PRODUCT_UNITS,
  type Category,
  type OfflineSale,
  type Order,
  type Product,
  type ProductUnit,
} from '../../types';
import { STUDIO_PRODUCT_IMAGES, formatCurrency } from '../../lib/format';
import {
  archiveOrRestoreProduct,
  deleteCategoryDoc,
  permanentlyDeleteProduct,
  saveCategory,
  saveProductWithAudit,
  setProductAvailability,
  updateProductCatalogMeta,
  uploadImageToStorage,
} from '../../lib/storeOperations';
import { StoreImage } from '../StoreImage';

interface AdminProductsViewProps {
  products: Product[];
  categories: Category[];
  orders: Order[];
  offlineSales: OfflineSale[];
  actorId: string;
  defaultLowStockThreshold: number;
  quickAddNonce?: number;
}

type StatusFilter = 'active' | 'available' | 'unavailable' | 'featured' | 'archived';

interface ProductUsageSummary {
  activeOrdersCount: number;
  historicalOrdersCount: number;
  offlineSalesCount: number;
}

export const AdminProductsView: React.FC<AdminProductsViewProps> = ({
  products,
  categories,
  orders,
  offlineSales,
  actorId,
  defaultLowStockThreshold,
  quickAddNonce = 0,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [catFilter, setCatFilter] = useState('all');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  // View Product Modal State
  const [viewingProduct, setViewingProduct] = useState<Product | null>(null);

  // Add / Edit Product Modal State
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [purchaseCost, setPurchaseCost] = useState('');
  const [stock, setStock] = useState('0');
  const [initialEditStock, setInitialEditStock] = useState<number>(0);
  const [lowStockThreshold, setLowStockThreshold] = useState(String(defaultLowStockThreshold));
  const [unit, setUnit] = useState<ProductUnit>('Piece');
  const [imageUrl, setImageUrl] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [isPublished, setIsPublished] = useState(true);
  const [isFeatured, setIsFeatured] = useState(false);
  const [displayOrder, setDisplayOrder] = useState('0');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Delete / Archive Confirmation Modal State
  const [confirmProduct, setConfirmProduct] = useState<Product | null>(null);
  const [deletingAction, setDeletingAction] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Category modal state
  const [isCatModalOpen, setIsCatModalOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catSaving, setCatSaving] = useState(false);
  const [catError, setCatError] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) {
        URL.revokeObjectURL(pendingPreviewUrl);
      }
    };
  }, [pendingPreviewUrl]);

  const showFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => {
      setFeedbackMsg((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const counts = useMemo(() => {
    const active = products.filter((p) => !p.isArchived);
    return {
      active: active.length,
      available: active.filter((p) => p.isPublished).length,
      unavailable: active.filter((p) => !p.isPublished).length,
      featured: active.filter((p) => p.isFeatured).length,
      archived: products.filter((p) => p.isArchived).length,
    };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter === 'archived') {
        if (!p.isArchived) return false;
      } else {
        if (p.isArchived) return false;
        if (statusFilter === 'available' && !p.isPublished) return false;
        if (statusFilter === 'unavailable' && p.isPublished) return false;
        if (statusFilter === 'featured' && !p.isFeatured) return false;
      }
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.categoryName.toLowerCase().includes(q) &&
        !(p.description || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, search, statusFilter, catFilter]);

  const getProductUsage = (productId: string): ProductUsageSummary => {
    let activeOrdersCount = 0;
    let historicalOrdersCount = 0;
    for (const order of orders) {
      if (order.items.some((item) => item.productId === productId)) {
        historicalOrdersCount += 1;
        if (ACTIVE_ORDER_STATUSES.includes(order.status)) {
          activeOrdersCount += 1;
        }
      }
    }
    let offlineSalesCount = 0;
    for (const sale of offlineSales) {
      if (sale.items.some((item) => item.productId === productId)) {
        offlineSalesCount += 1;
      }
    }
    return { activeOrdersCount, historicalOrdersCount, offlineSalesCount };
  };

  const resetPendingPhoto = () => {
    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    setPendingFile(null);
    setPendingPreviewUrl(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const openNewProductModal = () => {
    resetPendingPhoto();
    setViewingProduct(null);
    setEditingProduct(null);
    setName('');
    setDescription('');
    setCategoryId(categories[0]?.id || '');
    setSellingPrice('');
    setPurchaseCost('');
    setStock('0');
    setInitialEditStock(0);
    setLowStockThreshold(String(defaultLowStockThreshold));
    setUnit('Piece');
    setImageUrl('');
    setIsPublished(true);
    setIsFeatured(false);
    setDisplayOrder(String(products.filter((p) => !p.isArchived).length + 1));
    setError(null);
    setUploadProgress(null);
    setIsProductModalOpen(true);
  };

  useEffect(() => {
    if (quickAddNonce > 0) {
      openNewProductModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAddNonce]);

  const openEditProductModal = (p: Product) => {
    resetPendingPhoto();
    setViewingProduct(null);
    setEditingProduct(p);
    setName(p.name);
    setDescription(p.description || '');
    setCategoryId(p.categoryId);
    setSellingPrice(String(p.sellingPrice));
    setPurchaseCost(String(p.purchaseCost));
    setStock(String(p.stock));
    setInitialEditStock(p.stock);
    setLowStockThreshold(String(p.lowStockThreshold));
    setUnit(p.unit);
    setImageUrl(p.imageUrl || '');
    setIsPublished(p.isPublished);
    setIsFeatured(Boolean(p.isFeatured));
    setDisplayOrder(String(p.displayOrder ?? 0));
    setError(null);
    setUploadProgress(null);
    setIsProductModalOpen(true);
  };

  const closeProductModal = () => {
    if (saving) return;
    resetPendingPhoto();
    setIsProductModalOpen(false);
  };

  const handlePhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);

    if (!file.type.startsWith('image/')) {
      setError('Please select a valid image file (JPG, PNG, or WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Selected image must be smaller than 5 MB.');
      return;
    }

    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    const localPreview = URL.createObjectURL(file);
    setPendingFile(file);
    setPendingPreviewUrl(localPreview);
  };

  const handleClearPhoto = () => {
    resetPendingPhoto();
    setImageUrl('');
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Product name is required.');
      return;
    }

    const chosenCat = categories.find((c) => c.id === categoryId);
    if (!chosenCat) {
      setError('Please select a product category (or create one first).');
      return;
    }

    if (sellingPrice.trim() === '' || purchaseCost.trim() === '') {
      setError('Both selling price and purchase price are required.');
      return;
    }

    const sell = Number(sellingPrice);
    const cost = Number(purchaseCost);
    const qty = Number(stock === '' ? '0' : stock);
    const low = Number(lowStockThreshold === '' ? '0' : lowStockThreshold);
    const orderNum = Number(displayOrder === '' ? '0' : displayOrder);

    if (!Number.isFinite(sell) || sell < 0) {
      setError('Selling price must be a valid amount (0 or higher).');
      return;
    }
    if (!Number.isFinite(cost) || cost < 0) {
      setError('Purchase price must be a valid amount (0 or higher).');
      return;
    }
    if (!Number.isFinite(qty) || qty < 0) {
      setError('Stock quantity cannot be negative.');
      return;
    }
    if (!Number.isFinite(low) || low < 0) {
      setError('Low stock warning quantity cannot be negative.');
      return;
    }
    if (!Number.isFinite(orderNum) || orderNum < 0) {
      setError('Display order must be 0 or higher.');
      return;
    }

    setSaving(true);
    try {
      let finalImageUrl = imageUrl.trim();
      if (pendingFile) {
        setUploadProgress(0);
        finalImageUrl = await uploadImageToStorage(pendingFile, 'products', (pct) => {
          setUploadProgress(pct);
        });
      }

      const stockEdited = Boolean(
        editingProduct && Math.abs(Number(qty.toFixed(3)) - initialEditStock) > 0.0001
      );

      await saveProductWithAudit({
        existingId: editingProduct?.id,
        actorId,
        name: trimmedName,
        description,
        categoryId: chosenCat.id,
        categoryName: chosenCat.name,
        sellingPrice: sell,
        purchaseCost: cost,
        stock: qty,
        stockEdited,
        lowStockThreshold: low,
        unit,
        imageUrl: finalImageUrl,
        isPublished,
        isArchived: editingProduct ? editingProduct.isArchived : false,
        isFeatured,
        displayOrder: orderNum,
        previousImageUrl: editingProduct?.imageUrl,
        allProducts: products,
      });

      resetPendingPhoto();
      setIsProductModalOpen(false);
      showFeedback(
        editingProduct
          ? `Updated "${trimmedName}" successfully.`
          : `Added "${trimmedName}" to your store.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleToggleAvailability = async (p: Product) => {
    try {
      await setProductAvailability(p.id, !p.isPublished);
      showFeedback(
        !p.isPublished
          ? `"${p.name}" is now Published & Available in the customer store.`
          : `"${p.name}" is now Hidden / Unavailable to customers.`
      );
    } catch (err: unknown) {
      showFeedback(err instanceof Error ? err.message : 'Failed to update availability.');
    }
  };

  const handleToggleFeatured = async (p: Product) => {
    try {
      await updateProductCatalogMeta(p.id, { isFeatured: !p.isFeatured });
      showFeedback(
        !p.isFeatured
          ? `"${p.name}" marked as Featured on the customer homepage.`
          : `Removed "${p.name}" from Featured products.`
      );
    } catch (err: unknown) {
      showFeedback(err instanceof Error ? err.message : 'Failed to update featured status.');
    }
  };

  const handleRestoreProduct = async (p: Product) => {
    try {
      await archiveOrRestoreProduct(p.id, false, true);
      setViewingProduct(null);
      showFeedback(`Restored "${p.name}" to active products.`);
    } catch (err: unknown) {
      showFeedback(err instanceof Error ? err.message : 'Failed to restore product.');
    }
  };

  const handleConfirmArchive = async () => {
    if (!confirmProduct) return;
    setDeleteError(null);
    setDeletingAction(true);
    try {
      await archiveOrRestoreProduct(confirmProduct.id, true);
      const archivedName = confirmProduct.name;
      setConfirmProduct(null);
      setViewingProduct(null);
      showFeedback(`Archived "${archivedName}". Hidden from customers while keeping order history.`);
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to archive product.');
    } finally {
      setDeletingAction(false);
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!confirmProduct) return;
    const usage = getProductUsage(confirmProduct.id);
    if (
      usage.activeOrdersCount > 0 ||
      usage.historicalOrdersCount > 0 ||
      usage.offlineSalesCount > 0
    ) {
      setDeleteError(
        'This product has order or POS sale history and cannot be permanently deleted. Please archive it instead.'
      );
      return;
    }

    setDeleteError(null);
    setDeletingAction(true);
    try {
      const deletedName = confirmProduct.name;
      await permanentlyDeleteProduct(confirmProduct, products);
      setConfirmProduct(null);
      setViewingProduct(null);
      showFeedback(`Permanently deleted "${deletedName}".`);
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete product.');
    } finally {
      setDeletingAction(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setCatError(null);
    if (!catName.trim()) {
      setCatError('Category name is required.');
      return;
    }
    setCatSaving(true);
    try {
      await saveCategory(catName, catDesc, categories.length + 1);
      setCatName('');
      setCatDesc('');
    } catch (err: unknown) {
      setCatError(err instanceof Error ? err.message : 'Failed to add category.');
    } finally {
      setCatSaving(false);
    }
  };

  const activePreviewSrc = pendingPreviewUrl || imageUrl;
  const confirmUsage = confirmProduct ? getProductUsage(confirmProduct.id) : null;
  const canPermanentlyDelete = Boolean(
    confirmUsage &&
      confirmUsage.activeOrdersCount === 0 &&
      confirmUsage.historicalOrdersCount === 0 &&
      confirmUsage.offlineSalesCount === 0
  );
  const viewingUsage = viewingProduct ? getProductUsage(viewingProduct.id) : null;

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      {/* Header with BIG, clearly visible + ADD NEW PRODUCT button */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Products</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Add products, take or upload photos, update prices &amp; stock, and manage store visibility
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <button
            type="button"
            onClick={() => setIsCatModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[46px] whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" />
            Categories ({categories.length})
          </button>
          <button
            type="button"
            onClick={openNewProductModal}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F5132] px-5 py-3 text-sm font-bold text-white hover:bg-[#0c4228] min-h-[48px] whitespace-nowrap shadow-sm"
          >
            <Plus className="w-5 h-5" />
            + ADD NEW PRODUCT
          </button>
        </div>
      </div>

      {feedbackMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#0F5132] shrink-0" />
            {feedbackMsg}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="text-emerald-800 hover:text-emerald-950 p-1"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search, Category Filter & Status Tabs */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
          <div className="flex flex-1 gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by product name or category..."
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
                { id: 'available', label: `Available (${counts.available})` },
                { id: 'unavailable', label: `Hidden (${counts.unavailable})` },
                { id: 'featured', label: `Featured (${counts.featured})` },
                { id: 'archived', label: `Archived (${counts.archived})` },
              ] as Array<{ id: StatusFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] border transition-colors ${
                  statusFilter === tab.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Product List */}
      {filteredProducts.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3">
          <p className="text-sm text-slate-600">
            {statusFilter === 'archived'
              ? 'No archived products found.'
              : 'No products match your search or category filter.'}
          </p>
          {statusFilter !== 'archived' && (
            <button
              type="button"
              onClick={openNewProductModal}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F5132] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#0c4228]"
            >
              <Plus className="w-4 h-4" />
              + ADD NEW PRODUCT
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="hidden md:block rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4 text-right">Purchase</th>
                    <th className="py-3 px-4 text-right">Selling Price</th>
                    <th className="py-3 px-4 text-right">Stock</th>
                    <th className="py-3 px-4">Visibility</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredProducts.map((p) => {
                    const isOut = p.stock <= 0;
                    const isLow = p.stock > 0 && p.stock <= p.lowStockThreshold;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setViewingProduct(p)}
                              className="w-12 h-12 rounded-lg overflow-hidden bg-slate-100 border border-slate-200/70 shrink-0 hover:opacity-90"
                              title="View product details"
                            >
                              <StoreImage
                                src={p.imageUrl}
                                alt={p.name}
                                fallbackLabel={p.name}
                                className="w-full h-full object-cover"
                              />
                            </button>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setViewingProduct(p)}
                                  className="font-semibold text-slate-900 truncate max-w-[210px] hover:text-[#0F5132] text-left"
                                >
                                  {p.name}
                                </button>
                                {p.isFeatured && (
                                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                                )}
                              </div>
                              <p className="text-xs text-slate-500">
                                {p.unit}
                                {typeof p.displayOrder === 'number' ? ` · Order #${p.displayOrder}` : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {p.categoryName}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                          {formatCurrency(p.purchaseCost)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatCurrency(p.sellingPrice)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          <span
                            className={
                              isOut
                                ? 'text-red-700 font-bold'
                                : isLow
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-slate-900 font-medium'
                            }
                          >
                            {p.stock} {p.unit}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {p.isArchived ? (
                            <span className="text-slate-500 font-medium">Archived</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleAvailability(p)}
                              className={`inline-flex items-center gap-1 text-xs font-semibold hover:underline ${
                                p.isPublished ? 'text-[#0F5132]' : 'text-amber-700'
                              }`}
                              title="Click to Hide or Publish"
                            >
                              {p.isPublished ? (
                                <>
                                  <Eye className="w-3.5 h-3.5" />
                                  Published
                                </>
                              ) : (
                                <>
                                  <EyeOff className="w-3.5 h-3.5" />
                                  Hidden
                                </>
                              )}
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingProduct(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                              title="View product details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditProductModal(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            {!p.isArchived && (
                              <button
                                type="button"
                                onClick={() => handleToggleFeatured(p)}
                                className={`p-1.5 rounded-lg border text-xs ${
                                  p.isFeatured
                                    ? 'border-amber-300 bg-amber-50 text-amber-700'
                                    : 'border-slate-200 text-slate-400 hover:text-amber-600'
                                }`}
                                title={p.isFeatured ? 'Remove from Featured' : 'Mark as Featured'}
                              >
                                <Star className={`w-3.5 h-3.5 ${p.isFeatured ? 'fill-amber-400' : ''}`} />
                              </button>
                            )}
                            {p.isArchived ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleRestoreProduct(p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Restore
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteError(null);
                                    setConfirmProduct(p);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null);
                                  setConfirmProduct(p);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                                title="Archive or permanently delete product"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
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

          {/* Mobile Responsive Card View */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:hidden">
            {filteredProducts.map((p) => {
              const isOut = p.stock <= 0;
              const isLow = p.stock > 0 && p.stock <= p.lowStockThreshold;
              return (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => setViewingProduct(p)}
                      className="w-16 h-16 rounded-xl overflow-hidden bg-slate-100 border border-slate-200/70 shrink-0"
                    >
                      <StoreImage
                        src={p.imageUrl}
                        alt={p.name}
                        fallbackLabel={p.name}
                        className="w-full h-full object-cover"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setViewingProduct(p)}
                          className="text-sm font-semibold text-slate-900 line-clamp-2 text-left hover:text-[#0F5132]"
                        >
                          {p.name}
                        </button>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            p.isArchived
                              ? 'text-slate-500'
                              : p.isPublished
                                ? 'text-[#0F5132]'
                                : 'text-amber-700'
                          }`}
                        >
                          {p.isArchived ? 'Archived' : p.isPublished ? 'Published' : 'Hidden'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {p.categoryName} · {p.unit}
                        {p.isFeatured ? ' · Featured' : ''}
                      </p>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                          {formatCurrency(p.sellingPrice)}
                        </span>
                        <span
                          className={`font-mono tabular-nums ${
                            isOut
                              ? 'text-red-700 font-bold'
                              : isLow
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-700 font-medium'
                          }`}
                        >
                          Stock: {p.stock} {p.unit}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setViewingProduct(p)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 py-2 px-2 text-xs font-medium text-slate-800 hover:bg-slate-100 min-h-[40px]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditProductModal(p)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white py-2 px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[40px]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    {p.isArchived ? (
                      <button
                        type="button"
                        onClick={() => handleRestoreProduct(p)}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 py-2 px-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 min-h-[40px]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleToggleAvailability(p)}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white py-2 px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
                      >
                        {p.isPublished ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        {p.isPublished ? 'Hide' : 'Publish'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* View Product Detail Modal */}
      {viewingProduct && viewingUsage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900 truncate pr-3">
                Product Details
              </h2>
              <button
                type="button"
                onClick={() => setViewingProduct(null)}
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
                aria-label="Close product view"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              <div className="flex flex-col sm:flex-row gap-4">
                <div className="w-full sm:w-40 aspect-[4/3] sm:aspect-square rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                  <StoreImage
                    src={viewingProduct.imageUrl}
                    alt={viewingProduct.name}
                    fallbackLabel={viewingProduct.name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex-1 space-y-2 min-w-0">
                  <p className="text-xs font-medium text-slate-500">
                    {viewingProduct.categoryName} · {viewingProduct.unit}
                  </p>
                  <h3 className="text-xl font-bold text-slate-900">{viewingProduct.name}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {viewingProduct.description || 'No description added yet.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                    <span
                      className={`font-semibold ${
                        viewingProduct.isArchived
                          ? 'text-slate-500'
                          : viewingProduct.isPublished
                            ? 'text-[#0F5132]'
                            : 'text-amber-700'
                      }`}
                    >
                      {viewingProduct.isArchived
                        ? 'Archived'
                        : viewingProduct.isPublished
                          ? 'Published (Visible to Customers)'
                          : 'Hidden (Unavailable)'}
                    </span>
                    {viewingProduct.isFeatured && (
                      <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                        <Star className="w-3.5 h-3.5 fill-amber-400" />
                        Featured Product
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Selling Price</p>
                  <p className="mt-1 text-base font-bold font-mono text-slate-900 tabular-nums">
                    {formatCurrency(viewingProduct.sellingPrice)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Purchase Price</p>
                  <p className="mt-1 text-base font-bold font-mono text-slate-700 tabular-nums">
                    {formatCurrency(viewingProduct.purchaseCost)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Margin / {viewingProduct.unit}</p>
                  <p className="mt-1 text-base font-bold font-mono text-[#0F5132] tabular-nums">
                    {formatCurrency(viewingProduct.sellingPrice - viewingProduct.purchaseCost)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Current Stock</p>
                  <p className="mt-1 text-base font-bold font-mono text-slate-900 tabular-nums">
                    {viewingProduct.stock} {viewingProduct.unit}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5 text-xs text-slate-600 flex flex-wrap justify-between gap-2">
                <span>
                  Low stock alert: <strong>{viewingProduct.lowStockThreshold} {viewingProduct.unit}</strong>
                </span>
                <span>
                  Active orders: <strong>{viewingUsage.activeOrdersCount}</strong> · Historical orders:{' '}
                  <strong>{viewingUsage.historicalOrdersCount}</strong> · POS sales:{' '}
                  <strong>{viewingUsage.offlineSalesCount}</strong>
                </span>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {viewingProduct.isArchived ? (
                  <button
                    type="button"
                    onClick={() => handleRestoreProduct(viewingProduct)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 min-h-[40px]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore Product
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      await handleToggleAvailability(viewingProduct);
                      setViewingProduct({ ...viewingProduct, isPublished: !viewingProduct.isPublished });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 min-h-[40px]"
                  >
                    {viewingProduct.isPublished ? (
                      <>
                        <EyeOff className="w-3.5 h-3.5" />
                        Hide from Store
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" />
                        Publish to Store
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setDeleteError(null);
                    setConfirmProduct(viewingProduct);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 min-h-[40px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {viewingProduct.isArchived ? 'Delete Permanently' : 'Archive / Delete'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => openEditProductModal(viewingProduct)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c4228] min-h-[40px]"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit Product / Photo / Price
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {isProductModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden max-h-[94vh] flex flex-col">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {editingProduct ? `Edit Product: ${editingProduct.name}` : 'Add New Product'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingProduct
                    ? 'Update photo, prices, stock, unit, or availability.'
                    : 'Upload or take a product photo, set price & stock, and publish immediately.'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeProductModal}
                disabled={saving}
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Close product form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-5 sm:p-6 overflow-y-auto space-y-4">
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {error}
                </div>
              )}

              {/* Product Photo Section with Camera + File Picker + Instant Preview */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800">Product Photo</label>
                  {activePreviewSrc && (
                    <button
                      type="button"
                      onClick={handleClearPhoto}
                      className="text-xs font-medium text-red-700 hover:underline"
                    >
                      Remove Photo
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center">
                  <div className="w-28 h-24 rounded-xl overflow-hidden bg-white border border-slate-200 shrink-0 flex items-center justify-center">
                    {activePreviewSrc ? (
                      <StoreImage
                        src={activePreviewSrc}
                        alt={name || 'Product photo preview'}
                        fallbackLabel={name || 'Preview'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center text-slate-400 p-2 text-center">
                        <ImagePlus className="w-6 h-6 mb-1" />
                        <span className="text-[11px]">No Photo</span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 space-y-2.5 w-full">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[42px]"
                      >
                        <Camera className="w-4 h-4 text-[#0F5132]" />
                        Take Photo (Camera)
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[42px]"
                      >
                        <Upload className="w-4 h-4 text-[#0F5132]" />
                        Upload Photo
                      </button>

                      <input
                        ref={cameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handlePhotoSelected}
                        className="hidden"
                      />
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handlePhotoSelected}
                        className="hidden"
                      />
                    </div>

                    {pendingFile && (
                      <p className="text-[11px] font-medium text-[#0F5132]">
                        Selected: {pendingFile.name} (uploads to Firebase Storage on save)
                      </p>
                    )}

                    {uploadProgress !== null && (
                      <div className="space-y-1">
                        <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#0F5132] transition-all"
                            style={{ width: `${uploadProgress}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-600 font-mono">
                          Uploading photo... {uploadProgress}%
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] text-slate-500 mr-1">Quick icons:</span>
                      {STUDIO_PRODUCT_IMAGES.map((preset) => (
                        <button
                          key={preset.url}
                          type="button"
                          onClick={() => {
                            resetPendingPhoto();
                            setImageUrl(preset.url);
                          }}
                          className={`px-2 py-0.5 rounded text-[11px] border ${
                            !pendingFile && imageUrl === preset.url
                              ? 'border-[#0F5132] bg-emerald-50 text-[#0F5132] font-medium'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Product Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Fortune Mustard Oil 1 Litre"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Product Category <span className="text-red-600">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsCatModalOpen(true)}
                      className="text-[11px] font-medium text-[#0F5132] hover:underline"
                    >
                      + Manage Categories
                    </button>
                  </div>
                  <select
                    required
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  >
                    {categories.length === 0 && <option value="">Create a category first</option>}
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Unit <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as ProductUnit)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  >
                    {PRODUCT_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Selling Price (₹) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Purchase Price (₹) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={purchaseCost}
                    onChange={(e) => setPurchaseCost(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {editingProduct ? 'Current Stock Quantity' : 'Initial Stock Quantity'}{' '}
                    <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                  {editingProduct && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Leave as {initialEditStock} {editingProduct.unit} unless adjusting stock (logged to Inventory History).
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Low Stock Warning Quantity <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Availability Status
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setIsPublished(true)}
                      className={`rounded-lg border px-3 py-2.5 text-xs font-semibold text-left transition-colors ${
                        isPublished
                          ? 'border-[#0F5132] bg-emerald-50 text-[#0F5132]'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Available (Published)
                      <span className="block text-[11px] font-normal opacity-80 mt-0.5">
                        Visible in customer storefront
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsPublished(false)}
                      className={`rounded-lg border px-3 py-2.5 text-xs font-semibold text-left transition-colors ${
                        !isPublished
                          ? 'border-amber-600 bg-amber-50 text-amber-900'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Unavailable (Hidden)
                      <span className="block text-[11px] font-normal opacity-80 mt-0.5">
                        Hidden from customer storefront
                      </span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Display Order (Lower shows first)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={displayOrder}
                    onChange={(e) => setDisplayOrder(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => setIsFeatured(!isFeatured)}
                    className={`w-full rounded-lg border px-3.5 py-2 text-xs font-semibold flex items-center justify-between min-h-[42px] ${
                      isFeatured
                        ? 'border-amber-400 bg-amber-50 text-amber-900'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Star className={`w-4 h-4 ${isFeatured ? 'fill-amber-400 text-amber-600' : 'text-slate-400'}`} />
                      Feature on Homepage
                    </span>
                    <span>{isFeatured ? 'Yes' : 'No'}</span>
                  </button>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Product Description
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Weight, brand, quality notes, or pack details..."
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeProductModal}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[42px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2 rounded-lg bg-[#0F5132] text-xs font-bold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[42px]"
                >
                  {saving
                    ? uploadProgress !== null
                      ? `Uploading ${uploadProgress}%...`
                      : 'Saving...'
                    : editingProduct
                      ? 'Save Changes'
                      : 'Save Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete / Archive Confirmation Modal */}
      {confirmProduct && confirmUsage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2 text-slate-900">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                <h2 className="text-base font-bold">
                  {confirmProduct.isArchived ? 'Delete Product' : 'Remove Product'}
                </h2>
              </div>
              <button
                type="button"
                disabled={deletingAction}
                onClick={() => setConfirmProduct(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {deleteError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {deleteError}
                </div>
              )}

              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="w-12 h-12 rounded-lg overflow-hidden bg-white border border-slate-200 shrink-0">
                  <StoreImage
                    src={confirmProduct.imageUrl}
                    alt={confirmProduct.name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {confirmProduct.name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatCurrency(confirmProduct.sellingPrice)} · Stock: {confirmProduct.stock}{' '}
                    {confirmProduct.unit}
                  </p>
                </div>
              </div>

              {confirmUsage.activeOrdersCount > 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
                  <p className="font-semibold">Active Orders Found ({confirmUsage.activeOrdersCount})</p>
                  <p>
                    This product is part of active customer pickup orders. Permanent deletion is
                    disabled so active orders stay intact. You can safely archive it to hide it from
                    new customers.
                  </p>
                </div>
              ) : confirmUsage.historicalOrdersCount > 0 || confirmUsage.offlineSalesCount > 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
                  <p className="font-semibold">Order &amp; Sales History Preserved</p>
                  <p>
                    Found in {confirmUsage.historicalOrdersCount} customer order(s) and{' '}
                    {confirmUsage.offlineSalesCount} POS receipt(s). Archive this product to remove
                    it from the store while keeping historical orders and reports accurate.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-slate-600 leading-relaxed">
                  This product has no order or POS history. You can archive it (recoverable anytime)
                  or permanently delete it along with its uploaded storage photo.
                </p>
              )}

              <div className="pt-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <button
                  type="button"
                  disabled={deletingAction}
                  onClick={() => setConfirmProduct(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
                >
                  Cancel
                </button>

                {!confirmProduct.isArchived && (
                  <button
                    type="button"
                    disabled={deletingAction}
                    onClick={handleConfirmArchive}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 min-h-[40px]"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    {deletingAction ? 'Archiving...' : 'Archive Product'}
                  </button>
                )}

                {canPermanentlyDelete && (
                  <button
                    type="button"
                    disabled={deletingAction}
                    onClick={handleConfirmPermanentDelete}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 min-h-[40px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {deletingAction ? 'Deleting...' : 'Delete Permanently'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Category Management Quick Modal */}
      {isCatModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900">Quick Categories</h2>
              <button
                type="button"
                onClick={() => setIsCatModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-5">
              {catError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {catError}
                </div>
              )}

              <form onSubmit={handleCreateCategory} className="space-y-3">
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="New category name (e.g. Dairy & Eggs)"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                />
                <input
                  type="text"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Short description (optional)"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={catSaving}
                  className="w-full rounded-lg bg-[#0F5132] py-2 text-xs font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50"
                >
                  {catSaving ? 'Adding...' : 'Add Category'}
                </button>
              </form>

              <div className="divide-y divide-slate-100 border-t border-slate-100 max-h-60 overflow-y-auto">
                {categories.map((c) => (
                  <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-slate-900">{c.name}</p>
                      {c.description && <p className="text-xs text-slate-500">{c.description}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteCategoryDoc(c.id)}
                      className="p-1.5 text-slate-400 hover:text-red-700 rounded-lg"
                      title="Delete category"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
