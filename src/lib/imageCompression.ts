export const FIRESTORE_HARD_DOC_LIMIT_BYTES = 1_048_576; // 1 MiB
export const PRODUCT_DOC_SAFE_LIMIT_BYTES = 780_000; // ~268 KB safety buffer below 1 MiB
export const PRODUCT_IMAGE_MAX_BINARY_BYTES = 300 * 1024; // 300 KB raw binary target
export const PRODUCT_IMAGE_MAX_DATA_URL_CHARS = 412_000; // Base64 string budget for <=300 KB image

export const SHOP_DOC_SAFE_LIMIT_BYTES = 850_000; // ~198 KB safety buffer below 1 MiB
export const SHOP_ASSET_MAX_BINARY_BYTES = 110 * 1024; // ~110 KB raw binary target per shop asset
export const SHOP_ASSET_MAX_DATA_URL_CHARS = 154_000; // Up to 5 banners + logo + profile fits <850 KB

export const MAX_IMAGE_INPUT_FILE_BYTES = 20 * 1024 * 1024; // 20 MB client input limit

export interface CompressedImageResult {
  dataUrl: string;
  dataUrlChars: number;
  binaryBytes: number;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
}

const utf8Encoder = new TextEncoder();

function utf8ByteLength(str: string): number {
  return utf8Encoder.encode(str).length;
}

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(file.name);
}

export function isValidImageUrlValue(url: string, maxChars = PRODUCT_IMAGE_MAX_DATA_URL_CHARS): boolean {
  if (typeof url !== 'string' || url.length > maxChars) return false;
  if (url === '' || url === '/icon.svg') return true;
  if (url.startsWith('/src/assets/')) return true;
  if (url.startsWith('https://')) return true;
  return /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function estimateBase64BinaryBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return 0;
  const b64 = dataUrl.slice(commaIdx + 1);
  if (!b64) return 0;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

/**
 * Estimates Firestore document storage bytes using Google Cloud Firestore's
 * official document size rules (document name + field names + typed values).
 */
export function estimateFirestoreValueBytes(value: unknown): number {
  if (value === null || value === undefined) return 1;
  if (typeof value === 'boolean') return 1;
  if (typeof value === 'number') return 8;
  if (typeof value === 'string') return utf8ByteLength(value) + 1;
  if (value instanceof Date) return 8;
  if (Array.isArray(value)) {
    let sum = 0;
    for (const item of value) {
      sum += estimateFirestoreValueBytes(item);
    }
    return sum;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    // Detect Firestore Timestamp-like / FieldValue sentinel objects safely
    if (
      typeof (record as { seconds?: unknown }).seconds === 'number' &&
      typeof (record as { nanoseconds?: unknown }).nanoseconds === 'number'
    ) {
      return 8;
    }
    if (typeof (record as { _methodName?: unknown })._methodName === 'string') {
      // serverTimestamp() sentinel resolves to an 8-byte Timestamp on server
      return 8;
    }
    let total = 0;
    for (const [k, v] of Object.entries(record)) {
      if (v === undefined) continue;
      total += utf8ByteLength(k) + 1 + estimateFirestoreValueBytes(v);
    }
    return total;
  }
  return 8;
}

export function estimateFirestoreDocumentBytes(
  docData: Record<string, unknown>,
  documentPath = 'collection/document_id_placeholder'
): number {
  const segments = documentPath.split('/').filter(Boolean);
  let nameBytes = 16;
  for (const seg of segments) {
    nameBytes += utf8ByteLength(seg) + 1;
  }
  // 32 additional bytes for Firestore document storage overhead
  return nameBytes + 32 + estimateFirestoreValueBytes(docData);
}

export function validateFirestoreDocumentSize(
  docData: Record<string, unknown>,
  safeLimitBytes: number,
  docLabel: string,
  documentPath?: string
): number {
  const estimatedBytes = estimateFirestoreDocumentBytes(docData, documentPath);
  if (estimatedBytes >= FIRESTORE_HARD_DOC_LIMIT_BYTES || estimatedBytes > safeLimitBytes) {
    const estimatedKb = Math.ceil(estimatedBytes / 1024);
    const limitKb = Math.floor(safeLimitBytes / 1024);
    throw new Error(
      `${docLabel} size (${estimatedKb} KB) exceeds the safe Firestore limit (${limitKb} KB max to stay safely under 1 MiB). ` +
        'Please pick a smaller/cropped photo or remove an extra image before saving.'
    );
  }
  return estimatedBytes;
}

async function decodeImageSource(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width || 800,
        height: bitmap.height || 800,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below if createImageBitmap fails on a browser/format
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Could not read the selected photo. Please try a JPG, PNG, or WebP image.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width || 800,
      height: img.naturalHeight || img.height || 800,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function encodeCanvasCandidate(
  canvas: HTMLCanvasElement,
  mimeType: 'image/webp' | 'image/jpeg',
  quality: number
): string | null {
  try {
    const url = canvas.toDataURL(mimeType, quality);
    if (!url.startsWith(`data:${mimeType};base64,`)) {
      // Some browsers silently fall back to image/png if image/webp is unsupported
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export async function compressImageToFreeDataUrl(
  file: File,
  options?: {
    target?: 'product' | 'shop';
    onProgress?: (pct: number) => void;
  }
): Promise<CompressedImageResult> {
  if (!isSupportedImageFile(file)) {
    throw new Error('Please select a valid photo (JPG, PNG, or WebP).');
  }
  if (file.size > MAX_IMAGE_INPUT_FILE_BYTES) {
    throw new Error('Selected photo is larger than 20 MB. Please choose a smaller image.');
  }
  if (typeof document === 'undefined') {
    throw new Error('Image compression is only available in a browser environment.');
  }

  const target = options?.target || 'product';
  const maxBinaryBytes =
    target === 'shop' ? SHOP_ASSET_MAX_BINARY_BYTES : PRODUCT_IMAGE_MAX_BINARY_BYTES;
  const maxDataUrlChars =
    target === 'shop' ? SHOP_ASSET_MAX_DATA_URL_CHARS : PRODUCT_IMAGE_MAX_DATA_URL_CHARS;

  const dimensionLadder = target === 'shop' ? [900, 720, 560, 420] : [900, 720, 580, 460, 360];
  const qualityLadder = target === 'shop' ? [0.78, 0.65, 0.52, 0.4] : [0.82, 0.72, 0.62, 0.5, 0.38];

  options?.onProgress?.(15);
  const decoded = await decodeImageSource(file);

  try {
    options?.onProgress?.(40);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable to compress this photo.');
    }

    let smallestCandidate: CompressedImageResult | null = null;
    const totalAttempts = dimensionLadder.length * qualityLadder.length;
    let attemptIndex = 0;

    for (const maxSide of dimensionLadder) {
      const scale = Math.min(1, maxSide / Math.max(decoded.width, decoded.height, 1));
      const width = Math.max(1, Math.round(decoded.width * scale));
      const height = Math.max(1, Math.round(decoded.height * scale));

      canvas.width = width;
      canvas.height = height;
      // Paint clean white backdrop so PNG/WebP transparency stays crisp in JPEG/WebP
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      decoded.draw(ctx, width, height);

      for (const quality of qualityLadder) {
        attemptIndex += 1;
        options?.onProgress?.(Math.min(92, 40 + Math.round((attemptIndex / totalAttempts) * 50)));

        const webpUrl = encodeCanvasCandidate(canvas, 'image/webp', quality);
        const jpegUrl = encodeCanvasCandidate(canvas, 'image/jpeg', quality);

        const candidates: Array<{ mimeType: 'image/webp' | 'image/jpeg'; url: string }> = [];
        if (webpUrl) candidates.push({ mimeType: 'image/webp', url: webpUrl });
        if (jpegUrl) candidates.push({ mimeType: 'image/jpeg', url: jpegUrl });

        candidates.sort((a, b) => a.url.length - b.url.length);

        for (const cand of candidates) {
          const binaryBytes = estimateBase64BinaryBytes(cand.url);
          const result: CompressedImageResult = {
            dataUrl: cand.url,
            dataUrlChars: cand.url.length,
            binaryBytes,
            mimeType: cand.mimeType,
            width,
            height,
          };
          if (!smallestCandidate || result.dataUrlChars < smallestCandidate.dataUrlChars) {
            smallestCandidate = result;
          }
          if (binaryBytes <= maxBinaryBytes && cand.url.length <= maxDataUrlChars) {
            options?.onProgress?.(100);
            return result;
          }
        }
      }
    }

    const bestKb = smallestCandidate ? Math.ceil(smallestCandidate.binaryBytes / 1024) : 0;
    const targetKb = Math.floor(maxBinaryBytes / 1024);
    throw new Error(
      `Compressed photo is still too large (${bestKb} KB, safe limit is ${targetKb} KB). ` +
        'Please crop or choose a smaller photo so it saves safely within Firestore limits.'
    );
  } finally {
    decoded.cleanup();
  }
}
