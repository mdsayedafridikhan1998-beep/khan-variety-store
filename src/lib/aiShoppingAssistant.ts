import type { Product, ProductUnitOption, ShopSettings } from '../types';
import {
  extractBilingualSearchTokens,
  hasBengaliScript,
  normalizeProductInput,
  parseMultiItemShoppingList,
} from './bengaliNormalizer';
import {
  getEffectiveProductUnitOptions,
  getMaxPurchasablePacks,
  resolveProductUnitSelection,
} from './productUnits';

export interface AssistantRecommendation {
  product: Product;
  unitOption: ProductUnitOption;
  quantity: number;
  reason: string;
}

export interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode?: 'gemini' | 'offline-catalog';
  normalizedTerms?: string[];
  recommendations?: AssistantRecommendation[];
  followUpSuggestions?: string[];
  errorText?: string;
}

export interface ProductNormalizationResponse {
  source: 'gemini' | 'local';
  standardizedName: string;
  englishName: string;
  bengaliName: string;
  suggestedUnit: string;
  suggestedDescription: string;
  searchKeywords: string[];
}

function getApiBaseUrl(): string {
  const raw = (import.meta.env?.VITE_AI_API_BASE_URL || '').trim();
  return raw.replace(/\/+$/, '');
}

export async function askShoppingAssistant(params: {
  query: string;
  history: AssistantTurn[];
  products: Product[];
  shop: ShopSettings;
  language?: 'bn' | 'en';
}): Promise<Omit<AssistantTurn, 'id' | 'role'>> {
  const { query, history, products, shop, language = 'bn' } = params;
  const publishedProducts = products.filter((p) => p.isPublished && !p.isArchived);

  const compactCatalog = publishedProducts.slice(0, 120).map((p) => ({
    id: p.id,
    name: p.name,
    categoryName: p.categoryName,
    sellingPrice: p.sellingPrice,
    unit: p.unit,
    stock: p.stock,
    description: p.description,
    otherDetails: p.otherDetails,
    unitPrices: getEffectiveProductUnitOptions(p).map((u) => ({
      id: u.id,
      label: u.label,
      sellingPrice: u.sellingPrice,
      stockDeduct: u.stockDeduct,
    })),
  }));

  const historyPayload = history
    .filter((t) => !t.errorText)
    .slice(-6)
    .map((t) => ({ role: t.role, text: t.text }));

  const endpoint = `${getApiBaseUrl()}/api/ai-assistant`;

  let response: Response | null = null;
  let networkUnreachable = false;

  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: language === 'bn' ? `[Customer UI: Bengali] ${query}` : query,
        history: historyPayload,
        shopName: shop.shopName,
        currencySymbol: shop.currencySymbol || '₹',
        isOpen: shop.isOpen,
        catalog: compactCatalog,
      }),
    });
  } catch {
    networkUnreachable = true;
  }

  // Fall back seamlessly to local bilingual catalog matching when offline OR if AI endpoint is unavailable / experiencing high demand
  const contentType = response?.headers.get('content-type') || '';
  if (
    networkUnreachable ||
    !response ||
    response.status === 404 ||
    response.status === 405 ||
    response.status === 429 ||
    response.status >= 500 ||
    !contentType.includes('application/json')
  ) {
    const parsedItems = parseMultiItemShoppingList(query, publishedProducts);
    const tokens = extractBilingualSearchTokens(query).slice(0, 6);
    const isBn = language === 'bn' || hasBengaliScript(query);

    if (parsedItems.length > 0) {
      const recommendations: AssistantRecommendation[] = parsedItems.map((item) => ({
        product: item.product,
        unitOption: item.unitOption,
        quantity: item.quantity,
        reason: isBn
          ? `স্টক আছে (${item.product.stock} ${item.product.unit})`
          : `In stock (${item.product.stock} ${item.product.unit})`,
      }));
      return {
        text: isBn
          ? `আপনার অনুসন্ধান অনুযায়ী ${recommendations.length}টি ইন-স্টক পণ্য পাওয়া গেছে। নিচে থেকে সরাসরি কার্টে যোগ করুন:`
          : `Found ${recommendations.length} matching in-stock item(s) in our catalog. Tap Add to put them in your pickup cart:`,
        mode: 'offline-catalog',
        normalizedTerms: tokens,
        recommendations,
        followUpSuggestions: isBn
          ? ['সর্ষের তেল ও চাল দেখাও', 'কম দামের ডাল দেখাও']
          : ['Amake alu dekhao', 'Show me biscuits'],
      };
    }

    // Check if matched an out-of-stock product so we can explain unavailability and suggest category alternatives
    const outOfStockMatch = publishedProducts.find(
      (p) =>
        p.stock <= 0 &&
        tokens.some((tok) => `${p.name} ${p.otherDetails || ''}`.toLowerCase().includes(tok.toLowerCase()))
    );
    const similarAvailable = outOfStockMatch
      ? publishedProducts
          .filter((p) => p.stock > 0 && p.categoryId === outOfStockMatch.categoryId)
          .slice(0, 3)
      : publishedProducts.filter((p) => p.stock > 0).slice(0, 3);

    const similarRecommendations: AssistantRecommendation[] = similarAvailable.map((prod) => ({
      product: prod,
      unitOption: resolveProductUnitSelection(prod),
      quantity: 1,
      reason: isBn ? 'উপলব্ধ বিকল্প পণ্য' : 'Available store item',
    }));

    return {
      text: outOfStockMatch
        ? isBn
          ? `"${outOfStockMatch.name}" বর্তমানে স্টকে নেই। নিচে একই ধরনের উপলব্ধ কিছু পণ্য দেওয়া হলো:`
          : `"${outOfStockMatch.name}" is currently out of stock. Here are similar available items:`
        : isBn
          ? 'দুঃখিত, এই নামে আমাদের দোকানে কোনো ইন-স্টক পণ্য পাওয়া যায়নি। নিচে কিছু উপলব্ধ পণ্য দেওয়া হলো, অথবা চাল, ডাল, সর্ষের তেল, আটা, ডিম লিখে খুঁজুন।'
          : 'Sorry, that item is currently unavailable in our store catalog. Here are available items you may like, or try searching rice, oil, dal, atta, or eggs.',
      mode: 'offline-catalog',
      normalizedTerms: tokens,
      recommendations: similarRecommendations,
      followUpSuggestions: ['সর্ষের তেল দেখাও', 'গোবিন্দভোগ চাল', 'Amake dal dekhao'],
    };
  }

  const data = (await response.json()) as {
    error?: string;
    reply?: string;
    normalizedTerms?: string[];
    recommendedItems?: Array<{
      productId: string;
      unitOptionId?: string;
      quantity: number;
      reason: string;
    }>;
    followUpSuggestions?: string[];
  };

  if (!response.ok) {
    throw new Error(data.error || `AI Shopping Assistant failed (HTTP ${response.status}).`);
  }

  const productMap = new Map(publishedProducts.map((p) => [p.id, p]));
  const recommendations: AssistantRecommendation[] = [];

  for (const item of data.recommendedItems || []) {
    const product = productMap.get(item.productId);
    if (!product || product.stock <= 0) continue;
    const unitOption = resolveProductUnitSelection(product, item.unitOptionId);
    const maxPacks = getMaxPurchasablePacks(product.stock, unitOption);
    if (maxPacks <= 0) continue;
    recommendations.push({
      product,
      unitOption,
      quantity: Math.max(1, Math.min(item.quantity || 1, maxPacks)),
      reason: item.reason || '',
    });
  }

  return {
    text: data.reply || 'Here are matching products from our store.',
    mode: 'gemini',
    normalizedTerms: data.normalizedTerms || [],
    recommendations,
    followUpSuggestions: data.followUpSuggestions || [],
  };
}

export async function normalizeProductWithAssistant(params: {
  rawName: string;
  description?: string;
  categoryName?: string;
}): Promise<ProductNormalizationResponse> {
  const local = normalizeProductInput({
    name: params.rawName,
    description: params.description,
    categoryName: params.categoryName,
  });

  const endpoint = `${getApiBaseUrl()}/api/normalize-product`;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawName: params.rawName,
        description: params.description || '',
        categoryName: params.categoryName || '',
      }),
    });

    const contentType = response.headers.get('content-type') || '';
    if (response.status === 404 || response.status === 405 || !contentType.includes('application/json')) {
      return {
        source: 'local',
        standardizedName: local.suggestedDisplayName,
        englishName: local.suggestedEnglishName,
        bengaliName: local.suggestedBengaliName,
        suggestedUnit: local.suggestedUnit || 'Piece',
        suggestedDescription: '',
        searchKeywords: local.searchKeywords,
      };
    }

    const data = (await response.json()) as {
      error?: string;
      standardizedName?: string;
      englishName?: string;
      bengaliName?: string;
      suggestedUnit?: string;
      suggestedDescription?: string;
      searchKeywords?: string[];
    };

    if (!response.ok) {
      throw new Error(data.error || `Normalization failed (HTTP ${response.status}).`);
    }

    return {
      source: 'gemini',
      standardizedName: data.standardizedName || local.suggestedDisplayName,
      englishName: data.englishName || local.suggestedEnglishName,
      bengaliName: data.bengaliName || local.suggestedBengaliName,
      suggestedUnit: data.suggestedUnit || local.suggestedUnit || 'Piece',
      suggestedDescription: data.suggestedDescription || '',
      searchKeywords: Array.isArray(data.searchKeywords) ? data.searchKeywords : local.searchKeywords,
    };
  } catch (err) {
    if (err instanceof TypeError) {
      return {
        source: 'local',
        standardizedName: local.suggestedDisplayName,
        englishName: local.suggestedEnglishName,
        bengaliName: local.suggestedBengaliName,
        suggestedUnit: local.suggestedUnit || 'Piece',
        suggestedDescription: '',
        searchKeywords: local.searchKeywords,
      };
    }
    throw err;
  }
}
