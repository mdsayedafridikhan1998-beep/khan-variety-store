import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bell,
  Boxes,
  Calculator,
  CheckCircle2,
  ClipboardList,
  EyeOff,
  FolderPlus,
  IndianRupee,
  MinusCircle,
  Package,
  PackagePlus,
  PackageX,
  Plus,
  PlusCircle,
  Receipt,
  Shield,
  ShoppingBag,
  Sparkles,
  Store,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import type {
  ActorAccessContext,
  AppNotification,
  Expense,
  InventoryTransaction,
  OfflineSale,
  Order,
  Product,
  UserProfile,
} from '../../types';
import { formatCurrency, formatDateTime, isSameDay, toDate, toISODateString } from '../../lib/format';
import { canAccessAdminTab, hasAnyPerm, hasPerm, type AdminSectionTab } from '../../lib/permissions';
import { seedStarterStoreData } from '../../lib/storeOperations';

export type AdminTab = AdminSectionTab;
export type ProductsQuickMode = 'active' | 'visibility' | 'out_of_stock' | 'remove' | 'categories' | 'add';
export type StockQuickMode = 'controls' | 'add' | 'reduce' | 'out';

interface AdminDashboardViewProps {
  products: Product[];
  customers: UserProfile[];
  orders: Order[];
  offlineSales: OfflineSale[];
  expenses: Expense[];
  transactions: InventoryTransaction[];
  notifications: AppNotification[];
  actorId: string;
  access: ActorAccessContext;
  onNavigate: (tab: AdminTab) => void;
  onQuickAddProduct: () => void;
  onQuickProductsMode: (mode: ProductsQuickMode) => void;
  onQuickStockMode: (mode: StockQuickMode) => void;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  products,
  customers,
  orders,
  offlineSales,
  expenses,
  transactions,
  notifications,
  actorId,
  access,
  onNavigate,
  onQuickAddProduct,
  onQuickProductsMode,
  onQuickStockMode,
}) => {
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);

  const canAddProduct = hasPerm(access, 'addProducts');
  const canSeeProducts = hasAnyPerm(access, ['viewProducts', 'addProducts', 'editProducts', 'deleteProducts', 'manageCategories']);
  const canSeeStock = hasAnyPerm(access, ['addStock', 'reduceStock', 'viewProducts', 'editProducts']);
  const canSeeOrders = hasAnyPerm(access, ['manageOrders', 'viewSalesReports', 'viewProfitReports']);
  const canSeeSales = hasAnyPerm(access, ['viewSalesReports', 'createOfflineSales', 'manageOrders', 'viewProfitReports']);
  const canSeeExpenses = hasAnyPerm(access, ['manageExpenses', 'viewProfitReports']);
  const canSeeProfit = hasPerm(access, 'viewProfitReports');
  const canSeeCustomers = hasPerm(access, 'manageCustomers');
  const canSeeNotifications = hasPerm(access, 'manageNotifications');

  const metrics = useMemo(() => {
    const now = new Date();
    const todayIso = toISODateString(now);

    const activeProducts = products.filter((p) => !p.isArchived);
    const lowStock = activeProducts.filter((p) => p.stock > 0 && p.stock <= p.lowStockThreshold);
    const outOfStock = activeProducts.filter((p) => p.stock <= 0);
    const currentStockValue = activeProducts.reduce((sum, p) => sum + p.stock * p.purchaseCost, 0);

    const pendingOrders = orders.filter((o) => o.status === 'Pending');
    const completedOrders = orders.filter((o) => o.status === 'Completed');
    const paidOnlineOrders = orders.filter((o) => o.status === 'Completed' && o.paymentStatus === 'Paid');

    const totalOnlineCash = paidOnlineOrders.reduce((sum, o) => sum + o.totalAmount, 0);
    const totalOfflineCash = offlineSales.reduce((sum, s) => sum + s.totalAmount, 0);

    const todaysPaidOnline = paidOnlineOrders.filter((o) =>
      isSameDay(toDate(o.paidAt || o.createdAt), now)
    );
    const todaysPosSales = offlineSales.filter((s) => isSameDay(toDate(s.createdAt), now));

    const todaysOnlineSales = todaysPaidOnline.reduce((sum, o) => sum + o.totalAmount, 0);
    const todaysOfflineSales = todaysPosSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const todaysSales = todaysOnlineSales + todaysOfflineSales;

    const activeExpenses = expenses.filter((e) => !e.isDeleted);
    const todaysExpenses = activeExpenses
      .filter((e) => e.expenseDate === todayIso)
      .reduce((sum, e) => sum + e.amount, 0);

    const onlineCogs = paidOnlineOrders.reduce(
      (sum, o) => sum + o.items.reduce((isum, i) => isum + (i.purchaseCost || 0) * i.quantity, 0),
      0
    );
    const offlineCogs = offlineSales.reduce(
      (sum, s) => sum + s.items.reduce((isum, i) => isum + (i.purchaseCost || 0) * i.quantity, 0),
      0
    );
    const nonPurchaseExpenses = activeExpenses
      .filter((e) => e.category !== 'Product Purchase')
      .reduce((sum, e) => sum + e.amount, 0);
    const estimatedProfit = totalOnlineCash + totalOfflineCash - (onlineCogs + offlineCogs) - nonPurchaseExpenses;

    return {
      totalProducts: activeProducts.length,
      totalCustomers: customers.filter((c) => c.role === 'customer').length,
      totalOrders: orders.length,
      pendingOrders: pendingOrders.length,
      completedOrders: completedOrders.length,
      totalCashCollected: totalOnlineCash + totalOfflineCash,
      currentStockValue,
      lowStockProducts: lowStock,
      outOfStockProducts: outOfStock,
      todaysOnlineSales,
      todaysOfflineSales,
      todaysSales,
      todaysExpenses,
      estimatedProfit,
    };
  }, [products, customers, orders, offlineSales, expenses]);

  const chartData = useMemo(() => {
    const days: Array<{ label: string; iso: string; online: number; offline: number; expense: number }> = [];
    const today = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const iso = toISODateString(d);
      const label = d.toLocaleDateString('en-IN', { weekday: 'short' });
      const online = orders
        .filter((o) => o.status === 'Completed' && o.paymentStatus === 'Paid' && isSameDay(toDate(o.paidAt || o.createdAt), d))
        .reduce((s, o) => s + o.totalAmount, 0);
      const offline = offlineSales
        .filter((s) => isSameDay(toDate(s.createdAt), d))
        .reduce((sum, s) => sum + s.totalAmount, 0);
      const expense = expenses
        .filter((e) => !e.isDeleted && e.expenseDate === iso)
        .reduce((sum, e) => sum + e.amount, 0);
      days.push({ label, iso, online, offline, expense });
    }
    const maxVal = Math.max(100, ...days.flatMap((d) => [d.online + d.offline, d.expense]));
    return { days, maxVal };
  }, [orders, offlineSales, expenses]);

  const handleSeed = async () => {
    setSeedError(null);
    setSeeding(true);
    try {
      await seedStarterStoreData(actorId);
    } catch (err: unknown) {
      setSeedError(err instanceof Error ? err.message : 'Failed to populate starter products.');
    } finally {
      setSeeding(false);
    }
  };

  const unreadNotifications = notifications.filter((n) => !n.isRead);

  const quickAccessItems = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      sublabel: string;
      icon: React.ComponentType<{ className?: string }>;
      tone: 'primary' | 'danger' | 'amber' | 'neutral';
      visible: boolean;
      onClick: () => void;
    }> = [
      {
        id: 'add-new-product',
        label: '+ ADD NEW PRODUCT',
        sublabel: 'Create item with photo',
        icon: PackagePlus,
        tone: 'primary',
        visible: canAddProduct,
        onClick: onQuickAddProduct,
      },
      {
        id: 'manage-products',
        label: 'MANAGE PRODUCTS',
        sublabel: `${metrics.totalProducts} active items`,
        icon: Package,
        tone: 'neutral',
        visible: canAccessAdminTab(access, 'products'),
        onClick: () => onQuickProductsMode('active'),
      },
      {
        id: 'add-stock',
        label: 'ADD STOCK',
        sublabel: 'Increase stock qty',
        icon: PlusCircle,
        tone: 'neutral',
        visible: hasPerm(access, 'addStock'),
        onClick: () => onQuickStockMode('add'),
      },
      {
        id: 'reduce-stock',
        label: 'REDUCE STOCK',
        sublabel: 'Deduct / damage stock',
        icon: MinusCircle,
        tone: 'amber',
        visible: hasPerm(access, 'reduceStock'),
        onClick: () => onQuickStockMode('reduce'),
      },
      {
        id: 'hide-show-products',
        label: 'HIDE / SHOW PRODUCTS',
        sublabel: `${products.filter((p) => !p.isArchived && !p.isPublished).length} hidden`,
        icon: EyeOff,
        tone: 'neutral',
        visible: canAccessAdminTab(access, 'products') && hasAnyPerm(access, ['editProducts', 'viewProducts']),
        onClick: () => onQuickProductsMode('visibility'),
      },
      {
        id: 'out-of-stock-items',
        label: 'OUT OF STOCK ITEMS',
        sublabel: `${metrics.outOfStockProducts.length} at 0 stock`,
        icon: PackageX,
        tone: metrics.outOfStockProducts.length > 0 ? 'danger' : 'neutral',
        visible: canSeeProducts || canSeeStock,
        onClick: () => {
          if (canAccessAdminTab(access, 'products')) {
            onQuickProductsMode('out_of_stock');
          } else {
            onQuickStockMode('out');
          }
        },
      },
      {
        id: 'remove-item',
        label: 'REMOVE ITEM',
        sublabel: 'Archive or delete',
        icon: Trash2,
        tone: 'danger',
        visible: canAccessAdminTab(access, 'products') && hasAnyPerm(access, ['deleteProducts', 'editProducts']),
        onClick: () => onQuickProductsMode('remove'),
      },
      {
        id: 'manage-categories',
        label: 'MANAGE CATEGORIES',
        sublabel: 'Add, rename, delete',
        icon: FolderPlus,
        tone: 'neutral',
        visible: hasPerm(access, 'manageCategories'),
        onClick: () => {
          if (canAccessAdminTab(access, 'products')) {
            onQuickProductsMode('categories');
          } else {
            onNavigate('settings');
          }
        },
      },
      {
        id: 'manage-orders',
        label: 'MANAGE ORDERS',
        sublabel: `${metrics.pendingOrders} pending`,
        icon: ClipboardList,
        tone: metrics.pendingOrders > 0 ? 'amber' : 'neutral',
        visible: canAccessAdminTab(access, 'orders'),
        onClick: () => onNavigate('orders'),
      },
      {
        id: 'offline-sale',
        label: 'OFFLINE SALE',
        sublabel: 'POS cash counter',
        icon: Calculator,
        tone: 'neutral',
        visible: canAccessAdminTab(access, 'pos'),
        onClick: () => onNavigate('pos'),
      },
      {
        id: 'expenses',
        label: 'EXPENSES',
        sublabel: 'Track store bills',
        icon: Receipt,
        tone: 'neutral',
        visible: canAccessAdminTab(access, 'expenses'),
        onClick: () => onNavigate('expenses'),
      },
      {
        id: 'sales-report',
        label: 'SALES REPORT',
        sublabel: 'Daily & profit PDF',
        icon: BarChart3,
        tone: 'neutral',
        visible: canAccessAdminTab(access, 'reports'),
        onClick: () => onNavigate('reports'),
      },
    ];
    return items.filter((item) => item.visible);
  }, [
    access,
    canAddProduct,
    canSeeProducts,
    canSeeStock,
    metrics.outOfStockProducts.length,
    metrics.pendingOrders,
    metrics.totalProducts,
    onNavigate,
    onQuickAddProduct,
    onQuickProductsMode,
    onQuickStockMode,
    products,
  ]);

  return (
    <div className="space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            {access.isSuperAdmin ? 'Owner Dashboard' : `${access.roleLabel} Dashboard`}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Signed in as <strong>{access.name}</strong> ({access.roleLabel})
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {access.isSuperAdmin && products.length === 0 && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeed}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-700/30 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 min-h-[40px]"
            >
              <Sparkles className="w-4 h-4" />
              {seeding ? 'Populating Catalog...' : 'Seed Starter Catalog (10 Items)'}
            </button>
          )}
          {canAccessAdminTab(access, 'settings') && (
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[42px]"
            >
              <Store className="w-4 h-4 text-[#0F5132]" />
              Customize Shop
            </button>
          )}
          {access.isSuperAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('team')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[42px]"
            >
              <Shield className="w-4 h-4 text-[#0F5132]" />
              Team Access
            </button>
          )}
          {canAddProduct && (
            <button
              type="button"
              onClick={onQuickAddProduct}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-bold text-white hover:bg-[#0c4228] min-h-[42px] whitespace-nowrap shadow-xs"
            >
              <Plus className="w-4 h-4" />
              Add Product
            </button>
          )}
        </div>
      </div>

      {seedError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">{seedError}</div>
      )}

      {/* QUICK ACCESS Section */}
      {quickAccessItems.length > 0 && (
        <section
          aria-label="Quick Access"
          className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-4">
            <div>
              <h2 className="text-sm font-bold tracking-wide text-slate-900">QUICK ACCESS</h2>
              <p className="text-xs text-slate-500">
                One-tap shortcuts for products, stock, orders, POS, expenses, and reports
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            {quickAccessItems.map((item) => {
              const Icon = item.icon;
              const styleClass =
                item.tone === 'primary'
                  ? 'border-[#0F5132] bg-[#0F5132] text-white hover:bg-[#0c4228]'
                  : item.tone === 'danger'
                    ? 'border-red-200 bg-red-50/70 text-red-950 hover:bg-red-100/70'
                    : item.tone === 'amber'
                      ? 'border-amber-200 bg-amber-50/70 text-amber-950 hover:bg-amber-100/70'
                      : 'border-slate-200 bg-slate-50/70 text-slate-900 hover:bg-slate-100/80';

              const iconToneClass =
                item.tone === 'primary'
                  ? 'bg-white/15 text-white'
                  : item.tone === 'danger'
                    ? 'bg-red-100 text-red-700'
                    : item.tone === 'amber'
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-white border border-slate-200 text-[#0F5132]';

              const subToneClass =
                item.tone === 'primary' ? 'text-emerald-100' : 'text-slate-500';

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={`group rounded-xl border p-3.5 text-left flex flex-col justify-between gap-2.5 min-h-[92px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F5132] ${styleClass}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${iconToneClass}`}>
                      <Icon className="w-4 h-4" />
                    </span>
                    <ArrowRight
                      className={`w-3.5 h-3.5 opacity-60 group-hover:translate-x-0.5 transition-transform ${
                        item.tone === 'primary' ? 'text-white' : 'text-slate-400'
                      }`}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold leading-snug tracking-tight">{item.label}</p>
                    <p className={`text-[11px] mt-0.5 truncate ${subToneClass}`}>{item.sublabel}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {canSeeSales && (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Today&apos;s Sales</span>
                <ShoppingBag className="w-4 h-4 text-[#0F5132]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrency(metrics.todaysSales)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Online {formatCurrency(metrics.todaysOnlineSales)} · POS {formatCurrency(metrics.todaysOfflineSales)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Total Cash Collected</span>
                <IndianRupee className="w-4 h-4 text-[#0F5132]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrency(metrics.totalCashCollected)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Paid online + offline POS</p>
            </div>
          </>
        )}

        {canSeeExpenses && (
          <button
            type="button"
            onClick={() => onNavigate('expenses')}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-slate-300 transition-colors"
          >
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Today&apos;s Expenses</span>
              <Receipt className="w-4 h-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {formatCurrency(metrics.todaysExpenses)}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Recorded today</p>
          </button>
        )}

        {canSeeProfit && (
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-emerald-300 transition-colors"
          >
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Estimated Profit</span>
              <TrendingUp className="w-4 h-4 text-[#0F5132]" />
            </div>
            <p
              className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                metrics.estimatedProfit >= 0 ? 'text-[#0F5132]' : 'text-red-700'
              }`}
            >
              {formatCurrency(metrics.estimatedProfit)}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Revenue minus COGS &amp; expenses</p>
          </button>
        )}

        {canSeeOrders && (
          <button
            type="button"
            onClick={() => onNavigate(canAccessAdminTab(access, 'orders') ? 'orders' : 'reports')}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-amber-300 transition-colors"
          >
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Pending Orders</span>
              <ClipboardList className="w-4 h-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-amber-700 font-mono tabular-nums">
              {metrics.pendingOrders}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Total Orders: {metrics.totalOrders} · Completed: {metrics.completedOrders}
            </p>
          </button>
        )}

        {canSeeProducts && (
          <>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-slate-300 transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Total Products</span>
                <Boxes className="w-4 h-4 text-slate-500" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {metrics.totalProducts}
              </p>
              {canSeeProfit && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Stock value: {formatCurrency(metrics.currentStockValue)}
                </p>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigate(canAccessAdminTab(access, 'stock') ? 'stock' : 'products')}
              className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-amber-300 transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Low Stock Products</span>
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-amber-700 font-mono tabular-nums">
                {metrics.lowStockProducts.length}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Needs restocking soon</p>
            </button>

            <button
              type="button"
              onClick={() => onNavigate(canAccessAdminTab(access, 'stock') ? 'stock' : 'products')}
              className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-red-300 transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Out of Stock</span>
                <PackageX className="w-4 h-4 text-red-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-red-700 font-mono tabular-nums">
                {metrics.outOfStockProducts.length}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">Currently 0 stock</p>
            </button>
          </>
        )}
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs">
        {canSeeCustomers && (
          <div className="flex items-center gap-2.5">
            <Users className="w-4 h-4 text-slate-500 shrink-0" />
            <div>
              <span className="text-slate-500">Registered Customers</span>
              <p className="font-mono font-bold text-slate-900 tabular-nums">{metrics.totalCustomers}</p>
            </div>
          </div>
        )}
        {canSeeOrders && (
          <>
            <div className="flex items-center gap-2.5">
              <ClipboardList className="w-4 h-4 text-slate-500 shrink-0" />
              <div>
                <span className="text-slate-500">Total Online Orders</span>
                <p className="font-mono font-bold text-slate-900 tabular-nums">{metrics.totalOrders}</p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#0F5132] shrink-0" />
              <div>
                <span className="text-slate-500">Completed Orders</span>
                <p className="font-mono font-bold text-slate-900 tabular-nums">{metrics.completedOrders}</p>
              </div>
            </div>
          </>
        )}
        {canSeeNotifications && (
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-amber-600 shrink-0" />
            <div>
              <span className="text-slate-500">Unread Alerts</span>
              <p className="font-mono font-bold text-slate-900 tabular-nums">{unreadNotifications.length}</p>
            </div>
          </div>
        )}
      </div>

      {/* Recent Orders & Recent Stock Activities */}
      {(canSeeOrders || canSeeStock) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {canSeeOrders && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-slate-900">Recent Orders</h2>
                {canAccessAdminTab(access, 'orders') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('orders')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F5132] hover:underline"
                  >
                    View Orders
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {orders.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No online pickup orders placed yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {orders.slice(0, 5).map((o) => (
                    <div key={o.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-mono font-bold text-[#0F5132]">{o.orderNumber}</p>
                        <p className="text-xs text-slate-700 truncate">
                          {o.customerName} · {o.items.length} item(s)
                        </p>
                        <p className="text-[11px] text-slate-400">{formatDateTime(o.createdAt)}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-mono font-bold text-slate-900 tabular-nums">
                          {formatCurrency(o.totalAmount)}
                        </p>
                        <p className="text-[11px] font-medium text-slate-600">{o.status}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {canSeeStock && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-slate-900">Recent Stock Activities</h2>
                {canAccessAdminTab(access, 'stock') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('stock')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F5132] hover:underline"
                  >
                    Stock History
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {transactions.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No stock changes recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {transactions.slice(0, 5).map((tx) => (
                    <div key={tx.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {tx.productName} <span className="font-normal text-slate-500">({tx.reason})</span>
                        </p>
                        <p className="text-[11px] text-slate-400">{formatDateTime(tx.createdAt)}</p>
                      </div>
                      <div className="text-right shrink-0 font-mono text-xs tabular-nums">
                        {tx.addedQuantity > 0 ? (
                          <span className="text-emerald-700 font-bold">+{tx.addedQuantity} {tx.unit}</span>
                        ) : (
                          <span className="text-red-700 font-bold">-{tx.reducedQuantity} {tx.unit}</span>
                        )}
                        <p className="text-[11px] text-slate-500">Bal: {tx.newStock}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 7-Day Sales & Expense Chart + Live Notifications */}
      {(canSeeSales || canSeeNotifications) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canSeeSales && (
            <div className={`${canSeeNotifications ? 'lg:col-span-7' : 'lg:col-span-12'} rounded-xl border border-slate-200 bg-white p-5`}>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">7-Day Sales &amp; Expenses</h2>
                  <p className="text-xs text-slate-500">Online pickup cash vs Offline POS vs Expenses</p>
                </div>
                <div className="flex items-center gap-4 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#0F5132]" /> Online
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400" /> Offline POS
                  </span>
                  {canSeeExpenses && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" /> Expenses
                    </span>
                  )}
                </div>
              </div>

              <div className="h-56 flex items-end gap-3 pt-4 border-b border-slate-100 pb-2">
                {chartData.days.map((d) => {
                  const onlineH = Math.round((d.online / chartData.maxVal) * 165);
                  const offlineH = Math.round((d.offline / chartData.maxVal) * 165);
                  const expH = Math.round((d.expense / chartData.maxVal) * 165);
                  return (
                    <div key={d.iso} className="flex-1 flex flex-col items-center gap-2 min-w-0">
                      <div className="w-full flex items-end justify-center gap-1 h-44">
                        <div className="w-3.5 sm:w-5 flex flex-col justify-end rounded-t-sm overflow-hidden bg-slate-100 h-full">
                          <div
                            style={{ height: `${onlineH}px` }}
                            className="bg-[#0F5132] w-full transition-all"
                            title={`Online: ${formatCurrency(d.online)}`}
                          />
                          <div
                            style={{ height: `${offlineH}px` }}
                            className="bg-emerald-400 w-full transition-all"
                            title={`Offline POS: ${formatCurrency(d.offline)}`}
                          />
                        </div>
                        {canSeeExpenses && (
                          <div className="w-2.5 sm:w-3.5 flex flex-col justify-end rounded-t-sm overflow-hidden bg-slate-100 h-full">
                            <div
                              style={{ height: `${expH}px` }}
                              className="bg-amber-500 w-full transition-all"
                              title={`Expenses: ${formatCurrency(d.expense)}`}
                            />
                          </div>
                        )}
                      </div>
                      <span className="text-[11px] font-medium text-slate-600">{d.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {canSeeNotifications && (
            <div className={`${canSeeSales ? 'lg:col-span-5' : 'lg:col-span-12'} rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between`}>
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900">Live Store Alerts</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('notifications')}
                    className="text-xs font-medium text-[#0F5132] hover:underline"
                  >
                    View All
                  </button>
                </div>

                {notifications.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    No notifications yet. New orders and stock alerts appear here in real time.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {notifications.slice(0, 5).map((n) => (
                      <div key={n.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className={`text-xs font-semibold ${n.isRead ? 'text-slate-700' : 'text-slate-900'}`}>
                            {n.title}
                          </p>
                          <span className="text-[10px] text-slate-400 whitespace-nowrap">
                            {formatDateTime(n.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{n.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
