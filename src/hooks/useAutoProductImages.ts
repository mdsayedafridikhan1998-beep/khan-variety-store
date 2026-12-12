import { useEffect, useMemo, useRef, useState } from 'react';
import type { Product } from '../types';
import {
  getDisplayCacheKeyForProductName,
  isAmbiguousProductImageQuery,
  resolveLoadableAutoImageForProduct,
  resolveProductImageSync,
} from '../lib/freeProductImages';

/**
 * Non-destructive client-side resolver that supplies verified free display images
 * for products whose Firestore `imageUrl` is empty.
 * - Never overwrites or alters `product.imageUrl` when already saved in Firestore.
 * - Dedupes lookups by grocery concept key so variants share 1 lightweight request.
 * - Paces external lookups gently to avoid Wikipedia/Wikimedia rate limits.
 * - Verifies each URL loads with naturalWidth > 0 before applying & caching.
 */
export function useAutoProductImages(products: Product[]): Record<string, string> {
  const [asyncResolvedByKey, setAsyncResolvedByKey] = useState<Record<string, string>>({});
  const attemptedKeysRef = useRef<Set<string>>(new Set());

  const syncMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of products) {
      if (p.isArchived) continue;
      if (p.imageUrl && p.imageUrl.trim()) {
        map[p.id] = p.imageUrl.trim();
        continue;
      }
      const key = getDisplayCacheKeyForProductName(p.name);
      if (key && asyncResolvedByKey[key]) {
        map[p.id] = asyncResolvedByKey[key];
        continue;
      }
      const syncUrl = resolveProductImageSync(p, products);
      if (syncUrl) {
        map[p.id] = syncUrl;
      }
    }
    return map;
  }, [products, asyncResolvedByKey]);

  useEffect(() => {
    const missingTargets: Array<{ key: string; sampleName: string; categoryName?: string }> = [];
    const seenKeys = new Set<string>();

    for (const p of products) {
      if (p.isArchived) continue;
      if (p.imageUrl && p.imageUrl.trim()) continue;

      const key = getDisplayCacheKeyForProductName(p.name);
      if (!key || seenKeys.has(key) || attemptedKeysRef.current.has(key)) continue;

      const currentSync = resolveProductImageSync(p, products);
      if (currentSync) continue;

      const analysis = isAmbiguousProductImageQuery(p.name, p.categoryName);
      if (analysis.ambiguous) {
        attemptedKeysRef.current.add(key);
        continue;
      }

      seenKeys.add(key);
      missingTargets.push({ key, sampleName: p.name, categoryName: p.categoryName });
    }

    if (missingTargets.length === 0) return;

    let cancelled = false;
    const run = async () => {
      const BATCH_SIZE = 3;
      for (let i = 0; i < missingTargets.length; i += BATCH_SIZE) {
        if (cancelled) return;
        const batch = missingTargets.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async ({ key, sampleName, categoryName }) => {
            attemptedKeysRef.current.add(key);
            try {
              const resolved = await resolveLoadableAutoImageForProduct(
                sampleName,
                products,
                categoryName
              );
              if (!cancelled && resolved?.url) {
                setAsyncResolvedByKey((prev) =>
                  prev[key] === resolved.url ? prev : { ...prev, [key]: resolved.url }
                );
              }
            } catch {
              // Keep bundled fallback or clean placeholder safely
            }
          })
        );
        if (i + BATCH_SIZE < missingTargets.length) {
          await new Promise((r) => setTimeout(r, 80));
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [products]);

  return syncMap;
}
