import {
  PRODUCT_UNITS,
  type CartItem,
  type Product,
  type ProductUnit,
  type ProductUnitOption,
} from '../types';

export function suggestStockDeduction(
  packSize: number,
  packUnit: ProductUnit,
  baseUnit: ProductUnit
): number {
  if (!Number.isFinite(packSize) || packSize <= 0) return 1;
  if (packUnit === baseUnit) return Number(packSize.toFixed(4));
  if (baseUnit === 'KG' && packUnit === 'Gram') return Number((packSize / 1000).toFixed(4));
  if (baseUnit === 'Gram' && packUnit === 'KG') return Number((packSize * 1000).toFixed(4));
  if (baseUnit === 'Litre' && packUnit === 'ML') return Number((packSize / 1000).toFixed(4));
  if (baseUnit === 'ML' && packUnit === 'Litre') return Number((packSize * 1000).toFixed(4));
  if (baseUnit === 'Dozen' && packUnit === 'Piece') return Number((packSize / 12).toFixed(4));
  if (baseUnit === 'Piece' && packUnit === 'Dozen') return Number((packSize * 12).toFixed(4));
  return 1;
}

export function sanitizeUnitOptions(
  options: ProductUnitOption[] | undefined,
  baseUnit: ProductUnit
): ProductUnitOption[] {
  if (!Array.isArray(options) || options.length === 0) return [];
  const validUnits = new Set<string>(PRODUCT_UNITS);
  const cleaned: ProductUnitOption[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < options.length && cleaned.length < 12; i += 1) {
    const raw = options[i];
    if (!raw || typeof raw !== 'object') continue;
    const unit: ProductUnit = validUnits.has(raw.unit) ? raw.unit : baseUnit;
    const packSize = Number(raw.packSize);
    const safePackSize = Number.isFinite(packSize) && packSize > 0 ? Number(packSize.toFixed(3)) : 1;
    const sellingPrice = Number(raw.sellingPrice);
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) continue;

    const rawDeduct = Number(raw.stockDeduct);
    const stockDeduct =
      Number.isFinite(rawDeduct) && rawDeduct > 0
        ? Number(rawDeduct.toFixed(4))
        : suggestStockDeduction(safePackSize, unit, baseUnit);

    const label = (raw.label || `${safePackSize} ${unit}`).trim().slice(0, 40);
    if (!label) continue;

    let id = (raw.id || `u_${i + 1}_${safePackSize}_${unit}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48);
    if (!id || seenIds.has(id)) {
      id = `unit_${i + 1}_${cleaned.length + 1}`;
    }
    seenIds.add(id);

    cleaned.push({
      id,
      label,
      unit,
      packSize: safePackSize,
      sellingPrice: Number(sellingPrice.toFixed(2)),
      stockDeduct,
    });
  }

  return cleaned;
}

export function getEffectiveProductUnitOptions(product: Product): ProductUnitOption[] {
  const sanitized = sanitizeUnitOptions(product.unitPrices, product.unit || 'Piece');
  if (sanitized.length > 0) return sanitized;
  return [
    {
      id: 'default',
      label: `1 ${product.unit || 'Piece'}`,
      unit: product.unit || 'Piece',
      packSize: 1,
      sellingPrice: Number(product.sellingPrice) || 0,
      stockDeduct: 1,
    },
  ];
}

export function resolveProductUnitSelection(
  product: Product,
  requestedOptionId?: string
): ProductUnitOption {
  const options = getEffectiveProductUnitOptions(product);
  if (requestedOptionId) {
    const found = options.find((opt) => opt.id === requestedOptionId);
    if (found) return found;
  }
  return options[0];
}

export function getMaxPurchasablePacks(stock: number, option: ProductUnitOption): number {
  if (!Number.isFinite(stock) || stock <= 0) return 0;
  const deduct = Number(option.stockDeduct);
  if (!Number.isFinite(deduct) || deduct <= 0) return 0;
  return Math.max(0, Math.floor((stock + 1e-6) / deduct));
}

export function getCartItemKey(
  productId: string,
  selectedUnit?: ProductUnitOption | string
): string {
  const unitId =
    typeof selectedUnit === 'string'
      ? selectedUnit || 'default'
      : selectedUnit?.id || 'default';
  return `${productId}::${unitId}`;
}

export function computeCartSubtotal(cart: CartItem[]): number {
  const total = cart.reduce((sum, item) => {
    const unitOpt = resolveProductUnitSelection(item.product, item.selectedUnit?.id);
    return sum + unitOpt.sellingPrice * item.quantity;
  }, 0);
  return Number(total.toFixed(2));
}

export function formatReadableFirebaseError(err: unknown): string {
  if (!err) return 'Something went wrong. Please try again.';
  const raw = err instanceof Error ? err.message : String(err);
  const trimmed = raw.trim();

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      const inner = parsed.error || trimmed;
      if (
        inner.includes('Missing or insufficient permissions') ||
        inner.includes('permission-denied')
      ) {
        return `Database permission denied${parsed.path ? ` (${parsed.path})` : ''}. Please sign in with the Shop Owner account (mdsayedafridikhan1998@gmail.com) or an active Team Member account with permission.`;
      }
      if (inner.includes('Quota exceeded') || inner.includes('resource-exhausted')) {
        return 'Firestore free daily quota was reached. Please wait or upgrade the Firebase plan.';
      }
      return inner;
    } catch {
      // Fall through to raw message checks
    }
  }

  if (
    trimmed.includes('Missing or insufficient permissions') ||
    trimmed.includes('permission-denied')
  ) {
    return 'Permission denied by Firestore rules. Please sign in as the Shop Owner or an authorized Team Member.';
  }
  if (trimmed.includes('Quota exceeded') || trimmed.includes('resource-exhausted')) {
    return 'Firestore free daily quota was reached. Please wait or check your Firebase project quota.';
  }
  return trimmed;
}
