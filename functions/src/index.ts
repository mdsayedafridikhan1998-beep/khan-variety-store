import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';

initializeApp();

const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'ai-studio-de96b6e2-439e-420f-b8ee-9fb54296a325';
const OWNER_EMAIL = 'mdsayedafridikhan1998@gmail.com';

const db = getFirestore(DATABASE_ID);

function assertAdmin(auth?: { uid: string; token?: { email?: string; email_verified?: boolean } }) {
  if (!auth) throw new HttpsError('unauthenticated', 'Authentication required.');
  if (auth.token?.email_verified !== true || auth.token?.email !== OWNER_EMAIL) {
    throw new HttpsError('permission-denied', 'Only the authorized shop owner can perform this action.');
  }
}

export const placeOrder = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Please sign in before placing an order.');
  }
  const uid = request.auth.uid;
  const { items, customerName, customerMobile, note } = request.data as {
    items: Array<{ productId: string; quantity: number }>;
    customerName: string;
    customerMobile: string;
    note?: string;
  };

  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new HttpsError('invalid-argument', 'Order must include between 1 and 50 items.');
  }

  return db.runTransaction(async (tx) => {
    const userSnap = await tx.get(db.collection('users').doc(uid));
    if (userSnap.exists && userSnap.data()?.isBlocked === true) {
      throw new HttpsError('permission-denied', 'Your account has been restricted by the store.');
    }

    let totalAmount = 0;
    const orderItems: Array<Record<string, unknown>> = [];

    for (const reqItem of items) {
      if (!reqItem.productId || typeof reqItem.quantity !== 'number' || reqItem.quantity <= 0) {
        throw new HttpsError('invalid-argument', 'Invalid order item quantity.');
      }
      const prodRef = db.collection('products').doc(reqItem.productId);
      const prodSnap = await tx.get(prodRef);
      if (!prodSnap.exists) {
        throw new HttpsError('not-found', `Product ${reqItem.productId} not found.`);
      }
      const p = prodSnap.data()!;
      if (!p.isPublished || p.isArchived) {
        throw new HttpsError('failed-precondition', `${p.name} is currently unavailable.`);
      }
      if (p.stock < reqItem.quantity) {
        throw new HttpsError('failed-precondition', `Insufficient stock for ${p.name}. Available: ${p.stock}`);
      }
      const newStock = Number((p.stock - reqItem.quantity).toFixed(3));
      const lineTotal = Number((p.sellingPrice * reqItem.quantity).toFixed(2));
      totalAmount += lineTotal;

      orderItems.push({
        productId: p.id,
        productName: p.name,
        unit: p.unit,
        quantity: reqItem.quantity,
        sellingPrice: p.sellingPrice,
        purchaseCost: p.purchaseCost,
        lineTotal,
      });

      tx.update(prodRef, { stock: newStock, updatedAt: FieldValue.serverTimestamp() });

      const invRef = db.collection('inventoryTransactions').doc();
      tx.set(invRef, {
        id: invRef.id,
        productId: p.id,
        productName: p.name,
        unit: p.unit,
        previousStock: p.stock,
        addedQuantity: 0,
        reducedQuantity: reqItem.quantity,
        newStock,
        reason: 'Online Order',
        note: 'Customer pickup order',
        actorId: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    const orderRef = db.collection('orders').doc();
    const now = new Date();
    const orderNumber = `KVS-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

    tx.set(orderRef, {
      id: orderRef.id,
      orderNumber,
      customerId: uid,
      customerName,
      customerMobile,
      items: orderItems,
      totalAmount: Number(totalAmount.toFixed(2)),
      deliveryMethod: 'Shop Pickup Only',
      paymentMethod: 'Cash Only',
      paymentStatus: 'Unpaid',
      status: 'Pending',
      restocked: false,
      note: note || '',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const notifRef = db.collection('notifications').doc();
    tx.set(notifRef, {
      id: notifRef.id,
      type: 'new_order',
      title: `New Order ${orderNumber}`,
      message: `${customerName} placed a pickup order for ₹${totalAmount.toFixed(2)}`,
      orderId: orderRef.id,
      orderNumber,
      customerName,
      totalAmount: Number(totalAmount.toFixed(2)),
      isRead: false,
      recipientRole: 'admin',
      createdAt: FieldValue.serverTimestamp(),
    });

    return { orderId: orderRef.id, orderNumber, totalAmount };
  });
});

export const adjustStock = onCall(async (request) => {
  assertAdmin(request.auth);
  const { productId, mode, quantity, reason, note } = request.data as {
    productId: string;
    mode: 'add' | 'reduce' | 'set';
    quantity: number;
    reason: string;
    note?: string;
  };
  if (typeof quantity !== 'number' || quantity < 0) {
    throw new HttpsError('invalid-argument', 'Quantity must be non-negative.');
  }

  return db.runTransaction(async (tx) => {
    const prodRef = db.collection('products').doc(productId);
    const snap = await tx.get(prodRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Product not found.');
    const p = snap.data()!;
    const prev = p.stock as number;
    let next = prev;
    let added = 0;
    let reduced = 0;

    if (mode === 'add') {
      added = quantity;
      next = prev + quantity;
    } else if (mode === 'reduce') {
      reduced = quantity;
      next = prev - quantity;
    } else {
      next = quantity;
      if (next >= prev) added = next - prev;
      else reduced = prev - next;
    }

    if (next < 0) throw new HttpsError('failed-precondition', 'Stock cannot be negative.');

    tx.update(prodRef, { stock: next, updatedAt: FieldValue.serverTimestamp() });
    const invRef = db.collection('inventoryTransactions').doc();
    tx.set(invRef, {
      id: invRef.id,
      productId: p.id,
      productName: p.name,
      unit: p.unit,
      previousStock: prev,
      addedQuantity: added,
      reducedQuantity: reduced,
      newStock: next,
      reason,
      note: note || '',
      actorId: request.auth!.uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { previousStock: prev, newStock: next };
  });
});

export const confirmOrderPayment = onCall(async (request) => {
  assertAdmin(request.auth);
  const { orderId, completeOrder } = request.data as { orderId: string; completeOrder?: boolean };

  const orderRef = db.collection('orders').doc(orderId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new HttpsError('not-found', 'Order not found.');
    const updates: Record<string, unknown> = {
      paymentStatus: 'Paid',
      paidAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (completeOrder) {
      updates.status = 'Completed';
      updates.completedAt = FieldValue.serverTimestamp();
    }
    tx.update(orderRef, updates);
  });
  return { ok: true };
});

export const sendOrderPushNotification = onDocumentCreated(
  { document: 'notifications/{notificationId}', database: DATABASE_ID },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.recipientRole !== 'admin') return;

    const admins = await db.collection('users').where('role', '==', 'admin').get();
    const tokens: string[] = [];
    admins.forEach((d) => {
      const token = d.data()?.fcmToken;
      if (typeof token === 'string' && token.length > 0) tokens.push(token);
    });
    if (tokens.length === 0) return;

    await getMessaging().sendEachForMulticast({
      tokens,
      notification: {
        title: String(data.title || 'KHAN VARIETY STORE'),
        body: String(data.message || 'New store activity.'),
      },
      data: {
        orderId: String(data.orderId || ''),
        type: String(data.type || 'system'),
      },
    });
  }
);
