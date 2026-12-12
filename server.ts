import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { extractBilingualSearchTokens } from './src/lib/bengaliNormalizer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = 'gemini-4-hydrogen';

interface CatalogSummaryItem {
  id: string;
  name: string;
  categoryName: string;
  sellingPrice: number;
  unit: string;
  stock: number;
  description?: string;
  otherDetails?: string;
  unitPrices?: Array<{
    id: string;
    label: string;
    sellingPrice: number;
    stockDeduct: number;
  }>;
}

interface AssistantHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw Object.assign(
      new Error('GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.'),
      { statusCode: 503 }
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash';

function extractGeminiError(err: unknown): { status: number; message: string } {
  const raw = err as { status?: number; statusCode?: number; message?: string };
  let msg = raw?.message || 'Unable to reach AI Shopping Assistant right now.';
  try {
    if (msg.trim().startsWith('{')) {
      const parsed = JSON.parse(msg) as { error?: { message?: string; code?: number } };
      if (parsed?.error?.message) {
        msg = parsed.error.message;
      }
    }
  } catch {
    // Keep original message
  }
  const status =
    typeof raw?.statusCode === 'number'
      ? raw.statusCode
      : typeof raw?.status === 'number'
        ? raw.status
        : msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand')
          ? 503
          : msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
            ? 429
            : msg.includes('403') || msg.includes('PERMISSION_DENIED')
              ? 403
              : msg.includes('400') || msg.includes('API_KEY_INVALID')
                ? 400
                : 500;
  return { status, message: msg };
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0]
) {
  try {
    return await ai.models.generateContent(params);
  } catch (err) {
    const { status } = extractGeminiError(err);
    if ((status === 503 || status === 404 || status === 429) && params.model !== GEMINI_FALLBACK_MODEL) {
      return await ai.models.generateContent({
        ...params,
        model: GEMINI_FALLBACK_MODEL,
      });
    }
    throw err;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Allow cross-origin calls from Capacitor / hosted frontend if pointed to this server
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    res.json({
      ok: true,
      geminiConfigured: Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY'),
      model: GEMINI_MODEL,
    });
  });

  const ALLOWED_FREE_IMAGE_HOSTS = new Set([
    'upload.wikimedia.org',
    'thumb.wikimedia.org',
    'images.openfoodfacts.org',
    'static.openfoodfacts.org',
    'www.themealdb.com',
  ]);

  app.get('/api/free-image-proxy', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Missing image url parameter.' });
        return;
      }

      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        res.status(400).json({ error: 'Invalid image URL.' });
        return;
      }

      if (parsed.protocol !== 'https:' || !ALLOWED_FREE_IMAGE_HOSTS.has(parsed.hostname)) {
        res.status(403).json({ error: 'Image host is not in the free public media allowlist.' });
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        headers: { 'User-Agent': 'AahanShopApp/1.0 (Free Grocery Image Cache)' },
      });
      clearTimeout(timer);

      if (!upstream.ok) {
        res.status(upstream.status).json({ error: `Upstream returned ${upstream.status}` });
        return;
      }

      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) {
        res.status(415).json({ error: 'Upstream resource is not an image.' });
        return;
      }

      const contentLength = Number(upstream.headers.get('content-length') || 0);
      if (contentLength > 6 * 1024 * 1024) {
        res.status(413).json({ error: 'Image file too large.' });
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > 6 * 1024 * 1024) {
        res.status(413).json({ error: 'Image file too large.' });
        return;
      }

      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).json({ error: 'Failed to fetch free product image.' });
    }
  });

  app.post('/api/ai-assistant', async (req, res) => {
    try {
      const {
        query,
        history = [],
        shopName = 'AAHAN SHOP & SAVE GROCERY',
        currencySymbol = '₹',
        isOpen = true,
        catalog = [],
      } = req.body as {
        query?: string;
        history?: AssistantHistoryTurn[];
        shopName?: string;
        currencySymbol?: string;
        isOpen?: boolean;
        catalog?: CatalogSummaryItem[];
      };

      const cleanQuery = typeof query === 'string' ? query.trim().slice(0, 600) : '';
      if (!cleanQuery) {
        res.status(400).json({ error: 'Please enter a shopping question or grocery list.' });
        return;
      }

      const safeCatalog = Array.isArray(catalog) ? catalog.slice(0, 120) : [];
      const catalogById = new Map<string, CatalogSummaryItem>();
      const compactCatalogLines = safeCatalog.map((item) => {
        catalogById.set(item.id, item);
        const aliases = extractBilingualSearchTokens(
          `${item.name} ${item.categoryName} ${item.description || ''} ${item.otherDetails || ''}`
        )
          .slice(0, 8)
          .join(', ');
        const packInfo =
          Array.isArray(item.unitPrices) && item.unitPrices.length > 0
            ? item.unitPrices
                .map((u) => `[unitId:${u.id}] ${u.label}=${currencySymbol}${u.sellingPrice}`)
                .join('; ')
            : `1 ${item.unit}=${currencySymbol}${item.sellingPrice}`;
        return `- id:${item.id} | name:${item.name} | cat:${item.categoryName} | stock:${item.stock} ${item.unit} | packs:${packInfo}${aliases ? ` | tags:${aliases}` : ''}`;
      });

      const recentHistory = Array.isArray(history)
        ? history
            .slice(-6)
            .map((h) => `${h.role === 'user' ? 'Customer' : 'Assistant'}: ${String(h.text || '').slice(0, 300)}`)
            .join('\n')
        : '';

      const ai = getGeminiClient();

      const systemInstruction = `You are the friendly bilingual (English, Bengali / বাংলা, and Banglish) Shopping Assistant for "${shopName}" (Shop Pickup Only, Cash Only).
Rules:
1. Understand queries written in English, Bengali script (বাংলা), or Romanized Bengali (Banglish, e.g., "Amake alu dekhao", "Amake dudh dekhao", "কম দামের সাবান দেখাও", "sorsher tel", "miniket chal", "moshur dal", "chini", "lobon").
2. ONLY recommend products that actually exist in the STORE CATALOG below and have stock > 0. Never invent product IDs, prices, or unavailable items.
3. If the customer asks for a product that is out of stock (stock <= 0) or not present in the STORE CATALOG, clearly explain that it is currently unavailable and suggest similar available products from the catalog if any exist.
4. Reply in the customer's preferred or query language (Bengali script when query is Bengali or UI language is Bengali, clear English when query is English, or friendly Banglish/Bengali). Keep replies concise (2-4 sentences).
5. If the customer asks for a low-price / budget option (e.g. "কম দামের সাবান দেখাও", "under ₹200"), prioritize the lowest-priced matching in-stock items first.
6. NEVER place or finalize an order on behalf of the customer. Only suggest products they can add to their pickup cart.
7. When a product has multiple packs in "packs:", pick the best matching "unitId" from "[unitId:...]" if specified, or leave unitOptionId empty to use the default pack.`;

      const prompt = `${recentHistory ? `CONVERSATION HISTORY:\n${recentHistory}\n\n` : ''}STORE CATALOG (${safeCatalog.length} items):
${compactCatalogLines.join('\n') || '(No products listed yet)'}

CUSTOMER MESSAGE:
${cleanQuery}`;

      const response = await generateWithFallback(ai, {
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'Helpful customer-facing answer in the customer language (Bengali, Banglish, or English).',
              },
              detectedLanguage: {
                type: Type.STRING,
                description: 'One of en, bn, or banglish.',
              },
              normalizedTerms: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Normalized English and Bengali product search terms extracted from the request.',
              },
              recommendedItems: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    productId: { type: Type.STRING },
                    unitOptionId: { type: Type.STRING },
                    quantity: { type: Type.INTEGER },
                    reason: { type: Type.STRING },
                  },
                  required: ['productId', 'quantity', 'reason'],
                },
                description: 'Up to 8 in-stock products from the catalog matching the request.',
              },
              followUpSuggestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 3 short follow-up prompt ideas.',
              },
            },
            required: ['reply', 'detectedLanguage', 'normalizedTerms', 'recommendedItems', 'followUpSuggestions'],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim()) as {
        reply?: string;
        detectedLanguage?: string;
        normalizedTerms?: string[];
        recommendedItems?: Array<{
          productId?: string;
          unitOptionId?: string;
          quantity?: number;
          reason?: string;
        }>;
        followUpSuggestions?: string[];
      };

      // Strictly filter recommendedItems to verified in-stock catalog items
      const validatedRecommendations = (Array.isArray(parsed.recommendedItems) ? parsed.recommendedItems : [])
        .filter((rec) => {
          if (!rec.productId) return false;
          const item = catalogById.get(rec.productId);
          return Boolean(item && item.stock > 0);
        })
        .slice(0, 8)
        .map((rec) => ({
          productId: String(rec.productId),
          unitOptionId: rec.unitOptionId ? String(rec.unitOptionId) : undefined,
          quantity: Math.max(1, Math.min(20, Math.round(Number(rec.quantity) || 1))),
          reason: String(rec.reason || '').slice(0, 140),
        }));

      res.json({
        reply: String(parsed.reply || 'Here are the closest matching items in our store.'),
        detectedLanguage: parsed.detectedLanguage || 'en',
        normalizedTerms: Array.isArray(parsed.normalizedTerms)
          ? parsed.normalizedTerms.map((t) => String(t)).slice(0, 10)
          : [],
        recommendedItems: validatedRecommendations,
        followUpSuggestions: Array.isArray(parsed.followUpSuggestions)
          ? parsed.followUpSuggestions.map((s) => String(s)).slice(0, 3)
          : [],
      });
    } catch (err: unknown) {
      const { status, message } = extractGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/normalize-product', async (req, res) => {
    try {
      const { rawName, description = '', categoryName = '' } = req.body as {
        rawName?: string;
        description?: string;
        categoryName?: string;
      };

      const cleanName = typeof rawName === 'string' ? rawName.trim().slice(0, 150) : '';
      if (!cleanName) {
        res.status(400).json({ error: 'Product name is required for normalization.' });
        return;
      }

      const ai = getGeminiClient();
      const response = await generateWithFallback(ai, {
        model: GEMINI_MODEL,
        contents: `Normalize this grocery / variety store product entry for an Indian Bengali & English store:
Input Name: ${cleanName}
Existing Description: ${String(description || '').slice(0, 300)}
Current Category: ${String(categoryName || '').slice(0, 60)}`,
        config: {
          systemInstruction:
            'Standardize mixed Bengali/Banglish/English retail product names into clean catalog metadata. Keep displayName concise (<= 90 chars) with English and Bengali in parentheses when helpful, e.g. "Fortune Mustard Oil (সরিষার তেল)". Suggest base unit from: Piece, KG, Gram, ML, Litre, Packet, Box, Dozen.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              standardizedName: { type: Type.STRING },
              englishName: { type: Type.STRING },
              bengaliName: { type: Type.STRING },
              suggestedUnit: { type: Type.STRING },
              suggestedDescription: { type: Type.STRING },
              searchKeywords: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'standardizedName',
              'englishName',
              'bengaliName',
              'suggestedUnit',
              'suggestedDescription',
              'searchKeywords',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim());
      res.json(parsed);
    } catch (err: unknown) {
      const { status, message } = extractGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/translate-products', async (req, res) => {
    try {
      const { items } = req.body as {
        items?: Array<{ key?: string; name?: string; categoryName?: string }>;
      };

      const safeItems = Array.isArray(items)
        ? items
            .filter((i) => i && typeof i.key === 'string' && typeof i.name === 'string' && i.name.trim())
            .slice(0, 60)
            .map((i) => ({
              key: String(i.key),
              name: String(i.name).trim().slice(0, 120),
              categoryName: String(i.categoryName || '').trim().slice(0, 60),
            }))
        : [];

      if (safeItems.length === 0) {
        res.json({ translations: [] });
        return;
      }

      const ai = getGeminiClient();
      const response = await generateWithFallback(ai, {
        model: GEMINI_MODEL,
        contents: `Translate these grocery & household store product/category names cleanly into both natural Bengali script (বাংলা) and natural English.
Rules:
- Translate meaning properly (for example: "ALU" -> bn: "আলু", en: "Potato"; "MUSUR DAL (BIG)" -> bn: "মুসুর ডাল (বড়)", en: "MUSUR DAL (BIG)"; "GOBINDO BHOG RICE" -> bn: "গোবিন্দভোগ চাল").
- NEVER do naive letter-by-letter transliteration of abbreviations like "ALU" -> "এএলইউ".
- Preserve qualifiers like (BIG)/(SMALL), brand names, and pack sizes cleanly in Bengali numerals/units.
- Return the exact "key" for each entry.

ITEMS:
${safeItems.map((it) => `- key:${it.key} | name:${it.name}${it.categoryName ? ` | cat:${it.categoryName}` : ''}`).join('\n')}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              translations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    key: { type: Type.STRING },
                    en: { type: Type.STRING },
                    bn: { type: Type.STRING },
                  },
                  required: ['key', 'en', 'bn'],
                },
              },
            },
            required: ['translations'],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim()) as {
        translations?: Array<{ key?: string; en?: string; bn?: string }>;
      };

      const validKeys = new Set(safeItems.map((i) => i.key));
      const cleanTranslations = (Array.isArray(parsed.translations) ? parsed.translations : [])
        .filter((t) => t.key && validKeys.has(t.key))
        .map((t) => ({
          key: String(t.key),
          en: String(t.en || '').trim().slice(0, 140),
          bn: String(t.bn || '').trim().slice(0, 140),
        }));

      res.json({ translations: cleanTranslations });
    } catch (err: unknown) {
      const { status, message } = extractGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AAHAN SHOP server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
