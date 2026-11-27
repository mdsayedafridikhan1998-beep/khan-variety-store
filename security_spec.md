# Security Specification — KHAN VARIETY STORE

## 1. Data Invariants

1. **Role & Privilege Integrity**: Users cannot self-assign `role: "admin"` or clear `isBlocked: true` on their own `users/{userId}` document. Only the verified shop owner (`mdsayedafridikhan1998@gmail.com` with `email_verified == true` or `/admins/{uid}`) holds admin privileges.
2. **PII Isolation**: Customer profile documents (`users/{userId}`) contain phone numbers and emails and are strictly readable only by the profile owner or the verified shop owner.
3. **Catalog & Price Integrity**: Only the shop owner can create, edit prices (`sellingPrice`, `purchaseCost`), publish/hide, archive, or delete products and categories. Customers can only read published, non-archived products.
4. **Non-Negative Stock & Atomic Order Deduction**: Product stock can never become negative (`stock >= 0`). Customers can only decrement stock during order placement and can never arbitrarily increase stock.
5. **Payment & Delivery Enforcement**: Customer orders must be created with `deliveryMethod: "Shop Pickup Only"`, `paymentMethod: "Cash Only"`, `paymentStatus: "Unpaid"`, and `status: "Pending"`. Customers can only cancel an order while it is still `Pending`, and cannot mark orders as `Paid` or `Completed`.
6. **Immutable Audit Logs**: `inventoryTransactions` records cannot be modified or deleted once written. `offlineSales` and `expenses` are strictly restricted to the shop owner.
7. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must match `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Self-Admin Escalation (`users/{uid}`)**: `{ uid, fullName: "Attacker", mobile: "9999999999", role: "admin", isBlocked: false, ... }` -> Must return `PERMISSION_DENIED`.
2. **Unblock Self (`users/{uid}`)**: Update `{ isBlocked: false }` by a blocked customer -> Must return `PERMISSION_DENIED`.
3. **Cross-User PII Read (`users/{otherUid}`)**: Customer A reading Customer B's profile -> Must return `PERMISSION_DENIED`.
4. **Blanket User List (`users`)**: Customer listing `/users` collection -> Must return `PERMISSION_DENIED`.
5. **Customer Price Tampering (`products/{pid}`)**: Customer updating `{ sellingPrice: 1 }` -> Must return `PERMISSION_DENIED`.
6. **Customer Stock Inflation (`products/{pid}`)**: Customer updating `{ stock: 9999 }` -> Must return `PERMISSION_DENIED`.
7. **Negative Stock Write (`products/{pid}`)**: Setting `{ stock: -5 }` -> Must return `PERMISSION_DENIED`.
8. **Customer Marks Order Paid (`orders/{oid}`)**: Customer creating or updating order with `paymentStatus: "Paid"` -> Must return `PERMISSION_DENIED`.
9. **Customer Completes Own Order (`orders/{oid}`)**: Customer updating `status: "Completed"` -> Must return `PERMISSION_DENIED`.
10. **Shadow Ghost Field Injection (`orders/{oid}`)**: Customer creating order with extra `{ isFreeOverride: true }` -> Must return `PERMISSION_DENIED`.
11. **Customer Creates Offline POS Sale (`offlineSales/{sid}`)**: Non-admin writing to `/offlineSales` -> Must return `PERMISSION_DENIED`.
12. **Unverified Spoofed Admin (`products/{pid}`)**: User with matching email string but `email_verified: false` writing a product -> Must return `PERMISSION_DENIED`.
