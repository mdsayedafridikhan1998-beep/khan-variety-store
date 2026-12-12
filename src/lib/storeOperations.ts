import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  CartItem,
  Category,
  Expense,
  ExpenseCategory,
  OfflineSale,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  ProductUnitOption,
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
import {
  PRODUCT_DOC_SAFE_LIMIT_BYTES,
  PRODUCT_IMAGE_MAX_DATA_URL_CHARS,
  SHOP_ASSET_MAX_DATA_URL_CHARS,
  SHOP_DOC_SAFE_LIMIT_BYTES,
  compressImageToFreeDataUrl,
  isValidImageUrlValue,
  validateFirestoreDocumentSize,
  type CompressedImageResult,
} from './imageCompression';
import {
  formatReadableFirebaseError,
  resolveProductUnitSelection,
  sanitizeUnitOptions,
} from './productUnits';
import { recordAuditLog, touchMemberLastActive, type ActorAuditInfo } from './teamOperations';

export { compressImageToFreeDataUrl, type CompressedImageResult };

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
        productSnaps.push({
          snap,
          requestedQty: ci.quantity,
          requestedUnitId: ci.selectedUnit?.id,
        });
      }

      let totalAmount = 0;
      const snapshotItems: OrderItem[] = [];
      const stockUpdates: Array<{
        productId: string;
        productName: string;
        unit: string;
        packSummary: string;
        prevStock: number;
        newStock: number;
        reduced: number;
        lowThreshold: number;
      }> = [];

      for (const { snap, requestedQty, requestedUnitId } of productSnaps) {
        if (!snap.exists()) {
          throw new Error('One of the products in your cart is no longer available.');
        }
        const prod = snap.data() as Product;
        if (!prod.isPublished || prod.isArchived) {
          throw new Error(`${prod.name} is currently unavailable.`);
        }
        if (prod.stock <= 0) {
          throw new Error(`${prod.name} is out of stock and cannot be purchased.`);
        }
        if (requestedQty <= 0 || !Number.isFinite(requestedQty)) {
          throw new Error(`Invalid quantity for ${prod.name}.`);
        }

        const selectedOption = resolveProductUnitSelection(prod, requestedUnitId);
        if (!Number.isFinite(selectedOption.sellingPrice) || selectedOption.sellingPrice <= 0) {
          throw new Error(`Price not configured for ${prod.name} (${selectedOption.label}).`);
        }
        const requiredStock = Number((requestedQty * selectedOption.stockDeduct).toFixed(3));
        if (prod.stock + 1e-6 < requiredStock) {
          throw new Error(
            `Insufficient stock for ${prod.name} (${selectedOption.label}). Only ${prod.stock} ${prod.unit} available.`
          );
        }

        const newStock = Math.max(0, Number((prod.stock - requiredStock).toFixed(3)));
        const lineTotal = Number((selectedOption.sellingPrice * requestedQty).toFixed(2));
        const unitPurchaseCost = Number(
          ((Number(prod.purchaseCost) || 0) * selectedOption.stockDeduct).toFixed(2)
        );
        totalAmount += lineTotal;

        snapshotItems.push({
          productId: prod.id,
          productName: prod.name,
          unit: selectedOption.unit,
          unitOptionId: selectedOption.id,
          unitLabel: selectedOption.label,
          stockDeduct: selectedOption.stockDeduct,
          quantity: requestedQty,
          sellingPrice: selectedOption.sellingPrice,
          purchaseCost: unitPurchaseCost,
          lineTotal,
        });

        stockUpdates.push({
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          packSummary: `${selectedOption.label} × ${requestedQty}`,
          prevStock: prod.stock,
          newStock,
          reduced: requiredStock,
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
          note: `Order ${orderNumber} (${upd.packSummary})`,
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
  actor?: ActorAuditInfo;
  newStatus?: OrderStatus;
  markPaid?: boolean;
  restockItems?: boolean;
  shopSettings?: ShopSettings;
}): Promise<void> {
  const { order, actorId, actor, newStatus, markPaid, restockItems, shopSettings } = params;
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
            const stockRestoreQty = Number(
              (item.quantity * (Number(item.stockDeduct) > 0 ? Number(item.stockDeduct) : 1)).toFixed(3)
            );
            const next = Number((prev + stockRestoreQty).toFixed(3));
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
              addedQuantity: stockRestoreQty,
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
                ? `Your order ${currentOrder.orderNumber} is ready for pickup at ${shopSettings?.shopName || 'AAHAN SHOP & SAVE GROCERY'}. Please pay ₹${currentOrder.totalAmount.toFixed(2)} in cash.`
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
    const auditActor: ActorAuditInfo = actor || { uid: actorId, name: 'Team / Owner', roleLabel: 'Panel' };
    const parts: string[] = [];
    if (newStatus) parts.push(`status -> ${newStatus}`);
    if (markPaid) parts.push('payment -> Paid');
    if (restockItems) parts.push('restocked items');
    void recordAuditLog({
      actor: auditActor,
      action: 'ORDER_UPDATED',
      summary: `Order ${order.orderNumber}: ${parts.join(', ') || 'updated'}`,
      targetId: order.id,
      targetName: order.orderNumber,
    });
    void touchMemberLastActive(auditActor.uid);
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
  actor?: ActorAuditInfo;
}): Promise<{ previousStock: number; newStock: number }> {
  const { productId, mode, quantity, reason, note, actorId, actor } = params;
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error('Quantity cannot be negative.');
  }

  try {
    const result = await runTransaction(db, async (tx) => {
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

    const auditActor: ActorAuditInfo = actor || { uid: actorId, name: 'Team / Owner', roleLabel: 'Panel' };
    const signedDelta = mode === 'add' ? `+${quantity}` : mode === 'reduce' ? `-${quantity}` : `= ${quantity}`;
    void recordAuditLog({
      actor: auditActor,
      action: 'STOCK_ADJUSTED',
      summary: `Adjusted stock (${signedDelta}, ${result.previousStock} -> ${result.newStock}) · Reason: ${reason}`,
      targetId: productId,
    });
    void touchMemberLastActive(auditActor.uid);
    return result;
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
  actor?: ActorAuditInfo;
}): Promise<{ saleId: string; saleNumber: string; totalAmount: number; changeGiven: number }> {
  const { items, cashReceived, customerName, customerMobile, actorId, actor } = params;
  if (!items.length) throw new Error('Add at least one product to complete an offline sale.');

  const saleId = generateDocumentId('pos');
  const saleNumber = generateSaleNumber();

  try {
    const result = await runTransaction(db, async (tx) => {
      const snaps = [];
      for (const ci of items) {
        const snap = await tx.get(doc(db, 'products', ci.product.id));
        snaps.push({
          snap,
          qty: ci.quantity,
          requestedUnitId: ci.selectedUnit?.id,
        });
      }

      let totalAmount = 0;
      const saleItems: OrderItem[] = [];
      const stockOps: Array<{
        productId: string;
        productName: string;
        unit: string;
        packSummary: string;
        prev: number;
        next: number;
        reduced: number;
        lowThreshold: number;
      }> = [];

      for (const { snap, qty, requestedUnitId } of snaps) {
        if (!snap.exists()) throw new Error('Product no longer exists.');
        const p = snap.data() as Product;
        if (qty <= 0 || !Number.isFinite(qty)) throw new Error(`Invalid quantity for ${p.name}.`);

        const selectedOption = resolveProductUnitSelection(p, requestedUnitId);
        if (!Number.isFinite(selectedOption.sellingPrice) || selectedOption.sellingPrice <= 0) {
          throw new Error(`Invalid selling price configured for ${p.name}.`);
        }
        const requiredStock = Number((qty * selectedOption.stockDeduct).toFixed(3));
        if (p.stock + 1e-6 < requiredStock) {
          throw new Error(
            `Not enough stock for ${p.name} (${selectedOption.label}). Available: ${p.stock} ${p.unit}.`
          );
        }
        const next = Math.max(0, Number((p.stock - requiredStock).toFixed(3)));
        const lineTotal = Number((selectedOption.sellingPrice * qty).toFixed(2));
        const unitPurchaseCost = Number(
          ((Number(p.purchaseCost) || 0) * selectedOption.stockDeduct).toFixed(2)
        );
        totalAmount += lineTotal;

        saleItems.push({
          productId: p.id,
          productName: p.name,
          unit: selectedOption.unit,
          unitOptionId: selectedOption.id,
          unitLabel: selectedOption.label,
          stockDeduct: selectedOption.stockDeduct,
          quantity: qty,
          sellingPrice: selectedOption.sellingPrice,
          purchaseCost: unitPurchaseCost,
          lineTotal,
        });

        stockOps.push({
          productId: p.id,
          productName: p.name,
          unit: p.unit,
          packSummary: `${selectedOption.label} × ${qty}`,
          prev: p.stock,
          next,
          reduced: requiredStock,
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
          note: `POS Receipt ${saleNumber} (${op.packSummary})`,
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

    const auditActor: ActorAuditInfo = actor || { uid: actorId, name: 'Team / Owner', roleLabel: 'Panel' };
    void recordAuditLog({
      actor: auditActor,
      action: 'OFFLINE_SALE_CREATED',
      summary: `Offline POS sale ${result.saleNumber} for ₹${result.totalAmount.toFixed(2)} (${items.length} item(s))`,
      targetId: result.saleId,
      targetName: result.saleNumber,
    });
    void touchMemberLastActive(auditActor.uid);
    return result;
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'offlineSales');
  }
}



export async function saveProductWithAudit(params: {
  existingId?: string;
  actorId: string;
  actor?: ActorAuditInfo;
  name: string;
  description?: string;
  barcode?: string;
  otherDetails?: string;
  categoryId?: string;
  categoryName?: string;
  sellingPrice: number;
  purchaseCost?: number;
  stock?: number;
  stockEdited: boolean;
  lowStockThreshold?: number;
  unit?: Product['unit'];
  unitPrices?: ProductUnitOption[];
  imageUrl?: string;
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
    actor,
    name,
    description = '',
    barcode = '',
    otherDetails = '',
    categoryId = '',
    categoryName = '',
    sellingPrice,
    purchaseCost = 0,
    stock = 0,
    stockEdited,
    lowStockThreshold = 0,
    unit = 'Piece',
    unitPrices,
    imageUrl = '',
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

  const safeUnit: Product['unit'] = unit || 'Piece';
  const cleanedUnitPrices = sanitizeUnitOptions(unitPrices, safeUnit);
  const rawSell = Number(sellingPrice);
  const effectiveSellingPrice =
    Number.isFinite(rawSell) && rawSell > 0
      ? Number(rawSell.toFixed(2))
      : cleanedUnitPrices.length > 0
        ? cleanedUnitPrices[0].sellingPrice
        : 0;

  if (!Number.isFinite(effectiveSellingPrice) || effectiveSellingPrice <= 0) {
    throw new Error('Please enter a valid selling price greater than 0.');
  }

  const safeCost = Number.isFinite(Number(purchaseCost)) ? Number(purchaseCost) : 0;
  if (safeCost < 0) {
    throw new Error('Purchase price cannot be negative.');
  }

  const safeStock = Number.isFinite(Number(stock)) ? Number(stock) : 0;
  if (safeStock < 0) {
    throw new Error('Stock quantity cannot be negative.');
  }

  const safeLowStock = Number.isFinite(Number(lowStockThreshold)) ? Number(lowStockThreshold) : 0;
  if (safeLowStock < 0) {
    throw new Error('Low stock alert quantity cannot be negative.');
  }

  const trimmedCatId = categoryId.trim();
  const isValidCatId = /^[a-zA-Z0-9_-]{1,128}$/.test(trimmedCatId);
  const resolvedCategoryId = isValidCatId ? trimmedCatId : 'general';
  const resolvedCategoryName = (
    (isValidCatId ? categoryName.trim() : 'General') || 'General'
  ).slice(0, 60);
  const cleanBarcode = barcode.trim().slice(0, 80);
  const cleanOtherDetails = otherDetails.trim().slice(0, 500);
  const cleanDescription = description.trim().slice(0, 1000);
  const cleanImageUrl = imageUrl.trim();
  if (cleanImageUrl && !isValidImageUrlValue(cleanImageUrl, PRODUCT_IMAGE_MAX_DATA_URL_CHARS)) {
    throw new Error(
      'Selected product photo exceeds the safe Firestore image limit (max ~300 KB compressed) or uses an unsupported format. ' +
        'Please choose a smaller/cropped image or remove the photo.'
    );
  }
  const safeDisplayOrder =
    Number.isFinite(displayOrder) && displayOrder >= 0 ? Math.round(displayOrder) : 0;

  const id = existingId || generateDocumentId('prod');
  const path = `products/${id}`;

  const docPayloadForSizeCheck: Record<string, unknown> = {
    id,
    name: cleanName,
    description: cleanDescription,
    barcode: cleanBarcode,
    otherDetails: cleanOtherDetails,
    categoryId: resolvedCategoryId,
    categoryName: resolvedCategoryName,
    sellingPrice: effectiveSellingPrice,
    purchaseCost: Number(safeCost.toFixed(2)),
    stock: Number(safeStock.toFixed(3)),
    lowStockThreshold: Number(safeLowStock.toFixed(3)),
    unit: safeUnit,
    unitPrices: cleanedUnitPrices,
    imageUrl: cleanImageUrl,
    isPublished,
    isArchived: Boolean(isArchived),
    isFeatured: Boolean(isFeatured),
    displayOrder: safeDisplayOrder,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  validateFirestoreDocumentSize(
    docPayloadForSizeCheck,
    PRODUCT_DOC_SAFE_LIMIT_BYTES,
    'Product document',
    path
  );

  try {
    await runTransaction(db, async (tx) => {
      const prodRef = doc(db, 'products', id);

      if (existingId) {
        const snap = await tx.get(prodRef);
        if (!snap.exists()) {
          throw new Error('Product no longer exists.');
        }
        const existing = snap.data() as Product;
        const normalizedNewStock = Number(safeStock.toFixed(3));
        const shouldUpdateStock = stockEdited && Math.abs(normalizedNewStock - existing.stock) > 0.0001;
        const nextStock = shouldUpdateStock ? normalizedNewStock : existing.stock;

        if (nextStock < 0) {
          throw new Error('Stock cannot be negative.');
        }

        tx.update(prodRef, {
          name: cleanName,
          description: cleanDescription,
          barcode: cleanBarcode,
          otherDetails: cleanOtherDetails,
          categoryId: resolvedCategoryId,
          categoryName: resolvedCategoryName,
          sellingPrice: effectiveSellingPrice,
          purchaseCost: Number(safeCost.toFixed(2)),
          stock: nextStock,
          lowStockThreshold: Number(safeLowStock.toFixed(3)),
          unit: safeUnit,
          unitPrices: cleanedUnitPrices,
          imageUrl: cleanImageUrl,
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
            unit: safeUnit,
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
              message: `${cleanName} stock is now 0 ${safeUnit} (Stock Correction).`,
              productId: id,
              isRead: false,
              recipientRole: 'admin',
              createdAt: serverTimestamp(),
            });
          } else if (nextStock > 0 && nextStock <= safeLowStock && prev > safeLowStock) {
            const notifId = generateDocumentId('ntf');
            tx.set(doc(db, 'notifications', notifId), {
              id: notifId,
              type: 'low_stock',
              title: `Low Stock Alert: ${cleanName}`,
              message: `${cleanName} has only ${nextStock} ${safeUnit} left.`,
              productId: id,
              isRead: false,
              recipientRole: 'admin',
              createdAt: serverTimestamp(),
            });
          }
        }
      } else {
        const initialStock = Number(safeStock.toFixed(3));
        tx.set(prodRef, {
          id,
          name: cleanName,
          description: cleanDescription,
          barcode: cleanBarcode,
          otherDetails: cleanOtherDetails,
          categoryId: resolvedCategoryId,
          categoryName: resolvedCategoryName,
          sellingPrice: effectiveSellingPrice,
          purchaseCost: Number(safeCost.toFixed(2)),
          stock: initialStock,
          lowStockThreshold: Number(safeLowStock.toFixed(3)),
          unit: safeUnit,
          unitPrices: cleanedUnitPrices,
          imageUrl: cleanImageUrl,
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
            unit: safeUnit,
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

    // Verify with Firestore server that the product document actually exists
    const serverSnap = await getDocFromServer(doc(db, 'products', id));
    if (!serverSnap.exists()) {
      throw new Error('Firestore did not confirm the saved product document. Please retry.');
    }

    void previousImageUrl;
    void allProducts;

    const auditActor: ActorAuditInfo = actor || { uid: actorId, name: 'Team / Owner', roleLabel: 'Panel' };
    void recordAuditLog({
      actor: auditActor,
      action: existingId ? 'PRODUCT_UPDATED' : 'PRODUCT_CREATED',
      summary: `${existingId ? 'Updated' : 'Added'} product "${cleanName}" (₹${effectiveSellingPrice.toFixed(2)}/${safeUnit})`,
      targetId: id,
      targetName: cleanName,
    });
    void touchMemberLastActive(auditActor.uid);

    return id;
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw new Error(formatReadableFirebaseError(error));
    }
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function setProductAvailability(
  productId: string,
  isPublished: boolean,
  actor?: ActorAuditInfo,
  productName?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'products', productId), {
      isPublished,
      updatedAt: serverTimestamp(),
    });
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'PRODUCT_VISIBILITY_CHANGED',
        summary: `${isPublished ? 'Published' : 'Hid'} product "${productName || productId}"`,
        targetId: productId,
        targetName: productName,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function archiveOrRestoreProduct(
  productId: string,
  archive: boolean,
  restoreAsAvailable = true,
  actor?: ActorAuditInfo,
  productName?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'products', productId), {
      isArchived: archive,
      isPublished: archive ? false : restoreAsAvailable,
      updatedAt: serverTimestamp(),
    });
    if (actor) {
      void recordAuditLog({
        actor,
        action: archive ? 'PRODUCT_ARCHIVED' : 'PRODUCT_RESTORED',
        summary: `${archive ? 'Archived' : 'Restored'} product "${productName || productId}"`,
        targetId: productId,
        targetName: productName,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function updateProductImageOnly(params: {
  productId: string;
  imageUrl: string;
  onlyIfMissing?: boolean;
  actor?: ActorAuditInfo;
  productName?: string;
}): Promise<'updated' | 'skipped_existing'> {
  const { productId, imageUrl, onlyIfMissing = true, actor, productName } = params;
  const cleanImageUrl = imageUrl.trim();
  if (!cleanImageUrl) {
    throw new Error('Image URL is empty.');
  }
  if (!isValidImageUrlValue(cleanImageUrl, PRODUCT_IMAGE_MAX_DATA_URL_CHARS)) {
    throw new Error(
      'Prepared image exceeds the safe Firestore limit (~300 KB compressed) or uses an unsupported format.'
    );
  }

  try {
    const outcome = await runTransaction(db, async (tx) => {
      const prodRef = doc(db, 'products', productId);
      const snap = await tx.get(prodRef);
      if (!snap.exists()) {
        throw new Error('Product no longer exists.');
      }
      const existing = snap.data() as Product;
      if (onlyIfMissing && existing.imageUrl && existing.imageUrl.trim() !== '') {
        return 'skipped_existing' as const;
      }

      const candidateDoc: Record<string, unknown> = {
        ...existing,
        imageUrl: cleanImageUrl,
        updatedAt: new Date(),
      };
      validateFirestoreDocumentSize(
        candidateDoc,
        PRODUCT_DOC_SAFE_LIMIT_BYTES,
        'Product document',
        `products/${productId}`
      );

      tx.update(prodRef, {
        imageUrl: cleanImageUrl,
        updatedAt: serverTimestamp(),
      });
      return 'updated' as const;
    });

    if (outcome === 'updated' && actor) {
      void recordAuditLog({
        actor,
        action: 'PRODUCT_IMAGE_AUTO_ADDED',
        summary: `Added approved free image for "${productName || productId}"`,
        targetId: productId,
        targetName: productName,
      });
      void touchMemberLastActive(actor.uid);
    }
    return outcome;
  } catch (error) {
    if (error instanceof Error && !error.message.includes('Missing or insufficient permissions')) {
      throw new Error(formatReadableFirebaseError(error));
    }
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}



export async function verifyProductSafeToDelete(
  productId: string,
  orders?: Order[],
  offlineSales?: OfflineSale[]
): Promise<void> {
  if (orders?.some((o) => o.items.some((item) => item.productId === productId))) {
    throw new Error(
      'This product is linked to customer order history and cannot be permanently deleted. Archive it instead to preserve order records.'
    );
  }
  if (offlineSales?.some((s) => s.items.some((item) => item.productId === productId))) {
    throw new Error(
      'This product is linked to POS sales history and cannot be permanently deleted. Archive it instead to preserve invoices and reports.'
    );
  }

  try {
    const txSnap = await getDocs(
      query(
        collection(db, 'inventoryTransactions'),
        where('productId', '==', productId),
        limit(50)
      )
    );
    const hasSalesTx = txSnap.docs.some((d) => {
      const reason = d.data()?.reason;
      return reason === 'Online Order' || reason === 'Offline Sale';
    });
    if (hasSalesTx) {
      throw new Error(
        'Order or POS sale transactions exist for this product. Please archive it instead so historical records stay intact.'
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('archive it instead')) {
      throw err;
    }
  }
}

export async function permanentlyDeleteProduct(
  product: Product,
  allProducts?: Product[],
  actor?: ActorAuditInfo,
  options?: {
    orders?: Order[];
    offlineSales?: OfflineSale[];
    shopSettings?: ShopSettings;
  }
): Promise<void> {
  await verifyProductSafeToDelete(product.id, options?.orders, options?.offlineSales);

  try {
    await deleteDoc(doc(db, 'products', product.id));
    void allProducts;
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'PRODUCT_DELETED',
        summary: `Permanently deleted product "${product.name}"`,
        targetId: product.id,
        targetName: product.name,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${product.id}`);
  }
}

export async function batchSetProductsAvailability(
  targetProducts: Product[],
  isPublished: boolean,
  actor?: ActorAuditInfo
): Promise<number> {
  if (targetProducts.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const p of targetProducts) {
      batch.update(doc(db, 'products', p.id), {
        isPublished,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    if (actor) {
      void recordAuditLog({
        actor,
        action: isPublished ? 'PRODUCTS_BATCH_PUBLISHED' : 'PRODUCTS_BATCH_HIDDEN',
        summary: `${isPublished ? 'Published' : 'Hid'} ${targetProducts.length} product(s): ${targetProducts
          .map((p) => p.name)
          .slice(0, 4)
          .join(', ')}${targetProducts.length > 4 ? '...' : ''}`,
      });
      void touchMemberLastActive(actor.uid);
    }
    return targetProducts.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'products');
  }
}

export async function batchArchiveOrRestoreProducts(
  targetProducts: Product[],
  archive: boolean,
  restoreAsAvailable = true,
  actor?: ActorAuditInfo
): Promise<number> {
  if (targetProducts.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const p of targetProducts) {
      batch.update(doc(db, 'products', p.id), {
        isArchived: archive,
        isPublished: archive ? false : restoreAsAvailable,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    if (actor) {
      void recordAuditLog({
        actor,
        action: archive ? 'PRODUCTS_BATCH_ARCHIVED' : 'PRODUCTS_BATCH_RESTORED',
        summary: `${archive ? 'Archived' : 'Restored'} ${targetProducts.length} product(s): ${targetProducts
          .map((p) => p.name)
          .slice(0, 4)
          .join(', ')}${targetProducts.length > 4 ? '...' : ''}`,
      });
      void touchMemberLastActive(actor.uid);
    }
    return targetProducts.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'products');
  }
}

export async function batchPermanentlyDeleteProducts(
  targetProducts: Product[],
  options: {
    allProducts: Product[];
    orders?: Order[];
    offlineSales?: OfflineSale[];
    shopSettings?: ShopSettings;
    actor?: ActorAuditInfo;
  }
): Promise<number> {
  if (targetProducts.length === 0) return 0;

  for (const prod of targetProducts) {
    await verifyProductSafeToDelete(prod.id, options.orders, options.offlineSales);
  }

  const deletedIds = targetProducts.map((p) => p.id);
  try {
    const batch = writeBatch(db);
    for (const prod of targetProducts) {
      batch.delete(doc(db, 'products', prod.id));
    }
    await batch.commit();

    if (options.actor) {
      void recordAuditLog({
        actor: options.actor,
        action: 'PRODUCTS_BATCH_DELETED',
        summary: `Permanently deleted ${targetProducts.length} unused product(s): ${targetProducts
          .map((p) => p.name)
          .slice(0, 4)
          .join(', ')}${targetProducts.length > 4 ? '...' : ''}`,
      });
      void touchMemberLastActive(options.actor.uid);
    }
    return targetProducts.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'products');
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
  updates: { isPublished?: boolean; isFeatured?: boolean; displayOrder?: number },
  actor?: ActorAuditInfo,
  productName?: string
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
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'PRODUCT_CATALOG_UPDATED',
        summary: `Updated display metadata for "${productName || productId}"`,
        targetId: productId,
        targetName: productName,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function saveCategory(
  name: string,
  description: string,
  sortOrder: number,
  existingId?: string,
  actor?: ActorAuditInfo
): Promise<void> {
  const id = existingId || generateDocumentId('cat');
  const cleanName = name.trim().slice(0, 60);
  try {
    if (existingId) {
      await updateDoc(doc(db, 'categories', id), {
        name: cleanName,
        description: description.trim().slice(0, 240),
        sortOrder,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'categories', id), {
        id,
        name: cleanName,
        description: description.trim().slice(0, 240),
        sortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (actor) {
      void recordAuditLog({
        actor,
        action: existingId ? 'CATEGORY_UPDATED' : 'CATEGORY_CREATED',
        summary: `${existingId ? 'Updated' : 'Created'} category "${cleanName}"`,
        targetId: id,
        targetName: cleanName,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, `categories/${id}`);
  }
}

export async function updateCategoryAndSyncProducts(
  category: Category,
  newName: string,
  newDescription: string,
  products: Product[],
  actor?: ActorAuditInfo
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
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'CATEGORY_UPDATED',
        summary: `Updated category "${category.name}" -> "${cleanName}"`,
        targetId: category.id,
        targetName: cleanName,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `categories/${category.id}`);
  }
}

export async function reorderCategoriesBatch(
  orderedCategories: Category[],
  actor?: ActorAuditInfo
): Promise<void> {
  const batch = writeBatch(db);
  orderedCategories.forEach((cat, idx) => {
    batch.update(doc(db, 'categories', cat.id), {
      sortOrder: idx + 1,
      updatedAt: serverTimestamp(),
    });
  });
  try {
    await batch.commit();
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'CATEGORIES_REORDERED',
        summary: `Reordered ${orderedCategories.length} store categories`,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'categories');
  }
}

export async function deleteCategoryDoc(
  categoryId: string,
  actor?: ActorAuditInfo,
  categoryName?: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'categories', categoryId));
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'CATEGORY_DELETED',
        summary: `Deleted category "${categoryName || categoryId}"`,
        targetId: categoryId,
        targetName: categoryName,
      });
      void touchMemberLastActive(actor.uid);
    }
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
  actor?: ActorAuditInfo;
}): Promise<void> {
  const { existing, category, title, amount, expenseDate, note, actorId, actor } = params;
  const nowIso = new Date().toISOString();
  try {
    let targetId = existing?.id;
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
      targetId = id;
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

    const auditActor: ActorAuditInfo = actor || { uid: actorId, name: 'Team / Owner', roleLabel: 'Panel' };
    void recordAuditLog({
      actor: auditActor,
      action: existing ? 'EXPENSE_EDITED' : 'EXPENSE_CREATED',
      summary: `${existing ? 'Updated' : 'Recorded'} ${category} expense "${title.trim()}" (₹${amount.toFixed(2)})`,
      targetId,
      targetName: title.trim().slice(0, 120),
    });
    void touchMemberLastActive(auditActor.uid);
  } catch (error) {
    handleFirestoreError(error, existing ? OperationType.UPDATE : OperationType.CREATE, 'expenses');
  }
}

export async function softDeleteExpense(expense: Expense, actor?: ActorAuditInfo): Promise<void> {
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
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'EXPENSE_DELETED',
        summary: `Archived/deleted expense "${expense.title}" (₹${expense.amount.toFixed(2)})`,
        targetId: expense.id,
        targetName: expense.title,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `expenses/${expense.id}`);
  }
}

export async function saveShopSettings(
  settings: Omit<ShopSettings, 'id' | 'updatedAt'>,
  actor?: ActorAuditInfo
): Promise<void> {
  const cleanLogo = (settings.logoUrl || '').trim();
  const cleanProfile = (settings.profilePhotoUrl || '').trim();
  const cleanBanners = (settings.bannerImages || []).slice(0, 5).map((b) => b.trim());

  if (cleanLogo && !isValidImageUrlValue(cleanLogo, SHOP_ASSET_MAX_DATA_URL_CHARS)) {
    throw new Error('Shop logo image exceeds safe Firestore limit (~110 KB compressed). Please pick a smaller image.');
  }
  if (cleanProfile && !isValidImageUrlValue(cleanProfile, SHOP_ASSET_MAX_DATA_URL_CHARS)) {
    throw new Error('Shop profile photo exceeds safe Firestore limit (~110 KB compressed). Please pick a smaller image.');
  }
  for (let i = 0; i < cleanBanners.length; i += 1) {
    if (cleanBanners[i] && !isValidImageUrlValue(cleanBanners[i], SHOP_ASSET_MAX_DATA_URL_CHARS)) {
      throw new Error(`Banner #${i + 1} exceeds safe Firestore limit (~110 KB compressed). Please pick a smaller image.`);
    }
  }

  const payload = {
    id: 'store',
    ...settings,
    logoUrl: cleanLogo,
    profilePhotoUrl: cleanProfile,
    bannerImages: cleanBanners,
    updatedAt: serverTimestamp(),
  };

  validateFirestoreDocumentSize(
    { ...payload, updatedAt: new Date() },
    SHOP_DOC_SAFE_LIMIT_BYTES,
    'Shop customization document',
    'shopSettings/store'
  );

  try {
    await setDoc(doc(db, 'shopSettings', 'store'), payload);
    if (actor) {
      void recordAuditLog({
        actor,
        action: 'SHOP_SETTINGS_UPDATED',
        summary: `Updated store customization & settings for ${settings.shopName}`,
        targetId: 'store',
        targetName: settings.shopName,
      });
      void touchMemberLastActive(actor.uid);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'shopSettings/store');
  }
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
      description: 'Clean, soft-cooking everyday Miniket rice packed fresh at AAHAN SHOP & SAVE GROCERY.',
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
