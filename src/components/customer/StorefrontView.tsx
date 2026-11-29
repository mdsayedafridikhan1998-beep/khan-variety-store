import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Minus,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  X,
} from 'lucide-react';
import type { CartItem, Category, Product, ProductUnitOption, ShopSettings } from '../../types';
import { STORE_HERO_IMAGE, formatCurrency } from '../../lib/format';
import {
  getCartItemKey,
  getEffectiveProductUnitOptions,
  getMaxPurchasablePacks,
  resolveProductUnitSelection,
} from '../../lib/productUnits';
import { StoreImage } from '../StoreImage';
import { registerBackAction } from '../../lib/capacitorBridge';

interface StorefrontViewProps {
  shop: ShopSettings;
  categories: Category[];
  products: Product[];
  loading: boolean;
  cart: CartItem[];
  onAddToCart: (product: Product, qty?: number, selectedUnit?: ProductUnitOption) => void;
  onUpdateCartQty: (productId: string, qty: number, unitOptionId?: string) => void;
  onOpenCart: () => void;
}

export const StorefrontView: React.FC<StorefrontViewProps> = ({
  shop,
  categories,
  products,
  loading,
  cart,
  onAddToCart,
  onUpdateCartQty,
  onOpenCart,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedUnitByProduct, setSelectedUnitByProduct] = useState<Record<string, string>>({});
  const [detailProductId, setDetailProductId] = useState<string | null>(null);
  const [detailUnitId, setDetailUnitId] = useState<string | undefined>(undefined);
  const [detailQty, setDetailQty] = useState(1);
  const [bannerIndex, setBannerIndex] = useState(0);

  const detailProduct = useMemo(() => {
    if (!detailProductId) return null;
    const found = products.find((p) => p.id === detailProductId);
    if (!found || !found.isPublished || found.isArchived) return null;
    return found;
  }, [detailProductId, products]);

  useEffect(() => {
    if (detailProductId && !detailProduct) {
      setDetailProductId(null);
    }
  }, [detailProductId, detailProduct]);

  useEffect(() => {
    if (!detailProductId) return;
    return registerBackAction(() => {
      setDetailProductId(null);
      return true;
    });
  }, [detailProductId]);

  const detailSelectedUnit = useMemo(() => {
    if (!detailProduct) return null;
    return resolveProductUnitSelection(detailProduct, detailUnitId);
  }, [detailProduct, detailUnitId]);

  const detailMaxPacks = useMemo(() => {
    if (!detailProduct || !detailSelectedUnit) return 0;
    return getMaxPurchasablePacks(detailProduct.stock, detailSelectedUnit);
  }, [detailProduct, detailSelectedUnit]);

  useEffect(() => {
    if (detailProduct && detailMaxPacks > 0 && detailQty > detailMaxPacks) {
      setDetailQty(detailMaxPacks);
    } else if (detailProduct && detailMaxPacks === 0) {
      setDetailQty(1);
    }
  }, [detailProduct, detailMaxPacks, detailQty]);

  const banners = useMemo(() => {
    const list = (shop.bannerImages || []).filter((url) => Boolean(url && url.trim()));
    return list.length > 0 ? list : [STORE_HERO_IMAGE];
  }, [shop.bannerImages]);

  useEffect(() => {
    if (bannerIndex >= banners.length) {
      setBannerIndex(0);
    }
  }, [bannerIndex, banners.length]);

  useEffect(() => {
    if (banners.length <= 1) return;
    const timer = setInterval(() => {
      setBannerIndex((prev) => (prev + 1) % banners.length);
    }, 5500);
    return () => clearInterval(timer);
  }, [banners.length]);

  const visibleProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products
      .filter((p) => {
        if (!p.isPublished || p.isArchived) return false;
        if (selectedCategory !== 'all' && p.categoryId !== selectedCategory) return false;
        if (
          q &&
          !p.name.toLowerCase().includes(q) &&
          !(p.description || '').toLowerCase().includes(q) &&
          !(p.categoryName || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const orderDiff = (a.displayOrder ?? 9999) - (b.displayOrder ?? 9999);
        if (orderDiff !== 0) return orderDiff;
        return a.name.localeCompare(b.name);
      });
  }, [products, searchQuery, selectedCategory]);

  const featuredProducts = useMemo(() => {
    if (selectedCategory !== 'all' || searchQuery.trim()) return [];
    return visibleProducts.filter((p) => p.isFeatured);
  }, [visibleProducts, selectedCategory, searchQuery]);

  const getProductActiveUnit = (product: Product): ProductUnitOption =>
    resolveProductUnitSelection(product, selectedUnitByProduct[product.id]);

  const getCartQuantity = (productId: string, unitOptionId?: string) =>
    cart.find((item) => getCartItemKey(item.product.id, item.selectedUnit) === getCartItemKey(productId, unitOptionId))?.quantity || 0;

  const openDetailModal = (product: Product) => {
    const activeUnit = getProductActiveUnit(product);
    setDetailProductId(product.id);
    setDetailUnitId(activeUnit.id);
    setDetailQty(1);
  };

  return (
    <div className="space-y-8 pb-24 lg:pb-12">
      {/* Promotional Announcement Bar */}
      {shop.promotionalText?.trim() && (
        <div className="rounded-xl border border-emerald-200 bg-[#0F5132] text-white px-4 py-2.5 flex items-center justify-center gap-2 text-xs sm:text-sm font-medium text-center">
          <Sparkles className="w-4 h-4 shrink-0 text-amber-300" />
          <span>{shop.promotionalText}</span>
        </div>
      )}

      {/* Store Hero Section */}
      <section className="rounded-2xl overflow-hidden border border-stone-200 bg-white">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-6 p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                {shop.profilePhotoUrl && (
                  <div className="w-11 h-11 rounded-xl overflow-hidden border border-stone-200 bg-stone-100 shrink-0">
                    <StoreImage
                      src={shop.profilePhotoUrl}
                      alt={`${shop.shopName} store photo`}
                      fallbackLabel={shop.shopName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-stone-600">
                  <Store className="w-4 h-4 text-[#0F5132]" />
                  <span className={shop.isOpen ? 'text-[#0F5132] font-semibold' : 'text-red-700 font-semibold'}>
                    {shop.isOpen ? 'Open for Pickup' : 'Currently Closed'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Shop Pickup Only</span>
                  <span aria-hidden="true">·</span>
                  <span>Cash on Pickup</span>
                </div>
              </div>

              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-stone-900 leading-tight [text-wrap:balance]">
                {shop.shopName}
              </h1>

              <p className="text-sm sm:text-base text-stone-600 leading-relaxed max-w-xl">
                {shop.welcomeMessage?.trim() ||
                  'Order fresh groceries, spices, cooking oils, grains, and everyday household essentials online and collect directly from our counter.'}
              </p>

              {shop.pickupInstructions?.trim() && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
                  <span className="font-semibold">Pickup Note:</span> {shop.pickupInstructions}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-stone-100 text-xs text-stone-600">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-[#0F5132] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-stone-900">Address</p>
                  <p className="mt-0.5">{shop.address}</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Phone className="w-4 h-4 text-[#0F5132] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-stone-900">Contact</p>
                  <p className="mt-0.5 font-mono tabular-nums">{shop.contact}</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-[#0F5132] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-stone-900">Hours</p>
                  <p className="mt-0.5">{shop.openingHours}</p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 relative min-h-[220px] lg:min-h-[340px] bg-stone-100 group">
            <StoreImage
              src={banners[bannerIndex] || STORE_HERO_IMAGE}
              alt={`${shop.shopName} banner`}
              className="w-full h-full object-cover"
              fallbackLabel={shop.shopName}
            />
            {banners.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setBannerIndex((prev) => (prev - 1 + banners.length) % banners.length)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 text-stone-900 flex items-center justify-center shadow-sm hover:bg-white transition-opacity"
                  aria-label="Previous banner"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setBannerIndex((prev) => (prev + 1) % banners.length)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 text-stone-900 flex items-center justify-center shadow-sm hover:bg-white transition-opacity"
                  aria-label="Next banner"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-black/40 backdrop-blur-xs px-2.5 py-1 rounded-full">
                  {banners.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setBannerIndex(idx)}
                      aria-label={`Show banner ${idx + 1}`}
                      className={`h-2 rounded-full transition-all ${
                        bannerIndex === idx ? 'w-5 bg-white' : 'w-2 bg-white/50 hover:bg-white/80'
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Search & Category Filter Toolbar */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-lg">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search rice, spices, oils, tea, household items..."
              className="w-full rounded-xl border border-stone-200 bg-white pl-10 pr-4 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#0F5132] focus:outline-none min-h-[44px]"
            />
          </div>
          <p className="text-xs text-stone-500 tabular-nums">
            Showing {visibleProducts.length} {visibleProducts.length === 1 ? 'item' : 'items'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[40px] ${
              selectedCategory === 'all'
                ? 'bg-[#0F5132] text-white'
                : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'
            }`}
          >
            All Categories
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[40px] ${
                selectedCategory === cat.id
                  ? 'bg-[#0F5132] text-white'
                  : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </section>

      {/* Featured Products Showcase */}
      {!loading && featuredProducts.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Star className="w-4 h-4 text-amber-500 fill-amber-400" />
            <h2 className="text-base sm:text-lg font-bold text-stone-900">Featured Items</h2>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {featuredProducts.slice(0, 8).map((product) => {
              const unitOptions = getEffectiveProductUnitOptions(product);
              const activeUnit = getProductActiveUnit(product);
              const maxPacks = getMaxPurchasablePacks(product.stock, activeUnit);
              const isOutOfStock = maxPacks <= 0;
              const inCartQty = getCartQuantity(product.id, activeUnit.id);
              return (
                <article
                  key={`feat-${product.id}`}
                  className="rounded-2xl border border-amber-200 bg-amber-50/30 overflow-hidden flex flex-col justify-between"
                >
                  <button
                    type="button"
                    onClick={() => openDetailModal(product)}
                    className="relative aspect-[4/3] w-full bg-stone-100 overflow-hidden text-left"
                  >
                    <StoreImage
                      src={product.imageUrl}
                      alt={product.name}
                      fallbackLabel={product.name}
                      className={`w-full h-full object-cover ${isOutOfStock ? 'opacity-65 grayscale-[30%]' : ''}`}
                    />
                    {isOutOfStock && (
                      <div className="absolute inset-x-0 bottom-0 bg-red-900/85 text-white text-[11px] font-semibold text-center py-1 tracking-wide">
                        OUT OF STOCK
                      </div>
                    )}
                  </button>
                  <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                    <div>
                      <p className="text-[11px] font-medium text-amber-800 flex items-center gap-1">
                        <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                        Featured · {activeUnit.label}
                      </p>
                      <button
                        type="button"
                        onClick={() => openDetailModal(product)}
                        className="mt-0.5 text-left text-sm font-semibold text-stone-900 line-clamp-2 hover:text-[#0F5132]"
                      >
                        {product.name}
                      </button>
                    </div>
                    <div className="space-y-2">
                      {unitOptions.length > 1 && (
                        <div className="flex flex-wrap gap-1">
                          {unitOptions.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setSelectedUnitByProduct((prev) => ({ ...prev, [product.id]: opt.id }))
                              }
                              className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                                activeUnit.id === opt.id
                                  ? 'border-[#0F5132] bg-[#0F5132] text-white'
                                  : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-base font-bold text-stone-900 font-mono tabular-nums">
                          {formatCurrency(activeUnit.sellingPrice)}
                        </span>
                        <span className={`text-[11px] font-medium ${isOutOfStock ? 'text-red-700' : 'text-emerald-800'}`}>
                          {isOutOfStock ? 'Out of Stock' : `${product.stock} ${product.unit} left`}
                        </span>
                      </div>
                      {inCartQty > 0 ? (
                        <div className="flex items-center justify-between rounded-lg border border-[#0F5132]/30 bg-emerald-50 px-1.5 py-1">
                          <button
                            type="button"
                            onClick={() => onUpdateCartQty(product.id, inCartQty - 1, activeUnit.id)}
                            className="w-8 h-8 rounded-md flex items-center justify-center text-[#0F5132] hover:bg-emerald-100"
                            aria-label={`Decrease quantity of ${product.name}`}
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={onOpenCart}
                            className="text-xs font-semibold text-[#0F5132] font-mono tabular-nums"
                          >
                            {inCartQty} in cart
                          </button>
                          <button
                            type="button"
                            disabled={inCartQty >= maxPacks}
                            onClick={() => onUpdateCartQty(product.id, inCartQty + 1, activeUnit.id)}
                            className="w-8 h-8 rounded-md flex items-center justify-center text-[#0F5132] hover:bg-emerald-100 disabled:opacity-40"
                            aria-label={`Increase quantity of ${product.name}`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isOutOfStock || !shop.isOpen}
                          onClick={() => onAddToCart(product, 1, activeUnit)}
                          className="w-full rounded-lg bg-[#0F5132] py-2 px-3 text-xs font-medium text-white hover:bg-[#0c4228] disabled:bg-stone-200 disabled:text-stone-500 min-h-[38px]"
                        >
                          {!shop.isOpen ? 'Store Closed' : isOutOfStock ? 'Out of Stock' : 'Add to Cart'}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Product Catalog Grid */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="rounded-2xl border border-stone-200 bg-white overflow-hidden animate-pulse">
              <div className="aspect-[4/3] bg-stone-100" />
              <div className="p-4 space-y-2.5">
                <div className="h-3 w-20 bg-stone-100 rounded" />
                <div className="h-4 w-3/4 bg-stone-100 rounded" />
                <div className="h-5 w-16 bg-stone-100 rounded" />
                <div className="h-10 w-full bg-stone-100 rounded-lg mt-2" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleProducts.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center">
          <ShoppingBag className="w-10 h-10 text-stone-300 mx-auto mb-3" />
          <h3 className="text-base font-semibold text-stone-900">No matching products found</h3>
          <p className="mt-1 text-sm text-stone-500">
            {products.length === 0
              ? 'The store catalog is being stocked. Check back shortly.'
              : 'Try clearing your search or selecting a different category.'}
          </p>
          {(searchQuery || selectedCategory !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('all');
              }}
              className="mt-4 px-4 py-2 rounded-lg border border-stone-300 text-xs font-medium text-stone-800 hover:bg-stone-50"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {visibleProducts.map((product) => {
            const unitOptions = getEffectiveProductUnitOptions(product);
            const activeUnit = getProductActiveUnit(product);
            const maxPacks = getMaxPurchasablePacks(product.stock, activeUnit);
            const inCartQty = getCartQuantity(product.id, activeUnit.id);
            const isOutOfStock = maxPacks <= 0;
            const isLowStock = product.stock > 0 && product.stock <= product.lowStockThreshold;

            return (
              <article
                key={product.id}
                className="group rounded-2xl border border-stone-200 bg-white overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5"
              >
                <button
                  type="button"
                  onClick={() => openDetailModal(product)}
                  className="relative aspect-[4/3] w-full bg-stone-100 overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5132]"
                >
                  <StoreImage
                    src={product.imageUrl}
                    alt={product.name}
                    fallbackLabel={product.name}
                    className={`w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${
                      isOutOfStock ? 'opacity-65 grayscale-[30%]' : ''
                    }`}
                  />
                  {isOutOfStock && (
                    <div className="absolute inset-x-0 bottom-0 bg-red-900/85 text-white text-[11px] font-semibold text-center py-1 tracking-wide">
                      OUT OF STOCK
                    </div>
                  )}
                </button>

                <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-[11px] text-stone-500 truncate">
                      <span className="truncate">{product.categoryName || 'General'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0">{activeUnit.label}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => openDetailModal(product)}
                      className="mt-1 text-left text-sm sm:text-[15px] font-semibold text-stone-900 line-clamp-2 hover:text-[#0F5132]"
                    >
                      {product.name}
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {unitOptions.length > 1 && (
                      <div className="flex flex-wrap gap-1.5">
                        {unitOptions.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setSelectedUnitByProduct((prev) => ({ ...prev, [product.id]: opt.id }))
                            }
                            className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                              activeUnit.id === opt.id
                                ? 'border-[#0F5132] bg-[#0F5132] text-white'
                                : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-base font-bold text-stone-900 font-mono tabular-nums">
                        {formatCurrency(activeUnit.sellingPrice)}
                      </span>
                      <span
                        className={`text-[11px] font-medium tabular-nums ${
                          isOutOfStock
                            ? 'text-red-700'
                            : isLowStock
                              ? 'text-amber-700'
                              : 'text-emerald-800'
                        }`}
                      >
                        {isOutOfStock
                          ? 'Out of Stock'
                          : isLowStock
                            ? `Only ${product.stock} ${product.unit} left`
                            : `${product.stock} ${product.unit} in stock`}
                      </span>
                    </div>

                    {inCartQty > 0 ? (
                      <div className="flex items-center justify-between rounded-lg border border-[#0F5132]/30 bg-emerald-50/70 px-1.5 py-1">
                        <button
                          type="button"
                          onClick={() => onUpdateCartQty(product.id, inCartQty - 1, activeUnit.id)}
                          className="w-9 h-9 rounded-md flex items-center justify-center text-[#0F5132] hover:bg-emerald-100"
                          aria-label={`Decrease quantity of ${product.name}`}
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={onOpenCart}
                          className="text-xs font-semibold text-[#0F5132] font-mono tabular-nums px-2"
                        >
                          {inCartQty} in cart
                        </button>
                        <button
                          type="button"
                          disabled={inCartQty >= maxPacks}
                          onClick={() => onUpdateCartQty(product.id, inCartQty + 1, activeUnit.id)}
                          className="w-9 h-9 rounded-md flex items-center justify-center text-[#0F5132] hover:bg-emerald-100 disabled:opacity-40"
                          aria-label={`Increase quantity of ${product.name}`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isOutOfStock || !shop.isOpen}
                        onClick={() => onAddToCart(product, 1, activeUnit)}
                        className="w-full rounded-lg bg-[#0F5132] py-2.5 px-3 text-xs sm:text-sm font-medium text-white hover:bg-[#0c4228] disabled:bg-stone-200 disabled:text-stone-500 transition-colors min-h-[42px] whitespace-nowrap"
                      >
                        {!shop.isOpen ? 'Store Closed' : isOutOfStock ? 'Out of Stock' : 'Add to Cart'}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Product Detail Modal */}
      {detailProduct && detailSelectedUnit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white border border-stone-200 shadow-xl overflow-hidden grid grid-cols-1 md:grid-cols-2">
            <div className="aspect-[4/3] md:aspect-auto bg-stone-100 relative">
              <StoreImage
                src={detailProduct.imageUrl}
                alt={detailProduct.name}
                fallbackLabel={detailProduct.name}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-6 flex flex-col justify-between gap-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="text-xs text-stone-500">
                    {detailProduct.categoryName || 'General'} · {detailSelectedUnit.label}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailProductId(null)}
                    className="p-1.5 text-stone-500 hover:text-stone-900 rounded-lg"
                    aria-label="Close product details"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <h2 className="mt-2 text-xl font-bold text-stone-900">{detailProduct.name}</h2>
                <p className="mt-2 text-2xl font-bold text-[#0F5132] font-mono tabular-nums">
                  {formatCurrency(detailSelectedUnit.sellingPrice)}
                  <span className="text-xs font-sans font-normal text-stone-500 ml-1.5">
                    for {detailSelectedUnit.label}
                  </span>
                </p>

                {getEffectiveProductUnitOptions(detailProduct).length > 1 && (
                  <div className="mt-4 space-y-1.5">
                    <p className="text-xs font-medium text-stone-700">Select Pack / Unit</p>
                    <div className="flex flex-wrap gap-2">
                      {getEffectiveProductUnitOptions(detailProduct).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setDetailUnitId(opt.id);
                            setSelectedUnitByProduct((prev) => ({
                              ...prev,
                              [detailProduct.id]: opt.id,
                            }));
                            setDetailQty(1);
                          }}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                            detailSelectedUnit.id === opt.id
                              ? 'border-[#0F5132] bg-[#0F5132] text-white'
                              : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                          }`}
                        >
                          {opt.label} · {formatCurrency(opt.sellingPrice)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <p className="mt-3 text-sm text-stone-600 leading-relaxed">
                  {detailProduct.description ||
                    `Quality everyday store essential stocked fresh at ${shop.shopName}.`}
                </p>

                <div className="mt-4 pt-4 border-t border-stone-100 text-xs text-stone-600 space-y-1">
                  <p>
                    Availability:{' '}
                    <strong className={detailMaxPacks > 0 ? 'text-emerald-800' : 'text-red-700'}>
                      {detailMaxPacks > 0
                        ? `${detailProduct.stock} ${detailProduct.unit} available`
                        : 'Out of Stock'}
                    </strong>
                  </p>
                  <p>Pickup: Direct collection from {shop.shopName} · Cash Only</p>
                </div>
              </div>

              {detailMaxPacks > 0 && shop.isOpen ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border border-stone-200 rounded-lg px-3 py-1.5">
                    <span className="text-xs font-medium text-stone-600">Quantity</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                        className="w-9 h-9 rounded-md flex items-center justify-center hover:bg-stone-100"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="font-mono tabular-nums font-semibold text-sm w-6 text-center">
                        {detailQty}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDetailQty((q) => Math.min(detailMaxPacks, q + 1))}
                        className="w-9 h-9 rounded-md flex items-center justify-center hover:bg-stone-100"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onAddToCart(detailProduct, detailQty, detailSelectedUnit);
                      setDetailProductId(null);
                    }}
                    className="w-full rounded-lg bg-[#0F5132] py-3 text-sm font-medium text-white hover:bg-[#0c4228] min-h-[44px]"
                  >
                    Add {detailQty} to Cart · {formatCurrency(detailSelectedUnit.sellingPrice * detailQty)}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled
                  className="w-full rounded-lg bg-stone-200 text-stone-600 py-3 text-sm font-medium cursor-not-allowed min-h-[44px]"
                >
                  {!shop.isOpen ? 'Store Currently Closed' : 'Out of Stock'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
