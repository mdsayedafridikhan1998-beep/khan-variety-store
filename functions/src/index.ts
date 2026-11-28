import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';

initializeApp();

const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'ai-studio-de96b6e2-439e-420f-b8ee-9fb54296a325';
const OWNER_EMAIL = 'mdsayedafridikhan1998@gmail.com';

const db = getFirestore(DATABASE_ID);

type AuthContext = {
  uid: string;
  token?: { email?: string; email_verified?: boolean; phone_number?: string };
};

function assertSuperAdmin(auth?: AuthContext) {
  if (!auth) throw new HttpsError('unauthenticated', 'Authentication required.');
  if (auth.token?.email_verified !== true || auth.token?.email !== OWNER_EMAIL) {
    throw new HttpsError('permission-denied', 'Only the Super Admin can perform this action.');
  }
}

async function assertPermission(auth: AuthContext | undefined, permissionKey: string) {
  if (!auth) throw new HttpsError('unauthenticated', 'Authentication required.');
  if (auth.token?.email_verified === true && auth.token?.email === OWNER_EMAIL) {
    return;
  }
  const memberSnap = await db.collection('teamMembers').doc(auth.uid).get();
  if (!memberSnap.exists) {
    throw new HttpsError('permission-denied', 'Team access record not found.');
  }
  const data = memberSnap.data();
  if (!data || data.isActive !== true) {
    throw new HttpsError('permission-denied', 'Your team access has been disabled.');
  }
  if (data.permissions?.[permissionKey] !== true) {
    throw new HttpsError('permission-denied', `Missing required permission: ${permissionKey}.`);
  }
}

export const placeOrder = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Please sign in before placing an order.');
  }
  const uid = request.auth.uid;
  const { items, customerName, customerMobile, note } = request.data as {
    items: Array<{ productId: string; quantity: number; unitOptionId?: string }>;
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

      const unitList = Array.isArray(p.unitPrices) ? p.unitPrices : [];
      const matchedUnit =
        unitList.length > 0
          ? unitList.find((u: { id?: string }) => u?.id === reqItem.unitOptionId) || unitList[0]
          : {
              id: 'default',
              label: `1 ${p.unit || 'Piece'}`,
              unit: p.unit || 'Piece',
              sellingPrice: Number(p.sellingPrice) || 0,
              stockDeduct: 1,
            };

      const unitPrice = Number(matchedUnit.sellingPrice);
      const stockDeduct = Number(matchedUnit.stockDeduct) > 0 ? Number(matchedUnit.stockDeduct) : 1;
      const requiredStock = Number((reqItem.quantity * stockDeduct).toFixed(3));

      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new HttpsError('failed-precondition', `Invalid price configured for ${p.name}.`);
      }
      if (p.stock < requiredStock) {
        throw new HttpsError(
          'failed-precondition',
          `Insufficient stock for ${p.name}. Available: ${p.stock} ${p.unit}`
        );
      }
      const newStock = Number((p.stock - requiredStock).toFixed(3));
      const lineTotal = Number((unitPrice * reqItem.quantity).toFixed(2));
      const unitPurchaseCost = Number(((Number(p.purchaseCost) || 0) * stockDeduct).toFixed(2));
      totalAmount += lineTotal;

      orderItems.push({
        productId: p.id,
        productName: p.name,
        unit: matchedUnit.unit || p.unit,
        unitOptionId: matchedUnit.id || 'default',
        unitLabel: matchedUnit.label || `1 ${p.unit}`,
        stockDeduct,
        quantity: reqItem.quantity,
        sellingPrice: unitPrice,
        purchaseCost: unitPurchaseCost,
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
        reducedQuantity: requiredStock,
        newStock,
        reason: 'Online Order',
        note: `Customer pickup order (${matchedUnit.label || p.unit} × ${reqItem.quantity})`,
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
  const { productId, mode, quantity, reason, note } = request.data as {
    productId: string;
    mode: 'add' | 'reduce' | 'set';
    quantity: number;
    reason: string;
    note?: string;
  };

  if (mode === 'add') {
    await assertPermission(request.auth, 'addStock');
  } else if (mode === 'reduce') {
    await assertPermission(request.auth, 'reduceStock');
  } else {
    await assertPermission(request.auth, 'addStock');
    await assertPermission(request.auth, 'reduceStock');
  }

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
  await assertPermission(request.auth, 'manageOrders');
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

export const revokeTeamMember = onCall(async (request) => {
  assertSuperAdmin(request.auth);
  const { memberUid, mode } = request.data as { memberUid: string; mode: 'disable' | 'remove' };
  if (!memberUid || typeof memberUid !== 'string') {
    throw new HttpsError('invalid-argument', 'Valid memberUid is required.');
  }

  const memberRef = db.collection('teamMembers').doc(memberUid);
  const memberSnap = await memberRef.get();
  if (memberSnap.exists) {
    const inviteId = memberSnap.data()?.inviteId as string | undefined;
    const batch = db.batch();
    if (mode === 'remove') {
      batch.delete(memberRef);
      if (inviteId) {
        batch.delete(db.collection('teamInvites').doc(inviteId));
      }
    } else {
      batch.update(memberRef, { isActive: false, updatedAt: FieldValue.serverTimestamp() });
      if (inviteId) {
        batch.update(db.collection('teamInvites').doc(inviteId), {
          status: 'Disabled',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
    await batch.commit();
  }

  await getAuth().revokeRefreshTokens(memberUid);
  return { ok: true };
});

export const sendOrderPushNotification = onDocumentCreated(
  { document: 'notifications/{notificationId}', database: DATABASE_ID },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.recipientRole !== 'admin') return;

    const admins = await db.collection('users').where('role', '==', 'admin').get();
    const tokens = new Set<string>();
    admins.forEach((d) => {
      const token = d.data()?.fcmToken;
      if (typeof token === 'string' && token.length > 0) tokens.add(token);
    });

    const activeMembers = await db.collection('teamMembers').where('isActive', '==', true).get();
    for (const memberDoc of activeMembers.docs) {
      const m = memberDoc.data();
      if (m.permissions?.manageNotifications === true || m.permissions?.manageOrders === true) {
        const userSnap = await db.collection('users').doc(memberDoc.id).get();
        const token = userSnap.data()?.fcmToken;
        if (typeof token === 'string' && token.length > 0) tokens.add(token);
      }
    }

    const tokenList = Array.from(tokens);
    if (tokenList.length === 0) return;

    await getMessaging().sendEachForMulticast({
      tokens: tokenList,
      notification: {
        title: String(data.title || 'AAHAN SHOP APP'),
        body: String(data.message || 'New store activity.'),
      },
      data: {
        orderId: String(data.orderId || ''),
        type: String(data.type || 'system'),
      },
    });
  }
);
