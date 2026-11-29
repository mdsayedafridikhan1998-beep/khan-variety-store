// Payload-First Security TDD specification checks for KHAN VARIETY STORE
// Validates the Dirty Dozen payloads against Firestore Security Rules invariants.

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Customer attempts self-escalation to admin role',
    collection: 'users/attackerUid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attackerUid', fullName: 'Attacker', mobile: '9999999999', role: 'admin', isBlocked: false },
  },
  {
    id: 2,
    name: 'Blocked customer attempts to unblock themselves',
    collection: 'users/blockedUid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { isBlocked: false },
  },
  {
    id: 3,
    name: 'Customer A attempts to read Customer B PII profile',
    collection: 'users/customerBUid',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Customer attempts blanket list on users collection',
    collection: 'users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Customer attempts to lower product sellingPrice',
    collection: 'products/prod_rice_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { sellingPrice: 1 },
  },
  {
    id: 6,
    name: 'Customer attempts to increase product stock',
    collection: 'products/prod_rice_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { stock: 999 },
  },
  {
    id: 7,
    name: 'Write attempts negative product stock',
    collection: 'products/prod_rice_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { stock: -5 },
  },
  {
    id: 8,
    name: 'Customer attempts to create order pre-marked as Paid',
    collection: 'orders/order_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { paymentStatus: 'Paid', status: 'Pending' },
  },
  {
    id: 9,
    name: 'Customer attempts to mark own order as Completed',
    collection: 'orders/order_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'Completed' },
  },
  {
    id: 10,
    name: 'Customer injects ghost field into order document',
    collection: 'orders/order_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { isFreeOverride: true },
  },
  {
    id: 11,
    name: 'Customer attempts to write to offlineSales POS ledger',
    collection: 'offlineSales/sale_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { totalAmount: 100 },
  },
  {
    id: 12,
    name: 'Unverified email user spoofing admin email attempts product write',
    collection: 'products/prod_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { name: 'Spoofed Item', sellingPrice: 10 },
  },
  {
    id: 13,
    name: 'Product imageUrl injects unsafe data:text/html scheme instead of compressed image',
    collection: 'products/prod_xss',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { name: 'Bad Image', sellingPrice: 20, imageUrl: 'data:text/html;base64,PHNjcmlwdD4=' },
  },
];
