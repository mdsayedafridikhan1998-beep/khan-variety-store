import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'customer' | 'admin';

export type ProductUnit = 'Piece' | 'KG' | 'Gram' | 'Litre' | 'Packet' | 'Box' | 'Dozen';

export const PRODUCT_UNITS: ProductUnit[] = ['Piece', 'KG', 'Gram', 'Litre', 'Packet', 'Box', 'Dozen'];

export type OrderStatus =
  | 'Pending'
  | 'Accepted'
  | 'Preparing'
  | 'Ready for Pickup'
  | 'Completed'
  | 'Rejected'
  | 'Cancelled';

export const ACTIVE_ORDER_STATUSES: OrderStatus[] = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready for Pickup',
];

export type PaymentStatus = 'Unpaid' | 'Paid';

export type StockAdjustmentReason =
  | 'Offline Sale'
  | 'New Purchase'
  | 'Damaged Product'
  | 'Stock Correction'
  | 'Online Order'
  | 'Order Restock'
  | 'Other';

export const MANUAL_STOCK_REASONS: StockAdjustmentReason[] = [
  'Offline Sale',
  'New Purchase',
  'Damaged Product',
  'Stock Correction',
  'Other',
];

export type ExpenseCategory =
  | 'Product Purchase'
  | 'Electricity Bill'
  | 'Shop Rent'
  | 'Transportation'
  | 'Other';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Product Purchase',
  'Electricity Bill',
  'Shop Rent',
  'Transportation',
  'Other',
];

export type NotificationType = 'new_order' | 'order_cancelled' | 'low_stock' | 'out_of_stock' | 'system';

export interface UserProfile {
  uid: string;
  fullName: string;
  mobile: string;
  email?: string;
  role: UserRole;
  isBlocked: boolean;
  fcmToken?: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface Category {
  id: string;
  name: string;
  description?: string;
  sortOrder: number;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface Product {
  id: string;
  name: string;
  description?: string;
  categoryId: string;
  categoryName: string;
  sellingPrice: number;
  purchaseCost: number;
  stock: number;
  lowStockThreshold: number;
  unit: ProductUnit;
  imageUrl?: string;
  isPublished: boolean;
  isArchived: boolean;
  isFeatured?: boolean;
  displayOrder?: number;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface OrderItem {
  productId: string;
  productName: string;
  unit: ProductUnit;
  quantity: number;
  sellingPrice: number;
  purchaseCost: number;
  lineTotal: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerMobile: string;
  items: OrderItem[];
  totalAmount: number;
  deliveryMethod: 'Shop Pickup Only';
  paymentMethod: 'Cash Only';
  paymentStatus: PaymentStatus;
  status: OrderStatus;
  restocked: boolean;
  note?: string;
  paidAt?: Timestamp | Date | null;
  completedAt?: Timestamp | Date | null;
  cancelledAt?: Timestamp | Date | null;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  orderId?: string;
  orderNumber?: string;
  customerName?: string;
  productId?: string;
  totalAmount?: number;
  isRead: boolean;
  recipientRole: 'admin' | 'customer';
  recipientId?: string;
  createdAt?: Timestamp | Date | null;
}

export interface InventoryTransaction {
  id: string;
  productId: string;
  productName: string;
  unit: string;
  previousStock: number;
  addedQuantity: number;
  reducedQuantity: number;
  newStock: number;
  reason: StockAdjustmentReason;
  note?: string;
  actorId: string;
  createdAt?: Timestamp | Date | null;
}

export interface OfflineSale {
  id: string;
  saleNumber: string;
  customerName?: string;
  customerMobile?: string;
  items: OrderItem[];
  totalAmount: number;
  cashReceived: number;
  changeGiven: number;
  paymentMethod: 'Cash';
  createdBy: string;
  createdAt?: Timestamp | Date | null;
}

export interface ExpenseHistoryEntry {
  action: 'created' | 'edited' | 'deleted';
  previousAmount?: number;
  newAmount?: number;
  note: string;
  changedAt: string;
}

export interface Expense {
  id: string;
  category: ExpenseCategory;
  title: string;
  amount: number;
  expenseDate: string; // YYYY-MM-DD
  note?: string;
  isDeleted: boolean;
  history: ExpenseHistoryEntry[];
  createdBy: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export type CurrencyCode = 'INR' | 'USD' | 'BDT' | 'EUR' | 'GBP';

export interface CustomerNotificationPreferences {
  notifyOnAccepted: boolean;
  notifyOnPreparing: boolean;
  notifyOnReadyForPickup: boolean;
  notifyOnCompleted: boolean;
  notifyOnRejected: boolean;
}

export interface OrderAcceptanceSettings {
  autoAcceptOrders: boolean;
  allowCustomerCancelPending: boolean;
  minOrderAmount: number;
}

export interface ShopSettings {
  id: string;
  shopName: string;
  address: string;
  contact: string;
  logoUrl?: string;
  profilePhotoUrl?: string;
  bannerImages?: string[];
  welcomeMessage?: string;
  promotionalText?: string;
  openingHours: string;
  isOpen: boolean;
  pickupInstructions: string;
  defaultLowStockThreshold: number;
  enableLowStockAlerts?: boolean;
  enableOutOfStockAlerts?: boolean;
  currencyCode?: CurrencyCode;
  currencySymbol?: string;
  customerNotifications?: CustomerNotificationPreferences;
  orderSettings?: OrderAcceptanceSettings;
  updatedAt?: Timestamp | Date | null;
}

export interface CartItem {
  product: Product;
  quantity: number;
}
