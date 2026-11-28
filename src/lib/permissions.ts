import type {
  ActorAccessContext,
  TeamPermissionKey,
  TeamPermissions,
  TeamRoleType,
} from '../types';

export interface PermissionDefinition {
  key: TeamPermissionKey;
  label: string;
  description: string;
  group: 'Catalog & Media' | 'Inventory' | 'Sales & Customers' | 'Finance & Reports' | 'Store & Alerts';
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  {
    key: 'viewProducts',
    label: 'View Products',
    description: 'View full product catalog including hidden & archived items',
    group: 'Catalog & Media',
  },
  {
    key: 'addProducts',
    label: 'Add Products',
    description: 'Create new products in the store catalog',
    group: 'Catalog & Media',
  },
  {
    key: 'editProducts',
    label: 'Edit Products',
    description: 'Edit prices, details, publish/hide, archive/restore & display order',
    group: 'Catalog & Media',
  },
  {
    key: 'deleteProducts',
    label: 'Delete Products',
    description: 'Permanently delete unused products',
    group: 'Catalog & Media',
  },
  {
    key: 'uploadPhotos',
    label: 'Upload Photos',
    description: 'Upload product and store photos from camera or gallery',
    group: 'Catalog & Media',
  },
  {
    key: 'manageCategories',
    label: 'Manage Categories',
    description: 'Create, rename, reorder, and delete product categories',
    group: 'Catalog & Media',
  },
  {
    key: 'addStock',
    label: 'Add Stock',
    description: 'Record new purchases and increase stock quantities',
    group: 'Inventory',
  },
  {
    key: 'reduceStock',
    label: 'Reduce Stock',
    description: 'Deduct damaged items or make downward stock corrections',
    group: 'Inventory',
  },
  {
    key: 'manageOrders',
    label: 'Manage Orders',
    description: 'Accept, prepare, complete, cancel/reject, and confirm pickup cash',
    group: 'Sales & Customers',
  },
  {
    key: 'manageCustomers',
    label: 'Manage Customers',
    description: 'View customer directory, order history, and block/unblock access',
    group: 'Sales & Customers',
  },
  {
    key: 'createOfflineSales',
    label: 'Create Offline Sales',
    description: 'Use the in-shop POS counter to complete cash sales',
    group: 'Sales & Customers',
  },
  {
    key: 'manageExpenses',
    label: 'Manage Expenses',
    description: 'Add, edit, and delete store operating expenses',
    group: 'Finance & Reports',
  },
  {
    key: 'viewSalesReports',
    label: 'View Sales Reports',
    description: 'View sales totals, cash collection logs, and export sales reports',
    group: 'Finance & Reports',
  },
  {
    key: 'viewProfitReports',
    label: 'View Profit Reports',
    description: 'View estimated profit, margins, and cost breakdowns',
    group: 'Finance & Reports',
  },
  {
    key: 'manageShopSettings',
    label: 'Manage Shop Settings',
    description: 'Customize store name, hours, banners, currency, and alert rules',
    group: 'Store & Alerts',
  },
  {
    key: 'manageNotifications',
    label: 'Manage Notifications',
    description: 'View and mark store order and low-stock notifications as read',
    group: 'Store & Alerts',
  },
];

export const ALL_PERMISSION_KEYS: TeamPermissionKey[] = PERMISSION_DEFINITIONS.map((p) => p.key);

export const ALL_PERMISSIONS_TRUE: TeamPermissions = {
  viewProducts: true,
  addProducts: true,
  editProducts: true,
  deleteProducts: true,
  uploadPhotos: true,
  manageCategories: true,
  addStock: true,
  reduceStock: true,
  manageOrders: true,
  manageCustomers: true,
  createOfflineSales: true,
  manageExpenses: true,
  viewSalesReports: true,
  viewProfitReports: true,
  manageShopSettings: true,
  manageNotifications: true,
};

export const ALL_PERMISSIONS_FALSE: TeamPermissions = {
  viewProducts: false,
  addProducts: false,
  editProducts: false,
  deleteProducts: false,
  uploadPhotos: false,
  manageCategories: false,
  addStock: false,
  reduceStock: false,
  manageOrders: false,
  manageCustomers: false,
  createOfflineSales: false,
  manageExpenses: false,
  viewSalesReports: false,
  viewProfitReports: false,
  manageShopSettings: false,
  manageNotifications: false,
};

export const MANAGER_DEFAULT_PERMISSIONS: TeamPermissions = {
  viewProducts: true,
  addProducts: true,
  editProducts: true,
  deleteProducts: false,
  uploadPhotos: true,
  manageCategories: true,
  addStock: true,
  reduceStock: true,
  manageOrders: true,
  manageCustomers: true,
  createOfflineSales: true,
  manageExpenses: true,
  viewSalesReports: true,
  viewProfitReports: false,
  manageShopSettings: false,
  manageNotifications: true,
};

export const STAFF_DEFAULT_PERMISSIONS: TeamPermissions = {
  viewProducts: true,
  addProducts: false,
  editProducts: false,
  deleteProducts: false,
  uploadPhotos: false,
  manageCategories: false,
  addStock: false,
  reduceStock: false,
  manageOrders: true,
  manageCustomers: false,
  createOfflineSales: true,
  manageExpenses: false,
  viewSalesReports: false,
  viewProfitReports: false,
  manageShopSettings: false,
  manageNotifications: true,
};

export function getPresetPermissions(roleType: TeamRoleType): TeamPermissions {
  if (roleType === 'Manager') return { ...MANAGER_DEFAULT_PERMISSIONS };
  if (roleType === 'Staff') return { ...STAFF_DEFAULT_PERMISSIONS };
  return { ...ALL_PERMISSIONS_FALSE, viewProducts: true };
}

export function normalizePermissions(raw?: Partial<TeamPermissions> | null): TeamPermissions {
  const next = { ...ALL_PERMISSIONS_FALSE };
  if (!raw) return next;
  for (const key of ALL_PERMISSION_KEYS) {
    next[key] = raw[key] === true;
  }
  return next;
}

export function hasPerm(ctx: ActorAccessContext, key: TeamPermissionKey): boolean {
  if (ctx.isSuperAdmin) return true;
  return ctx.permissions[key] === true;
}

export function hasAnyPerm(ctx: ActorAccessContext, keys: TeamPermissionKey[]): boolean {
  if (ctx.isSuperAdmin) return true;
  return keys.some((k) => ctx.permissions[k] === true);
}

export function countEnabledPermissions(perms: TeamPermissions): number {
  return ALL_PERMISSION_KEYS.filter((k) => perms[k] === true).length;
}

export function getRoleDisplayLabel(roleType: TeamRoleType, customRoleLabel?: string): string {
  if (roleType === 'Custom' && customRoleLabel?.trim()) {
    return customRoleLabel.trim();
  }
  return roleType;
}

export function formatPhoneE164(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (cleaned.startsWith('+')) {
    return '+' + cleaned.slice(1).replace(/\D/g, '');
  }
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

export function buildInviteId(contactType: 'email' | 'phone', rawContact: string): {
  inviteId: string;
  normalizedContact: string;
} {
  if (contactType === 'email') {
    const email = rawContact.trim().toLowerCase();
    return { inviteId: `email:${email}`, normalizedContact: email };
  }
  const phone = formatPhoneE164(rawContact);
  return { inviteId: `phone:${phone}`, normalizedContact: phone };
}

export type AdminSectionTab =
  | 'dashboard'
  | 'pos'
  | 'orders'
  | 'products'
  | 'stock'
  | 'cash'
  | 'expenses'
  | 'customers'
  | 'notifications'
  | 'reports'
  | 'settings'
  | 'team';

export function canAccessAdminTab(ctx: ActorAccessContext, tab: AdminSectionTab): boolean {
  if (ctx.isSuperAdmin) return true;
  switch (tab) {
    case 'dashboard':
      return true;
    case 'products':
      return hasAnyPerm(ctx, ['viewProducts', 'addProducts', 'editProducts', 'deleteProducts', 'manageCategories']);
    case 'pos':
      return hasPerm(ctx, 'createOfflineSales');
    case 'orders':
      return hasPerm(ctx, 'manageOrders');
    case 'stock':
      return hasAnyPerm(ctx, ['addStock', 'reduceStock']);
    case 'cash':
      return hasAnyPerm(ctx, ['viewSalesReports', 'createOfflineSales', 'manageOrders']);
    case 'expenses':
      return hasAnyPerm(ctx, ['manageExpenses', 'viewProfitReports']);
    case 'customers':
      return hasPerm(ctx, 'manageCustomers');
    case 'notifications':
      return hasPerm(ctx, 'manageNotifications');
    case 'reports':
      return hasAnyPerm(ctx, ['viewSalesReports', 'viewProfitReports']);
    case 'settings':
      return hasAnyPerm(ctx, ['manageShopSettings', 'manageCategories']);
    case 'team':
      return false; // Strictly Super Admin only
    default:
      return false;
  }
}
