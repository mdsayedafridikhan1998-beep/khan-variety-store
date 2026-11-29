import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Camera,
  CheckCircle2,
  Database,
  Edit3,
  Eye,
  EyeOff,
  ImagePlus,
  LayoutGrid,
  Plus,
  Settings,
  Star,
  Store,
  Trash2,
  Upload,
} from 'lucide-react';
import { firebaseDiagnostics } from '../../firebase';
import type {
  ActorAccessContext,
  Category,
  CurrencyCode,
  CustomerNotificationPreferences,
  OrderAcceptanceSettings,
  Product,
  ShopSettings,
} from '../../types';
import { CURRENCY_OPTIONS, STORE_HERO_IMAGE, formatCurrency } from '../../lib/format';
import { hasPerm } from '../../lib/permissions';
import { compressImageToFreeDataUrl } from '../../lib/imageCompression';
import {
  deleteCategoryDoc,
  reorderCategoriesBatch,
  saveCategory,
  saveShopSettings,
  updateCategoryAndSyncProducts,
  updateProductCatalogMeta,
} from '../../lib/storeOperations';
import type { ActorAuditInfo } from '../../lib/teamOperations';
import { StoreImage } from '../StoreImage';

interface AdminSettingsViewProps {
  shop: ShopSettings;
  categories: Category[];
  products: Product[];
  access: ActorAccessContext;
}

type CustomTab = 'identity' | 'homepage' | 'catalog' | 'orders_alerts';

export const AdminSettingsView: React.FC<AdminSettingsViewProps> = ({
  shop,
  categories,
  products,
  access,
}) => {
  const actor: ActorAuditInfo = {
    uid: access.uid,
    name: access.name,
    roleLabel: access.roleLabel,
  };
  const canSettings = hasPerm(access, 'manageShopSettings');
  const canCategories = hasPerm(access, 'manageCategories');
  const canUpload = hasPerm(access, 'uploadPhotos');
  const canEditProducts = hasPerm(access, 'editProducts');

  const [activeTab, setActiveTab] = useState<CustomTab>(
    canSettings ? 'identity' : 'catalog'
  );

  useEffect(() => {
    if (!canSettings && activeTab !== 'catalog') {
      setActiveTab('catalog');
    }
  }, [canSettings, activeTab]);

  // Store Identity & Hours
  const [shopName, setShopName] = useState(shop.shopName);
  const [address, setAddress] = useState(shop.address);
  const [contact, setContact] = useState(shop.contact);
  const [logoUrl, setLogoUrl] = useState(shop.logoUrl || '/icon.svg');
  const [profilePhotoUrl, setProfilePhotoUrl] = useState(shop.profilePhotoUrl || STORE_HERO_IMAGE);
  const [openingHours, setOpeningHours] = useState(shop.openingHours);
  const [isOpen, setIsOpen] = useState(shop.isOpen);
  const [pickupInstructions, setPickupInstructions] = useState(shop.pickupInstructions);
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>(shop.currencyCode || 'INR');

  // Homepage & Banners
  const [bannerImages, setBannerImages] = useState<string[]>(
    shop.bannerImages && shop.bannerImages.length > 0 ? shop.bannerImages : [STORE_HERO_IMAGE]
  );
  const [welcomeMessage, setWelcomeMessage] = useState(shop.welcomeMessage || '');
  const [promotionalText, setPromotionalText] = useState(shop.promotionalText || '');

  // Orders, Notifications & Stock Alerts
  const [defaultLowStockThreshold, setDefaultLowStockThreshold] = useState(
    String(shop.defaultLowStockThreshold)
  );
  const [enableLowStockAlerts, setEnableLowStockAlerts] = useState(
    shop.enableLowStockAlerts !== false
  );
  const [enableOutOfStockAlerts, setEnableOutOfStockAlerts] = useState(
    shop.enableOutOfStockAlerts !== false
  );
  const [customerNotifications, setCustomerNotifications] =
    useState<CustomerNotificationPreferences>(
      shop.customerNotifications || {
        notifyOnAccepted: true,
        notifyOnPreparing: true,
        notifyOnReadyForPickup: true,
        notifyOnCompleted: true,
        notifyOnRejected: true,
      }
    );
  const [orderSettings, setOrderSettings] = useState<OrderAcceptanceSettings>(
    shop.orderSettings || {
      autoAcceptOrders: false,
      allowCustomerCancelPending: true,
      minOrderAmount: 0,
    }
  );

  // Category editor state
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatDesc, setEditCatDesc] = useState('');
  const [catBusy, setCatBusy] = useState(false);

  // Catalog product ordering/visibility local filter
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogBusyId, setCatalogBusyId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setShopName(shop.shopName);
    setAddress(shop.address);
    setContact(shop.contact);
    setLogoUrl(shop.logoUrl || '/icon.svg');
    setProfilePhotoUrl(shop.profilePhotoUrl || STORE_HERO_IMAGE);
    setOpeningHours(shop.openingHours);
    setIsOpen(shop.isOpen);
    setPickupInstructions(shop.pickupInstructions);
    setCurrencyCode(shop.currencyCode || 'INR');
    setBannerImages(
      shop.bannerImages && shop.bannerImages.length > 0 ? shop.bannerImages : [STORE_HERO_IMAGE]
    );
    setWelcomeMessage(shop.welcomeMessage || '');
    setPromotionalText(shop.promotionalText || '');
    setDefaultLowStockThreshold(String(shop.defaultLowStockThreshold));
    setEnableLowStockAlerts(shop.enableLowStockAlerts !== false);
    setEnableOutOfStockAlerts(shop.enableOutOfStockAlerts !== false);
    setCustomerNotifications(
      shop.customerNotifications || {
        notifyOnAccepted: true,
        notifyOnPreparing: true,
        notifyOnReadyForPickup: true,
        notifyOnCompleted: true,
        notifyOnRejected: true,
      }
    );
    setOrderSettings(
      shop.orderSettings || {
        autoAcceptOrders: false,
        allowCustomerCancelPending: true,
        minOrderAmount: 0,
      }
    );
  }, [shop]);

  const showSaved = (msg: string) => {
    setSavedMsg(msg);
    setTimeout(() => setSavedMsg((cur) => (cur === msg ? null : cur)), 3500);
  };

  const handleUploadShopAsset = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'logo' | 'profile' | 'banner'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setUploadingField(target);
    try {
      const compressed = await compressImageToFreeDataUrl(file, { target: 'shop' });
      const url = compressed.dataUrl;
      if (target === 'logo') setLogoUrl(url);
      else if (target === 'profile') setProfilePhotoUrl(url);
      else if (target === 'banner') {
        setBannerImages((prev) => [...prev.slice(0, 4), url]);
      }
      showSaved(
        `Photo compressed (${Math.ceil(compressed.binaryBytes / 1024)} KB) for free Firestore storage. Click "Save Customization" to publish.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Image compression failed.');
    } finally {
      setUploadingField(null);
    }
  };

  const handleRemoveBanner = (idx: number) => {
    setBannerImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleMoveBanner = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= bannerImages.length) return;
    const copy = [...bannerImages];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setBannerImages(copy);
  };

  const handleSaveSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setSavedMsg(null);

    if (!shopName.trim() || !address.trim() || !contact.trim() || !openingHours.trim()) {
      setError('Shop name, address, contact number, and opening hours are required.');
      return;
    }

    const currencyMeta = CURRENCY_OPTIONS.find((c) => c.code === currencyCode) || CURRENCY_OPTIONS[0];
    const minOrder = Math.max(0, Number(orderSettings.minOrderAmount) || 0);

    setSaving(true);
    try {
      await saveShopSettings(
        {
          shopName: shopName.trim().slice(0, 100),
          address: address.trim().slice(0, 200),
          contact: contact.trim().slice(0, 30),
          logoUrl: logoUrl.trim() || '/icon.svg',
          profilePhotoUrl: profilePhotoUrl.trim() || STORE_HERO_IMAGE,
          bannerImages: bannerImages.slice(0, 5),
          welcomeMessage: welcomeMessage.trim().slice(0, 300),
          promotionalText: promotionalText.trim().slice(0, 300),
          openingHours: openingHours.trim().slice(0, 120),
          isOpen,
          pickupInstructions: pickupInstructions.trim().slice(0, 500),
          defaultLowStockThreshold: Math.max(0, Number(defaultLowStockThreshold) || 0),
          enableLowStockAlerts,
          enableOutOfStockAlerts,
          currencyCode: currencyMeta.code,
          currencySymbol: currencyMeta.symbol,
          customerNotifications,
          orderSettings: {
            ...orderSettings,
            minOrderAmount: Number(minOrder.toFixed(2)),
          },
        },
        actor
      );
      showSaved('Shop customization saved to Firebase and synced live to the customer store.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save customization.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setError(null);
    setCatBusy(true);
    try {
      await saveCategory(newCatName, newCatDesc, categories.length + 1, undefined, actor);
      setNewCatName('');
      setNewCatDesc('');
      showSaved('Category created.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    } finally {
      setCatBusy(false);
    }
  };

  const handleSaveCategoryEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat || !editCatName.trim()) return;
    setError(null);
    setCatBusy(true);
    try {
      await updateCategoryAndSyncProducts(editingCat, editCatName, editCatDesc, products, actor);
      setEditingCat(null);
      showSaved('Category updated across store and products.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update category.');
    } finally {
      setCatBusy(false);
    }
  };

  const handleMoveCategory = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= categories.length) return;
    const copy = [...categories];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setCatBusy(true);
    try {
      await reorderCategoriesBatch(copy, actor);
      showSaved('Category display order updated.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to reorder categories.');
    } finally {
      setCatBusy(false);
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    const usedCount = products.filter((p) => p.categoryId === cat.id && !p.isArchived).length;
    if (usedCount > 0) {
      setError(
        `Cannot delete "${cat.name}" because ${usedCount} active product(s) belong to it. Move or archive those products first.`
      );
      return;
    }
    setCatBusy(true);
    try {
      await deleteCategoryDoc(cat.id, actor, cat.name);
      showSaved(`Deleted category "${cat.name}".`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete category.');
    } finally {
      setCatBusy(false);
    }
  };

  const activeProducts = products
    .filter((p) => !p.isArchived)
    .filter((p) => {
      const q = catalogSearch.trim().toLowerCase();
      return !q || p.name.toLowerCase().includes(q) || p.categoryName.toLowerCase().includes(q);
    });

  const handleCatalogMeta = async (
    productId: string,
    updates: { isPublished?: boolean; isFeatured?: boolean; displayOrder?: number },
    productName?: string
  ) => {
    setCatalogBusyId(productId);
    try {
      await updateProductCatalogMeta(productId, updates, actor, productName);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update product display.');
    } finally {
      setCatalogBusyId(null);
    }
  };

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Shop Customization</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Customize store branding, banners, categories, featured products, orders &amp; alerts
          </p>
        </div>

        {canSettings && (
          <button
            type="button"
            disabled={saving || uploadingField !== null}
            onClick={() => handleSaveSettings()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F5132] px-5 py-2.5 text-xs sm:text-sm font-bold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px] whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Save Customization'}
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#0F5132] shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      {/* Customization Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ...(canSettings
              ? [
                  { id: 'identity' as CustomTab, label: 'Store Identity & Hours', icon: Store },
                  { id: 'homepage' as CustomTab, label: 'Homepage & Banners', icon: ImagePlus },
                ]
              : []),
            ...(canCategories || canEditProducts
              ? [{ id: 'catalog' as CustomTab, label: 'Categories & Catalog Display', icon: LayoutGrid }]
              : []),
            ...(canSettings
              ? [{ id: 'orders_alerts' as CustomTab, label: 'Orders, Alerts & System', icon: Settings }]
              : []),
          ]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 min-h-[42px] border transition-colors ${
                active
                  ? 'border-[#0F5132] bg-[#0F5132] text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Store Identity, Photos, Contact, Hours, Currency */}
      {activeTab === 'identity' && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-6">
            <h2 className="text-base font-bold text-slate-900">Branding &amp; Store Photos</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Shop Logo */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex items-center gap-4">
                <div className="w-20 h-20 rounded-xl overflow-hidden bg-white border border-slate-200 shrink-0">
                  <StoreImage src={logoUrl} alt="Shop Logo" className="w-full h-full object-cover" />
                </div>
                <div className="space-y-2 min-w-0">
                  <p className="text-xs font-bold text-slate-900">Shop Logo</p>
                  {canUpload ? (
                    <div className="flex flex-wrap gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-[#0F5132]" />
                        {uploadingField === 'logo' ? 'Uploading...' : 'Upload Logo'}
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleUploadShopAsset(e, 'logo')}
                          className="hidden"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-[#0F5132]" />
                        Camera
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => handleUploadShopAsset(e, 'logo')}
                          className="hidden"
                        />
                      </label>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-800">Requires Upload Photos permission</p>
                  )}
                </div>
              </div>

              {/* Shop Profile Photo */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex items-center gap-4">
                <div className="w-20 h-20 rounded-xl overflow-hidden bg-white border border-slate-200 shrink-0">
                  <StoreImage
                    src={profilePhotoUrl}
                    alt="Shop Profile"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-2 min-w-0">
                  <p className="text-xs font-bold text-slate-900">Shop Profile Photo</p>
                  {canUpload ? (
                    <div className="flex flex-wrap gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-[#0F5132]" />
                        {uploadingField === 'profile' ? 'Uploading...' : 'Upload Photo'}
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleUploadShopAsset(e, 'profile')}
                          className="hidden"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-[#0F5132]" />
                        Camera
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => handleUploadShopAsset(e, 'profile')}
                          className="hidden"
                        />
                      </label>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-800">Requires Upload Photos permission</p>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Shop Name</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Contact Number</label>
                <input
                  type="text"
                  required
                  maxLength={30}
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono min-h-[42px]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Shop Address</label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Opening &amp; Closing Hours
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={openingHours}
                  onChange={(e) => setOpeningHours(e.target.value)}
                  placeholder="e.g. 7:00 AM – 10:00 PM (Daily)"
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Currency Display
                </label>
                <select
                  value={currencyCode}
                  onChange={(e) => setCurrencyCode(e.target.value as CurrencyCode)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white min-h-[42px]"
                >
                  {CURRENCY_OPTIONS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Shop Pickup Instructions
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={pickupInstructions}
                  onChange={(e) => setPickupInstructions(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">Shop Open / Closed Status</p>
                <p className="text-xs text-slate-500">
                  When closed, customers can browse products but cannot place new pickup orders.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                className={`px-5 py-2.5 rounded-lg text-xs font-bold min-h-[40px] whitespace-nowrap ${
                  isOpen ? 'bg-[#0F5132] text-white' : 'bg-red-700 text-white'
                }`}
              >
                {isOpen ? 'Store is OPEN' : 'Store is CLOSED'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: Customer Homepage Banners, Welcome Message & Promotional Text */}
      {activeTab === 'homepage' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-6">
          <div>
            <h2 className="text-base font-bold text-slate-900">Customer Homepage Customization</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Update hero banner images, welcome greeting, and promotional announcements shown to shoppers.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-800">
                Homepage Banner Images ({bannerImages.length}/5)
              </label>
              {bannerImages.length < 5 && canUpload && (
                <div className="flex gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[#0F5132]" />
                    {uploadingField === 'banner' ? 'Uploading...' : 'Add Banner Image'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleUploadShopAsset(e, 'banner')}
                      className="hidden"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
                    <Camera className="w-3.5 h-3.5 text-[#0F5132]" />
                    Camera
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => handleUploadShopAsset(e, 'banner')}
                      className="hidden"
                    />
                  </label>
                </div>
              )}
            </div>

            {bannerImages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                No banners added. Upload a banner photo above or save to use default store banner.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {bannerImages.map((url, idx) => (
                  <div
                    key={`${url}-${idx}`}
                    className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50"
                  >
                    <div className="aspect-[16/9] bg-slate-200">
                      <StoreImage
                        src={url}
                        alt={`Store banner ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-2.5 flex items-center justify-between gap-2 bg-white border-t border-slate-100">
                      <span className="text-[11px] font-semibold text-slate-600">
                        Banner #{idx + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveBanner(idx, -1)}
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                          title="Move earlier"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === bannerImages.length - 1}
                          onClick={() => handleMoveBanner(idx, 1)}
                          className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                          title="Move later"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveBanner(idx)}
                          className="p-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50"
                          title="Remove banner"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Homepage Welcome Message
              </label>
              <textarea
                rows={2}
                maxLength={300}
                value={welcomeMessage}
                onChange={(e) => setWelcomeMessage(e.target.value)}
                placeholder="Order fresh groceries, spices, cooking oils, and daily essentials..."
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Homepage Promotional Text / Offer Strip (Optional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={promotionalText}
                onChange={(e) => setPromotionalText(e.target.value)}
                placeholder="e.g. Fresh weekend stock arrived! Order online and collect at counter with zero waiting."
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm min-h-[42px]"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Categories (Create, Edit, Reorder, Delete) & Catalog Display (Visibility, Featured, Order) */}
      {activeTab === 'catalog' && (
        <div className="space-y-6">
          {/* Categories Management */}
          {canCategories && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Product Categories (Create, Edit, Reorder &amp; Delete)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Organize how categories appear across your storefront filter bar.
              </p>
            </div>

            <form
              onSubmit={handleAddCategory}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
            >
              <input
                type="text"
                required
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="New category name (e.g. Beverages)"
                className="sm:col-span-4 rounded-lg border border-slate-300 px-3.5 py-2 text-sm min-h-[42px]"
              />
              <input
                type="text"
                value={newCatDesc}
                onChange={(e) => setNewCatDesc(e.target.value)}
                placeholder="Short description (optional)"
                className="sm:col-span-5 rounded-lg border border-slate-300 px-3.5 py-2 text-sm min-h-[42px]"
              />
              <button
                type="submit"
                disabled={catBusy}
                className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[42px]"
              >
                <Plus className="w-4 h-4" />
                Add Category
              </button>
            </form>

            {editingCat && (
              <form
                onSubmit={handleSaveCategoryEdit}
                className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
              >
                <input
                  type="text"
                  required
                  value={editCatName}
                  onChange={(e) => setEditCatName(e.target.value)}
                  className="sm:col-span-4 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={editCatDesc}
                  onChange={(e) => setEditCatDesc(e.target.value)}
                  placeholder="Description"
                  className="sm:col-span-5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <div className="sm:col-span-3 flex gap-2">
                  <button
                    type="submit"
                    disabled={catBusy}
                    className="flex-1 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingCat(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {categories.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">No categories created yet.</p>
              ) : (
                categories.map((cat, idx) => {
                  const productCount = products.filter(
                    (p) => p.categoryId === cat.id && !p.isArchived
                  ).length;
                  return (
                    <div
                      key={cat.id}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {idx + 1}. {cat.name}{' '}
                          <span className="text-xs font-normal text-slate-500">
                            ({productCount} products)
                          </span>
                        </p>
                        {cat.description && (
                          <p className="text-xs text-slate-500 truncate">{cat.description}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={catBusy || idx === 0}
                          onClick={() => handleMoveCategory(idx, -1)}
                          className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                          title="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={catBusy || idx === categories.length - 1}
                          onClick={() => handleMoveCategory(idx, 1)}
                          className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCat(cat);
                            setEditCatName(cat.name);
                            setEditCatDesc(cat.description || '');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={catBusy}
                          onClick={() => handleDeleteCategory(cat)}
                          className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-40"
                          title="Delete category"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            </div>
          )}

          {/* Product Visibility, Featured Products & Display Order */}
          {canEditProducts && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Product Visibility, Featured Items &amp; Display Order
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Control which items show on your homepage and their sort order (lower numbers appear first).
                </p>
              </div>
              <input
                type="search"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Filter products..."
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs min-w-[200px]"
              />
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {activeProducts.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">No active products found.</p>
              ) : (
                activeProducts.map((p) => {
                  const busy = catalogBusyId === p.id;
                  return (
                    <div
                      key={p.id}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                          <StoreImage src={p.imageUrl} alt={p.name} className="w-full h-full object-cover" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">{p.name}</p>
                          <p className="text-xs text-slate-500">
                            {p.categoryName} · {formatCurrency(p.sellingPrice)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                          <span>Order:</span>
                          <input
                            type="number"
                            min="0"
                            defaultValue={p.displayOrder ?? 0}
                            onBlur={(e) => {
                              const nextVal = Math.max(0, Number(e.target.value) || 0);
                              if (nextVal !== (p.displayOrder ?? 0)) {
                                void handleCatalogMeta(p.id, { displayOrder: nextVal }, p.name);
                              }
                            }}
                            className="w-16 rounded-md border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums"
                          />
                        </label>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCatalogMeta(p.id, { isFeatured: !p.isFeatured }, p.name)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                            p.isFeatured
                              ? 'border-amber-300 bg-amber-50 text-amber-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <Star className={`w-3.5 h-3.5 ${p.isFeatured ? 'fill-amber-400 text-amber-600' : ''}`} />
                          {p.isFeatured ? 'Featured' : 'Feature'}
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleCatalogMeta(p.id, { isPublished: !p.isPublished }, p.name)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold ${
                            p.isPublished
                              ? 'border-emerald-200 bg-emerald-50 text-[#0F5132]'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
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
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Customer Notification Preferences, Order Acceptance, Low Stock & System */}
      {activeTab === 'orders_alerts' && (
        <div className="space-y-6">
          {/* Order Acceptance Settings */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Order Acceptance Settings</h2>

            <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">Auto-Accept New Pickup Orders</p>
                <p className="text-xs text-slate-500">
                  Automatically mark incoming customer pickup orders as Accepted instead of Pending.
                </p>
              </div>
              <input
                type="checkbox"
                checked={orderSettings.autoAcceptOrders}
                onChange={(e) =>
                  setOrderSettings({ ...orderSettings, autoAcceptOrders: e.target.checked })
                }
                className="w-5 h-5 accent-[#0F5132]"
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Allow Customers to Cancel Pending Orders
                </p>
                <p className="text-xs text-slate-500">
                  Permit customers to self-cancel orders before you accept or start preparing them.
                </p>
              </div>
              <input
                type="checkbox"
                checked={orderSettings.allowCustomerCancelPending}
                onChange={(e) =>
                  setOrderSettings({
                    ...orderSettings,
                    allowCustomerCancelPending: e.target.checked,
                  })
                }
                className="w-5 h-5 accent-[#0F5132]"
              />
            </div>

            <div className="max-w-xs">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Minimum Pickup Order Amount ({currencyCode})
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={orderSettings.minOrderAmount}
                onChange={(e) =>
                  setOrderSettings({
                    ...orderSettings,
                    minOrderAmount: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums min-h-[42px]"
              />
              <p className="text-[11px] text-slate-500 mt-1">Set to 0 for no minimum order limit.</p>
            </div>
          </div>

          {/* Customer Notification Preferences */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#0F5132]" />
              <h2 className="text-base font-bold text-slate-900">
                Customer Notification Preferences
              </h2>
            </div>
            <p className="text-xs text-slate-500">
              Choose which order status updates automatically notify the customer.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {(
                [
                  { key: 'notifyOnAccepted', label: 'Order Accepted' },
                  { key: 'notifyOnPreparing', label: 'Order Preparing' },
                  { key: 'notifyOnReadyForPickup', label: 'Ready for Shop Pickup' },
                  { key: 'notifyOnCompleted', label: 'Order Completed' },
                  { key: 'notifyOnRejected', label: 'Order Rejected' },
                ] as Array<{ key: keyof CustomerNotificationPreferences; label: string }>
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5 cursor-pointer hover:bg-slate-50"
                >
                  <span className="font-medium text-slate-800">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={customerNotifications[item.key]}
                    onChange={(e) =>
                      setCustomerNotifications({
                        ...customerNotifications,
                        [item.key]: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-[#0F5132]"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Low Stock Warning Settings */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Low Stock Warning Settings</h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Default Low Stock Threshold
                </label>
                <input
                  type="number"
                  min="0"
                  required
                  value={defaultLowStockThreshold}
                  onChange={(e) => setDefaultLowStockThreshold(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums min-h-[42px]"
                />
              </div>

              <label className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5 text-xs cursor-pointer sm:mt-5">
                <span className="font-medium text-slate-800">Low Stock Alerts</span>
                <input
                  type="checkbox"
                  checked={enableLowStockAlerts}
                  onChange={(e) => setEnableLowStockAlerts(e.target.checked)}
                  className="w-4 h-4 accent-[#0F5132]"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5 text-xs cursor-pointer sm:mt-5">
                <span className="font-medium text-slate-800">Out-of-Stock Alerts</span>
                <input
                  type="checkbox"
                  checked={enableOutOfStockAlerts}
                  onChange={(e) => setEnableOutOfStockAlerts(e.target.checked)}
                  className="w-4 h-4 accent-[#0F5132]"
                />
              </label>
            </div>
          </div>

          {/* Firebase Configuration Status */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Database className="w-4 h-4 text-[#0F5132]" />
              <span>Firebase Backend Configuration Status</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-slate-500">Project &amp; Firestore Database</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 break-all">
                  {firebaseDiagnostics.projectId} ({firebaseDiagnostics.firestoreDatabaseId})
                </p>
                <p className="text-emerald-800 mt-1">Connected · Security Rules Deployed</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-slate-500">Product &amp; Store Photo Storage</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 break-all">
                  Firestore Inline Compressed Data URLs (Free Spark Plan)
                </p>
                <p className="text-emerald-800 mt-1">
                  Auto-compressed (&le;300 KB/product photo) · No Firebase Storage or Blaze billing required.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
