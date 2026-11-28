import type { Timestamp } from 'firebase/firestore';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CurrencyCode, OfflineSale, Order, ShopSettings } from '../types';

export const APP_NAME = 'AAHAN SHOP APP';
export const APP_SHORT_NAME = 'AAHAN SHOP';

export const STORE_HERO_IMAGE = '/src/assets/images/store_hero_banner_1795785554713.jpg';

export const STUDIO_PRODUCT_IMAGES = [
  { label: 'Basmati Rice & Grains', url: '/src/assets/images/product_basmati_rice_1795785556804.jpg' },
  { label: 'Whole Spices & Masala', url: '/src/assets/images/product_spices_masala_1795785557334.jpg' },
  { label: 'Cold-Pressed Cooking Oil', url: '/src/assets/images/product_cooking_oil_1795785557845.jpg' },
  { label: 'Assam Tea & Biscuits', url: '/src/assets/images/product_tea_biscuits_1795785558395.jpg' },
  { label: 'Household & Home Care', url: '/src/assets/images/product_household_care_1795785558707.jpg' },
];

export const CURRENCY_OPTIONS: Array<{ code: CurrencyCode; symbol: string; label: string }> = [
  { code: 'INR', symbol: '₹', label: 'INR (₹) - Indian Rupee' },
  { code: 'USD', symbol: '$', label: 'USD ($) - US Dollar' },
  { code: 'BDT', symbol: '৳', label: 'BDT (৳) - Bangladeshi Taka' },
  { code: 'EUR', symbol: '€', label: 'EUR (€) - Euro' },
  { code: 'GBP', symbol: '£', label: 'GBP (£) - British Pound' },
];

let activeCurrencyCode: CurrencyCode = 'INR';

export function setActiveCurrencyCode(code?: CurrencyCode): void {
  activeCurrencyCode = code || 'INR';
}

export const DEFAULT_SHOP_SETTINGS: ShopSettings = {
  id: 'store',
  shopName: 'AAHAN SHOP & SAVE GROCERY',
  address: 'PAHARPUR VIP THEK',
  contact: '6294473356',
  logoUrl: '/icon.svg',
  profilePhotoUrl: STORE_HERO_IMAGE,
  bannerImages: [STORE_HERO_IMAGE],
  welcomeMessage:
    'Order fresh groceries, spices, cooking oils, grains, and everyday household essentials online and collect directly from our counter.',
  promotionalText: '',
  openingHours: '7:00 AM – 10:00 PM (Daily)',
  isOpen: true,
  pickupInstructions:
    'SHOP PICKUP ONLY. Please collect your order directly from AAHAN SHOP & SAVE GROCERY. Payment must be made in cash when collecting your order.',
  defaultLowStockThreshold: 5,
  enableLowStockAlerts: true,
  enableOutOfStockAlerts: true,
  currencyCode: 'INR',
  currencySymbol: '₹',
  customerNotifications: {
    notifyOnAccepted: true,
    notifyOnPreparing: true,
    notifyOnReadyForPickup: true,
    notifyOnCompleted: true,
    notifyOnRejected: true,
  },
  orderSettings: {
    autoAcceptOrders: false,
    allowCustomerCancelPending: true,
    minOrderAmount: 0,
  },
};

export function formatCurrency(amount: number, currencyOverride?: CurrencyCode): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const currency = currencyOverride || activeCurrencyCode || 'INR';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export type DateInput =
  | Timestamp
  | { toDate: () => Date }
  | { toMillis: () => number }
  | Date
  | string
  | number
  | null
  | undefined;

export function toDate(value: DateInput): Date {
  if (!value) return new Date();
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if ('toDate' in value && typeof value.toDate === 'function') {
      return value.toDate();
    }
    if ('toMillis' in value && typeof value.toMillis === 'function') {
      return new Date(value.toMillis());
    }
  }
  return new Date(value as string | number);
}

export function formatDateTime(value: DateInput): string {
  if (!value) return 'Just now';
  const d = toDate(value);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(value: DateInput): string {
  if (!value) return '—';
  const d = toDate(value);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function toISODateString(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function isWithinLastDays(d: Date, days: number): boolean {
  const now = new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  return d >= cutoff;
}

export function generateDocumentId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function generateOrderNumber(): string {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `KVS-${stamp}-${rand}`;
}

export function generateSaleNumber(): string {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `POS-${stamp}-${rand}`;
}

export function downloadCSV(filename: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadOfflineReceiptPDF(sale: OfflineSale, shop: ShopSettings): void {
  const doc = new jsPDF({ unit: 'mm', format: [80, 170] });
  let y = 10;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(shop.shopName, 40, y, { align: 'center' });
  y += 5;
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(shop.address, 40, y, { align: 'center' });
  y += 4;
  doc.text(`Ph: ${shop.contact}`, 40, y, { align: 'center' });
  y += 5;
  doc.line(5, y, 75, y);
  y += 5;

  doc.setFontSize(8);
  doc.text(`Receipt: ${sale.saleNumber}`, 5, y);
  y += 4;
  doc.text(`Date: ${formatDateTime(sale.createdAt)}`, 5, y);
  y += 4;
  if (sale.customerName) {
    doc.text(`Customer: ${sale.customerName}`, 5, y);
    y += 4;
  }
  doc.line(5, y, 75, y);
  y += 4;

  doc.setFont('helvetica', 'bold');
  doc.text('Item', 5, y);
  doc.text('Qty', 45, y, { align: 'right' });
  doc.text('Amt', 75, y, { align: 'right' });
  y += 4;
  doc.setFont('helvetica', 'normal');

  for (const item of sale.items) {
    const unitText = item.unitLabel || item.unit;
    const label = `${item.productName} (${unitText})`.slice(0, 24);
    doc.text(label, 5, y);
    doc.text(`${item.quantity}`, 45, y, { align: 'right' });
    doc.text(`Rs.${item.lineTotal.toFixed(2)}`, 75, y, { align: 'right' });
    y += 4.5;
  }

  y += 1;
  doc.line(5, y, 75, y);
  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('TOTAL:', 5, y);
  doc.text(`Rs.${sale.totalAmount.toFixed(2)}`, 75, y, { align: 'right' });
  y += 5;
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('Cash Received:', 5, y);
  doc.text(`Rs.${sale.cashReceived.toFixed(2)}`, 75, y, { align: 'right' });
  y += 4;
  doc.text('Change:', 5, y);
  doc.text(`Rs.${sale.changeGiven.toFixed(2)}`, 75, y, { align: 'right' });
  y += 6;
  doc.text('Thank you for shopping with us!', 40, y, { align: 'center' });

  doc.save(`${sale.saleNumber}.pdf`);
}

export function downloadOrderSlipPDF(order: Order, shop: ShopSettings): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(shop.shopName, 14, 18);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(`${shop.address} | Contact: ${shop.contact}`, 14, 24);
  doc.text(`Order ID: ${order.orderNumber}   |   Status: ${order.status}   |   Payment: ${order.paymentStatus} (${order.paymentMethod})`, 14, 32);
  doc.text(`Customer: ${order.customerName} (${order.customerMobile})`, 14, 38);
  doc.text(`Delivery: ${order.deliveryMethod}`, 14, 44);

  autoTable(doc, {
    startY: 50,
    head: [['Product', 'Unit', 'Qty', 'Unit Price', 'Line Total']],
    body: order.items.map((i) => [
      i.productName,
      i.unitLabel || i.unit,
      String(i.quantity),
      `Rs. ${i.sellingPrice.toFixed(2)}`,
      `Rs. ${i.lineTotal.toFixed(2)}`,
    ]),
    foot: [['', '', '', 'Total (Cash at Pickup)', `Rs. ${order.totalAmount.toFixed(2)}`]],
  });

  doc.save(`${order.orderNumber}.pdf`);
}

export function downloadBusinessReportPDF(
  title: string,
  subtitle: string,
  shop: ShopSettings,
  summaryPairs: Array<[string, string]>,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(shop.shopName, 14, 16);
  doc.setFontSize(11);
  doc.text(title, 14, 23);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`${subtitle} • Generated ${new Date().toLocaleString('en-IN')}`, 14, 29);

  let y = 37;
  summaryPairs.forEach(([k, v]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(`${k}:`, 14, y);
    doc.setFont('helvetica', 'normal');
    doc.text(v, 70, y);
    y += 5;
  });

  autoTable(doc, {
    startY: y + 4,
    head: [headers],
    body: rows.map((r) => r.map((c) => String(c))),
  });

  doc.save(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`);
}
