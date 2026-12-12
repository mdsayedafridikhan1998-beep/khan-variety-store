import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { onMessage } from 'firebase/messaging';
import { ClipboardList, ShoppingBag, Sparkles, Store, User as UserIcon } from 'lucide-react';
import { auth, db, getFirebaseMessaging, PRIMARY_ADMIN_EMAIL } from './firebase';
import type {
  ActorAccessContext,
  AppNotification,
  AuditLog,
  CartItem,
  Category,
  Expense,
  InventoryTransaction,
  OfflineSale,
  Order,
  Product,
  ProductUnitOption,
  ShopSettings,
  TeamInvite,
  TeamMember,
  UserProfile,
} from './types';
import { OperationType, handleFirestoreError } from './lib/firestoreError';
import { APP_NAME, DEFAULT_SHOP_SETTINGS, setActiveCurrencyCode } from './lib/format';
import {
  formatReadableFirebaseError,
  getCartItemKey,
  getMaxPurchasablePacks,
  resolveProductUnitSelection,
} from './lib/productUnits';
import {
  ALL_PERMISSIONS_TRUE,
  canAccessAdminTab,
  getRoleDisplayLabel,
  hasAnyPerm,
  hasPerm,
  normalizePermissions,
} from './lib/permissions';
import { checkAndActivatePendingInvite } from './lib/teamOperations';
import { exitCapacitorApp, setupCapacitorAndroidBackHandler } from './lib/capacitorBridge';
import { useAutoProductImages } from './hooks/useAutoProductImages';
import {
  getDisplayProductName,
  getDisplayUnitLabel,
  getSavedShopLanguage,
  requestMissingProductTranslations,
  saveShopLanguage,
  type ShopLanguage,
} from './lib/bilingualDisplay';
import { AppLogo } from './components/AppLogo';
import { AuthModal } from './components/AuthModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StorefrontView } from './components/customer/StorefrontView';
import { CartDrawer } from './components/customer/CartDrawer';
import { CustomerOrdersView } from './components/customer/CustomerOrdersView';
import { CustomerAccountView } from './components/customer/CustomerAccountView';
import { AiShoppingAssistant } from './components/customer/AiShoppingAssistant';
import { AdminLayout } from './components/admin/AdminLayout';
import {
  AdminDashboardView,
  type AdminTab,
  type ProductsQuickMode,
  type StockQuickMode,
} from './components/admin/AdminDashboardView';
import { AdminProductsView } from './components/admin/AdminProductsView';
import { AdminStockView } from './components/admin/AdminStockView';
import { AdminPOSView } from './components/admin/AdminPOSView';
import { AdminOrdersView } from './components/admin/AdminOrdersView';
import { AdminCashView } from './components/admin/AdminCashView';
import { AdminExpensesView } from './components/admin/AdminExpensesView';
import { AdminCustomersView } from './components/admin/AdminCustomersView';
import { AdminNotificationsView } from './components/admin/AdminNotificationsView';
import { AdminReportsView } from './components/admin/AdminReportsView';
import { AdminSettingsView } from './components/admin/AdminSettingsView';
import { AdminTeamView } from './components/admin/AdminTeamView';

type CustomerTab = 'shop' | 'orders' | 'account';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [needsProfileCompletion, setNeedsProfileCompletion] = useState(false);

  const [panelMode, setPanelMode] = useState<'customer' | 'admin'>('customer');
  const [customerTab, setCustomerTab] = useState<CustomerTab>('shop');
  const [adminTab, setAdminTab] = useState<AdminTab>('dashboard');
  const [quickAddProductNonce, setQuickAddProductNonce] = useState(0);
  const [productsIntent, setProductsIntent] = useState<{ mode: ProductsQuickMode; nonce: number }>({
    mode: 'active',
    nonce: 0,
  });
  const [stockIntent, setStockIntent] = useState<{ mode: StockQuickMode; nonce: number }>({
    mode: 'controls',
    nonce: 0,
  });

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [language, setLanguage] = useState<ShopLanguage>(() => getSavedShopLanguage());
  const [translationVersion, setTranslationVersion] = useState(0);
  const [cart, setCart] = useState<CartItem[]>([]);

  // Live Firestore state
  const [shop, setShop] = useState<ShopSettings>(DEFAULT_SHOP_SETTINGS);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [offlineSales, setOfflineSales] = useState<OfflineSale[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [teamMember, setTeamMember] = useState<TeamMember | null>(null);
  const [teamMemberLoaded, setTeamMemberLoaded] = useState(false);
  const [teamInvites, setTeamInvites] = useState<TeamInvite[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const resolvedProductImages = useAutoProductImages(products);

  const checkedInviteUidRef = useRef<string | null>(null);
  const backStateRef = useRef({
    cartOpen,
    assistantOpen,
    authModalOpen,
    needsProfileCompletion,
    panelMode,
    adminTab,
    customerTab,
  });

  useEffect(() => {
    backStateRef.current = {
      cartOpen,
      assistantOpen,
      authModalOpen,
      needsProfileCompletion,
      panelMode,
      adminTab,
      customerTab,
    };
  }, [cartOpen, assistantOpen, authModalOpen, needsProfileCompletion, panelMode, adminTab, customerTab]);

  useEffect(() => {
    return setupCapacitorAndroidBackHandler((canGoBack) => {
      const state = backStateRef.current;
      if (state.cartOpen) {
        setCartOpen(false);
        return;
      }
      if (state.assistantOpen) {
        setAssistantOpen(false);
        return;
      }
      if (state.authModalOpen && !state.needsProfileCompletion) {
        setAuthModalOpen(false);
        return;
      }
      if (state.panelMode === 'admin') {
        if (state.adminTab !== 'dashboard') {
          setAdminTab('dashboard');
          return;
        }
        setPanelMode('customer');
        return;
      }
      if (state.customerTab !== 'shop') {
        setCustomerTab('shop');
        return;
      }
      if (canGoBack) {
        window.history.back();
        return;
      }
      void exitCapacitorApp();
    });
  }, []);

  const isPrimaryAdmin = Boolean(
    currentUser &&
      currentUser.emailVerified &&
      (currentUser.email || '').toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase()
  );

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthReady(true);
      if (!user) {
        checkedInviteUidRef.current = null;
        setUserProfile(null);
        setTeamMember(null);
        setTeamMemberLoaded(true);
        setNeedsProfileCompletion(false);
        setPanelMode('customer');
      }
    });
    return () => unsub();
  }, []);

  // Live Team Member access & automatic invite activation listener
  useEffect(() => {
    if (!authReady || !currentUser || isPrimaryAdmin) {
      setTeamMember(null);
      setTeamMemberLoaded(true);
      return;
    }

    setTeamMemberLoaded(false);
    const memberRef = doc(db, 'teamMembers', currentUser.uid);
    const unsub = onSnapshot(
      memberRef,
      (snap) => {
        if (snap.exists()) {
          setTeamMember(snap.data() as TeamMember);
          setTeamMemberLoaded(true);
        } else {
          setTeamMember(null);
          if (checkedInviteUidRef.current !== currentUser.uid) {
            checkedInviteUidRef.current = currentUser.uid;
            void checkAndActivatePendingInvite(currentUser).finally(() => {
              setTeamMemberLoaded(true);
            });
          } else {
            setTeamMemberLoaded(true);
          }
        }
      },
      () => {
        setTeamMember(null);
        setTeamMemberLoaded(true);
      }
    );

    return () => unsub();
  }, [authReady, currentUser, isPrimaryAdmin]);

  const access = useMemo<ActorAccessContext | null>(() => {
    if (!currentUser) return null;
    if (isPrimaryAdmin) {
      return {
        uid: currentUser.uid,
        name: userProfile?.fullName || currentUser.displayName || 'Shop Owner',
        roleLabel: 'Super Admin',
        isSuperAdmin: true,
        permissions: ALL_PERMISSIONS_TRUE,
      };
    }
    if (teamMember && teamMember.isActive) {
      return {
        uid: currentUser.uid,
        name: teamMember.fullName,
        roleLabel: getRoleDisplayLabel(teamMember.roleType, teamMember.customRoleLabel),
        isSuperAdmin: false,
        permissions: normalizePermissions(teamMember.permissions),
      };
    }
    return null;
  }, [currentUser, isPrimaryAdmin, teamMember, userProfile?.fullName]);

  const hasAdminAccess = Boolean(access);

  // User profile listener & onboarding gate
  useEffect(() => {
    if (!authReady || !currentUser) return;

    const userRef = doc(db, 'users', currentUser.uid);
    const unsub = onSnapshot(
      userRef,
      async (snap) => {
        if (snap.exists()) {
          setUserProfile(snap.data() as UserProfile);
          setNeedsProfileCompletion(false);
          if (authModalOpen) {
            setAuthModalOpen(false);
          }
        } else if (isPrimaryAdmin) {
          try {
            await setDoc(userRef, {
              uid: currentUser.uid,
              fullName: currentUser.displayName || 'Shop Owner',
              mobile: DEFAULT_SHOP_SETTINGS.contact,
              email: currentUser.email || '',
              role: 'customer',
              isBlocked: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `users/${currentUser.uid}`);
          }
        } else if (teamMemberLoaded && teamMember) {
          setUserProfile(null);
          setNeedsProfileCompletion(false);
          if (authModalOpen) {
            setAuthModalOpen(false);
          }
        } else if (teamMemberLoaded && !teamMember) {
          setUserProfile(null);
          setNeedsProfileCompletion(true);
          setAuthModalOpen(true);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${currentUser.uid}`)
    );

    return () => unsub();
  }, [authReady, currentUser, isPrimaryAdmin, teamMemberLoaded, teamMember, authModalOpen]);

  // Immediate session revocation & invalid tab fallback
  useEffect(() => {
    if (panelMode === 'admin' && authReady && teamMemberLoaded && !access) {
      setPanelMode('customer');
      setToastMsg('Your Owner Panel access has been revoked or deactivated.');
      setTimeout(() => setToastMsg(null), 3800);
    } else if (panelMode === 'admin' && access && !canAccessAdminTab(access, adminTab)) {
      setAdminTab('dashboard');
    }
  }, [panelMode, authReady, teamMemberLoaded, access, adminTab]);

  // Public Shop Settings listener
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'shopSettings', 'store'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as ShopSettings;
          const resolvedShopName =
            !data.shopName ||
            data.shopName === 'KHAN VARIETY STORE' ||
            data.shopName === 'AAHAN SHOP & GROCERY'
              ? DEFAULT_SHOP_SETTINGS.shopName
              : data.shopName;
          const resolvedAddress =
            !data.address || data.address === 'PAHARPUR MALLICK PARA'
              ? DEFAULT_SHOP_SETTINGS.address
              : data.address;
          const resolvedContact =
            !data.contact || data.contact === '9907382235'
              ? DEFAULT_SHOP_SETTINGS.contact
              : data.contact;
          const resolvedPickup =
            !data.pickupInstructions ||
            data.pickupInstructions ===
              'SHOP PICKUP ONLY. Please collect your order directly from KHAN VARIETY STORE. Payment must be made in cash when collecting your order.' ||
            data.pickupInstructions ===
              'SHOP PICKUP ONLY. Please collect your order directly from AAHAN SHOP & GROCERY. Payment must be made in cash when collecting your order.'
              ? DEFAULT_SHOP_SETTINGS.pickupInstructions
              : data.pickupInstructions;
          setShop({
            ...DEFAULT_SHOP_SETTINGS,
            ...data,
            shopName: resolvedShopName,
            address: resolvedAddress,
            contact: resolvedContact,
            pickupInstructions: resolvedPickup,
            customerNotifications: {
              ...DEFAULT_SHOP_SETTINGS.customerNotifications!,
              ...(data.customerNotifications || {}),
            },
            orderSettings: {
              ...DEFAULT_SHOP_SETTINGS.orderSettings!,
              ...(data.orderSettings || {}),
            },
          });
        }
      },
      () => {
        // Fallback to defaults if store settings doc hasn't been created yet
      }
    );
    return () => unsub();
  }, []);

  // Keep global currency formatting & document title synchronized
  useEffect(() => {
    setActiveCurrencyCode(shop.currencyCode);
    document.title = APP_NAME;
  }, [shop.currencyCode]);

  // Public Categories listener
  useEffect(() => {
    const q = query(
      collection(db, 'categories'),
      where('sortOrder', '>=', 0),
      orderBy('sortOrder', 'asc')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setCategories(snap.docs.map((d) => d.data() as Category));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'categories')
    );
    return () => unsub();
  }, []);

  const canReadFullProducts = Boolean(
    access &&
      (access.isSuperAdmin ||
        hasAnyPerm(access, [
          'viewProducts',
          'addProducts',
          'editProducts',
          'deleteProducts',
          'manageCategories',
          'addStock',
          'reduceStock',
          'createOfflineSales',
          'viewSalesReports',
          'viewProfitReports',
        ]))
  );
  const canReadAllOrders = Boolean(
    access &&
      (access.isSuperAdmin ||
        hasAnyPerm(access, ['manageOrders', 'viewSalesReports', 'viewProfitReports']))
  );
  const canReadUsers = Boolean(access && hasPerm(access, 'manageCustomers'));
  const canReadInventory = canReadFullProducts;
  const canReadOfflineSales = Boolean(
    access && hasAnyPerm(access, ['createOfflineSales', 'viewSalesReports', 'viewProfitReports'])
  );
  const canReadExpenses = Boolean(
    access && hasAnyPerm(access, ['manageExpenses', 'viewProfitReports'])
  );
  const canReadNotifications = Boolean(access && hasPerm(access, 'manageNotifications'));

  // Products listener (authorized admin/team with catalog/stock/POS/report access sees all; customer sees published & non-archived)
  useEffect(() => {
    setCatalogLoading(true);
    setCatalogError(null);
    const q = canReadFullProducts
      ? collection(db, 'products')
      : query(
          collection(db, 'products'),
          where('isPublished', '==', true),
          where('isArchived', '==', false)
        );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => {
          const raw = d.data() as Partial<Product>;
          return {
            ...raw,
            id: raw.id || d.id,
            name: raw.name || 'Unnamed Product',
            categoryId: raw.categoryId || 'general',
            categoryName: raw.categoryName || 'General',
            description: raw.description || '',
            imageUrl: raw.imageUrl || '',
            sellingPrice: Number(raw.sellingPrice ?? 0),
            purchaseCost: Number(raw.purchaseCost ?? 0),
            stock: Number(raw.stock ?? 0),
            lowStockThreshold: Number(raw.lowStockThreshold ?? 0),
            unit: raw.unit || 'Piece',
            isPublished: raw.isPublished !== false,
            isArchived: Boolean(raw.isArchived),
            isFeatured: Boolean(raw.isFeatured),
            displayOrder: Number.isFinite(raw.displayOrder) ? Number(raw.displayOrder) : 9999,
          } as Product;
        });
        list.sort((a, b) => {
          const orderDiff = (a.displayOrder ?? 9999) - (b.displayOrder ?? 9999);
          if (orderDiff !== 0) return orderDiff;
          return (a.name || '').localeCompare(b.name || '');
        });
        setProducts(list);
        setCatalogError(null);
        setCatalogLoading(false);
      },
      (err) => {
        setCatalogLoading(false);
        setCatalogError(formatReadableFirebaseError(err));
        try {
          handleFirestoreError(err, OperationType.LIST, 'products');
        } catch {
          // Already surfaced cleanly via catalogError
        }
      }
    );
    return () => unsub();
  }, [canReadFullProducts]);

  // Background AI translation for any unknown Firestore products or categories
  useEffect(() => {
    if (products.length === 0 && categories.length === 0) return;
    let active = true;
    void requestMissingProductTranslations(products, categories).then((updated) => {
      if (updated && active) {
        setTranslationVersion((v) => v + 1);
      }
    });
    return () => {
      active = false;
    };
  }, [products, categories]);

  // Sync live product stock/price/unit changes into active cart
  useEffect(() => {
    setCart((prev) =>
      prev.reduce<CartItem[]>((acc, item) => {
        const fresh = products.find((p) => p.id === item.product.id);
        if (!fresh || !fresh.isPublished || fresh.isArchived || fresh.stock <= 0) return acc;
        const resolvedUnit = resolveProductUnitSelection(fresh, item.selectedUnit?.id);
        const maxPacks = getMaxPurchasablePacks(fresh.stock, resolvedUnit);
        if (maxPacks <= 0) return acc;
        acc.push({
          product: fresh,
          selectedUnit: resolvedUnit,
          quantity: Math.min(item.quantity, maxPacks),
        });
        return acc;
      }, [])
    );
  }, [products]);

  // Orders listener (permission-gated)
  useEffect(() => {
    if (!authReady || !currentUser) {
      setOrders([]);
      return;
    }
    const q = canReadAllOrders
      ? query(collection(db, 'orders'), orderBy('createdAt', 'desc'))
      : query(collection(db, 'orders'), where('customerId', '==', currentUser.uid));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        list.sort((a, b) => {
          const at = a.createdAt && 'toMillis' in a.createdAt ? a.createdAt.toMillis() : 0;
          const bt = b.createdAt && 'toMillis' in b.createdAt ? b.createdAt.toMillis() : 0;
          return bt - at;
        });
        setOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );
    return () => unsub();
  }, [authReady, currentUser, canReadAllOrders]);

  // Permission-gated admin collections listeners
  useEffect(() => {
    if (!authReady || !canReadUsers) {
      setCustomers([]);
      return;
    }
    return onSnapshot(
      collection(db, 'users'),
      (snap) => setCustomers(snap.docs.map((d) => d.data() as UserProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );
  }, [authReady, canReadUsers]);

  useEffect(() => {
    if (!authReady || !canReadInventory) {
      setTransactions([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'inventoryTransactions'), orderBy('createdAt', 'desc')),
      (snap) => setTransactions(snap.docs.map((d) => d.data() as InventoryTransaction)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'inventoryTransactions')
    );
  }, [authReady, canReadInventory]);

  useEffect(() => {
    if (!authReady || !canReadOfflineSales) {
      setOfflineSales([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'offlineSales'), orderBy('createdAt', 'desc')),
      (snap) => setOfflineSales(snap.docs.map((d) => d.data() as OfflineSale)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'offlineSales')
    );
  }, [authReady, canReadOfflineSales]);

  useEffect(() => {
    if (!authReady || !canReadExpenses) {
      setExpenses([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'expenses'), orderBy('createdAt', 'desc')),
      (snap) => setExpenses(snap.docs.map((d) => d.data() as Expense)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'expenses')
    );
  }, [authReady, canReadExpenses]);

  useEffect(() => {
    if (!authReady || !canReadNotifications) {
      setNotifications([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'notifications'), orderBy('createdAt', 'desc')),
      (snap) => setNotifications(snap.docs.map((d) => d.data() as AppNotification)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );
  }, [authReady, canReadNotifications]);

  // Super Admin-only Team Access & Audit Log listeners
  useEffect(() => {
    if (!authReady || !isPrimaryAdmin) {
      setTeamInvites([]);
      setTeamMembers([]);
      setAuditLogs([]);
      return;
    }
    const unsubInvites = onSnapshot(
      query(collection(db, 'teamInvites'), orderBy('createdAt', 'desc')),
      (snap) => setTeamInvites(snap.docs.map((d) => d.data() as TeamInvite)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'teamInvites')
    );
    const unsubMembers = onSnapshot(
      query(collection(db, 'teamMembers'), orderBy('createdAt', 'desc')),
      (snap) => setTeamMembers(snap.docs.map((d) => d.data() as TeamMember)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'teamMembers')
    );
    const unsubLogs = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc')),
      (snap) => setAuditLogs(snap.docs.map((d) => d.data() as AuditLog)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'auditLogs')
    );
    return () => {
      unsubInvites();
      unsubMembers();
      unsubLogs();
    };
  }, [authReady, isPrimaryAdmin]);

  // Foreground FCM push listener
  useEffect(() => {
    let active = true;
    void getFirebaseMessaging().then((messaging) => {
      if (!messaging || !active) return;
      onMessage(messaging, (payload) => {
        const title = payload.notification?.title || APP_NAME;
        const body = payload.notification?.body || '';
        setToastMsg(`${title}: ${body}`);
        setTimeout(() => setToastMsg(null), 5000);
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2800);
  };

  const handleSelectLanguage = (nextLang: ShopLanguage) => {
    setLanguage(nextLang);
    saveShopLanguage(nextLang);
  };

  const handleAddToCart = (product: Product, qty = 1, selectedUnit?: ProductUnitOption) => {
    const unitOpt = resolveProductUnitSelection(product, selectedUnit?.id);
    const maxPacks = getMaxPurchasablePacks(product.stock, unitOpt);
    if (maxPacks <= 0) return;

    const targetKey = getCartItemKey(product.id, unitOpt);
    setCart((prev) => {
      const existing = prev.find((i) => getCartItemKey(i.product.id, i.selectedUnit) === targetKey);
      if (existing) {
        const nextQty = Math.min(existing.quantity + qty, maxPacks);
        return prev.map((i) =>
          getCartItemKey(i.product.id, i.selectedUnit) === targetKey
            ? { ...i, product, selectedUnit: unitOpt, quantity: nextQty }
            : i
        );
      }
      return [...prev, { product, selectedUnit: unitOpt, quantity: Math.min(qty, maxPacks) }];
    });
    const displayName = getDisplayProductName(product, language);
    const displayUnit = getDisplayUnitLabel(unitOpt.label, language);
    showToast(
      language === 'bn'
        ? `কার্টে যোগ হয়েছে: ${displayName} (${displayUnit})`
        : `Added ${displayName} (${displayUnit}) to cart`
    );
  };

  const handleUpdateCartQty = (productId: string, qty: number, unitOptionId?: string) => {
    const targetKey = getCartItemKey(productId, unitOptionId);
    if (qty <= 0) {
      setCart((prev) =>
        prev.filter((i) => getCartItemKey(i.product.id, i.selectedUnit) !== targetKey)
      );
      return;
    }
    setCart((prev) =>
      prev.map((i) => {
        if (getCartItemKey(i.product.id, i.selectedUnit) !== targetKey) return i;
        const unitOpt = resolveProductUnitSelection(i.product, i.selectedUnit?.id);
        const maxPacks = Math.max(1, getMaxPurchasablePacks(i.product.stock, unitOpt));
        return { ...i, selectedUnit: unitOpt, quantity: Math.min(qty, maxPacks) };
      })
    );
  };

  const totalCartItems = cart.reduce((sum, i) => sum + i.quantity, 0);
  const adminPendingCount = orders.filter((o) => o.status === 'Pending').length;
  const adminUnreadNotifs = notifications.filter((n) => n.recipientRole === 'admin' && !n.isRead).length;

  // Branded Loading Splash Screen
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] flex flex-col items-center justify-center p-6 text-center">
        <AppLogo size="xl" className="rounded-2xl shadow-md" />
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-stone-900 font-display">
          {APP_NAME}
        </h1>
        <p className="mt-1.5 text-sm text-stone-500">Loading store &amp; account...</p>
        <div className="mt-5 w-36 h-1.5 rounded-full bg-stone-200 overflow-hidden">
          <div className="h-full w-1/2 bg-[#0F5132] rounded-full animate-pulse" />
        </div>
      </div>
    );
  }

  // Render Super Admin / Authorized Team Owner Panel
  if (panelMode === 'admin' && access && currentUser && canAccessAdminTab(access, adminTab)) {
    return (
      <>
        <AdminLayout
          activeTab={adminTab}
          onSelectTab={(tab) => {
            setQuickAddProductNonce(0);
            setProductsIntent((prev) => ({ mode: 'active', nonce: tab === 'products' ? prev.nonce + 1 : 0 }));
            setStockIntent((prev) => ({ mode: 'controls', nonce: tab === 'stock' ? prev.nonce + 1 : 0 }));
            setAdminTab(tab);
          }}
          onExitAdmin={() => setPanelMode('customer')}
          shop={shop}
          access={access}
          pendingOrdersCount={adminPendingCount}
          unreadNotificationsCount={adminUnreadNotifs}
        >
          {adminTab === 'dashboard' && (
            <AdminDashboardView
              products={products}
              customers={customers}
              orders={orders}
              offlineSales={offlineSales}
              expenses={expenses}
              transactions={transactions}
              notifications={notifications.filter((n) => n.recipientRole === 'admin')}
              actorId={currentUser.uid}
              access={access}
              onNavigate={(tab) => {
                setQuickAddProductNonce(0);
                setAdminTab(tab);
              }}
              onQuickAddProduct={() => {
                setAdminTab('products');
                setQuickAddProductNonce((n) => n + 1);
                setProductsIntent((prev) => ({ mode: 'add', nonce: prev.nonce + 1 }));
              }}
              onQuickProductsMode={(mode) => {
                setQuickAddProductNonce(0);
                setAdminTab('products');
                setProductsIntent((prev) => ({ mode, nonce: prev.nonce + 1 }));
              }}
              onQuickStockMode={(mode) => {
                setAdminTab('stock');
                setStockIntent((prev) => ({ mode, nonce: prev.nonce + 1 }));
              }}
            />
          )}
          {adminTab === 'pos' && (
            <AdminPOSView
              products={products}
              offlineSales={offlineSales}
              shop={shop}
              actorId={currentUser.uid}
              access={access}
            />
          )}
          {adminTab === 'orders' && (
            <AdminOrdersView orders={orders} shop={shop} actorId={currentUser.uid} access={access} />
          )}
          {adminTab === 'products' && (
            <AdminProductsView
              products={products}
              resolvedImages={resolvedProductImages}
              catalogError={catalogError}
              categories={categories}
              orders={orders}
              offlineSales={offlineSales}
              shop={shop}
              actorId={currentUser.uid}
              access={access}
              defaultLowStockThreshold={shop.defaultLowStockThreshold}
              quickAddNonce={quickAddProductNonce}
              productsIntent={productsIntent}
              onOpenStockControl={(mode) => {
                setAdminTab('stock');
                setStockIntent((prev) => ({ mode, nonce: prev.nonce + 1 }));
              }}
            />
          )}
          {adminTab === 'stock' && (
            <AdminStockView
              products={products}
              transactions={transactions}
              actorId={currentUser.uid}
              access={access}
              stockIntent={stockIntent}
              onAddProduct={() => {
                setAdminTab('products');
                setQuickAddProductNonce((n) => n + 1);
                setProductsIntent((prev) => ({ mode: 'add', nonce: prev.nonce + 1 }));
              }}
            />
          )}
          {adminTab === 'cash' && (
            <AdminCashView
              orders={orders}
              offlineSales={offlineSales}
              actorId={currentUser.uid}
              access={access}
            />
          )}
          {adminTab === 'expenses' && (
            <AdminExpensesView
              expenses={expenses}
              orders={orders}
              offlineSales={offlineSales}
              actorId={currentUser.uid}
              access={access}
            />
          )}
          {adminTab === 'customers' && (
            <AdminCustomersView customers={customers} orders={orders} access={access} />
          )}
          {adminTab === 'notifications' && (
            <AdminNotificationsView
              notifications={notifications.filter((n) => n.recipientRole === 'admin')}
              ownerUid={currentUser.uid}
              access={access}
            />
          )}
          {adminTab === 'reports' && (
            <AdminReportsView
              orders={orders}
              offlineSales={offlineSales}
              expenses={expenses}
              products={products}
              shop={shop}
              access={access}
            />
          )}
          {adminTab === 'settings' && (
            <AdminSettingsView
              shop={shop}
              categories={categories}
              products={products}
              access={access}
            />
          )}
          {adminTab === 'team' && isPrimaryAdmin && (
            <AdminTeamView
              invites={teamInvites}
              members={teamMembers}
              auditLogs={auditLogs}
              actor={{ uid: access.uid, name: access.name, roleLabel: access.roleLabel }}
              shopName={shop.shopName}
            />
          )}
        </AdminLayout>
        <OfflineIndicator />
      </>
    );
  }

  // Render Customer Panel
  return (
    <div className="min-h-screen bg-[#FAF9F6] text-stone-900 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-stone-200">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4 lg:gap-6">
          {/* Zone 1: Single-line App Brand + Editable Shop Name */}
          <button
            type="button"
            onClick={() => setCustomerTab('shop')}
            className="flex items-center gap-1.5 sm:gap-2.5 text-left min-w-0 shrink"
          >
            <AppLogo size="sm" />
            <span className="flex flex-col min-w-0 leading-tight">
              <span className="text-xs sm:text-base font-bold tracking-tight text-stone-900 truncate max-w-[96px] sm:max-w-none font-display">
                {APP_NAME}
              </span>
              <span className="hidden sm:block text-[11px] font-medium text-stone-500 truncate max-w-[190px] lg:max-w-[240px]">
                {shop.shopName}
              </span>
            </span>
          </button>

          {/* Zone 2: Clean Text Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600">
            <button
              type="button"
              onClick={() => setCustomerTab('shop')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-stone-900 ${
                customerTab === 'shop' ? 'text-[#0F5132] font-semibold' : ''
              }`}
            >
              {language === 'bn' ? 'দোকান' : 'Shop'}
            </button>
            <button
              type="button"
              onClick={() => setCustomerTab('orders')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-stone-900 ${
                customerTab === 'orders' ? 'text-[#0F5132] font-semibold' : ''
              }`}
            >
              {language === 'bn' ? 'আমার অর্ডার' : 'My Orders'}
            </button>
            <button
              type="button"
              onClick={() => setCustomerTab('account')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-stone-900 ${
                customerTab === 'account' ? 'text-[#0F5132] font-semibold' : ''
              }`}
            >
              {userProfile
                ? language === 'bn'
                  ? 'অ্যাকাউন্ট'
                  : 'Account'
                : language === 'bn'
                  ? 'সাইন ইন'
                  : 'Sign In'}
            </button>
            {hasAdminAccess && (
              <button
                type="button"
                onClick={() => setPanelMode('admin')}
                className="whitespace-nowrap shrink-0 text-[#0F5132] font-semibold hover:underline"
              >
                {access?.isSuperAdmin ? 'Owner Panel' : 'Control Panel'}
              </button>
            )}
          </nav>

          {/* Zone 3: Language Switch + Compact AI Button + Cart */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div
              role="group"
              aria-label="Language switch"
              className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-100 p-0.5 shrink-0"
            >
              <button
                type="button"
                onClick={() => handleSelectLanguage('bn')}
                aria-pressed={language === 'bn'}
                className={`px-2 sm:px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-h-[30px] sm:min-h-[32px] ${
                  language === 'bn'
                    ? 'bg-[#0F5132] text-white shadow-2xs'
                    : 'text-stone-700 hover:text-stone-900'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => handleSelectLanguage('en')}
                aria-pressed={language === 'en'}
                className={`px-2 sm:px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap min-h-[30px] sm:min-h-[32px] ${
                  language === 'en'
                    ? 'bg-[#0F5132] text-white shadow-2xs'
                    : 'text-stone-700 hover:text-stone-900'
                }`}
              >
                English
              </button>
            </div>

            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              aria-label="AI Shopping Assistant"
              title={language === 'bn' ? 'AI শপিং অ্যাসিস্ট্যান্ট' : 'AI Shopping Assistant'}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 sm:px-3 py-1.5 text-xs font-bold text-[#0F5132] hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0 min-h-[36px] sm:min-h-[40px]"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>AI</span>
            </button>

            <button
              type="button"
              onClick={() => setCartOpen(true)}
              aria-label={`Cart (${totalCartItems})`}
              className="inline-flex items-center gap-1.5 sm:gap-2 rounded-lg bg-[#0F5132] px-2.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#0c4228] transition-colors whitespace-nowrap shrink-0 min-h-[36px] sm:min-h-[40px]"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{language === 'bn' ? 'কার্ট' : 'Cart'}</span>
              <span className="font-mono tabular-nums">({totalCartItems})</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8">
        {customerTab === 'shop' && (
          <StorefrontView
            shop={shop}
            categories={categories}
            products={products}
            resolvedImages={resolvedProductImages}
            loading={catalogLoading}
            cart={cart}
            language={language}
            translationVersion={translationVersion}
            onAddToCart={handleAddToCart}
            onUpdateCartQty={handleUpdateCartQty}
            onOpenCart={() => setCartOpen(true)}
            onOpenAssistant={() => setAssistantOpen(true)}
          />
        )}

        {customerTab === 'orders' && (
          <CustomerOrdersView
            orders={orders}
            products={products}
            shop={shop}
            language={language}
            isSignedIn={Boolean(currentUser)}
            onRequireAuth={() => setAuthModalOpen(true)}
          />
        )}

        {customerTab === 'account' && (
          <CustomerAccountView
            userProfile={userProfile}
            shopName={shop.shopName}
            isAdmin={hasAdminAccess}
            roleLabel={access?.roleLabel}
            onRequireAuth={() => setAuthModalOpen(true)}
            onEnterAdminPanel={() => setPanelMode('admin')}
          />
        )}
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-stone-200 bg-white py-8 px-4 sm:px-6 lg:px-8 mt-auto mb-16 lg:mb-0">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-stone-500">
          <div className="flex items-center gap-3">
            <AppLogo size="xs" />
            <div>
              <p className="font-semibold text-stone-900">
                {APP_NAME} <span className="font-normal text-stone-500">· {shop.shopName}</span>
              </p>
              <p className="mt-0.5">
                {shop.address} · Contact: {shop.contact} ·{' '}
                {language === 'bn'
                  ? 'শুধুমাত্র দোকান থেকে পিকআপ (হাতে হাতে নগদ পেমেন্ট)'
                  : 'Shop Pickup Only (Cash on Pickup)'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <PWAInstallButton variant="compact" />
            {!currentUser && (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="text-stone-700 font-medium hover:underline"
              >
                {language === 'bn' ? 'ক্রেতা / মালিক লগইন' : 'Customer / Owner Login'}
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-stone-200 grid grid-cols-4 h-16 pb-safe">
        <button
          type="button"
          onClick={() => setCustomerTab('shop')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            customerTab === 'shop' ? 'text-[#0F5132]' : 'text-stone-500'
          }`}
        >
          <Store className="w-5 h-5" />
          <span>{language === 'bn' ? 'দোকান' : 'Shop'}</span>
        </button>
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-stone-600 relative"
        >
          <ShoppingBag className="w-5 h-5" />
          <span>
            {language === 'bn' ? `কার্ট (${totalCartItems})` : `Cart (${totalCartItems})`}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setCustomerTab('orders')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            customerTab === 'orders' ? 'text-[#0F5132]' : 'text-stone-500'
          }`}
        >
          <ClipboardList className="w-5 h-5" />
          <span>{language === 'bn' ? 'অর্ডার' : 'Orders'}</span>
        </button>
        <button
          type="button"
          onClick={() => setCustomerTab('account')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            customerTab === 'account' ? 'text-[#0F5132]' : 'text-stone-500'
          }`}
        >
          <UserIcon className="w-5 h-5" />
          <span>
            {userProfile
              ? language === 'bn'
                ? 'অ্যাকাউন্ট'
                : 'Account'
              : language === 'bn'
                ? 'সাইন ইন'
                : 'Sign In'}
          </span>
        </button>
      </nav>

      {/* AI Shopping Assistant Drawer */}
      <AiShoppingAssistant
        isOpen={assistantOpen}
        onClose={() => setAssistantOpen(false)}
        products={products}
        resolvedImages={resolvedProductImages}
        shop={shop}
        cart={cart}
        language={language}
        onAddToCart={handleAddToCart}
        onOpenCart={() => setCartOpen(true)}
      />

      {/* Cart Slide-over Drawer */}
      <CartDrawer
        isOpen={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cart}
        resolvedImages={resolvedProductImages}
        shop={shop}
        userProfile={userProfile}
        language={language}
        onUpdateQty={handleUpdateCartQty}
        onRemoveItem={(pid, unitId) =>
          setCart((prev) =>
            prev.filter(
              (i) => getCartItemKey(i.product.id, i.selectedUnit) !== getCartItemKey(pid, unitId)
            )
          )
        }
        onClearCart={() => setCart([])}
        onRequireAuth={() => {
          setCartOpen(false);
          setAuthModalOpen(true);
        }}
        onOrderSuccess={() => {
          setCartOpen(false);
          setCustomerTab('orders');
        }}
      />

      {/* Auth & First-Time Customer Onboarding Modal */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        currentUser={currentUser}
        needsProfileCompletion={needsProfileCompletion}
        shopName={shop.shopName}
      />

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-20 lg:bottom-6 right-4 z-50 rounded-xl bg-stone-900 text-white px-4 py-2.5 text-xs font-medium shadow-lg">
          {toastMsg}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
