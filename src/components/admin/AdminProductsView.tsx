import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Boxes,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  Edit3,
  Eye,
  EyeOff,
  FolderPlus,
  ImagePlus,
  Languages,
  Loader2,
  Minus,
  PackageX,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ACTIVE_ORDER_STATUSES,
  MANUAL_STOCK_REASONS,
  PRODUCT_UNITS,
  type ActorAccessContext,
  type Category,
  type OfflineSale,
  type Order,
  type Product,
  type ProductUnit,
  type ProductUnitOption,
  type ShopSettings,
  type StockAdjustmentReason,
} from '../../types';
import { STUDIO_PRODUCT_IMAGES, formatCurrency } from '../../lib/format';
import { registerBackAction } from '../../lib/capacitorBridge';
import { hasPerm } from '../../lib/permissions';
import {
  formatReadableFirebaseError,
  getEffectiveProductUnitOptions,
  suggestStockDeduction,
} from '../../lib/productUnits';
import {
  MAX_IMAGE_INPUT_FILE_BYTES,
  compressImageToFreeDataUrl,
  estimateBase64BinaryBytes,
  isSupportedImageFile,
} from '../../lib/imageCompression';
import {
  matchesBilingualProductQuery,
  normalizeProductInput,
} from '../../lib/bengaliNormalizer';
import {
  extractCustomTranslations,
  mergeCustomTranslationsIntoOtherDetails,
  resolveProductDisplayNames,
} from '../../lib/bilingualDisplay';
import { normalizeProductWithAssistant } from '../../lib/aiShoppingAssistant';
import {
  adjustProductStock,
  archiveOrRestoreProduct,
  batchArchiveOrRestoreProducts,
  batchSetProductsAvailability,
  deleteCategoryDoc,
  permanentlyDeleteProduct,
  saveCategory,
  saveProductWithAudit,
  setProductAvailability,
  updateCategoryAndSyncProducts,
  updateProductCatalogMeta,
  updateProductImageOnly,
} from '../../lib/storeOperations';
import {
  findFreeProductImages,
  prepareFreeImageCandidateForSave,
  testImageLoadable,
  type FreeImageCandidate,
} from '../../lib/freeProductImages';
import type { ActorAuditInfo } from '../../lib/teamOperations';
import type { ProductsQuickMode } from './AdminDashboardView';
import { AutoImageBulkModal } from './AutoImageBulkModal';
import { RemoveItemsPanel } from './RemoveItemsPanel';
import { StoreImage } from '../StoreImage';

interface AdminProductsViewProps {
  products: Product[];
  resolvedImages?: Record<string, string>;
  catalogError?: string | null;
  categories: Category[];
  orders: Order[];
  offlineSales: OfflineSale[];
  shop?: ShopSettings;
  actorId: string;
  access: ActorAccessContext;
  defaultLowStockThreshold: number;
  quickAddNonce?: number;
  productsIntent?: { mode: ProductsQuickMode; nonce: number };
  onOpenStockControl?: (mode: 'add' | 'reduce' | 'out') => void;
}

type StatusFilter = 'active' | 'available' | 'unavailable' | 'out_of_stock' | 'featured' | 'archived';
type StockLevelFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock';

interface ProductUsageSummary {
  activeOrdersCount: number;
  historicalOrdersCount: number;
  offlineSalesCount: number;
}

interface EditableUnitOption {
  id: string;
  label: string;
  packSize: string;
  unit: ProductUnit;
  sellingPrice: string;
  stockDeduct: string;
}

const QUICK_UNIT_PRESETS: Array<{ label: string; packSize: number; unit: ProductUnit }> = [
  { label: '250 Gram', packSize: 250, unit: 'Gram' },
  { label: '500 Gram', packSize: 500, unit: 'Gram' },
  { label: '1 KG', packSize: 1, unit: 'KG' },
  { label: '500 ML', packSize: 500, unit: 'ML' },
  { label: '1 Litre', packSize: 1, unit: 'Litre' },
  { label: '1 Piece', packSize: 1, unit: 'Piece' },
  { label: '1 Packet', packSize: 1, unit: 'Packet' },
  { label: '1 Box', packSize: 1, unit: 'Box' },
  { label: '1 Dozen', packSize: 1, unit: 'Dozen' },
];

export const AdminProductsView: React.FC<AdminProductsViewProps> = ({
  products,
  resolvedImages = {},
  catalogError = null,
  categories,
  orders,
  offlineSales,
  shop,
  actorId,
  access,
  defaultLowStockThreshold,
  quickAddNonce = 0,
  productsIntent,
  onOpenStockControl,
}) => {
  const actor: ActorAuditInfo = {
    uid: access.uid,
    name: access.name,
    roleLabel: access.roleLabel,
  };
  const canAddProducts = hasPerm(access, 'addProducts');
  const canEditProducts = hasPerm(access, 'editProducts');
  const canDeleteProducts = hasPerm(access, 'deleteProducts');
  const canUploadPhotos = hasPerm(access, 'uploadPhotos');
  const canManageCategories = hasPerm(access, 'manageCategories');
  const canAddStock = hasPerm(access, 'addStock');
  const canReduceStock = hasPerm(access, 'reduceStock');
  const canEditStockInline = canAddStock && canReduceStock;
  const canViewProfit = hasPerm(access, 'viewProfitReports');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [stockFilter, setStockFilter] = useState<StockLevelFilter>('all');
  const [catFilter, setCatFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const [removeWorkspaceOpen, setRemoveWorkspaceOpen] = useState(false);
  const [visibilityBannerOpen, setVisibilityBannerOpen] = useState(false);
  const [bulkHidingOut, setBulkHidingOut] = useState(false);
  const [feedbackState, setFeedbackState] = useState<{ msg: string; isError: boolean } | null>(null);

  // View Product Modal State
  const [viewingProduct, setViewingProduct] = useState<Product | null>(null);

  // Add / Edit Product Modal State
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [customBnName, setCustomBnName] = useState('');
  const [customEnName, setCustomEnName] = useState('');
  const [description, setDescription] = useState('');
  const [barcode, setBarcode] = useState('');
  const [otherDetails, setOtherDetails] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [purchaseCost, setPurchaseCost] = useState('');
  const [stock, setStock] = useState('');
  const [initialEditStock, setInitialEditStock] = useState<number>(0);
  const [lowStockThreshold, setLowStockThreshold] = useState('');
  const [unit, setUnit] = useState<ProductUnit>('Piece');
  const [unitRows, setUnitRows] = useState<EditableUnitOption[]>([]);
  const [imageUrl, setImageUrl] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [pendingCompressedDataUrl, setPendingCompressedDataUrl] = useState<string | null>(null);
  const [pendingCompressedMeta, setPendingCompressedMeta] = useState<{
    binaryBytes: number;
    width: number;
    height: number;
  } | null>(null);
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [isPublished, setIsPublished] = useState(true);
  const [isFeatured, setIsFeatured] = useState(false);
  const [displayOrder, setDisplayOrder] = useState('0');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiNormalizing, setAiNormalizing] = useState(false);
  const [aiNormalizeNote, setAiNormalizeNote] = useState<string | null>(null);

  // Free Automatic Product Image State
  const [bulkAutoImageOpen, setBulkAutoImageOpen] = useState(false);
  const [autoImageCandidates, setAutoImageCandidates] = useState<FreeImageCandidate[]>([]);
  const [autoImageIdx, setAutoImageIdx] = useState(0);
  const [autoImageStatus, setAutoImageStatus] = useState<
    'idle' | 'searching' | 'matched' | 'approved' | 'no_match' | 'ambiguous' | 'error'
  >('idle');
  const [autoImageMessage, setAutoImageMessage] = useState<string | null>(null);
  const [autoImageMatchInfo, setAutoImageMatchInfo] = useState<{
    canonicalLabel: string;
    categoryLabel?: string;
  } | null>(null);
  const [preparingAutoImage, setPreparingAutoImage] = useState(false);

  // Image Debugging & Health State
  const [imageDebugOpen, setImageDebugOpen] = useState(false);
  const [imageDebugFilter, setImageDebugFilter] = useState<'all' | 'issues' | 'saved'>('all');
  const [testingAllImages, setTestingAllImages] = useState(false);
  const [imageDebugResults, setImageDebugResults] = useState<
    Record<
      string,
      {
        status: 'testing' | 'ok' | 'auto_ok' | 'failed';
        message: string;
        testedUrl?: string;
        testedCandidate?: FreeImageCandidate;
        dimensions?: string;
      }
    >
  >({});
  const [debugBusyId, setDebugBusyId] = useState<string | null>(null);
  const [debugReplaceTarget, setDebugReplaceTarget] = useState<Product | null>(null);
  const debugReplaceInputRef = useRef<HTMLInputElement | null>(null);

  // Inline Stock Modal State
  const [stockModal, setStockModal] = useState<{
    product: Product;
    mode: 'add' | 'reduce';
  } | null>(null);
  const [stockDelta, setStockDelta] = useState('1');
  const [stockReason, setStockReason] = useState<StockAdjustmentReason>('New Purchase');
  const [stockNote, setStockNote] = useState('');
  const [stockSaving, setStockSaving] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);

  // Delete / Archive Confirmation Modal State
  const [confirmProduct, setConfirmProduct] = useState<Product | null>(null);
  const [deletingAction, setDeletingAction] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Category modal state
  const [isCatModalOpen, setIsCatModalOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [catSaving, setCatSaving] = useState(false);
  const [catError, setCatError] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modalFormRef = useRef<HTMLFormElement | null>(null);
  const manualPhotoLockRef = useRef(false);
  const autoSearchSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) {
        URL.revokeObjectURL(pendingPreviewUrl);
      }
    };
  }, [pendingPreviewUrl]);

  useEffect(() => {
    if (
      !confirmProduct &&
      !stockModal &&
      !isCatModalOpen &&
      !isProductModalOpen &&
      !viewingProduct &&
      !removeWorkspaceOpen
    ) {
      return;
    }
    return registerBackAction(() => {
      if (confirmProduct) {
        if (!deletingAction) setConfirmProduct(null);
        return true;
      }
      if (stockModal) {
        if (!stockSaving) setStockModal(null);
        return true;
      }
      if (isCatModalOpen) {
        if (!catSaving) setIsCatModalOpen(false);
        return true;
      }
      if (isProductModalOpen) {
        if (!saving) setIsProductModalOpen(false);
        return true;
      }
      if (viewingProduct) {
        setViewingProduct(null);
        return true;
      }
      if (removeWorkspaceOpen) {
        setRemoveWorkspaceOpen(false);
        return true;
      }
      return false;
    });
  }, [
    confirmProduct,
    deletingAction,
    stockModal,
    stockSaving,
    isCatModalOpen,
    catSaving,
    isProductModalOpen,
    saving,
    viewingProduct,
    removeWorkspaceOpen,
  ]);

  const showFeedback = (msg: string, isError = false) => {
    setFeedbackState({ msg, isError });
    setTimeout(() => {
      setFeedbackState((cur) => (cur?.msg === msg ? null : cur));
    }, 4200);
  };

  const counts = useMemo(() => {
    const active = products.filter((p) => !p.isArchived);
    return {
      active: active.length,
      available: active.filter((p) => p.isPublished).length,
      unavailable: active.filter((p) => !p.isPublished).length,
      outOfStock: active.filter((p) => p.stock <= 0).length,
      featured: active.filter((p) => p.isFeatured).length,
      archived: products.filter((p) => p.isArchived).length,
    };
  }, [products]);

  const productsMissingImages = useMemo(
    () => products.filter((p) => !p.isArchived && (!p.imageUrl || !p.imageUrl.trim())),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter === 'archived') {
        if (!p.isArchived) return false;
      } else {
        if (p.isArchived) return false;
        if (statusFilter === 'available' && !p.isPublished) return false;
        if (statusFilter === 'unavailable' && p.isPublished) return false;
        if (statusFilter === 'out_of_stock' && p.stock > 0) return false;
        if (statusFilter === 'featured' && !p.isFeatured) return false;
      }
      if (stockFilter === 'in_stock' && p.stock <= 0) return false;
      if (stockFilter === 'low_stock' && !(p.stock > 0 && p.stock <= p.lowStockThreshold)) {
        return false;
      }
      if (stockFilter === 'out_of_stock' && p.stock > 0) return false;
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (q && !matchesBilingualProductQuery(p, search)) {
        return false;
      }
      return true;
    });
  }, [products, search, statusFilter, stockFilter, catFilter]);

  const selectedProducts = useMemo(
    () => products.filter((p) => selectedIds.includes(p.id)),
    [products, selectedIds]
  );

  const allFilteredSelected =
    filteredProducts.length > 0 && filteredProducts.every((p) => selectedIds.includes(p.id));

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const visible = new Set(filteredProducts.map((p) => p.id));
      setSelectedIds((prev) => prev.filter((id) => !visible.has(id)));
    } else {
      const next = new Set(selectedIds);
      for (const p of filteredProducts) next.add(p.id);
      setSelectedIds(Array.from(next));
    }
  };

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
    setPendingCompressedDataUrl(null);
    setPendingCompressedMeta(null);
    setCompressingPhoto(false);
    setUploadProgress(null);
    setPhotoUploadError(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const openNewProductModal = () => {
    resetPendingPhoto();
    manualPhotoLockRef.current = false;
    autoSearchSeqRef.current += 1;
    setAutoImageCandidates([]);
    setAutoImageIdx(0);
    setAutoImageStatus('idle');
    setAutoImageMessage(null);
    setAutoImageMatchInfo(null);
    setPreparingAutoImage(false);
    setViewingProduct(null);
    setEditingProduct(null);
    setName('');
    setCustomBnName('');
    setCustomEnName('');
    setDescription('');
    setBarcode('');
    setOtherDetails('');
    setCategoryId(categories[0]?.id || '');
    setSellingPrice('');
    setPurchaseCost('');
    setStock('');
    setInitialEditStock(0);
    setLowStockThreshold('');
    setUnit('Piece');
    setUnitRows([]);
    setImageUrl('');
    setIsPublished(true);
    setIsFeatured(false);
    setDisplayOrder(String(products.filter((p) => !p.isArchived).length + 1));
    setError(null);
    setAiNormalizeNote(null);
    setPhotoUploadError(null);
    setUploadProgress(null);
    setIsProductModalOpen(true);
  };

  useEffect(() => {
    if (quickAddNonce > 0 && canAddProducts) {
      setRemoveWorkspaceOpen(false);
      openNewProductModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAddNonce, canAddProducts]);

  useEffect(() => {
    if (!productsIntent || productsIntent.nonce === 0) return;
    setViewingProduct(null);
    setConfirmProduct(null);
    setIsCatModalOpen(false);
    setStockFilter('all');

    if (productsIntent.mode === 'add') {
      setRemoveWorkspaceOpen(false);
      setVisibilityBannerOpen(false);
      if (canAddProducts) openNewProductModal();
    } else if (productsIntent.mode === 'remove') {
      setVisibilityBannerOpen(false);
      setRemoveWorkspaceOpen(true);
    } else if (productsIntent.mode === 'out_of_stock') {
      setRemoveWorkspaceOpen(false);
      setVisibilityBannerOpen(false);
      setStatusFilter('out_of_stock');
    } else if (productsIntent.mode === 'visibility') {
      setRemoveWorkspaceOpen(false);
      setStatusFilter('active');
      setVisibilityBannerOpen(true);
    } else if (productsIntent.mode === 'categories') {
      setRemoveWorkspaceOpen(false);
      setVisibilityBannerOpen(false);
      if (canManageCategories) setIsCatModalOpen(true);
    } else {
      setRemoveWorkspaceOpen(false);
      setVisibilityBannerOpen(false);
      setStatusFilter('active');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productsIntent]);

  const openEditProductModal = (p: Product) => {
    resetPendingPhoto();
    manualPhotoLockRef.current = Boolean(p.imageUrl && p.imageUrl.trim());
    autoSearchSeqRef.current += 1;
    setAutoImageCandidates([]);
    setAutoImageIdx(0);
    setAutoImageStatus('idle');
    setAutoImageMessage(null);
    setAutoImageMatchInfo(null);
    setPreparingAutoImage(false);
    setViewingProduct(null);
    setEditingProduct(p);
    const extracted = extractCustomTranslations(p.otherDetails);
    setName(p.name);
    setCustomBnName(extracted.customBn);
    setCustomEnName(extracted.customEn);
    setDescription(p.description || '');
    setBarcode(p.barcode || '');
    setOtherDetails(extracted.cleanNotes);
    setCategoryId(p.categoryId === 'general' ? '' : p.categoryId);
    setSellingPrice(String(p.sellingPrice));
    setPurchaseCost(p.purchaseCost > 0 ? String(p.purchaseCost) : '');
    setStock(String(p.stock));
    setInitialEditStock(p.stock);
    setLowStockThreshold(String(p.lowStockThreshold ?? 0));
    setUnit(p.unit || 'Piece');
    setUnitRows(
      (p.unitPrices || []).map((opt) => ({
        id: opt.id,
        label: opt.label,
        packSize: String(opt.packSize),
        unit: opt.unit,
        sellingPrice: String(opt.sellingPrice),
        stockDeduct: String(opt.stockDeduct),
      }))
    );
    setImageUrl(p.imageUrl || '');
    setIsPublished(p.isPublished);
    setIsFeatured(Boolean(p.isFeatured));
    setDisplayOrder(String(p.displayOrder ?? 0));
    setError(null);
    setAiNormalizeNote(null);
    setPhotoUploadError(null);
    setUploadProgress(null);
    setIsProductModalOpen(true);
  };

  const closeProductModal = () => {
    if (saving || preparingAutoImage) return;
    autoSearchSeqRef.current += 1;
    resetPendingPhoto();
    setIsProductModalOpen(false);
  };

  const processSelectedPhotoFile = async (file: File) => {
    setError(null);
    setPhotoUploadError(null);
    manualPhotoLockRef.current = true;
    autoSearchSeqRef.current += 1;
    setAutoImageStatus('idle');
    setAutoImageMessage(null);
    setAutoImageMatchInfo(null);

    if (!isSupportedImageFile(file)) {
      const msg = 'Please select a valid image file (JPG, PNG, or WebP).';
      setPhotoUploadError(msg);
      setError(msg);
      return;
    }
    if (file.size > MAX_IMAGE_INPUT_FILE_BYTES) {
      const msg = 'Selected image must be smaller than 20 MB.';
      setPhotoUploadError(msg);
      setError(msg);
      return;
    }

    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    const localPreview = URL.createObjectURL(file);
    setPendingFile(file);
    setPendingPreviewUrl(localPreview);
    setPendingCompressedDataUrl(null);
    setPendingCompressedMeta(null);
    setCompressingPhoto(true);
    setUploadProgress(10);

    try {
      const compressed = await compressImageToFreeDataUrl(file, {
        target: 'product',
        onProgress: (pct) => setUploadProgress(pct),
      });
      setPendingCompressedDataUrl(compressed.dataUrl);
      setPendingCompressedMeta({
        binaryBytes: compressed.binaryBytes,
        width: compressed.width,
        height: compressed.height,
      });
      setPendingPreviewUrl(null);
      URL.revokeObjectURL(localPreview);
      setPhotoUploadError(null);
    } catch (compressErr: unknown) {
      const msg = formatReadableFirebaseError(compressErr);
      setPendingCompressedDataUrl(null);
      setPendingCompressedMeta(null);
      setPhotoUploadError(msg);
      setError(
        `${msg} You can click "Retry Photo" or "Upload Product Without Photo".`
      );
    } finally {
      setCompressingPhoto(false);
      setUploadProgress(null);
    }
  };

  const handlePhotoSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void processSelectedPhotoFile(file);
  };

  const handleClearPhoto = () => {
    manualPhotoLockRef.current = true;
    autoSearchSeqRef.current += 1;
    resetPendingPhoto();
    setImageUrl('');
    setAutoImageStatus('idle');
    setAutoImageMatchInfo(null);
    setAutoImageMessage('Photo removed. Upload a custom image or click "Find Food Image" anytime.');
  };

  const runFreeAutoImageLookup = async (
    queryText: string,
    opts?: { skipLocalCache?: boolean; force?: boolean; cycleExisting?: boolean }
  ) => {
    const trimmed = queryText.trim();
    if (!trimmed) {
      setAutoImageStatus('idle');
      setAutoImageMessage(null);
      setAutoImageMatchInfo(null);
      return;
    }

    if (opts?.cycleExisting && autoImageCandidates.length > 1) {
      const nextIdx = (autoImageIdx + 1) % autoImageCandidates.length;
      const nextCand = autoImageCandidates[nextIdx];
      manualPhotoLockRef.current = false;
      resetPendingPhoto();
      setAutoImageIdx(nextIdx);
      setImageUrl(nextCand.url);
      setAutoImageStatus('matched');
      setAutoImageMessage(
        `Suggested food image (${nextIdx + 1}/${autoImageCandidates.length}) · ${nextCand.sourceLabel}`
      );
      return;
    }

    const seq = ++autoSearchSeqRef.current;
    const selectedCategoryName = categories.find((c) => c.id === categoryId)?.name;
    setAutoImageStatus('searching');
    setAutoImageMessage('Searching free food & grocery image sources...');

    try {
      const result = await findFreeProductImages({
        productName: trimmed,
        categoryName: selectedCategoryName,
        existingProducts: products,
        includeExternalSources: true,
        skipLocalCache: Boolean(opts?.skipLocalCache),
        limit: 8,
      });

      if (autoSearchSeqRef.current !== seq) return;
      if (!opts?.force && manualPhotoLockRef.current) return;

      if (result.status === 'matched' && result.candidates.length > 0) {
        const startIdx =
          opts?.skipLocalCache && result.candidates.length > 1 && result.candidates[0].url === imageUrl
            ? 1
            : 0;
        const chosen = result.candidates[startIdx] || result.candidates[0];
        if (opts?.force) {
          manualPhotoLockRef.current = false;
          resetPendingPhoto();
        }
        setAutoImageCandidates(result.candidates);
        setAutoImageIdx(startIdx);
        setAutoImageMatchInfo({
          canonicalLabel: result.canonicalLabel,
          categoryLabel: result.categoryLabel,
        });
        setImageUrl(chosen.url);
        setAutoImageStatus('matched');
        setAutoImageMessage(
          `Suggested food image (${startIdx + 1}/${result.candidates.length}) · ${chosen.sourceLabel}`
        );
      } else {
        setAutoImageCandidates([]);
        setAutoImageIdx(0);
        setAutoImageMatchInfo(null);
        if (!manualPhotoLockRef.current || opts?.force) {
          setImageUrl('');
        }
        setAutoImageStatus(result.status === 'ambiguous' ? 'ambiguous' : 'no_match');
        setAutoImageMessage(
          result.reason || 'No confident food match found — showing clean placeholder.'
        );
      }
    } catch {
      if (autoSearchSeqRef.current !== seq) return;
      setAutoImageStatus('error');
      setAutoImageMessage('Could not reach free image sources right now. You can upload a photo manually.');
    }
  };

  useEffect(() => {
    if (!isProductModalOpen || editingProduct || !canUploadPhotos) return;
    if (manualPhotoLockRef.current || pendingFile) return;

    const trimmed = name.trim();
    if (trimmed.length < 2) {
      autoSearchSeqRef.current += 1;
      setAutoImageCandidates([]);
      setAutoImageIdx(0);
      setAutoImageStatus('idle');
      setAutoImageMessage(null);
      setAutoImageMatchInfo(null);
      setImageUrl('');
      return;
    }

    const timer = setTimeout(() => {
      void runFreeAutoImageLookup(trimmed);
    }, 520);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, categoryId, isProductModalOpen, editingProduct, canUploadPhotos]);

  const handleApproveAutoImage = async () => {
    const activeCand = autoImageCandidates[autoImageIdx];
    if (!activeCand || preparingAutoImage) return;
    setPreparingAutoImage(true);
    setAutoImageMessage('Preparing compressed free image...');
    try {
      const prepared = await prepareFreeImageCandidateForSave({
        candidate: activeCand,
        productName: name.trim() || activeCand.title || 'Product',
      });
      manualPhotoLockRef.current = true;
      setImageUrl(prepared.imageUrl);
      setAutoImageStatus('approved');
      setAutoImageMessage(prepared.note);
    } catch (err: unknown) {
      setAutoImageStatus('error');
      setAutoImageMessage(formatReadableFirebaseError(err));
    } finally {
      setPreparingAutoImage(false);
    }
  };

  const handleFindAnotherFreeImage = () => {
    if (!name.trim()) {
      setAutoImageMessage('Enter a product name first to search free images.');
      return;
    }
    if (autoImageCandidates.length > 1) {
      void runFreeAutoImageLookup(name, { force: true, cycleExisting: true });
    } else {
      void runFreeAutoImageLookup(name, { force: true, skipLocalCache: true });
    }
  };

  const addUnitRow = (preset?: { label: string; packSize: number; unit: ProductUnit }) => {
    const chosenUnit = preset?.unit || unit;
    const chosenPack = preset?.packSize || 1;
    const chosenLabel = preset?.label || `${chosenPack} ${chosenUnit}`;
    const suggestedDeduct = suggestStockDeduction(chosenPack, chosenUnit, unit);

    setUnitRows((prev) => {
      if (prev.length >= 12) return prev;
      return [
        ...prev,
        {
          id: `u_${Date.now()}_${prev.length + 1}`,
          label: chosenLabel,
          packSize: String(chosenPack),
          unit: chosenUnit,
          sellingPrice: '',
          stockDeduct: String(suggestedDeduct),
        },
      ];
    });
  };

  const updateUnitRow = (
    idx: number,
    patch: Partial<EditableUnitOption>,
    autoSyncLabelAndDeduct = false
  ) => {
    setUnitRows((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (autoSyncLabelAndDeduct) {
          const pSize = Number(next.packSize) || 1;
          next.label = `${pSize} ${next.unit}`;
          next.stockDeduct = String(suggestStockDeduction(pSize, next.unit, unit));
        }
        return next;
      })
    );
  };

  const removeUnitRow = (idx: number) => {
    setUnitRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const submitProduct = async (skipPendingPhoto: boolean) => {
    setError(null);
    setPhotoUploadError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Product name is required.');
      return;
    }

    // Build validated unitPrices (optional)
    const parsedUnitPrices: ProductUnitOption[] = [];
    for (let i = 0; i < unitRows.length; i += 1) {
      const r = unitRows[i];
      const uPrice = Number(r.sellingPrice);
      const uSize = Number(r.packSize || '1');
      const uDeduct = Number(r.stockDeduct || '1');
      const uLabel = r.label.trim() || `${uSize} ${r.unit}`;
      if (!r.sellingPrice.trim() && !r.label.trim()) continue;
      if (!Number.isFinite(uPrice) || uPrice <= 0) {
        setError(`Unit option "${uLabel}" must have a selling price greater than 0.`);
        return;
      }
      if (!Number.isFinite(uSize) || uSize <= 0) {
        setError(`Unit option "${uLabel}" must have a valid pack size greater than 0.`);
        return;
      }
      if (!Number.isFinite(uDeduct) || uDeduct <= 0) {
        setError(`Unit option "${uLabel}" must deduct more than 0 from stock.`);
        return;
      }
      parsedUnitPrices.push({
        id: r.id,
        label: uLabel.slice(0, 40),
        unit: r.unit,
        packSize: Number(uSize.toFixed(3)),
        sellingPrice: Number(uPrice.toFixed(2)),
        stockDeduct: Number(uDeduct.toFixed(4)),
      });
    }

    const rawSell = sellingPrice.trim() === '' ? 0 : Number(sellingPrice);
    const effectiveSell =
      Number.isFinite(rawSell) && rawSell > 0
        ? rawSell
        : parsedUnitPrices.length > 0
          ? parsedUnitPrices[0].sellingPrice
          : 0;

    if (!Number.isFinite(effectiveSell) || effectiveSell <= 0) {
      setError('Please enter a valid Selling Price greater than 0 (or add a unit option price).');
      return;
    }

    const cost = purchaseCost.trim() === '' ? 0 : Number(purchaseCost);
    const qty = stock.trim() === '' ? 0 : Number(stock);
    const low = lowStockThreshold.trim() === '' ? 0 : Number(lowStockThreshold);
    const orderNum = displayOrder.trim() === '' ? 0 : Number(displayOrder);

    if (!Number.isFinite(cost) || cost < 0) {
      setError('Purchase price cannot be negative.');
      return;
    }
    if (!Number.isFinite(qty) || qty < 0) {
      setError('Stock quantity cannot be negative.');
      return;
    }
    if (!Number.isFinite(low) || low < 0) {
      setError('Low stock alert quantity cannot be negative.');
      return;
    }
    if (!Number.isFinite(orderNum) || orderNum < 0) {
      setError('Display order must be 0 or higher.');
      return;
    }

    const chosenCat = categories.find((c) => c.id === categoryId);
    const finalCatId = chosenCat?.id || 'general';
    const finalCatName = chosenCat?.name || 'General';

    setSaving(true);
    try {
      let finalImageUrl = imageUrl.trim();
      if (pendingFile && !skipPendingPhoto) {
        if (pendingCompressedDataUrl) {
          finalImageUrl = pendingCompressedDataUrl;
        } else {
          try {
            setCompressingPhoto(true);
            setUploadProgress(10);
            const compressed = await compressImageToFreeDataUrl(pendingFile, {
              target: 'product',
              onProgress: (pct) => setUploadProgress(pct),
            });
            finalImageUrl = compressed.dataUrl;
            setPendingCompressedDataUrl(compressed.dataUrl);
            setPendingCompressedMeta({
              binaryBytes: compressed.binaryBytes,
              width: compressed.width,
              height: compressed.height,
            });
          } catch (photoErr: unknown) {
            const msg = formatReadableFirebaseError(photoErr);
            setPhotoUploadError(msg);
            setError(
              `${msg} You can click "Retry Photo" or "Upload Product Without Photo" below.`
            );
            modalFormRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            setSaving(false);
            setCompressingPhoto(false);
            setUploadProgress(null);
            return;
          } finally {
            setCompressingPhoto(false);
          }
        }
      } else if (!pendingFile && finalImageUrl.startsWith('https://')) {
        const matchedCand =
          autoImageCandidates[autoImageIdx]?.url === finalImageUrl
            ? autoImageCandidates[autoImageIdx]
            : {
                id: 'auto_remote',
                url: finalImageUrl,
                thumbnailUrl: finalImageUrl,
                source: 'wikimedia_commons' as const,
                sourceLabel: 'Free Public Image',
                title: trimmedName,
              };
        try {
          setPreparingAutoImage(true);
          const prepared = await prepareFreeImageCandidateForSave({
            candidate: matchedCand,
            productName: trimmedName,
          });
          finalImageUrl = prepared.imageUrl;
        } catch (prepErr: unknown) {
          const msg = formatReadableFirebaseError(prepErr);
          setPhotoUploadError(msg);
          setError(`Product image check failed: ${msg}`);
          modalFormRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
          setSaving(false);
          return;
        } finally {
          setPreparingAutoImage(false);
        }
      }

      const stockEdited = Boolean(
        editingProduct &&
          canEditStockInline &&
          Math.abs(Number(qty.toFixed(3)) - initialEditStock) > 0.0001
      );

      const mergedOtherDetails = mergeCustomTranslationsIntoOtherDetails(otherDetails, {
        bn: customBnName,
        en: customEnName,
      });

      await saveProductWithAudit({
        existingId: editingProduct?.id,
        actorId,
        actor,
        name: trimmedName,
        description,
        barcode,
        otherDetails: mergedOtherDetails,
        categoryId: finalCatId,
        categoryName: finalCatName,
        sellingPrice: effectiveSell,
        purchaseCost: cost,
        stock: qty,
        stockEdited,
        lowStockThreshold: low,
        unit,
        unitPrices: parsedUnitPrices,
        imageUrl: finalImageUrl,
        isPublished,
        isArchived: editingProduct ? editingProduct.isArchived : false,
        isFeatured,
        displayOrder: orderNum,
        previousImageUrl: editingProduct?.imageUrl,
        allProducts: products,
      });

      if (!editingProduct) {
        setSearch('');
        setCatFilter('all');
        setStockFilter('all');
        setStatusFilter('active');
        setRemoveWorkspaceOpen(false);
      }

      resetPendingPhoto();
      setIsProductModalOpen(false);
      showFeedback(
        editingProduct
          ? `Updated "${trimmedName}" successfully in Firebase.`
          : qty <= 0
            ? `Uploaded "${trimmedName}" to Firebase (marked Out of Stock until stock is added).`
            : `Uploaded "${trimmedName}" to Firebase and published to store.`
      );
    } catch (err: unknown) {
      setError(formatReadableFirebaseError(err));
      modalFormRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitProduct(false);
  };

  const handleToggleAvailability = async (p: Product) => {
    try {
      await setProductAvailability(p.id, !p.isPublished, actor, p.name);
      showFeedback(
        !p.isPublished
          ? `"${p.name}" is now visible on the Customer Home Page.`
          : `"${p.name}" is now hidden from the Customer Home Page.`
      );
    } catch (err: unknown) {
      showFeedback(formatReadableFirebaseError(err), true);
    }
  };

  const handleMarkOutOfStock = async (p: Product) => {
    if (!canReduceStock) return;
    if (p.stock <= 0) {
      if (canAddStock) openInlineStockModal(p, 'add');
      return;
    }
    try {
      await adjustProductStock({
        productId: p.id,
        mode: 'set',
        quantity: 0,
        reason: 'Stock Correction',
        note: 'Marked Out of Stock from Product Management',
        actorId,
        actor,
      });
      showFeedback(`"${p.name}" set to 0 ${p.unit} — marked Out of Stock.`);
    } catch (err: unknown) {
      showFeedback(formatReadableFirebaseError(err), true);
    }
  };

  const openInlineStockModal = (product: Product, mode: 'add' | 'reduce') => {
    setStockModal({ product, mode });
    setStockDelta('1');
    setStockReason(mode === 'add' ? 'New Purchase' : 'Offline Sale');
    setStockNote('');
    setStockError(null);
  };

  const handleConfirmInlineStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockModal) return;
    setStockError(null);
    const val = Number(stockDelta);
    if (!Number.isFinite(val) || val <= 0) {
      setStockError('Enter a valid positive quantity.');
      return;
    }
    setStockSaving(true);
    try {
      const target = stockModal.product;
      const res = await adjustProductStock({
        productId: target.id,
        mode: stockModal.mode,
        quantity: val,
        reason: stockReason,
        note: stockNote,
        actorId,
        actor,
      });
      setStockModal(null);
      showFeedback(
        res.newStock === 0
          ? `"${target.name}" is now at 0 ${target.unit} (Out of Stock).`
          : `Updated "${target.name}" stock: ${res.previousStock} → ${res.newStock} ${target.unit}.`
      );
    } catch (err: unknown) {
      setStockError(formatReadableFirebaseError(err));
    } finally {
      setStockSaving(false);
    }
  };

  const handleBulkVisibility = async (publish: boolean) => {
    const targets = selectedProducts.filter((p) => !p.isArchived && p.isPublished !== publish);
    if (targets.length === 0) return;
    setBulkBusy(true);
    try {
      const count = await batchSetProductsAvailability(targets, publish, actor);
      setSelectedIds([]);
      showFeedback(
        publish
          ? `Published ${count} product(s) to the Customer Home Page.`
          : `Hid ${count} product(s) from the Customer Home Page.`
      );
    } catch (err: unknown) {
      showFeedback(formatReadableFirebaseError(err), true);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkArchive = async () => {
    const targets = selectedProducts.filter((p) => !p.isArchived);
    if (targets.length === 0) return;
    setBulkBusy(true);
    try {
      const count = await batchArchiveOrRestoreProducts(targets, true, false, actor);
      setSelectedIds([]);
      showFeedback(`Archived ${count} product(s). Historical order & POS records stay safe.`);
    } catch (err: unknown) {
      showFeedback(formatReadableFirebaseError(err), true);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleHideAllOutOfStock = async () => {
    const publishedOut = products.filter((p) => !p.isArchived && p.stock <= 0 && p.isPublished);
    if (publishedOut.length === 0) return;
    setBulkHidingOut(true);
    try {
      const count = await batchSetProductsAvailability(publishedOut, false, actor);
      showFeedback(`Hid ${count} out-of-stock product(s) from the customer home page.`);
    } catch (err: unknown) {
      showFeedback(formatReadableFirebaseError(err), true);
    } finally {
      setBulkHidingOut(false);
    }
  };

  const handleToggleFeatured = async (p: Product) => {
    try {
      await updateProductCatalogMeta(p.id, { isFeatured: !p.isFeatured }, actor, p.name);
      showFeedback(
        !p.isFeatured
          ? `"${p.name}" marked as Featured on the customer homepage.`
          : `Removed "${p.name}" from Featured products.`
      );
    } catch (err: unknown) {
      showFeedback(formatReadableFirebaseError(err), true);
    }
  };

  const handleRestoreProduct = async (p: Product) => {
    try {
      await archiveOrRestoreProduct(p.id, false, true, actor, p.name);
      setViewingProduct(null);
      showFeedback(`Restored "${p.name}" to active products.`);
    } catch (err: unknown) {
      showFeedback(formatReadableFirebaseError(err), true);
    }
  };

  const handleConfirmArchive = async () => {
    if (!confirmProduct) return;
    setDeleteError(null);
    setDeletingAction(true);
    try {
      await archiveOrRestoreProduct(confirmProduct.id, true, false, actor, confirmProduct.name);
      const archivedName = confirmProduct.name;
      setConfirmProduct(null);
      setViewingProduct(null);
      showFeedback(`Archived "${archivedName}". Hidden from customers while keeping order history.`);
    } catch (err: unknown) {
      setDeleteError(formatReadableFirebaseError(err));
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
      await permanentlyDeleteProduct(confirmProduct, products, actor, {
        orders,
        offlineSales,
        shopSettings: shop,
      });
      setConfirmProduct(null);
      setViewingProduct(null);
      showFeedback(`Permanently deleted "${deletedName}".`);
    } catch (err: unknown) {
      setDeleteError(formatReadableFirebaseError(err));
    } finally {
      setDeletingAction(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setCatError(null);
    if (!catName.trim()) {
      setCatError('Category name is required.');
      return;
    }
    setCatSaving(true);
    try {
      if (editingCat) {
        await updateCategoryAndSyncProducts(editingCat, catName, catDesc, products, actor);
        showFeedback(`Updated category "${catName.trim()}".`);
      } else {
        await saveCategory(catName, catDesc, categories.length + 1, undefined, actor);
        showFeedback(`Added category "${catName.trim()}".`);
      }
      setEditingCat(null);
      setCatName('');
      setCatDesc('');
    } catch (err: unknown) {
      setCatError(formatReadableFirebaseError(err));
    } finally {
      setCatSaving(false);
    }
  };

  const handleDeleteCategory = async (c: Category) => {
    setCatError(null);
    const inUse = products.filter((p) => p.categoryId === c.id && !p.isArchived).length;
    if (inUse > 0) {
      setCatError(`Cannot delete "${c.name}" while ${inUse} active product(s) are assigned to it.`);
      return;
    }
    try {
      await deleteCategoryDoc(c.id, actor, c.name);
      showFeedback(`Deleted category "${c.name}".`);
    } catch (err: unknown) {
      setCatError(formatReadableFirebaseError(err));
    }
  };

  const activePreviewSrc = pendingCompressedDataUrl || pendingPreviewUrl || imageUrl;
  const confirmUsage = confirmProduct ? getProductUsage(confirmProduct.id) : null;
  const canPermanentlyDelete = Boolean(
    confirmUsage &&
      confirmUsage.activeOrdersCount === 0 &&
      confirmUsage.historicalOrdersCount === 0 &&
      confirmUsage.offlineSalesCount === 0
  );
  const viewingUsage = viewingProduct ? getProductUsage(viewingProduct.id) : null;

  const publishedOutOfStockCount = products.filter(
    (p) => !p.isArchived && p.stock <= 0 && p.isPublished
  ).length;

  const liveResolvedDisplay = useMemo(() => {
    const catName = categories.find((c) => c.id === categoryId)?.name || 'General';
    const previewOther = mergeCustomTranslationsIntoOtherDetails(otherDetails, {
      bn: customBnName,
      en: customEnName,
    });
    return resolveProductDisplayNames({
      name: name.trim() || 'Product',
      otherDetails: previewOther,
      categoryName: catName,
    });
  }, [name, customBnName, customEnName, otherDetails, categoryId, categories]);

  const liveNormalizedSuggestion = useMemo(() => {
    if (!name.trim()) return null;
    const catName = categories.find((c) => c.id === categoryId)?.name;
    return normalizeProductInput({
      name,
      description,
      unit,
      categoryName: catName,
    });
  }, [name, description, unit, categoryId, categories]);

  const handleApplyAiNormalization = async () => {
    if (!name.trim() || aiNormalizing) return;
    setAiNormalizing(true);
    setAiNormalizeNote(null);
    try {
      const catName = categories.find((c) => c.id === categoryId)?.name;
      const result = await normalizeProductWithAssistant({
        rawName: name,
        description,
        categoryName: catName,
      });
      // Non-destructive: populate customer Bengali & English display overrides without overwriting owner's raw product.name
      if (result.bengaliName) {
        setCustomBnName(result.bengaliName.slice(0, 100));
      }
      if (result.englishName && result.englishName.toLowerCase() !== name.trim().toLowerCase()) {
        setCustomEnName(result.englishName.slice(0, 100));
      }
      if (PRODUCT_UNITS.includes(result.suggestedUnit as ProductUnit)) {
        setUnit(result.suggestedUnit as ProductUnit);
      }
      if (!description.trim() && result.suggestedDescription) {
        setDescription(result.suggestedDescription.slice(0, 1000));
      }
      if (result.searchKeywords.length > 0) {
        const tagText = `Search tags: ${result.searchKeywords.join(', ')}`;
        setOtherDetails((prev) =>
          prev.trim()
            ? prev.includes('Search tags:')
              ? prev
              : `${prev.trim()} · ${tagText}`.slice(0, 380)
            : tagText.slice(0, 380)
        );
      }
      setAiNormalizeNote(
        result.source === 'gemini'
          ? 'Suggested Bengali & English customer names using Gemini (original name kept intact).'
          : 'Suggested Bengali & English customer names from dictionary (original name kept intact).'
      );
    } catch (err: unknown) {
      setAiNormalizeNote(formatReadableFirebaseError(err));
    } finally {
      setAiNormalizing(false);
    }
  };

  const getProductImageUrlStatus = (p: Product) => {
    const raw = (p.imageUrl || '').trim();
    const preview = resolvedImages[p.id] || '';
    if (!raw) {
      return {
        kind: 'empty' as const,
        label: preview ? 'Empty in Firestore (Auto-Preview Active)' : 'Missing (Empty URL in Firestore)',
        tone: 'amber' as const,
      };
    }
    if (raw.startsWith('data:image/')) {
      const kb = Math.max(1, Math.ceil(estimateBase64BinaryBytes(raw) / 1024));
      return {
        kind: 'data_url' as const,
        label: `Saved · Compressed Image (${kb} KB)`,
        tone: 'emerald' as const,
      };
    }
    if (raw.startsWith('/src/assets/')) {
      return {
        kind: 'asset' as const,
        label: 'Saved · Bundled Asset',
        tone: 'emerald' as const,
      };
    }
    if (raw.startsWith('https://') || raw.startsWith('http://')) {
      let host = 'HTTPS URL';
      try {
        host = new URL(raw).hostname;
      } catch {
        host = 'Invalid URL';
      }
      return {
        kind: 'https' as const,
        label: `Saved · ${host}`,
        tone: host === 'Invalid URL' ? ('red' as const) : ('blue' as const),
      };
    }
    return {
      kind: 'invalid' as const,
      label: 'Invalid Image URL Format',
      tone: 'red' as const,
    };
  };

  const handleTestProductImage = async (p: Product) => {
    setImageDebugResults((prev) => ({
      ...prev,
      [p.id]: { status: 'testing', message: 'Testing image URL & loadability...' },
    }));

    const stored = (p.imageUrl || '').trim();
    if (stored) {
      const check = await testImageLoadable(stored, 7000);
      if (check.ok) {
        setImageDebugResults((prev) => ({
          ...prev,
          [p.id]: {
            status: 'ok',
            message: `Loaded cleanly (${check.width}×${check.height}px)`,
            testedUrl: stored,
            dimensions: `${check.width}×${check.height}px`,
          },
        }));
      } else {
        setImageDebugResults((prev) => ({
          ...prev,
          [p.id]: {
            status: 'failed',
            message: check.error || 'Failed to load stored image URL',
            testedUrl: stored,
          },
        }));
      }
      return;
    }

    // Stored imageUrl is empty -> test free automatic image lookup & real image loading
    try {
      const search = await findFreeProductImages({
        productName: p.name,
        categoryName: p.categoryName,
        existingProducts: products,
        includeExternalSources: true,
        limit: 4,
      });
      if (search.candidates.length === 0) {
        setImageDebugResults((prev) => ({
          ...prev,
          [p.id]: {
            status: 'failed',
            message: search.reason || 'Empty imageUrl in Firestore and no free match found.',
          },
        }));
        return;
      }

      const failureReasons: string[] = [];
      for (const cand of search.candidates) {
        const check = await testImageLoadable(cand.url, 6000);
        if (check.ok) {
          setImageDebugResults((prev) => ({
            ...prev,
            [p.id]: {
              status: 'auto_ok',
              message: `Firestore URL empty · Free match (${cand.sourceLabel}) loaded OK (${check.width}×${check.height}px)`,
              testedUrl: cand.url,
              testedCandidate: cand,
              dimensions: `${check.width}×${check.height}px`,
            },
          }));
          return;
        }
        failureReasons.push(`${cand.sourceLabel}: ${check.error || 'failed'}`);
      }

      setImageDebugResults((prev) => ({
        ...prev,
        [p.id]: {
          status: 'failed',
          message: `Firestore URL empty; free candidates failed (${failureReasons.slice(0, 2).join('; ')})`,
        },
      }));
    } catch (err: unknown) {
      setImageDebugResults((prev) => ({
        ...prev,
        [p.id]: {
          status: 'failed',
          message: formatReadableFirebaseError(err),
        },
      }));
    }
  };

  const handleTestAllImages = async () => {
    if (testingAllImages) return;
    const active = products.filter((p) => !p.isArchived);
    if (active.length === 0) return;
    setTestingAllImages(true);
    try {
      const BATCH = 4;
      for (let i = 0; i < active.length; i += BATCH) {
        const chunk = active.slice(i, i + BATCH);
        await Promise.all(chunk.map((item) => handleTestProductImage(item)));
      }
    } finally {
      setTestingAllImages(false);
    }
  };

  const handleSaveDebugMatchedImage = async (p: Product, cand: FreeImageCandidate) => {
    if (debugBusyId) return;
    setDebugBusyId(p.id);
    try {
      const prepared = await prepareFreeImageCandidateForSave({
        candidate: cand,
        productName: p.name,
      });
      await updateProductImageOnly({
        productId: p.id,
        imageUrl: prepared.imageUrl,
        onlyIfMissing: true,
        actor,
        productName: p.name,
      });
      setImageDebugResults((prev) => ({
        ...prev,
        [p.id]: {
          status: 'ok',
          message: `Saved compressed image to Firestore (${prepared.note})`,
          testedUrl: prepared.imageUrl,
        },
      }));
      showFeedback(`Saved free image for "${p.name}".`);
    } catch (err: unknown) {
      const msg = formatReadableFirebaseError(err);
      setImageDebugResults((prev) => ({
        ...prev,
        [p.id]: { status: 'failed', message: msg },
      }));
      showFeedback(msg, true);
    } finally {
      setDebugBusyId(null);
    }
  };

  const handleDebugReplaceFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = debugReplaceTarget;
    e.target.value = '';
    setDebugReplaceTarget(null);
    if (!file || !target) return;

    if (!isSupportedImageFile(file)) {
      showFeedback('Please choose a JPG, PNG, or WebP image file.', true);
      return;
    }

    setDebugBusyId(target.id);
    try {
      const compressed = await compressImageToFreeDataUrl(file, { target: 'product' });
      await updateProductImageOnly({
        productId: target.id,
        imageUrl: compressed.dataUrl,
        onlyIfMissing: false,
        actor,
        productName: target.name,
      });
      setImageDebugResults((prev) => ({
        ...prev,
        [target.id]: {
          status: 'ok',
          message: `Replaced & saved (${compressed.width}×${compressed.height}px · ${Math.max(
            1,
            Math.ceil(compressed.binaryBytes / 1024)
          )} KB)`,
          testedUrl: compressed.dataUrl,
          dimensions: `${compressed.width}×${compressed.height}px`,
        },
      }));
      showFeedback(`Updated photo for "${target.name}" in Firestore.`);
    } catch (err: unknown) {
      const msg = formatReadableFirebaseError(err);
      setImageDebugResults((prev) => ({
        ...prev,
        [target.id]: { status: 'failed', message: msg },
      }));
      showFeedback(msg, true);
    } finally {
      setDebugBusyId(null);
    }
  };

  return (
    <div className="space-y-5 pb-24 lg:pb-10">
      {catalogError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Could not load products from Firestore</p>
            <p className="mt-0.5">{catalogError}</p>
          </div>
        </div>
      )}

      {feedbackState && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
            feedbackState.isError
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedbackState.isError ? (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#0F5132] shrink-0" />
            )}
            {feedbackState.msg}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackState(null)}
            className="p-1 opacity-75 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {removeWorkspaceOpen ? (
        <RemoveItemsPanel
          products={products}
          categories={categories}
          orders={orders}
          offlineSales={offlineSales}
          shop={shop}
          actor={actor}
          canEditProducts={canEditProducts}
          canDeleteProducts={canDeleteProducts}
          onBack={() => setRemoveWorkspaceOpen(false)}
          onNotify={showFeedback}
        />
      ) : (
        <>
          {/* Header with BIG, clearly visible + ADD NEW PRODUCT and REMOVE ITEM buttons */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Products</h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Upload products with just Name &amp; Price, set pack unit prices, manage stock, hide/show items, or remove items safely
              </p>
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
              {canEditProducts && canUploadPhotos && (
                <button
                  type="button"
                  onClick={() => setBulkAutoImageOpen(true)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-[#0F5132] hover:bg-emerald-100 min-h-[46px] whitespace-nowrap"
                >
                  <Sparkles className="w-4 h-4" />
                  Auto Add Missing Images
                  {productsMissingImages.length > 0 && (
                    <span className="rounded-md bg-[#0F5132] px-1.5 py-0.5 text-[10px] font-mono text-white">
                      {productsMissingImages.length}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setImageDebugOpen((v) => !v)}
                className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold min-h-[46px] whitespace-nowrap transition-colors ${
                  imageDebugOpen
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <ImagePlus className="w-4 h-4" />
                Image Debugging
                {productsMissingImages.length > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono ${
                      imageDebugOpen ? 'bg-amber-400 text-slate-900' : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {productsMissingImages.length}
                  </span>
                )}
              </button>
              {(canDeleteProducts || canEditProducts) && (
                <button
                  type="button"
                  onClick={() => setRemoveWorkspaceOpen(true)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-800 hover:bg-red-100 min-h-[46px] whitespace-nowrap"
                >
                  <Trash2 className="w-4 h-4" />
                  REMOVE ITEM
                </button>
              )}
              {canManageCategories && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCat(null);
                    setCatName('');
                    setCatDesc('');
                    setCatError(null);
                    setIsCatModalOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[46px] whitespace-nowrap"
                >
                  <FolderPlus className="w-4 h-4" />
                  Categories ({categories.length})
                </button>
              )}
              {canAddProducts && (
                <button
                  type="button"
                  onClick={openNewProductModal}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F5132] px-5 py-3 text-sm font-bold text-white hover:bg-[#0c4228] min-h-[48px] whitespace-nowrap shadow-sm"
                >
                  <Plus className="w-5 h-5" />
                  + ADD NEW PRODUCT
                </button>
              )}
            </div>
          </div>

          {imageDebugOpen && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <input
                ref={debugReplaceInputRef}
                type="file"
                accept="image/*"
                onChange={handleDebugReplaceFileSelected}
                className="hidden"
              />
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Image Debugging &amp; URL Health
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Inspect Firestore <span className="font-mono">imageUrl</span> status, test actual image loading in browser/WebView, or replace any product photo directly.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'all', label: `All (${counts.active})` },
                      { id: 'issues', label: `Missing / Failed (${productsMissingImages.length})` },
                      { id: 'saved', label: `Saved URL (${counts.active - productsMissingImages.length})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setImageDebugFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        imageDebugFilter === f.id
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={testingAllImages || counts.active === 0}
                    onClick={() => void handleTestAllImages()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#0c4228] disabled:opacity-50"
                  >
                    {testingAllImages ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {testingAllImages ? 'Testing All...' : 'Test All Images'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageDebugOpen(false)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900"
                    aria-label="Close Image Debugging"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="max-h-[440px] overflow-y-auto divide-y divide-slate-100 pr-1">
                {products
                  .filter((p) => !p.isArchived)
                  .filter((p) => {
                    const hasStored = Boolean(p.imageUrl && p.imageUrl.trim());
                    const dbg = imageDebugResults[p.id];
                    if (imageDebugFilter === 'issues') {
                      return !hasStored || dbg?.status === 'failed';
                    }
                    if (imageDebugFilter === 'saved') {
                      return hasStored;
                    }
                    return true;
                  })
                  .map((p) => {
                    const urlInfo = getProductImageUrlStatus(p);
                    const dbg = imageDebugResults[p.id];
                    const disp = resolveProductDisplayNames(p);
                    const effectiveSrc = (p.imageUrl && p.imageUrl.trim()) || dbg?.testedUrl || resolvedImages[p.id] || '';
                    const isRowBusy = debugBusyId === p.id || dbg?.status === 'testing';

                    return (
                      <div
                        key={`dbg-${p.id}`}
                        className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                          <div className="w-14 h-14 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                            <StoreImage
                              src={effectiveSrc}
                              alt={p.name}
                              fallbackLabel={p.name}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-slate-900 truncate">
                                {p.name}
                              </span>
                              {disp.bn && disp.bn !== p.name && (
                                <span className="text-xs text-[#0F5132] font-medium">
                                  ({disp.bn})
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span
                                className={`font-semibold ${
                                  urlInfo.tone === 'emerald'
                                    ? 'text-[#0F5132]'
                                    : urlInfo.tone === 'red'
                                      ? 'text-red-700'
                                      : urlInfo.tone === 'blue'
                                        ? 'text-sky-800'
                                        : 'text-amber-800'
                                }`}
                              >
                                URL Status: {urlInfo.label}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span
                                className={`font-medium ${
                                  dbg?.status === 'ok'
                                    ? 'text-[#0F5132]'
                                    : dbg?.status === 'auto_ok'
                                      ? 'text-sky-800'
                                      : dbg?.status === 'failed'
                                        ? 'text-red-700'
                                        : 'text-slate-600'
                                }`}
                              >
                                Loading Status:{' '}
                                {dbg
                                  ? dbg.message
                                  : effectiveSrc
                                    ? 'Rendered in Storefront (click Test Image to verify)'
                                    : 'Not loaded (no URL)'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isRowBusy}
                            onClick={() => void handleTestProductImage(p)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 min-h-[36px]"
                          >
                            {dbg?.status === 'testing' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            Test Image
                          </button>

                          {canEditProducts &&
                            canUploadPhotos &&
                            !p.imageUrl?.trim() &&
                            dbg?.status === 'auto_ok' &&
                            dbg.testedCandidate && (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() =>
                                  void handleSaveDebugMatchedImage(p, dbg.testedCandidate!)
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-[#0F5132] hover:bg-emerald-100 disabled:opacity-50 min-h-[36px]"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Save Free Match
                              </button>
                            )}

                          {canEditProducts && canUploadPhotos && (
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => {
                                setDebugReplaceTarget(p);
                                debugReplaceInputRef.current?.click();
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 min-h-[36px]"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Replace Image
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>
          )}

          {visibilityBannerOpen && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <span>
                <strong>Hide / Show Products:</strong> Use <strong>Hide</strong> or{' '}
                <strong>Show</strong> on any item (or select multiple products) to update customer storefront visibility immediately. ({counts.available} visible · {counts.unavailable} hidden)
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {canEditProducts && publishedOutOfStockCount > 0 && (
                  <button
                    type="button"
                    disabled={bulkHidingOut}
                    onClick={handleHideAllOutOfStock}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Hide {publishedOutOfStockCount} Out-of-Stock Item(s)
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setVisibilityBannerOpen(false)}
                  className="p-1 text-emerald-900"
                  aria-label="Dismiss visibility hint"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {statusFilter === 'out_of_stock' && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="font-bold">Out of Stock Products ({counts.outOfStock})</p>
                <p className="mt-0.5 text-red-900">
                  Products at 0 stock are automatically marked Out of Stock and cannot be purchased. Click <strong>Add Stock</strong> on any item to restock it or hide finished items.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {canEditProducts && publishedOutOfStockCount > 0 && (
                  <button
                    type="button"
                    disabled={bulkHidingOut}
                    onClick={handleHideAllOutOfStock}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    {bulkHidingOut
                      ? 'Hiding...'
                      : `Hide All Published (${publishedOutOfStockCount})`}
                  </button>
                )}
                {onOpenStockControl && (
                  <button
                    type="button"
                    onClick={() => onOpenStockControl('out')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-semibold text-red-900 hover:bg-red-100"
                  >
                    <Boxes className="w-3.5 h-3.5" />
                    Open Stock Control
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Search, Category Filter, Stock Filter & Status Tabs */}
          <div className="space-y-3">
            <div className="flex flex-col xl:flex-row gap-3 xl:items-center xl:justify-between">
              <div className="flex flex-1 gap-2.5 flex-wrap">
                <div className="relative flex-1 min-w-[200px] max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, category, or barcode..."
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
                  <option value="general">General</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <select
                  value={stockFilter}
                  onChange={(e) => setStockFilter(e.target.value as StockLevelFilter)}
                  aria-label="Filter by stock level"
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 min-h-[42px]"
                >
                  <option value="all">All Stock Levels</option>
                  <option value="in_stock">In Stock</option>
                  <option value="low_stock">Low Stock</option>
                  <option value="out_of_stock">Out of Stock (0)</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 xl:pb-0">
                {(
                  [
                    { id: 'active', label: `All Active (${counts.active})` },
                    { id: 'available', label: `Visible (${counts.available})` },
                    { id: 'unavailable', label: `Hidden (${counts.unavailable})` },
                    { id: 'out_of_stock', label: `Out of Stock (${counts.outOfStock})` },
                    { id: 'featured', label: `Featured (${counts.featured})` },
                    { id: 'archived', label: `Archived (${counts.archived})` },
                  ] as Array<{ id: StatusFilter; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setStatusFilter(tab.id);
                      setSelectedIds([]);
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] border transition-colors ${
                      statusFilter === tab.id
                        ? tab.id === 'out_of_stock'
                          ? 'border-red-700 bg-red-700 text-white'
                          : 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Bulk Selection & Actions Bar */}
            {(canEditProducts || canDeleteProducts) && filteredProducts.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    className="inline-flex items-center gap-2 font-semibold text-slate-700 hover:text-slate-900 min-h-[36px]"
                  >
                    {allFilteredSelected ? (
                      <CheckSquare className="w-4 h-4 text-[#0F5132]" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                    {allFilteredSelected ? 'Deselect Shown' : `Select All (${filteredProducts.length})`}
                  </button>
                  {selectedIds.length > 0 && (
                    <span className="text-slate-600 font-mono tabular-nums">
                      {selectedIds.length} selected
                    </span>
                  )}
                </div>

                {selectedIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {canEditProducts && (
                      <>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => handleBulkVisibility(true)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-[#0F5132] hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Show Selected
                        </button>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => handleBulkVisibility(false)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          Hide Selected
                        </button>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={handleBulkArchive}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          Archive Selected
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setRemoveWorkspaceOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove Selected
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Product List */}
          {filteredProducts.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3">
              <p className="text-sm text-slate-600">
                {statusFilter === 'archived'
                  ? 'No archived products found.'
                  : 'No products match your search or filters.'}
              </p>
              {statusFilter !== 'archived' && canAddProducts && (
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
                        <th className="py-3 px-3 w-9">
                          <button
                            type="button"
                            onClick={toggleSelectAllFiltered}
                            aria-label="Toggle select all shown"
                            className="p-1 text-slate-500 hover:text-slate-900"
                          >
                            {allFilteredSelected ? (
                              <CheckSquare className="w-4 h-4 text-[#0F5132]" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        </th>
                        <th className="py-3 px-3">Product</th>
                        <th className="py-3 px-3">Category</th>
                        <th className="py-3 px-3 text-right">Selling Price</th>
                        <th className="py-3 px-3 text-right">Stock Status</th>
                        <th className="py-3 px-3">Visibility</th>
                        <th className="py-3 px-3 text-right">Quick Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredProducts.map((p) => {
                        const isOut = p.stock <= 0;
                        const isLow = p.stock > 0 && p.stock <= p.lowStockThreshold;
                        const checked = selectedIds.includes(p.id);
                        const unitOptions = getEffectiveProductUnitOptions(p);
                        return (
                          <tr key={p.id} className={checked ? 'bg-emerald-50/30' : 'hover:bg-slate-50/70'}>
                            <td className="py-3 px-3">
                              <button
                                type="button"
                                onClick={() => toggleSelectOne(p.id)}
                                aria-label={`Select ${p.name}`}
                                className="p-1 text-slate-500 hover:text-slate-900"
                              >
                                {checked ? (
                                  <CheckSquare className="w-4 h-4 text-[#0F5132]" />
                                ) : (
                                  <Square className="w-4 h-4" />
                                )}
                              </button>
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => setViewingProduct(p)}
                                  className="block w-12 h-12 rounded-lg overflow-hidden bg-slate-100 border border-slate-200/70 shrink-0 hover:opacity-90"
                                  title="View product details"
                                >
                                  <StoreImage
                                    src={(p.imageUrl && p.imageUrl.trim()) || resolvedImages[p.id] || ''}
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
                                      className="font-semibold text-slate-900 truncate max-w-[200px] hover:text-[#0F5132] text-left"
                                    >
                                      {p.name}
                                    </button>
                                    {p.isFeatured && (
                                      <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                                    )}
                                  </div>
                                  {(() => {
                                    const disp = resolveProductDisplayNames(p);
                                    return (
                                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                        <span className="text-[11px] text-[#0F5132] font-medium truncate max-w-[190px]">
                                          বাংলা: {disp.bn}
                                        </span>
                                        {!disp.hasConfirmedBengali && canEditProducts && (
                                          <button
                                            type="button"
                                            onClick={() => openEditProductModal(p)}
                                            className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                                            title="Review or set Bengali name for this product"
                                          >
                                            Review BN
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })()}
                                  <p className="text-xs text-slate-500 truncate max-w-[240px]">
                                    Base: {p.unit}
                                    {p.unitPrices && p.unitPrices.length > 0
                                      ? ` · ${unitOptions
                                          .slice(0, 3)
                                          .map((u) => `${u.label} ${formatCurrency(u.sellingPrice)}`)
                                          .join(', ')}${unitOptions.length > 3 ? '...' : ''}`
                                      : ''}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                              {p.categoryName || 'General'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              <div>{formatCurrency(p.sellingPrice)}</div>
                              {p.purchaseCost > 0 && (
                                <div className="text-[11px] font-normal text-slate-400">
                                  Cost {formatCurrency(p.purchaseCost)}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                              <span
                                className={
                                  isOut
                                    ? 'text-red-700 font-bold'
                                    : isLow
                                      ? 'text-amber-700 font-semibold'
                                      : 'text-slate-900 font-medium'
                                }
                              >
                                {isOut ? `Out of Stock (0 ${p.unit})` : `${p.stock} ${p.unit}`}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-xs whitespace-nowrap">
                              {p.isArchived ? (
                                <span className="text-slate-500 font-medium">Archived</span>
                              ) : canEditProducts ? (
                                <button
                                  type="button"
                                  onClick={() => handleToggleAvailability(p)}
                                  className={`inline-flex items-center gap-1 text-xs font-semibold hover:underline ${
                                    p.isPublished ? 'text-[#0F5132]' : 'text-amber-700'
                                  }`}
                                  title="Click to Hide or Show on Customer Home Page"
                                >
                                  {p.isPublished ? (
                                    <>
                                      <Eye className="w-3.5 h-3.5" />
                                      Visible
                                    </>
                                  ) : (
                                    <>
                                      <EyeOff className="w-3.5 h-3.5" />
                                      Hidden
                                    </>
                                  )}
                                </button>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-1 text-xs font-semibold ${
                                    p.isPublished ? 'text-[#0F5132]' : 'text-amber-700'
                                  }`}
                                >
                                  {p.isPublished ? 'Visible' : 'Hidden'}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3">
                              <div className="flex items-center justify-end gap-1 flex-wrap">
                                {canEditProducts && (
                                  <button
                                    type="button"
                                    onClick={() => openEditProductModal(p)}
                                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                )}
                                {!p.isArchived && canAddStock && (
                                  <button
                                    type="button"
                                    onClick={() => openInlineStockModal(p, 'add')}
                                    className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-[#0F5132] hover:bg-emerald-100 whitespace-nowrap"
                                    title="Add Stock"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    Stock
                                  </button>
                                )}
                                {!p.isArchived && canReduceStock && (
                                  <button
                                    type="button"
                                    disabled={isOut}
                                    onClick={() => openInlineStockModal(p, 'reduce')}
                                    className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap"
                                    title="Reduce Stock"
                                  >
                                    <Minus className="w-3.5 h-3.5" />
                                    Stock
                                  </button>
                                )}
                                {!p.isArchived && canReduceStock && !isOut && (
                                  <button
                                    type="button"
                                    onClick={() => handleMarkOutOfStock(p)}
                                    className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50"
                                    title="Mark Out of Stock (sets stock to 0)"
                                  >
                                    <PackageX className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {!p.isArchived && canEditProducts && (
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
                                    {canEditProducts && (
                                      <button
                                        type="button"
                                        onClick={() => handleRestoreProduct(p)}
                                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                                      >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        Restore
                                      </button>
                                    )}
                                    {canDeleteProducts && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDeleteError(null);
                                          setConfirmProduct(p);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        Delete
                                      </button>
                                    )}
                                  </>
                                ) : (
                                  (canEditProducts || canDeleteProducts) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDeleteError(null);
                                        setConfirmProduct(p);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                                      title="Archive or permanently delete product"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Remove
                                    </button>
                                  )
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
                  const checked = selectedIds.includes(p.id);
                  const unitOptions = getEffectiveProductUnitOptions(p);
                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                        checked ? 'border-[#0F5132] bg-emerald-50/20' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => toggleSelectOne(p.id)}
                          aria-label={`Select ${p.name}`}
                          className="pt-1 text-slate-500"
                        >
                          {checked ? (
                            <CheckSquare className="w-5 h-5 text-[#0F5132]" />
                          ) : (
                            <Square className="w-5 h-5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewingProduct(p)}
                          className="block w-16 h-16 rounded-xl overflow-hidden bg-slate-100 border border-slate-200/70 shrink-0"
                        >
                          <StoreImage
                            src={(p.imageUrl && p.imageUrl.trim()) || resolvedImages[p.id] || ''}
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
                              {p.isArchived ? 'Archived' : p.isPublished ? 'Visible' : 'Hidden'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {p.categoryName || 'General'} · {p.unit}
                          </p>
                          {(() => {
                            const disp = resolveProductDisplayNames(p);
                            return (
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                <span className="text-[11px] text-[#0F5132] font-medium truncate max-w-[180px]">
                                  বাংলা: {disp.bn}
                                </span>
                                {!disp.hasConfirmedBengali && canEditProducts && (
                                  <button
                                    type="button"
                                    onClick={() => openEditProductModal(p)}
                                    className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                                  >
                                    Review BN
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                          {p.unitPrices && p.unitPrices.length > 0 && (
                            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                              Packs: {unitOptions.map((u) => `${u.label} ${formatCurrency(u.sellingPrice)}`).join(' · ')}
                            </p>
                          )}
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
                              {isOut ? 'Out of Stock (0)' : `Stock: ${p.stock} ${p.unit}`}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 grid grid-cols-3 gap-1.5">
                        {canEditProducts && (
                          <button
                            type="button"
                            onClick={() => openEditProductModal(p)}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white py-2 px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[40px]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        )}
                        {!p.isArchived && canAddStock && (
                          <button
                            type="button"
                            onClick={() => openInlineStockModal(p, 'add')}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 py-2 px-2 text-xs font-semibold text-[#0F5132] hover:bg-emerald-100 min-h-[40px]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Stock
                          </button>
                        )}
                        {!p.isArchived && canReduceStock && (
                          <button
                            type="button"
                            disabled={isOut}
                            onClick={() => openInlineStockModal(p, 'reduce')}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-200 bg-amber-50 py-2 px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40 min-h-[40px]"
                          >
                            <Minus className="w-3.5 h-3.5" />
                            Stock
                          </button>
                        )}
                        {canEditProducts &&
                          (p.isArchived ? (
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
                              {p.isPublished ? 'Hide' : 'Show'}
                            </button>
                          ))}
                        {!p.isArchived && canReduceStock && !isOut && (
                          <button
                            type="button"
                            onClick={() => handleMarkOutOfStock(p)}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-white py-2 px-2 text-xs font-medium text-red-700 hover:bg-red-50 min-h-[40px]"
                          >
                            <PackageX className="w-3.5 h-3.5" />
                            Out of Stock
                          </button>
                        )}
                        {(canEditProducts || canDeleteProducts) && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setConfirmProduct(p);
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 py-2 px-2 text-xs font-semibold text-red-800 hover:bg-red-100 min-h-[40px]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {p.isArchived ? 'Delete' : 'Remove'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* View Product Detail Modal */}
      {viewingProduct && viewingUsage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900 truncate pr-3">Product Details</h2>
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
                <div className="w-full sm:w-40 aspect-[4/3] sm:aspect-square rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0 relative">
                  <StoreImage
                    src={(viewingProduct.imageUrl && viewingProduct.imageUrl.trim()) || resolvedImages[viewingProduct.id] || ''}
                    alt={viewingProduct.name}
                    fallbackLabel={viewingProduct.name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="flex-1 space-y-2 min-w-0">
                  <p className="text-xs font-medium text-slate-500">
                    {viewingProduct.categoryName || 'General'} · {viewingProduct.unit}
                    {viewingProduct.barcode ? ` · Barcode: ${viewingProduct.barcode}` : ''}
                  </p>
                  <h3 className="text-xl font-bold text-slate-900">{viewingProduct.name}</h3>
                  {(() => {
                    const disp = resolveProductDisplayNames(viewingProduct);
                    const { cleanNotes } = extractCustomTranslations(viewingProduct.otherDetails);
                    return (
                      <>
                        <p className="text-xs text-[#0F5132] font-medium">
                          বাংলা: {disp.bn} · English: {disp.en}
                        </p>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {viewingProduct.description || 'No description added.'}
                        </p>
                        {cleanNotes && <p className="text-xs text-slate-500">{cleanNotes}</p>}
                      </>
                    );
                  })()}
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
                          ? 'Visible on Customer Home Page'
                          : 'Hidden from Customer Home Page'}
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
                {canViewProfit && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="text-slate-500">Margin / {viewingProduct.unit}</p>
                    <p className="mt-1 text-base font-bold font-mono text-[#0F5132] tabular-nums">
                      {formatCurrency(viewingProduct.sellingPrice - viewingProduct.purchaseCost)}
                    </p>
                  </div>
                )}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-slate-500">Current Stock</p>
                  <p className="mt-1 text-base font-bold font-mono text-slate-900 tabular-nums">
                    {viewingProduct.stock} {viewingProduct.unit}
                  </p>
                </div>
              </div>

              {viewingProduct.unitPrices && viewingProduct.unitPrices.length > 0 && (
                <div className="rounded-xl border border-slate-200 p-3.5 space-y-2 text-xs">
                  <p className="font-semibold text-slate-800">Owner-Configured Pack Units</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {viewingProduct.unitPrices.map((u) => (
                      <div
                        key={u.id}
                        className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 px-3 py-2"
                      >
                        <span className="font-medium text-slate-800">{u.label}</span>
                        <span className="font-mono font-bold text-[#0F5132] tabular-nums">
                          {formatCurrency(u.sellingPrice)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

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
                {canEditProducts &&
                  (viewingProduct.isArchived ? (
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
                        setViewingProduct({
                          ...viewingProduct,
                          isPublished: !viewingProduct.isPublished,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 min-h-[40px]"
                    >
                      {viewingProduct.isPublished ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          Hide from Customer Home Page
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          Show on Customer Home Page
                        </>
                      )}
                    </button>
                  ))}

                {(canDeleteProducts || (!viewingProduct.isArchived && canEditProducts)) && (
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
                )}
              </div>

              {canEditProducts && (
                <button
                  type="button"
                  onClick={() => openEditProductModal(viewingProduct)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c4228] min-h-[40px]"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Product / Price / Units
                </button>
              )}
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
                  Only <strong>Product Name</strong> and <strong>Selling Price</strong> are required. All other fields are optional.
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

            <form ref={modalFormRef} onSubmit={handleSaveProduct} className="p-5 sm:p-6 overflow-y-auto space-y-4">
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-2.5">
                  <p className="font-medium">{error}</p>
                  {photoUploadError && pendingFile && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving || compressingPhoto}
                        onClick={() => void processSelectedPhotoFile(pendingFile)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Retry Photo
                      </button>
                      <button
                        type="button"
                        disabled={saving || compressingPhoto}
                        onClick={() => {
                          resetPendingPhoto();
                          void submitProduct(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c4228]"
                      >
                        Upload Product Without Photo
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Required Core Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-800 mb-1">
                    Product Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setAiNormalizeNote(null);
                    }}
                    placeholder="e.g. Fortune Mustard Oil / সরিষার তেল / sorsher tel 1L"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[44px]"
                  />

                  {liveNormalizedSuggestion && (
                    <div className="mt-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F5132]">
                          <Languages className="w-3.5 h-3.5" />
                          Customer Language Display (বাংলা / English)
                        </span>
                        <button
                          type="button"
                          disabled={aiNormalizing}
                          onClick={() => void handleApplyAiNormalization()}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#0F5132]/30 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F5132] hover:bg-emerald-50 disabled:opacity-50"
                        >
                          <Sparkles className="w-3 h-3" />
                          {aiNormalizing ? 'Translating...' : 'Suggest BN & EN (AI)'}
                        </button>
                      </div>

                      <div className="rounded-lg bg-white border border-emerald-200/70 px-2.5 py-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                        <span>
                          <span className="text-slate-500">Customer sees in বাংলা:</span>{' '}
                          <strong className="text-slate-900">{liveResolvedDisplay.bn}</strong>
                        </span>
                        <span>
                          <span className="text-slate-500">English:</span>{' '}
                          <strong className="text-slate-900">{liveResolvedDisplay.en}</strong>
                        </span>
                        {!liveResolvedDisplay.hasConfirmedBengali && (
                          <span className="text-amber-700 font-semibold">
                            Needs Bengali review or tap Suggest BN &amp; EN
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Bengali Name Override (বাংলা)
                          </label>
                          <input
                            type="text"
                            maxLength={100}
                            value={customBnName}
                            onChange={(e) => setCustomBnName(e.target.value)}
                            placeholder={`Auto: ${liveResolvedDisplay.bn}`}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#0F5132] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            English Name Override (Optional)
                          </label>
                          <input
                            type="text"
                            maxLength={100}
                            value={customEnName}
                            onChange={(e) => setCustomEnName(e.target.value)}
                            placeholder={`Auto: ${liveResolvedDisplay.en}`}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#0F5132] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {liveNormalizedSuggestion.suggestedUnit &&
                          liveNormalizedSuggestion.suggestedUnit !== unit && (
                            <button
                              type="button"
                              onClick={() => setUnit(liveNormalizedSuggestion.suggestedUnit!)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:border-[#0F5132] hover:text-[#0F5132]"
                            >
                              Set Unit: {liveNormalizedSuggestion.suggestedUnit}
                            </button>
                          )}
                        {liveNormalizedSuggestion.otherDetailsTags && (
                          <button
                            type="button"
                            onClick={() =>
                              setOtherDetails((prev) =>
                                prev.includes('Search tags:')
                                  ? prev
                                  : prev.trim()
                                    ? `${prev.trim()} · ${liveNormalizedSuggestion.otherDetailsTags}`.slice(0, 380)
                                    : liveNormalizedSuggestion.otherDetailsTags.slice(0, 380)
                              )
                            }
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:border-[#0F5132] hover:text-[#0F5132]"
                          >
                            + Add Bengali/English Search Tags
                          </button>
                        )}
                      </div>

                      {aiNormalizeNote && (
                        <p className="text-[11px] text-[#0F5132] font-medium">{aiNormalizeNote}</p>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-800 mb-1">
                    Selling Price (₹) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="e.g. 120"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Base Stock Unit <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as ProductUnit)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F5132] focus:outline-none min-h-[44px]"
                  >
                    {PRODUCT_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Free Automatic & Manual Product Photo Section */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-slate-800">
                      Product Photo{' '}
                      <span className="text-slate-400 font-normal">
                        (Food-first free match or manual upload)
                      </span>
                    </label>
                    {autoImageStatus === 'searching' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F5132]">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Finding food image...
                      </span>
                    )}
                    {autoImageStatus === 'approved' && (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#0F5132]">
                        <Check className="w-3 h-3" />
                        Approved
                      </span>
                    )}
                  </div>
                  {activePreviewSrc && (
                    <button
                      type="button"
                      onClick={handleClearPhoto}
                      className="text-xs font-medium text-red-700 hover:underline"
                    >
                      Remove Image
                    </button>
                  )}
                </div>

                {autoImageMatchInfo && (autoImageStatus === 'matched' || autoImageStatus === 'approved') && activePreviewSrc && !pendingFile && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-[11px] text-[#0F5132] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Suggested Food Image:</strong> {autoImageMatchInfo.canonicalLabel}
                    </span>
                    {autoImageMatchInfo.categoryLabel && (
                      <span className="font-medium text-slate-700">
                        Category: {autoImageMatchInfo.categoryLabel}
                      </span>
                    )}
                  </div>
                )}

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
                        <span className="text-[11px]">Clean Placeholder</span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 space-y-2.5 w-full">
                    {canUploadPhotos ? (
                      <div className="flex flex-wrap gap-2">
                        {autoImageStatus === 'matched' && activePreviewSrc && !pendingFile && (
                          <button
                            type="button"
                            disabled={preparingAutoImage || saving}
                            onClick={() => void handleApproveAutoImage()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c4228] min-h-[40px] whitespace-nowrap disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            {preparingAutoImage ? 'Preparing...' : 'Approve Food Image'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={
                            !name.trim() ||
                            autoImageStatus === 'searching' ||
                            preparingAutoImage ||
                            saving
                          }
                          onClick={handleFindAnotherFreeImage}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-[#0F5132] hover:bg-emerald-100 min-h-[40px] whitespace-nowrap disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              autoImageStatus === 'searching' ? 'animate-spin' : ''
                            }`}
                          />
                          {autoImageCandidates.length > 0 || activePreviewSrc
                            ? 'Find Another Food Image'
                            : 'Find Food Image'}
                        </button>
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[40px] whitespace-nowrap"
                        >
                          <Camera className="w-4 h-4 text-[#0F5132]" />
                          Upload from Camera
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[40px] whitespace-nowrap"
                        >
                          <Upload className="w-4 h-4 text-[#0F5132]" />
                          {activePreviewSrc ? 'Replace Image' : 'Upload from Gallery'}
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
                    ) : (
                      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        Upload Photos permission is not enabled for your account. You can choose a quick icon below.
                      </p>
                    )}

                    {autoImageMessage && !pendingFile && (
                      <p
                        className={`text-[11px] font-medium ${
                          autoImageStatus === 'error'
                            ? 'text-red-700'
                            : autoImageStatus === 'ambiguous' || autoImageStatus === 'no_match'
                              ? 'text-amber-800'
                              : 'text-[#0F5132]'
                        }`}
                      >
                        {autoImageMessage}
                      </p>
                    )}

                    {pendingFile && pendingCompressedMeta && !compressingPhoto && !photoUploadError && (
                      <p className="text-[11px] font-medium text-[#0F5132]">
                        Ready: {pendingFile.name} · {Math.ceil(pendingCompressedMeta.binaryBytes / 1024)} KB ({pendingCompressedMeta.width}×{pendingCompressedMeta.height}px · free Firestore storage)
                      </p>
                    )}

                    {pendingFile && !pendingCompressedMeta && !compressingPhoto && !photoUploadError && (
                      <p className="text-[11px] font-medium text-[#0F5132]">
                        Selected: {pendingFile.name} (auto-compressed under 300 KB before saving)
                      </p>
                    )}

                    {(compressingPhoto || uploadProgress !== null) && (
                      <div className="space-y-1">
                        <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#0F5132] transition-all"
                            style={{ width: `${uploadProgress ?? 50}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-600 font-mono">
                          Compressing &amp; preparing photo... {uploadProgress ?? 50}%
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
                            manualPhotoLockRef.current = true;
                            autoSearchSeqRef.current += 1;
                            resetPendingPhoto();
                            setImageUrl(preset.url);
                            setAutoImageStatus('idle');
                            setAutoImageMessage(`Selected bundled store icon: ${preset.label}`);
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

              {/* Owner-Controlled Multi-Unit Pricing Section */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-800">
                      Customer Pack Units &amp; Owner Prices{' '}
                      <span className="text-slate-400 font-normal">(Optional)</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Add pack sizes like 250 Gram, 500 Gram, 1 KG, 500 ML, or 1 Litre. Customers can only buy from units &amp; prices you set here.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addUnitRow()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#0F5132]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F5132] hover:bg-emerald-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Unit Option
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 mr-1">Quick packs:</span>
                  {QUICK_UNIT_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => addUnitRow(preset)}
                      className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:border-[#0F5132] hover:text-[#0F5132]"
                    >
                      + {preset.label}
                    </button>
                  ))}
                </div>

                {unitRows.length > 0 && (
                  <div className="space-y-2.5 pt-1">
                    {unitRows.map((row, idx) => (
                      <div
                        key={row.id}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 grid grid-cols-2 sm:grid-cols-12 gap-2 items-end"
                      >
                        <div className="col-span-2 sm:col-span-3">
                          <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                            Label shown to buyer
                          </label>
                          <input
                            type="text"
                            value={row.label}
                            onChange={(e) => updateUnitRow(idx, { label: e.target.value })}
                            placeholder="e.g. 500 Gram"
                            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs focus:border-[#0F5132] focus:outline-none"
                          />
                        </div>
                        <div className="col-span-1 sm:col-span-2">
                          <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                            Size
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={row.packSize}
                            onChange={(e) => updateUnitRow(idx, { packSize: e.target.value }, true)}
                            className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono focus:border-[#0F5132] focus:outline-none"
                          />
                        </div>
                        <div className="col-span-1 sm:col-span-2">
                          <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                            Unit
                          </label>
                          <select
                            value={row.unit}
                            onChange={(e) =>
                              updateUnitRow(idx, { unit: e.target.value as ProductUnit }, true)
                            }
                            className="w-full rounded border border-slate-300 px-1.5 py-1.5 text-xs bg-white focus:border-[#0F5132] focus:outline-none"
                          >
                            {PRODUCT_UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-span-1 sm:col-span-2">
                          <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                            Price (₹)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={row.sellingPrice}
                            onChange={(e) => updateUnitRow(idx, { sellingPrice: e.target.value })}
                            placeholder="0.00"
                            className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono focus:border-[#0F5132] focus:outline-none"
                          />
                        </div>
                        <div className="col-span-1 sm:col-span-2">
                          <label
                            className="block text-[10px] font-medium text-slate-500 mb-0.5"
                            title={`Amount deducted from base stock (${unit})`}
                          >
                            Deduct ({unit})
                          </label>
                          <input
                            type="number"
                            step="0.001"
                            min="0.001"
                            value={row.stockDeduct}
                            onChange={(e) => updateUnitRow(idx, { stockDeduct: e.target.value })}
                            className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-mono focus:border-[#0F5132] focus:outline-none"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => removeUnitRow(idx)}
                            className="p-1.5 text-slate-400 hover:text-red-700 rounded"
                            aria-label="Remove unit option"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Inventory, Category & Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Category <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    {canManageCategories && (
                      <button
                        type="button"
                        onClick={() => setIsCatModalOpen(true)}
                        className="text-[11px] font-medium text-[#0F5132] hover:underline"
                      >
                        + Manage Categories
                      </button>
                    )}
                  </div>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  >
                    <option value="">General (Default if unselected)</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Purchase Price (₹) <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={purchaseCost}
                    onChange={(e) => setPurchaseCost(e.target.value)}
                    placeholder="0 (Optional)"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {editingProduct ? 'Stock Quantity' : 'Initial Stock Quantity'}{' '}
                    <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={Boolean(editingProduct) && !canEditStockInline}
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    placeholder="0 = Out of Stock until stock added"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px] disabled:bg-slate-100 disabled:text-slate-500"
                  />
                  {editingProduct && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      {canEditStockInline
                        ? `Current: ${initialEditStock} ${editingProduct.unit}. Changing updates Inventory History.`
                        : 'Stock edits require Add Stock & Reduce Stock permissions.'}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Low Stock Alert <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    placeholder={`e.g. ${defaultLowStockThreshold} (default 0)`}
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Barcode / SKU <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="Scan or type barcode"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono focus:border-[#0F5132] focus:outline-none min-h-[42px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Display Order <span className="text-slate-400 font-normal">(Optional)</span>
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

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Customer Home Page Visibility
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
                      Show on Customer Home Page
                      <span className="block text-[11px] font-normal opacity-80 mt-0.5">
                        Customers can browse &amp; buy (when in stock)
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
                      Hide from Customer Home Page
                      <span className="block text-[11px] font-normal opacity-80 mt-0.5">
                        Saved in Admin panel only
                      </span>
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2">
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
                      Feature on Customer Homepage (Optional)
                    </span>
                    <span>{isFeatured ? 'Yes' : 'No'}</span>
                  </button>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Description <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Weight, brand, quality notes..."
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Other Product Details <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={otherDetails}
                    onChange={(e) => setOtherDetails(e.target.value)}
                    placeholder="Shelf location, supplier, or expiry notes..."
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none min-h-[40px]"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-2.5">
                  <p className="font-medium">{error}</p>
                  {photoUploadError && pendingFile && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving || compressingPhoto}
                        onClick={() => void processSelectedPhotoFile(pendingFile)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Retry Photo
                      </button>
                      <button
                        type="button"
                        disabled={saving || compressingPhoto}
                        onClick={() => {
                          resetPendingPhoto();
                          void submitProduct(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c4228]"
                      >
                        Upload Product Without Photo
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex flex-wrap justify-end gap-2.5">
                <button
                  type="button"
                  onClick={closeProductModal}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || compressingPhoto}
                  className="px-6 py-2 rounded-lg bg-[#0F5132] text-xs font-bold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px] tracking-wide"
                >
                  {compressingPhoto
                    ? `PREPARING PHOTO ${uploadProgress ?? 50}%...`
                    : saving
                      ? 'SAVING TO FIREBASE...'
                      : editingProduct
                        ? 'SAVE CHANGES'
                        : 'UPLOAD PRODUCT'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inline Stock Adjustment Modal */}
      {stockModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {stockModal.mode === 'add' ? 'Add Stock (+)' : 'Reduce Stock (-)'}
                </h2>
                <p className="text-xs text-slate-500">{stockModal.product.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setStockModal(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmInlineStock} className="p-5 space-y-4">
              {stockError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {stockError}
                </div>
              )}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs flex justify-between">
                <span className="text-slate-600">Current Stock</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {stockModal.product.stock} {stockModal.product.unit}
                </span>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Quantity to {stockModal.mode === 'add' ? 'Add' : 'Reduce'} ({stockModal.product.unit})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={stockDelta}
                  onChange={(e) => setStockDelta(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm font-mono tabular-nums focus:border-[#0F5132] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                <select
                  value={stockReason}
                  onChange={(e) => setStockReason(e.target.value as StockAdjustmentReason)}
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
                  value={stockNote}
                  onChange={(e) => setStockNote(e.target.value)}
                  placeholder="Supplier note or shelf adjustment..."
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStockModal(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={stockSaving}
                  className="px-5 py-2 rounded-lg bg-[#0F5132] text-xs font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50"
                >
                  {stockSaving ? 'Saving...' : 'Update Stock'}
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
                    This product is part of active customer pickup orders. Permanent deletion is disabled so active orders stay intact. You can safely archive it to hide it from customers.
                  </p>
                </div>
              ) : confirmUsage.historicalOrdersCount > 0 || confirmUsage.offlineSalesCount > 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
                  <p className="font-semibold">Order &amp; Sales History Preserved</p>
                  <p>
                    Found in {confirmUsage.historicalOrdersCount} customer order(s) and{' '}
                    {confirmUsage.offlineSalesCount} POS receipt(s). Archive this product to remove it from the store while keeping historical orders and reports accurate.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <p className="text-sm font-semibold text-slate-900">
                    Are you sure you want to permanently delete this product?
                  </p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    This product has no order or POS history. You can archive it (recoverable anytime) or permanently delete it along with its uploaded storage photo.
                  </p>
                </div>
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

                {!confirmProduct.isArchived && (canEditProducts || canDeleteProducts) && (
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

                {canPermanentlyDelete && canDeleteProducts && (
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
              <h2 className="text-base font-bold text-slate-900">Manage Categories</h2>
              <button
                type="button"
                onClick={() => {
                  setEditingCat(null);
                  setIsCatModalOpen(false);
                }}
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

              <form onSubmit={handleSaveCategory} className="space-y-3">
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder={editingCat ? 'Edit category name...' : 'New category name (e.g. Dairy & Eggs)'}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                />
                <input
                  type="text"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  placeholder="Short description (optional)"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-[#0F5132] focus:outline-none"
                />
                <div className="flex gap-2">
                  {editingCat && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCat(null);
                        setCatName('');
                        setCatDesc('');
                      }}
                      className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={catSaving}
                    className="flex-1 rounded-lg bg-[#0F5132] py-2 text-xs font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50"
                  >
                    {catSaving
                      ? 'Saving...'
                      : editingCat
                        ? 'Save Category Changes'
                        : 'Add Category'}
                  </button>
                </div>
              </form>

              <div className="divide-y divide-slate-100 border-t border-slate-100 max-h-60 overflow-y-auto">
                {categories.map((c) => (
                  <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{c.name}</p>
                      {c.description && <p className="text-xs text-slate-500 truncate">{c.description}</p>}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCat(c);
                          setCatName(c.name);
                          setCatDesc(c.description || '');
                          setCatError(null);
                        }}
                        className="p-1.5 text-slate-500 hover:text-[#0F5132] rounded-lg"
                        title="Rename category"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(c)}
                        className="p-1.5 text-slate-400 hover:text-red-700 rounded-lg"
                        title="Delete category"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Missing Images Review & Approval Modal */}
      <AutoImageBulkModal
        isOpen={bulkAutoImageOpen}
        onClose={() => setBulkAutoImageOpen(false)}
        missingProducts={productsMissingImages}
        allProducts={products}
        canUploadPhotos={canUploadPhotos}
        actor={actor}
        onCompleted={(msg, isErr) => showFeedback(msg, isErr)}
      />
    </div>
  );
};
