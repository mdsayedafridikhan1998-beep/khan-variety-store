import React, { useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  BarChart3,
  Bell,
  Boxes,
  Calculator,
  ClipboardList,
  LayoutDashboard,
  Menu,
  Package,
  Receipt,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import type { ActorAccessContext, ShopSettings } from '../../types';
import { APP_NAME } from '../../lib/format';
import { canAccessAdminTab, hasPerm } from '../../lib/permissions';
import { AppLogo } from '../AppLogo';
import { PWAInstallButton } from '../PWAInstallButton';
import type { AdminTab } from './AdminDashboardView';

interface AdminLayoutProps {
  activeTab: AdminTab;
  onSelectTab: (tab: AdminTab) => void;
  onExitAdmin: () => void;
  shop: ShopSettings;
  access: ActorAccessContext;
  pendingOrdersCount: number;
  unreadNotificationsCount: number;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'products', label: 'Products', icon: Package },
  { id: 'pos', label: 'Offline POS', icon: Calculator },
  { id: 'orders', label: 'Online Orders', icon: ClipboardList },
  { id: 'stock', label: 'Stock Control', icon: Boxes },
  { id: 'settings', label: 'Shop Customization', icon: Settings },
  { id: 'cash', label: 'Cash Collection', icon: Banknote },
  { id: 'expenses', label: 'Expenses & Profit', icon: Receipt },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'team', label: 'Team Access', icon: Shield },
];

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  activeTab,
  onSelectTab,
  onExitAdmin,
  shop,
  access,
  pendingOrdersCount,
  unreadNotificationsCount,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNavItems = NAV_ITEMS.filter((item) => canAccessAdminTab(access, item.id));
  const currentLabel = visibleNavItems.find((i) => i.id === activeTab)?.label || 'Dashboard';

  const mobileBottomCandidates: Array<{
    id: AdminTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'products', label: 'Products', icon: Package },
    { id: 'pos', label: 'POS', icon: Calculator },
    { id: 'orders', label: 'Orders', icon: ClipboardList },
  ];
  const visibleMobileBottom = mobileBottomCandidates.filter((item) =>
    canAccessAdminTab(access, item.id)
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-3">
          <AppLogo size="sm" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">{APP_NAME}</p>
            <p className="text-[11px] text-slate-500 truncate">{shop.shopName}</p>
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70">
          <p className="text-xs font-semibold text-slate-900 truncate">{access.name}</p>
          <p className="text-[11px] font-medium text-[#0F5132] truncate">{access.roleLabel}</p>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const badge =
              item.id === 'orders'
                ? pendingOrdersCount
                : item.id === 'notifications'
                  ? unreadNotificationsCount
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#0F5132] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {badge > 0 && (
                  <span
                    className={`font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <PWAInstallButton variant="full" />
          <button
            type="button"
            onClick={onExitAdmin}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white py-2 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Customer Storefront
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 h-14 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-700 hover:bg-slate-100 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Open admin menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold text-slate-900 truncate">
              {APP_NAME} · {currentLabel}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline-block text-[11px] font-semibold text-[#0F5132] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
              {access.roleLabel}
            </span>
            {hasPerm(access, 'manageNotifications') && (
              <button
                type="button"
                onClick={() => onSelectTab('notifications')}
                className="relative p-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadNotificationsCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 text-[10px] font-mono font-bold text-amber-700">
                    {unreadNotificationsCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onExitAdmin}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              View Storefront
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 grid h-16 pb-safe no-print"
        style={{ gridTemplateColumns: `repeat(${visibleMobileBottom.length + 1}, minmax(0, 1fr))` }}
      >
        {visibleMobileBottom.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active ? 'text-[#0F5132]' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-500"
        >
          <Menu className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile Full Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex bg-black/50 backdrop-blur-xs">
          <div className="w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <AppLogo size="xs" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{APP_NAME}</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {access.name} · {access.roleLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium ${
                      active ? 'bg-[#0F5132] text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="p-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onExitAdmin();
                }}
                className="w-full rounded-lg border border-slate-300 py-2.5 text-xs font-semibold text-slate-800"
              >
                Back to Customer Storefront
              </button>
            </div>
          </div>
          <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}
    </div>
  );
};
