import React, { useEffect, useState } from 'react';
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
import { ClipboardList, ShoppingBag, Store, User as UserIcon } from 'lucide-react';
import { auth, db, getFirebaseMessaging, PRIMARY_ADMIN_EMAIL } from './firebase';
import type {
  AppNotification,
  CartItem,
  Category,
  Expense,
  InventoryTransaction,
  OfflineSale,
  Order,
  Product,
  ShopSettings,
  UserProfile,
} from './types';
import { OperationType, handleFirestoreError } from './lib/firestoreError';
import { DEFAULT_SHOP_SETTINGS, setActiveCurrencyCode } from './lib/format';
import { AuthModal } from './components/AuthModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StoreImage } from './components/StoreImage';
import { StorefrontView } from './components/customer/StorefrontView';
import { CartDrawer } from './components/customer/CartDrawer';
import { CustomerOrdersView } from './components/customer/CustomerOrdersView';
import { CustomerAccountView } from './components/customer/CustomerAccountView';
import { AdminLayout } from './components/admin/AdminLayout';
import { AdminDashboardView, type AdminTab } from './components/admin/AdminDashboardView';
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

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);

  // Live Firestore state
  const [shop, setShop] = useState<ShopSettings>(DEFAULT_SHOP_SETTINGS);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [offlineSales, setOfflineSales] = useState<OfflineSale[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const isAdmin = Boolean(
    currentUser &&
      currentUser.emailVerified &&
      currentUser.email === PRIMARY_ADMIN_EMAIL
  );

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthReady(true);
      if (!user) {
        setUserProfile(null);
        setNeedsProfileCompletion(false);
        setPanelMode('customer');
      }
    });
    return () => unsub();
  }, []);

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
          if (authModalOpen && !isAdmin) {
            setAuthModalOpen(false);
          }
        } else {
          // Primary owner gets auto-provisioned profile; customers get onboarding modal
          if (currentUser.emailVerified && currentUser.email === PRIMARY_ADMIN_EMAIL) {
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
          } else {
            setUserProfile(null);
            setNeedsProfileCompletion(true);
            setAuthModalOpen(true);
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${currentUser.uid}`)
    );

    return () => unsub();
  }, [authReady, currentUser, isAdmin]);

  // Public Shop Settings listener
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'shopSettings', 'store'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as ShopSettings;
          setShop({
            ...DEFAULT_SHOP_SETTINGS,
            ...data,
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

  // Keep global currency formatting synchronized with live shop settings
  useEffect(() => {
    setActiveCurrencyCode(shop.currencyCode);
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

  // Products listener (admin sees all; public/customer sees published & non-archived)
  useEffect(() => {
    setCatalogLoading(true);
    const q = isAdmin
      ? query(collection(db, 'products'), orderBy('name', 'asc'))
      : query(
          collection(db, 'products'),
          where('isPublished', '==', true),
          where('isArchived', '==', false)
        );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Product);
        list.sort((a, b) => {
          const orderDiff = (a.displayOrder ?? 9999) - (b.displayOrder ?? 9999);
          if (orderDiff !== 0) return orderDiff;
          return a.name.localeCompare(b.name);
        });
        setProducts(list);
        setCatalogLoading(false);
      },
      (err) => {
        setCatalogLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'products');
      }
    );
    return () => unsub();
  }, [isAdmin]);

  // Sync live product stock/price changes into active cart
  useEffect(() => {
    setCart((prev) =>
      prev
        .map((item) => {
          const fresh = products.find((p) => p.id === item.product.id);
          if (!fresh || !fresh.isPublished || fresh.isArchived || fresh.stock <= 0) return null;
          return {
            product: fresh,
            quantity: Math.min(item.quantity, fresh.stock),
          };
        })
        .filter((x): x is CartItem => x !== null)
    );
  }, [products]);

  // Orders listener (auth-gated)
  useEffect(() => {
    if (!authReady || !currentUser) {
      setOrders([]);
      return;
    }
    const q = isAdmin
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
  }, [authReady, currentUser, isAdmin]);

  // Admin-only collections listeners
  useEffect(() => {
    if (!authReady || !isAdmin) {
      setCustomers([]);
      setTransactions([]);
      setOfflineSales([]);
      setExpenses([]);
      setNotifications([]);
      return;
    }

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => setCustomers(snap.docs.map((d) => d.data() as UserProfile)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'users')
    );

    const unsubInv = onSnapshot(
      query(collection(db, 'inventoryTransactions'), orderBy('createdAt', 'desc')),
      (snap) => setTransactions(snap.docs.map((d) => d.data() as InventoryTransaction)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'inventoryTransactions')
    );

    const unsubPos = onSnapshot(
      query(collection(db, 'offlineSales'), orderBy('createdAt', 'desc')),
      (snap) => setOfflineSales(snap.docs.map((d) => d.data() as OfflineSale)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'offlineSales')
    );

    const unsubExp = onSnapshot(
      query(collection(db, 'expenses'), orderBy('createdAt', 'desc')),
      (snap) => setExpenses(snap.docs.map((d) => d.data() as Expense)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'expenses')
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), orderBy('createdAt', 'desc')),
      (snap) => setNotifications(snap.docs.map((d) => d.data() as AppNotification)),
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    return () => {
      unsubUsers();
      unsubInv();
      unsubPos();
      unsubExp();
      unsubNotifs();
    };
  }, [authReady, isAdmin]);

  // Foreground FCM push listener
  useEffect(() => {
    let active = true;
    void getFirebaseMessaging().then((messaging) => {
      if (!messaging || !active) return;
      onMessage(messaging, (payload) => {
        const title = payload.notification?.title || 'KHAN VARIETY STORE';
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

  const handleAddToCart = (product: Product, qty = 1) => {
    if (product.stock <= 0) return;
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        const nextQty = Math.min(existing.quantity + qty, product.stock);
        return prev.map((i) => (i.product.id === product.id ? { ...i, quantity: nextQty } : i));
      }
      return [...prev, { product, quantity: Math.min(qty, product.stock) }];
    });
    showToast(`Added ${product.name} to cart`);
  };

  const handleUpdateCartQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) =>
        i.product.id === productId ? { ...i, quantity: Math.min(qty, i.product.stock) } : i
      )
    );
  };

  const totalCartItems = cart.reduce((sum, i) => sum + i.quantity, 0);
  const adminPendingCount = orders.filter((o) => o.status === 'Pending').length;
  const adminUnreadNotifs = notifications.filter((n) => n.recipientRole === 'admin' && !n.isRead).length;

  // Render Super Admin / Shop Owner Panel
  if (panelMode === 'admin' && isAdmin && currentUser) {
    return (
      <>
        <AdminLayout
          activeTab={adminTab}
          onSelectTab={(tab) => {
            setQuickAddProductNonce(0);
            setAdminTab(tab);
          }}
          onExitAdmin={() => setPanelMode('customer')}
          shop={shop}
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
              onNavigate={(tab) => {
                setQuickAddProductNonce(0);
                setAdminTab(tab);
              }}
              onQuickAddProduct={() => {
                setAdminTab('products');
                setQuickAddProductNonce((n) => n + 1);
              }}
            />
          )}
          {adminTab === 'pos' && (
            <AdminPOSView
              products={products}
              offlineSales={offlineSales}
              shop={shop}
              actorId={currentUser.uid}
            />
          )}
          {adminTab === 'orders' && (
            <AdminOrdersView orders={orders} shop={shop} actorId={currentUser.uid} />
          )}
          {adminTab === 'products' && (
            <AdminProductsView
              products={products}
              categories={categories}
              orders={orders}
              offlineSales={offlineSales}
              actorId={currentUser.uid}
              defaultLowStockThreshold={shop.defaultLowStockThreshold}
              quickAddNonce={quickAddProductNonce}
            />
          )}
          {adminTab === 'stock' && (
            <AdminStockView
              products={products}
              transactions={transactions}
              actorId={currentUser.uid}
              onAddProduct={() => {
                setAdminTab('products');
                setQuickAddProductNonce((n) => n + 1);
              }}
            />
          )}
          {adminTab === 'cash' && (
            <AdminCashView orders={orders} offlineSales={offlineSales} actorId={currentUser.uid} />
          )}
          {adminTab === 'expenses' && (
            <AdminExpensesView
              expenses={expenses}
              orders={orders}
              offlineSales={offlineSales}
              actorId={currentUser.uid}
            />
          )}
          {adminTab === 'customers' && (
            <AdminCustomersView customers={customers} orders={orders} />
          )}
          {adminTab === 'notifications' && (
            <AdminNotificationsView
              notifications={notifications.filter((n) => n.recipientRole === 'admin')}
              ownerUid={currentUser.uid}
            />
          )}
          {adminTab === 'reports' && (
            <AdminReportsView
              orders={orders}
              offlineSales={offlineSales}
              expenses={expenses}
              products={products}
              shop={shop}
            />
          )}
          {adminTab === 'settings' && (
            <AdminSettingsView shop={shop} categories={categories} products={products} />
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
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark + Optional Logo */}
          <button
            type="button"
            onClick={() => setCustomerTab('shop')}
            className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0 font-display min-w-0"
          >
            {shop.logoUrl && (
              <span className="w-8 h-8 rounded-lg overflow-hidden border border-stone-200 bg-stone-100 shrink-0">
                <StoreImage
                  src={shop.logoUrl}
                  alt={shop.shopName}
                  fallbackLabel={shop.shopName}
                  className="w-full h-full object-cover"
                />
              </span>
            )}
            <span className="truncate">{shop.shopName}</span>
          </button>

          {/* Zone 2: Clean Text Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-stone-600">
            <button
              type="button"
              onClick={() => setCustomerTab('shop')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-stone-900 ${
                customerTab === 'shop' ? 'text-[#0F5132] font-semibold' : ''
              }`}
            >
              Shop
            </button>
            <button
              type="button"
              onClick={() => setCustomerTab('orders')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-stone-900 ${
                customerTab === 'orders' ? 'text-[#0F5132] font-semibold' : ''
              }`}
            >
              My Orders
            </button>
            <button
              type="button"
              onClick={() => setCustomerTab('account')}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-stone-900 ${
                customerTab === 'account' ? 'text-[#0F5132] font-semibold' : ''
              }`}
            >
              {userProfile ? 'Account' : 'Sign In'}
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setPanelMode('admin')}
                className="whitespace-nowrap shrink-0 text-[#0F5132] font-semibold hover:underline"
              >
                Owner Panel
              </button>
            )}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F5132] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#0c4228] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="font-mono tabular-nums">Cart ({totalCartItems})</span>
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
            loading={catalogLoading}
            cart={cart}
            onAddToCart={handleAddToCart}
            onUpdateCartQty={handleUpdateCartQty}
            onOpenCart={() => setCartOpen(true)}
          />
        )}

        {customerTab === 'orders' && (
          <CustomerOrdersView
            orders={orders}
            shop={shop}
            isSignedIn={Boolean(currentUser)}
            onRequireAuth={() => setAuthModalOpen(true)}
          />
        )}

        {customerTab === 'account' && (
          <CustomerAccountView
            userProfile={userProfile}
            isAdmin={isAdmin}
            onRequireAuth={() => setAuthModalOpen(true)}
            onEnterAdminPanel={() => setPanelMode('admin')}
          />
        )}
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-stone-200 bg-white py-8 px-4 sm:px-6 lg:px-8 mt-auto mb-16 lg:mb-0">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-stone-500">
          <div>
            <p className="font-semibold text-stone-900">{shop.shopName}</p>
            <p className="mt-0.5">
              {shop.address} · Contact: {shop.contact} · Shop Pickup Only (Cash on Pickup)
            </p>
          </div>
          <div className="flex items-center gap-3">
            <PWAInstallButton variant="compact" />
            {!currentUser && (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="text-stone-700 font-medium hover:underline"
              >
                Customer / Owner Login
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
          <span>Shop</span>
        </button>
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-stone-600 relative"
        >
          <ShoppingBag className="w-5 h-5" />
          <span>Cart ({totalCartItems})</span>
        </button>
        <button
          type="button"
          onClick={() => setCustomerTab('orders')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            customerTab === 'orders' ? 'text-[#0F5132]' : 'text-stone-500'
          }`}
        >
          <ClipboardList className="w-5 h-5" />
          <span>Orders</span>
        </button>
        <button
          type="button"
          onClick={() => setCustomerTab('account')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
            customerTab === 'account' ? 'text-[#0F5132]' : 'text-stone-500'
          }`}
        >
          <UserIcon className="w-5 h-5" />
          <span>{userProfile ? 'Account' : 'Sign In'}</span>
        </button>
      </nav>

      {/* Cart Slide-over Drawer */}
      <CartDrawer
        isOpen={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cart}
        shop={shop}
        userProfile={userProfile}
        onUpdateQty={handleUpdateCartQty}
        onRemoveItem={(pid) => setCart((prev) => prev.filter((i) => i.product.id !== pid))}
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
