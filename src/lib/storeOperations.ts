import {
  collection,
  deleteDoc,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { db, firebaseDiagnostics, storage } from '../firebase';
import type {
  CartItem,
  Category,
  Expense,
  ExpenseCategory,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  ShopSettings,
  StockAdjustmentReason,
} from '../types';
import { OperationType, handleFirestoreError } from './firestoreError';
import {
  DEFAULT_SHOP_SETTINGS,
  STUDIO_PRODUCT_IMAGES,
  generateDocumentId,
  generateOrderNumber,
  generateSaleNumber,
} from './format';

export async function placeCustomerOrder(params: {
  customerId: string;
  customerName: string;
  customerMobile: string;
  cartItems: CartItem[];
  note?: string;
  shopSettings?: ShopSettings;
}): Promise<{ orderId: string; orderNumber: string; totalAmount: number }> {
  const { customerId, customerName, customerMobile, cartItems, note, shopSettings } = params;
  if (!cartItems.length) throw new Error('Your cart is empty.');

  const orderId = generateDocumentId('ord');
  const orderNumber = generateOrderNumber();
  const initialStatus: OrderStatus = shopSettings?.orderSettings?.autoAcceptOrders ? 'Accepted' : 'Pending';
  const minOrderAmount = shopSettings?.orderSettings?.minOrderAmount || 0;
  const sendOutAlert = shopSettings?.enableOutOfStockAlerts !== false;
  const sendLowAlert = shopSettings?.enableLowStockAlerts !== false;

  try {
    return await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(doc(db, 'users', customerId));
      if (userSnap.exists() && userSnap.data()?.isBlocked === true) {
        throw new Error('Your account is currently restricted from placing orders.');
      }

      const productSnaps = [];
      for (const ci of cartItems) {
        const snap = await tx.get(doc(db, 'products', ci.product.id));
        productSnaps.push({ snap, requestedQty: ci.quantity });
      }

      let totalAmount = 0;
      const snapshotItems: OrderItem[] = [];
      const stockUpdates: Array<{
        productId: string;
        productName: string;
        unit: string;
        prevStock: number;
        newStock: number;
        reduced: number;
        lowThreshold: number;
      }> = [];

      for (const { snap, requestedQty } of productSnaps) {
        if (!snap.exists()) {
          throw new Error('One of the products in your cart is no longer available.');
        }
        const prod = snap.data() as Product;
        if (!prod.isPublished || prod.isArchived) {
          throw new Error(`${prod.name} is currently unavailable.`);
        }
        if (requestedQty <= 0 || !Number.isFinite(requestedQty)) {
          throw new Error(`Invalid quantity for ${prod.name}.`);
        }
        if (prod.stock < requestedQty) {
          throw new Error(`Insufficient stock for ${prod.name}. Only ${prod.stock} ${prod.unit} available.`);
        }

        const newStock = Number((prod.stock - requestedQty).toFixed(3));
        const lineTotal = Number((prod.sellingPrice * requestedQty).toFixed(2));
        totalAmount += lineTotal;

        snapshotItems.push({
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          quantity: requestedQty,
          sellingPrice: prod.sellingPrice,
          purchaseCost: prod.purchaseCost,
          lineTotal,
        });

        stockUpdates.push({
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          prevStock: prod.stock,
          newStock,
          reduced: requestedQty,
          lowThreshold: prod.lowStockThreshold,
        });
      }

      totalAmount = Number(totalAmount.toFixed(2));
      if (minOrderAmount > 0 && totalAmount < minOrderAmount) {
        throw new Error(`Minimum order amount is ₹${minOrderAmount.toFixed(2)}.`);
      }

      // Execute all writes atomically
      for (const upd of stockUpdates) {
        tx.update(doc(db, 'products', upd.productId), {
          stock: upd.newStock,
          updatedAt: serverTimestamp(),
        });

        const txId = generateDocumentId('inv');
        tx.set(doc(db, 'inventoryTransactions', txId), {
          id: txId,
          productId: upd.productId,
          productName: upd.productName,
          unit: upd.unit,
          previousStock: upd.prevStock,
          addedQuantity: 0,
          reducedQuantity: upd.reduced,
          newStock: upd.newStock,
          reason: 'Online Order',
          note: `Order ${orderNumber}`,
          actorId: customerId,
          createdAt: serverTimestamp(),
        });

        if (upd.newStock === 0 && sendOutAlert) {
          const outNotifId = generateDocumentId('ntf');
          tx.set(doc(db, 'notifications', outNotifId), {
            id: outNotifId,
            type: 'out_of_stock',
            title: `Out of Stock: ${upd.productName}`,
            message: `${upd.productName} reached 0 ${upd.unit} after order ${orderNumber}.`,
            productId: upd.productId,
            isRead: false,
            recipientRole: 'admin',
            createdAt: serverTimestamp(),
          });
        } else if (upd.newStock > 0 && upd.newStock <= upd.lowThreshold && sendLowAlert) {
          const lowNotifId = generateDocumentId('ntf');
          tx.set(doc(db, 'notifications', lowNotifId), {
            id: lowNotifId,
            type: 'low_stock',
            title: `Low Stock: ${upd.productName}`,
            message: `Only ${upd.newStock} ${upd.unit} remaining for ${upd.productName}.`,
            productId: upd.productId,
            isRead: false,
            recipientRole: 'admin',
            createdAt: serverTimestamp(),
          });
        }
      }

      const orderDoc: Record<string, unknown> = {
        id: orderId,
        orderNumber,
        customerId,
        customerName: customerName.trim().slice(0, 100),
        customerMobile: customerMobile.trim().slice(0, 20),
        items: snapshotItems,
        totalAmount,
        deliveryMethod: 'Shop Pickup Only',
        paymentMethod: 'Cash Only',
        paymentStatus: 'Unpaid',
        status: initialStatus,
        restocked: false,
        note: (note || '').trim().slice(0, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      tx.set(doc(db, 'orders', orderId), orderDoc);

      const notifId = generateDocumentId('ntf');
      const itemsSummary = snapshotItems.map((i) => `${i.productName} x${i.quantity}`).join(', ').slice(0, 260);
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        type: 'new_order',
        title: `New Pickup Order ${orderNumber}`,
        message: `${customerName.trim()} ordered ${itemsSummary} (Total ₹${totalAmount.toFixed(2)})`,
        orderId,
        orderNumber,
        customerName: customerName.trim().slice(0, 100),
        totalAmount,
        isRead: false,
        recipientRole: 'admin',
        createdAt: serverTimestamp(),
      });

      return { orderId, orderNumber, totalAmount };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'orders');
  }
}

export async function cancelCustomerOrder(order: Order): Promise<void> {
  if (order.status !== 'Pending') {
    throw new Error('Only pending orders can be cancelled.');
  }
  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', order.id);
      const snap = await tx.get(orderRef);
      if (!snap.exists()) throw new Error('Order not found.');
      if (snap.data()?.status !== 'Pending') {
        throw new Error('Order is already being processed and cannot be cancelled.');
      }

      tx.update(orderRef, {
        status: 'Cancelled',
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const notifId = generateDocumentId('ntf');
      tx.set(doc(db, 'notifications', notifId), {
        id: notifId,
        type: 'order_cancelled',
        title: `Order Cancelled: ${order.orderNumber}`,
        message: `${order.customerName} cancelled pending order ${order.orderNumber}. Open Orders to restock items.`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        totalAmount: order.totalAmount,
        isRead: false,
        recipientRole: 'admin',
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export async function updateOrderByOwner(params: {
  order: Order;
  actorId: string;
  newStatus?: OrderStatus;
  markPaid?: boolean;
  restockItems?: boolean;
  shopSettings?: ShopSettings;
}): Promise<void> {
  const { order, actorId, newStatus, markPaid, restockItems, shopSettings } = params;
  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', order.id);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) throw new Error('Order not found.');
      const currentOrder = orderSnap.data() as Order;

      const productReads = [];
      if (restockItems && !currentOrder.restocked) {
        for (const item of currentOrder.items) {
          const pSnap = await tx.get(doc(db, 'products', item.productId));
          productReads.push({ pSnap, item });
        }
      }

      const updates: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };

      if (newStatus) {
        updates.status = newStatus;
        if (newStatus === 'Completed') {
          updates.completedAt = serverTimestamp();
        }
        if (newStatus === 'Cancelled' || newStatus === 'Rejected') {
          updates.cancelledAt = serverTimestamp();
        }
      }

      if (markPaid) {
        updates.paymentStatus = 'Paid';
        updates.paidAt = serverTimestamp();
      }

      if (restockItems && !currentOrder.restocked) {
        updates.restocked = true;
        for (const { pSnap, item } of productReads) {
          if (pSnap.exists()) {
            const p = pSnap.data() as Product;
            const prev = p.stock;
            const next = Number((prev + item.quantity).toFixed(3));
            tx.update(doc(db, 'products', p.id), {
              stock: next,
              updatedAt: serverTimestamp(),
            });

            const txId = generateDocumentId('inv');
            tx.set(doc(db, 'inventoryTransactions', txId), {
              id: txId,
              productId: p.id,
              productName: p.name,
              unit: p.unit,
              previousStock: prev,
              addedQuantity: item.quantity,
              reducedQuantity: 0,
              newStock: next,
              reason: 'Order Restock',
              note: `Restocked from ${currentOrder.orderNumber}`,
              actorId,
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      tx.update(orderRef, updates);

      if (newStatus) {
        const prefs = shopSettings?.customerNotifications;
        const shouldNotifyCustomer =
          !prefs ||
          (newStatus === 'Accepted' && prefs.notifyOnAccepted) ||
          (newStatus === 'Preparing' && prefs.notifyOnPreparing) ||
          (newStatus === 'Ready for Pickup' && prefs.notifyOnReadyForPickup) ||
          (newStatus === 'Completed' && prefs.notifyOnCompleted) ||
          (newStatus === 'Rejected' && prefs.notifyOnRejected) ||
          newStatus === 'Cancelled';

        if (shouldNotifyCustomer) {
          const custNotifId = generateDocumentId('ntf');
          tx.set(doc(db, 'notifications', custNotifId), {
            id: custNotifId,
            type: 'system',
            title: `Order ${currentOrder.orderNumber}: ${newStatus}`,
            message:
              newStatus === 'Ready for Pickup'
                ? `Your order ${currentOrder.orderNumber} is ready for pickup at ${shopSettings?.shopName || 'KHAN VARIETY STORE'}. Please pay ₹${currentOrder.totalAmount.toFixed(2)} in cash.`
                : `Your order ${currentOrder.orderNumber} status updated to ${newStatus}.`,
            orderId: currentOrder.id,
            orderNumber: currentOrder.orderNumber,
            customerName: currentOrder.customerName,
            totalAmount: currentOrder.totalAmount,
            isRead: false,
            recipientRole: 'customer',
            recipientId: currentOrder.customerId,
            createdAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
  }
}

export async function adjustProductStock(params: {
  productId: string;
  mode: 'add' | 'reduce' | 'set';
  quantity: number;
  reason: StockAdjustmentReason;
  note?: string;
  actorId: string;
}): Promise<{ previousStock: number; newStock: number }> {
  const { productId, mode, quantity, reason, note, actorId } = params;
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error('Quantity cannot be negative.');
  }

  try {
    return await runTransaction(db, async (tx) => {
      const prodRef = doc(db, 'products', productId);
      const snap = await tx.get(prodRef);
      if (!snap.exists()) throw new Error('Product not found.');
      const prod = snap.data() as Product;
      const prev = prod.stock;
      let next = prev;
      let added = 0;
      let reduced = 0;

      if (mode === 'add') {
        added = quantity;
        next = Number((prev + quantity).toFixed(3));
      } else if (mode === 'reduce') {
        reduced = quantity;
        next = Number((prev - quantity).toFixed(3));
      } else {
        next = Number(quantity.toFixed(3));
        if (next >= prev) added = Number((next - prev).toFixed(3));
        else reduced = Number((prev - next).toFixed(3));
      }

      if (next < 0) {
        throw new Error(`Stock cannot be negative. Current stock is ${prev} ${prod.unit}.`);
      }

      tx.update(prodRef, {
        stock: next,
        updatedAt: serverTimestamp(),
      });

      const txId = generateDocumentId('inv');
      tx.set(doc(db, 'inventoryTransactions', txId), {
        id: txId,
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit,
        previousStock: prev,
        addedQuantity: added,
        reducedQuantity: reduced,
        newStock: next,
        reason,
        note: (note || '').trim().slice(0, 300),
        actorId,
        createdAt: serverTimestamp(),
      });

      if (next === 0 && prev > 0) {
        const notifId = generateDocumentId('ntf');
        tx.set(doc(db, 'notifications', notifId), {
          id: notifId,
          type: 'out_of_stock',
          title: `Out of Stock: ${prod.name}`,
          message: `${prod.name} stock is now 0 ${prod.unit} (${reason}).`,
          productId: prod.id,
          isRead: false,
          recipientRole: 'admin',
          createdAt: serverTimestamp(),
        });
      } else if (next > 0 && next <= prod.lowStockThreshold && prev > prod.lowStockThreshold) {
        const notifId = generateDocumentId('ntf');
        tx.set(doc(db, 'notifications', notifId), {
          id: notifId,
          type: 'low_stock',
          title: `Low Stock Alert: ${prod.name}`,
          message: `${prod.name} has only ${next} ${prod.unit} left.`,
          productId: prod.id,
          isRead: false,
          recipientRole: 'admin',
          createdAt: serverTimestamp(),
        });
      }

      return { previousStock: prev, newStock: next };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function createOfflineSale(params: {
  items: CartItem[];
  cashReceived: number;
  customerName?: string;
  customerMobile?: string;
  actorId: string;
}): Promise<{ saleId: string; saleNumber: string; totalAmount: number; changeGiven: number }> {
  const { items, cashReceived, customerName, customerMobile, actorId } = params;
  if (!items.length) throw new Error('Add at least one product to complete an offline sale.');

  const saleId = generateDocumentId('pos');
  const saleNumber = generateSaleNumber();

  try {
    return await runTransaction(db, async (tx) => {
      const snaps = [];
      for (const ci of items) {
        const snap = await tx.get(doc(db, 'products', ci.product.id));
        snaps.push({ snap, qty: ci.quantity });
      }

      let totalAmount = 0;
      const saleItems: OrderItem[] = [];
      const stockOps: Array<{
        productId: string;
        productName: string;
        unit: string;
        prev: number;
        next: number;
        reduced: number;
        lowThreshold: number;
      }> = [];

      for (const { snap, qty } of snaps) {
        if (!snap.exists()) throw new Error('Product no longer exists.');
        const p = snap.data() as Product;
        if (qty <= 0) throw new Error(`Invalid quantity for ${p.name}.`);
        if (p.stock < qty) {
          throw new Error(`Not enough stock for ${p.name}. Available: ${p.stock} ${p.unit}.`);
        }
        const next = Number((p.stock - qty).toFixed(3));
        const lineTotal = Number((p.sellingPrice * qty).toFixed(2));
        totalAmount += lineTotal;

        saleItems.push({
          productId: p.id,
          productName: p.name,
          unit: p.unit,
          quantity: qty,
          sellingPrice: p.sellingPrice,
          purchaseCost: p.purchaseCost,
          lineTotal,
        });

        stockOps.push({
          productId: p.id,
          productName: p.name,
          unit: p.unit,
          prev: p.stock,
          next,
          reduced: qty,
          lowThreshold: p.lowStockThreshold,
        });
      }

      totalAmount = Number(totalAmount.toFixed(2));
      if (cashReceived < totalAmount) {
        throw new Error(`Cash received (₹${cashReceived.toFixed(2)}) is less than total (₹${totalAmount.toFixed(2)}).`);
      }
      const changeGiven = Number((cashReceived - totalAmount).toFixed(2));

      for (const op of stockOps) {
        tx.update(doc(db, 'products', op.productId), {
          stock: op.next,
          updatedAt: serverTimestamp(),
        });

        const txId = generateDocumentId('inv');
        tx.set(doc(db, 'inventoryTransactions', txId), {
          id: txId,
          productId: op.productId,
          productName: op.productName,
          unit: op.unit,
          previousStock: op.prev,
          addedQuantity: 0,
          reducedQuantity: op.reduced,
          newStock: op.next,
          reason: 'Offline Sale',
          note: `POS Receipt ${saleNumber}`,
          actorId,
          createdAt: serverTimestamp(),
        });

        if (op.next === 0) {
          const notifId = generateDocumentId('ntf');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            type: 'out_of_stock',
            title: `Out of Stock: ${op.productName}`,
            message: `${op.productName} reached 0 ${op.unit} after offline sale ${saleNumber}.`,
            productId: op.productId,
            isRead: false,
            recipientRole: 'admin',
            createdAt: serverTimestamp(),
          });
        } else if (op.next <= op.lowThreshold) {
          const notifId = generateDocumentId('ntf');
          tx.set(doc(db, 'notifications', notifId), {
            id: notifId,
            type: 'low_stock',
            title: `Low Stock: ${op.productName}`,
            message: `${op.productName} is down to ${op.next} ${op.unit}.`,
            productId: op.productId,
            isRead: false,
            recipientRole: 'admin',
            createdAt: serverTimestamp(),
          });
        }
      }

      tx.set(doc(db, 'offlineSales', saleId), {
        id: saleId,
        saleNumber,
        customerName: (customerName || '').trim().slice(0, 100),
        customerMobile: (customerMobile || '').trim().slice(0, 20),
        items: saleItems,
        totalAmount,
        cashReceived: Number(cashReceived.toFixed(2)),
        changeGiven,
        paymentMethod: 'Cash',
        createdBy: actorId,
        createdAt: serverTimestamp(),
      });

      return { saleId, saleNumber, totalAmount, changeGiven };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'offlineSales');
  }
}

export function isFirebaseStorageUrl(url?: string): boolean {
  if (!url) return false;
  const bucket = firebaseDiagnostics.storageBucket;
  return (
    (url.startsWith('https://firebasestorage.googleapis.com/') && (!bucket || url.includes(bucket))) ||
    (url.startsWith('gs://') && (!bucket || url.includes(bucket)))
  );
}

export async function deleteStorageImageByUrl(url?: string): Promise<void> {
  if (!isFirebaseStorageUrl(url)) return;
  try {
    const objectRef = ref(storage, url);
    await deleteObject(objectRef);
  } catch {
    // Ignore missing object or cleanup permission errors so Firestore product operations never fail
  }
}

export async function saveProductWithAudit(params: {
  existingId?: string;
  actorId: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  sellingPrice: number;
  purchaseCost: number;
  stock: number;
  stockEdited: boolean;
  lowStockThreshold: number;
  unit: Product['unit'];
  imageUrl: string;
  isPublished: boolean;
  isArchived: boolean;
  isFeatured?: boolean;
  displayOrder?: number;
  previousImageUrl?: string;
  allProducts?: Product[];
}): Promise<string> {
  const {
    existingId,
    actorId,
    name,
    description,
    categoryId,
    categoryName,
    sellingPrice,
    purchaseCost,
    stock,
    stockEdited,
    lowStockThreshold,
    unit,
    imageUrl,
    isPublished,
    isArchived,
    isFeatured = false,
    displayOrder = 0,
    previousImageUrl,
    allProducts,
  } = params;

  const cleanName = name.trim().slice(0, 120);
  if (!cleanName) {
    throw new Error('Product name is required.');
  }
  if (!categoryId || !categoryName.trim()) {
    throw new Error('Please select a category.');
  }
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
    throw new Error('Selling price must be 0 or greater.');
  }
  if (!Number.isFinite(purchaseCost) || purchaseCost < 0) {
    throw new Error('Purchase price must be 0 or greater.');
  }
  if (!Number.isFinite(stock) || stock < 0) {
    throw new Error('Stock quantity cannot be negative.');
  }
  if (!Number.isFinite(lowStockThreshold) || lowStockThreshold < 0) {
    throw new Error('Low stock alert quantity cannot be negative.');
  }
  const safeDisplayOrder = Number.isFinite(displayOrder) && displayOrder >= 0 ? Math.round(displayOrder) : 0;

  const id = existingId || generateDocumentId('prod');
  const path = `products/${id}`;

  try {
    await runTransaction(db, async (tx) => {
      const prodRef = doc(db, 'products', id);

      if (existingId) {
        const snap = await tx.get(prodRef);
        if (!snap.exists()) {
          throw new Error('Product no longer exists.');
        }
        const existing = snap.data() as Product;
        const normalizedNewStock = Number(stock.toFixed(3));
        const shouldUpdateStock = stockEdited && Math.abs(normalizedNewStock - existing.stock) > 0.0001;
        const nextStock = shouldUpdateStock ? normalizedNewStock : existing.stock;

        if (nextStock < 0) {
          throw new Error('Stock cannot be negative.');
        }

        tx.update(prodRef, {
          name: cleanName,
          description: description.trim().slice(0, 1000),
          categoryId,
          categoryName: categoryName.trim().slice(0, 60),
          sellingPrice: Number(sellingPrice.toFixed(2)),
          purchaseCost: Number(purchaseCost.toFixed(2)),
          stock: nextStock,
          lowStockThreshold: Number(lowStockThreshold.toFixed(3)),
          unit,
          imageUrl: imageUrl.trim(),
          isPublished,
          isArchived,
          isFeatured: Boolean(isFeatured),
          displayOrder: safeDisplayOrder,
          updatedAt: serverTimestamp(),
        });

        if (shouldUpdateStock) {
          const prev = existing.stock;
          const added = nextStock > prev ? Number((nextStock - prev).toFixed(3)) : 0;
          const reduced = nextStock < prev ? Number((prev - nextStock).toFixed(3)) : 0;
          const txId = generateDocumentId('inv');

          tx.set(doc(db, 'inventoryTransactions', txId), {
            id: txId,
            productId: id,
            productName: cleanName,
            unit,
            previousStock: prev,
            addedQuantity: added,
            reducedQuantity: reduced,
            newStock: nextStock,
            reason: 'Stock Correction',
            note: 'Adjusted from Product Edit form',
            actorId,
            createdAt: serverTimestamp(),
          });

          if (nextStock === 0 && prev > 0) {
            const notifId = generateDocumentId('ntf');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              type: 'out_of_stock',
              title: `Out of Stock: ${cleanName}`,
              message: `${cleanName} stock is now 0 ${unit} (Stock Correction).`,
              productId: id,
              isRead: false,
              recipientRole: 'admin',
              createdAt: serverTimestamp(),
            });
          } else if (nextStock > 0 && nextStock <= lowStockThreshold && prev > lowStockThreshold) {
            const notifId = generateDocumentId('ntf');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              type: 'low_stock',
              title: `Low Stock Alert: ${cleanName}`,
              message: `${cleanName} has only ${nextStock} ${unit} left.`,
              productId: id,
              isRead: false,
              recipientRole: 'admin',
              createdAt: serverTimestamp(),
            });
          }
        }
      } else {
        const initialStock = Number(stock.toFixed(3));
        tx.set(prodRef, {
          id,
          name: cleanName,
          description: description.trim().slice(0, 1000),
          categoryId,
          categoryName: categoryName.trim().slice(0, 60),
          sellingPrice: Number(sellingPrice.toFixed(2)),
          purchaseCost: Number(purchaseCost.toFixed(2)),
          stock: initialStock,
          lowStockThreshold: Number(lowStockThreshold.toFixed(3)),
          unit,
          imageUrl: imageUrl.trim(),
          isPublished,
          isArchived: false,
          isFeatured: Boolean(isFeatured),
          displayOrder: safeDisplayOrder,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (initialStock > 0) {
          const txId = generateDocumentId('inv');
          tx.set(doc(db, 'inventoryTransactions', txId), {
            id: txId,
            productId: id,
            productName: cleanName,
            unit,
            previousStock: 0,
            addedQuantity: initialStock,
            reducedQuantity: 0,
            newStock: initialStock,
            reason: 'New Purchase',
            note: 'Initial product stock',
            actorId,
            createdAt: serverTimestamp(),
          });
        }
      }
    });

    if (
      previousImageUrl &&
      previousImageUrl !== imageUrl.trim() &&
      isFirebaseStorageUrl(previousImageUrl)
    ) {
      const stillReferenced = allProducts?.some(
        (p) => p.id !== id && p.imageUrl === previousImageUrl
      );
      if (!stillReferenced) {
        await deleteStorageImageByUrl(previousImageUrl);
      }
    }

    return id;
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function setProductAvailability(productId: string, isPublished: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'products', productId), {
      isPublished,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function archiveOrRestoreProduct(
  productId: string,
  archive: boolean,
  restoreAsAvailable = true
): Promise<void> {
  try {
    await updateDoc(doc(db, 'products', productId), {
      isArchived: archive,
      isPublished: archive ? false : restoreAsAvailable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function permanentlyDeleteProduct(
  product: Product,
  allProducts?: Product[]
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', product.id));
    if (product.imageUrl && isFirebaseStorageUrl(product.imageUrl)) {
      const stillReferenced = allProducts?.some(
        (p) => p.id !== product.id && p.imageUrl === product.imageUrl
      );
      if (!stillReferenced) {
        await deleteStorageImageByUrl(product.imageUrl);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${product.id}`);
  }
}

export async function saveProduct(
  productData: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || generateDocumentId('prod');
  const path = `products/${id}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'products', id), {
        ...productData,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'products', id), {
        id,
        ...productData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteProductDoc(productId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
  }
}

export async function updateProductCatalogMeta(
  productId: string,
  updates: { isPublished?: boolean; isFeatured?: boolean; displayOrder?: number }
): Promise<void> {
  try {
    const cleanUpdates: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.isPublished === 'boolean') cleanUpdates.isPublished = updates.isPublished;
    if (typeof updates.isFeatured === 'boolean') cleanUpdates.isFeatured = updates.isFeatured;
    if (typeof updates.displayOrder === 'number' && Number.isFinite(updates.displayOrder)) {
      cleanUpdates.displayOrder = Math.max(0, Math.round(updates.displayOrder));
    }
    await updateDoc(doc(db, 'products', productId), cleanUpdates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function saveCategory(name: string, description: string, sortOrder: number, existingId?: string): Promise<void> {
  const id = existingId || generateDocumentId('cat');
  try {
    if (existingId) {
      await updateDoc(doc(db, 'categories', id), {
        name: name.trim().slice(0, 60),
        description: description.trim().slice(0, 240),
        sortOrder,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'categories', id), {
        id,
        name: name.trim().slice(0, 60),
        description: description.trim().slice(0, 240),
        sortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, `categories/${id}`);
  }
}

export async function updateCategoryAndSyncProducts(
  category: Category,
  newName: string,
  newDescription: string,
  products: Product[]
): Promise<void> {
  const cleanName = newName.trim().slice(0, 60);
  if (!cleanName) throw new Error('Category name is required.');
  const batch = writeBatch(db);
  batch.update(doc(db, 'categories', category.id), {
    name: cleanName,
    description: newDescription.trim().slice(0, 240),
    updatedAt: serverTimestamp(),
  });

  if (cleanName !== category.name) {
    const affected = products.filter((p) => p.categoryId === category.id);
    for (const prod of affected) {
      batch.update(doc(db, 'products', prod.id), {
        categoryName: cleanName,
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `categories/${category.id}`);
  }
}

export async function reorderCategoriesBatch(orderedCategories: Category[]): Promise<void> {
  const batch = writeBatch(db);
  orderedCategories.forEach((cat, idx) => {
    batch.update(doc(db, 'categories', cat.id), {
      sortOrder: idx + 1,
      updatedAt: serverTimestamp(),
    });
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'categories');
  }
}

export async function deleteCategoryDoc(categoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'categories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `categories/${categoryId}`);
  }
}

export async function saveExpense(params: {
  existing?: Expense;
  category: ExpenseCategory;
  title: string;
  amount: number;
  expenseDate: string;
  note: string;
  actorId: string;
}): Promise<void> {
  const { existing, category, title, amount, expenseDate, note, actorId } = params;
  const nowIso = new Date().toISOString();
  try {
    if (existing) {
      const nextHistory = [
        ...(existing.history || []).slice(-25),
        {
          action: 'edited' as const,
          previousAmount: existing.amount,
          newAmount: amount,
          note: `Edited ${existing.title} -> ${title.trim()}`,
          changedAt: nowIso,
        },
      ];
      await updateDoc(doc(db, 'expenses', existing.id), {
        category,
        title: title.trim().slice(0, 140),
        amount: Number(amount.toFixed(2)),
        expenseDate,
        note: note.trim().slice(0, 400),
        history: nextHistory,
        updatedAt: serverTimestamp(),
      });
    } else {
      const id = generateDocumentId('exp');
      await setDoc(doc(db, 'expenses', id), {
        id,
        category,
        title: title.trim().slice(0, 140),
        amount: Number(amount.toFixed(2)),
        expenseDate,
        note: note.trim().slice(0, 400),
        isDeleted: false,
        history: [
          {
            action: 'created',
            newAmount: Number(amount.toFixed(2)),
            note: 'Initial expense entry',
            changedAt: nowIso,
          },
        ],
        createdBy: actorId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, existing ? OperationType.UPDATE : OperationType.CREATE, 'expenses');
  }
}

export async function softDeleteExpense(expense: Expense): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'expenses', expense.id), {
      isDeleted: true,
      history: [
        ...(expense.history || []).slice(-25),
        {
          action: 'deleted',
          previousAmount: expense.amount,
          note: `Archived/deleted "${expense.title}"`,
          changedAt: nowIso,
        },
      ],
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `expenses/${expense.id}`);
  }
}

export async function saveShopSettings(settings: Omit<ShopSettings, 'id' | 'updatedAt'>): Promise<void> {
  try {
    await setDoc(doc(db, 'shopSettings', 'store'), {
      id: 'store',
      ...settings,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'shopSettings/store');
  }
}

export async function uploadImageToStorage(
  file: File,
  folder: 'products' | 'shop',
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Only image files (JPG, PNG, WebP) are allowed.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image must be smaller than 5 MB.');
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const objectRef = ref(storage, `${folder}/${Date.now()}_${safeName}`);

  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(objectRef, file);
    task.on(
      'state_changed',
      (snap) => {
        if (onProgress && snap.totalBytes > 0) {
          onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
        }
      },
      (error) => {
        reject(
          new Error(
            `Firebase Storage upload failed (${error.code}). Ensure Storage is enabled in Firebase Console and storage.rules is deployed.`
          )
        );
      },
      async () => {
        const url = await getDownloadURL(task.snapshot.ref);
        resolve(url);
      }
    );
  });
}

export async function seedStarterStoreData(actorId: string): Promise<void> {
  const batch = writeBatch(db);

  batch.set(doc(db, 'shopSettings', 'store'), {
    ...DEFAULT_SHOP_SETTINGS,
    updatedAt: serverTimestamp(),
  });

  const categories: Array<Omit<Category, 'createdAt' | 'updatedAt'>> = [
    { id: 'cat_grains', name: 'Rice & Grains', description: 'Daily staples, rice, flour, and pulses', sortOrder: 1 },
    { id: 'cat_spices', name: 'Spices & Masala', description: 'Whole spices and ground powders', sortOrder: 2 },
    { id: 'cat_oil', name: 'Cooking Oils', description: 'Mustard, refined, and cooking essentials', sortOrder: 3 },
    { id: 'cat_tea', name: 'Tea & Snacks', description: 'Assam tea, biscuits, and refreshments', sortOrder: 4 },
    { id: 'cat_home', name: 'Home & Personal Care', description: 'Soaps, detergents, and daily cleaners', sortOrder: 5 },
  ];

  for (const c of categories) {
    batch.set(doc(db, 'categories', c.id), {
      ...c,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const starterProducts: Array<Omit<Product, 'createdAt' | 'updatedAt'>> = [
    {
      id: 'prod_basmati_rice',
      name: 'Premium Long Grain Basmati Rice',
      description: 'Aged extra-long grain aromatic Basmati rice ideal for biryani and everyday meals.',
      categoryId: 'cat_grains',
      categoryName: 'Rice & Grains',
      sellingPrice: 125,
      purchaseCost: 98,
      stock: 40,
      lowStockThreshold: 8,
      unit: 'KG',
      imageUrl: STUDIO_PRODUCT_IMAGES[0].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_miniket_rice',
      name: 'Daily Bengal Miniket Rice',
      description: 'Clean, soft-cooking everyday Miniket rice packed fresh at KHAN VARIETY STORE.',
      categoryId: 'cat_grains',
      categoryName: 'Rice & Grains',
      sellingPrice: 64,
      purchaseCost: 52,
      stock: 65,
      lowStockThreshold: 10,
      unit: 'KG',
      imageUrl: STUDIO_PRODUCT_IMAGES[0].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_whole_spices',
      name: 'Assorted Garam Masala Whole Spices',
      description: 'Green cardamom, cinnamon quills, cloves, and turmeric selected for rich aroma.',
      categoryId: 'cat_spices',
      categoryName: 'Spices & Masala',
      sellingPrice: 95,
      purchaseCost: 70,
      stock: 28,
      lowStockThreshold: 5,
      unit: 'Packet',
      imageUrl: STUDIO_PRODUCT_IMAGES[1].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_turmeric_pack',
      name: 'Pure Haldi Turmeric Powder (200g)',
      description: 'Bright, naturally sun-dried turmeric powder with zero artificial color.',
      categoryId: 'cat_spices',
      categoryName: 'Spices & Masala',
      sellingPrice: 48,
      purchaseCost: 34,
      stock: 4,
      lowStockThreshold: 6,
      unit: 'Packet',
      imageUrl: STUDIO_PRODUCT_IMAGES[1].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_mustard_oil',
      name: 'Cold-Pressed Kachi Ghani Mustard Oil',
      description: 'Pure pungent mustard oil cold-pressed for authentic Bengal cooking.',
      categoryId: 'cat_oil',
      categoryName: 'Cooking Oils',
      sellingPrice: 175,
      purchaseCost: 148,
      stock: 24,
      lowStockThreshold: 5,
      unit: 'Litre',
      imageUrl: STUDIO_PRODUCT_IMAGES[2].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_refined_oil',
      name: 'Light Refined Sunflower Oil',
      description: 'Fortified light cooking oil suitable for frying and daily family cooking.',
      categoryId: 'cat_oil',
      categoryName: 'Cooking Oils',
      sellingPrice: 145,
      purchaseCost: 122,
      stock: 30,
      lowStockThreshold: 5,
      unit: 'Litre',
      imageUrl: STUDIO_PRODUCT_IMAGES[2].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_assam_tea',
      name: 'Assam CTC & Loose Leaf Tea Tin',
      description: 'Strong malty Assam tea leaves for rich morning and evening chai.',
      categoryId: 'cat_tea',
      categoryName: 'Tea & Snacks',
      sellingPrice: 160,
      purchaseCost: 125,
      stock: 22,
      lowStockThreshold: 5,
      unit: 'Box',
      imageUrl: STUDIO_PRODUCT_IMAGES[3].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_butter_biscuits',
      name: 'Classic Crisp Butter Biscuits',
      description: 'Oven-baked golden butter tea biscuits, family pack.',
      categoryId: 'cat_tea',
      categoryName: 'Tea & Snacks',
      sellingPrice: 35,
      purchaseCost: 26,
      stock: 50,
      lowStockThreshold: 10,
      unit: 'Packet',
      imageUrl: STUDIO_PRODUCT_IMAGES[3].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_liquid_detergent',
      name: 'Gentle Liquid Laundry Detergent',
      description: 'Fresh linen-scented liquid detergent gentle on cotton and daily garments.',
      categoryId: 'cat_home',
      categoryName: 'Home & Personal Care',
      sellingPrice: 190,
      purchaseCost: 145,
      stock: 18,
      lowStockThreshold: 4,
      unit: 'Piece',
      imageUrl: STUDIO_PRODUCT_IMAGES[4].url,
      isPublished: true,
      isArchived: false,
    },
    {
      id: 'prod_glycerin_soap',
      name: 'Natural Glycerin Bath Soap (Pack of 4)',
      description: 'Mild moisturizing bath soap bars with shea & oat extract.',
      categoryId: 'cat_home',
      categoryName: 'Home & Personal Care',
      sellingPrice: 120,
      purchaseCost: 92,
      stock: 15,
      lowStockThreshold: 4,
      unit: 'Dozen',
      imageUrl: STUDIO_PRODUCT_IMAGES[4].url,
      isPublished: true,
      isArchived: false,
    },
  ];

  for (const p of starterProducts) {
    batch.set(doc(db, 'products', p.id), {
      ...p,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const txId = generateDocumentId('inv');
    batch.set(doc(db, 'inventoryTransactions', txId), {
      id: txId,
      productId: p.id,
      productName: p.name,
      unit: p.unit,
      previousStock: 0,
      addedQuantity: p.stock,
      reducedQuantity: 0,
      newStock: p.stock,
      reason: 'New Purchase',
      note: 'Starter catalog initial stock',
      actorId,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}
