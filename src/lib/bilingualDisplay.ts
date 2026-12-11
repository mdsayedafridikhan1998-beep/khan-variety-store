import type { OrderItem, Product } from '../types';
import {
  BENGALI_ENGLISH_CONCEPTS,
  convertBengaliDigits,
  hasBengaliScript,
  normalizeTextForSearch,
} from './bengaliNormalizer';

export type ShopLanguage = 'bn' | 'en';

const LANGUAGE_STORAGE_KEY = 'aahan_shop_lang';
const AI_TRANSLATION_CACHE_KEY = 'aahan_ai_translations_v1';

interface CachedTranslation {
  en: string;
  bn: string;
}

const ASCII_TO_BENGALI_DIGITS: Record<string, string> = {
  '0': '০',
  '1': '১',
  '2': '২',
  '3': '৩',
  '4': '৪',
  '5': '৫',
  '6': '৬',
  '7': '৭',
  '8': '৮',
  '9': '৯',
};

export function toBengaliDigits(input: string): string {
  return String(input || '').replace(/[0-9]/g, (d) => ASCII_TO_BENGALI_DIGITS[d] ?? d);
}

export function getSavedShopLanguage(): ShopLanguage {
  if (typeof window === 'undefined') return 'bn';
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === 'en' || saved === 'bn') return saved;
  } catch {
    // Ignore storage read errors
  }
  return 'bn';
}

export function saveShopLanguage(lang: ShopLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage write errors
  }
}

function getAiTranslationCache(): Record<string, CachedTranslation> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(AI_TRANSLATION_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedTranslation>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAiTranslationCache(cache: Record<string, CachedTranslation>): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.entries(cache).slice(-400);
    window.localStorage.setItem(AI_TRANSLATION_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore quota errors
  }
}

const BN_MARKER_REGEX = /\[BN:\s*([^\]]+?)\s*\]/i;
const EN_MARKER_REGEX = /\[EN:\s*([^\]]+?)\s*\]/i;

export function extractCustomTranslations(otherDetails?: string): {
  customBn: string;
  customEn: string;
  cleanNotes: string;
} {
  const raw = (otherDetails || '').trim();
  if (!raw) {
    return { customBn: '', customEn: '', cleanNotes: '' };
  }

  const bnMatch = raw.match(BN_MARKER_REGEX);
  const enMatch = raw.match(EN_MARKER_REGEX);

  const cleanNotes = raw
    .replace(/\[BN:\s*[^\]]+?\]/gi, '')
    .replace(/\[EN:\s*[^\]]+?\]/gi, '')
    .replace(/(?:^|\s*·\s*)+(?=$|·)/g, '')
    .replace(/^\s*·\s*|\s*·\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    customBn: bnMatch?.[1]?.trim() || '',
    customEn: enMatch?.[1]?.trim() || '',
    cleanNotes,
  };
}

export function mergeCustomTranslationsIntoOtherDetails(
  notes: string,
  overrides: { bn?: string; en?: string }
): string {
  const baseClean = extractCustomTranslations(notes).cleanNotes;
  const parts: string[] = [];
  const cleanBn = (overrides.bn || '').replace(/[\[\]]/g, '').trim();
  const cleanEn = (overrides.en || '').replace(/[\[\]]/g, '').trim();

  if (cleanBn) parts.push(`[BN: ${cleanBn}]`);
  if (cleanEn) parts.push(`[EN: ${cleanEn}]`);
  if (baseClean) parts.push(baseClean);

  return parts.join(' · ').slice(0, 500);
}

// Sorted longest-first phrase dictionary for compositional Bengali & English translation
const PHRASE_DICT: Array<{
  keys: string[];
  bn: string;
  en: string;
  isBanglish?: boolean;
}> = (() => {
  const entries: Array<{ keys: string[]; bn: string; en: string; isBanglish?: boolean }> = [];

  for (const concept of BENGALI_ENGLISH_CONCEPTS) {
    const cleanEn = concept.canonicalEn.trim();
    const cleanBn = concept.canonicalBn.trim();
    const keys = Array.from(
      new Set([
        cleanEn.toLowerCase(),
        cleanBn.toLowerCase(),
        ...concept.terms.map((t) => normalizeTextForSearch(t)),
      ])
    ).filter(Boolean);

    entries.push({ keys, bn: cleanBn, en: cleanEn });
  }

  // Extra grocery phrases & exact owner shortcuts
  entries.push(
    {
      keys: ['gobindo bhog rice', 'gobindobhog rice', 'gobindobhog chal', 'gobindo bhog', 'gobindobhog'],
      bn: 'গোবিন্দভোগ চাল',
      en: 'Gobindobhog Rice',
    },
    {
      keys: ['musur dal', 'musur', 'masoor dal', 'masur dal', 'moshur dal', 'mosur dal'],
      bn: 'মুসুর ডাল',
      en: 'Musur Dal',
    },
    {
      keys: ['mustard oil', 'musterd oil', 'musterd', 'sorsher tel', 'shorsher tel', 'sorishar tel', 'sorse tel'],
      bn: 'সর্ষের তেল',
      en: 'Mustard Oil',
    },
    {
      keys: ['soya oil', 'soybean oil', 'soyabean oil', 'soyabean tel'],
      bn: 'সয়াবিন তেল',
      en: 'Soya Oil',
    },
    {
      keys: ['refined oil', 'sada tel', 'shada tel'],
      bn: 'সাদা তেল',
      en: 'Refined Oil',
    },
    {
      keys: ['alu', 'aloo', 'aaloo', 'potato', 'potatoes'],
      bn: 'আলু',
      en: 'Potato',
      isBanglish: true,
    },
    {
      keys: ['piyaj', 'peyaj', 'pyaj', 'onion', 'onions'],
      bn: 'পেঁয়াজ',
      en: 'Onion',
      isBanglish: true,
    },
    {
      keys: ['dudh', 'doodh', 'milk'],
      bn: 'দুধ',
      en: 'Milk',
      isBanglish: true,
    },
    {
      keys: ['chal', 'chaal', 'chawl', 'rice'],
      bn: 'চাল',
      en: 'Rice',
      isBanglish: true,
    },
    {
      keys: ['dim', 'deem', 'egg', 'eggs'],
      bn: 'ডিম',
      en: 'Eggs',
      isBanglish: true,
    },
    {
      keys: ['chini', 'sugar'],
      bn: 'চিনি',
      en: 'Sugar',
    },
    {
      keys: ['lobon', 'nun', 'noon', 'salt'],
      bn: 'লবণ',
      en: 'Salt',
    },
    {
      keys: ['besan', 'beshon', 'gram flour'],
      bn: 'বেসন',
      en: 'Besan',
    },
    {
      keys: ['atta', 'ata', 'aata', 'wheat flour', 'chakki atta'],
      bn: 'আটা',
      en: 'Atta',
    },
    {
      keys: ['maida', 'moyda', 'moida'],
      bn: 'ময়দা',
      en: 'Maida',
    },
    {
      keys: ['suji', 'sooji', 'semolina'],
      bn: 'সুজি',
      en: 'Suji',
    },
    {
      keys: ['holud', 'haldi', 'turmeric', 'turmeric powder'],
      bn: 'হলুদ গুঁড়ো',
      en: 'Turmeric Powder',
    },
    {
      keys: ['gota morich', 'guta morich', 'gota lonka'],
      bn: 'গোটা শুকনো লঙ্কা',
      en: 'Whole Dry Chilli',
    },
    {
      keys: ['lal morich', 'red chilli powder'],
      bn: 'লাল মরিচ গুঁড়ো',
      en: 'Red Chilli Powder',
    },
    {
      keys: ['morich', 'lonka', 'chilli powder', 'red chilli'],
      bn: 'মরিচ গুঁড়ো',
      en: 'Red Chilli Powder',
    },
    {
      keys: ['saban', 'sabun', 'soap', 'bath soap'],
      bn: 'সাবান',
      en: 'Soap',
    },
    {
      keys: ['luj soyabin', 'soyabin'],
      bn: 'সয়াবিন বড়ি',
      en: 'Soybean Chunks',
    },
    {
      keys: ['chattu', 'sattu'],
      bn: 'ছাতু',
      en: 'Chattu',
    },
    {
      keys: ['michri', 'misri', 'mishri'],
      bn: 'মিছরি',
      en: 'Mishri',
    },
    {
      keys: ['dalda'],
      bn: 'ডালডা',
      en: 'Dalda',
    },
    {
      keys: ['cibaca colgate', 'colgate'],
      bn: 'কোলগেট টুথপেস্ট',
      en: 'Colgate Toothpaste',
    }
  );

  return entries;
})();

const QUALIFIER_BN_MAP: Record<string, string> = {
  big: 'বড়',
  large: 'বড়',
  small: 'ছোট',
  sml: 'ছোট',
  mini: 'ছোট',
  medium: 'মাঝারি',
  mid: 'মাঝারি',
  desi: 'দেশি',
  deshi: 'দেশি',
  local: 'দেশি',
  fresh: 'তাজা',
  new: 'নতুন',
  pure: 'খাঁটি',
  khanti: 'খাঁটি',
  loose: 'খোলা',
  luj: 'খোলা',
  khola: 'খোলা',
  khudi: 'খুদি',
  no: 'নং',
  packet: 'প্যাকেট',
  pack: 'প্যাকেট',
  pouch: 'পাউচ',
  bottle: 'বোতল',
  jar: 'জার',
  tin: 'টিন',
  box: 'বক্স',
  bar: 'বার',
  liquid: 'তরল',
  powder: 'গুঁড়ো',
  guro: 'গুঁড়ো',
  whole: 'গোটা',
  gota: 'গোটা',
  guta: 'গোটা',
  red: 'লাল',
  lal: 'লাল',
  white: 'সাদা',
  sada: 'সাদা',
  black: 'কালো',
  kalo: 'কালো',
  yellow: 'হলুদ',
  green: 'সবুজ',
  gold: 'গোল্ড',
  premium: 'প্রিমিয়াম',
  special: 'স্পেশাল',
  classic: 'ক্লাসিক',
  extra: 'এক্সট্রা',
  best: 'সেরা',
  fine: 'মিহি',
  bihari: 'বিহারি',
  bengali: 'বাঙালি',
};

const BRAND_BN_MAP: Record<string, string> = {
  fortune: 'ফরচুন',
  tata: 'টাটা',
  amul: 'আমূল',
  parle: 'পার্ল',
  'parle g': 'পার্ল জি',
  britannia: 'ব্রিটানিয়া',
  'brooke bond': 'ব্রুক বন্ড',
  'red label': 'রেড লেবেল',
  taaza: 'তাজা',
  'surf excel': 'সার্ফ এক্সেল',
  rin: 'রিন',
  tide: 'টাইড',
  wheel: 'হুইল',
  vim: 'ভিম',
  lux: 'লাক্স',
  lifebuoy: 'লাইফবয়',
  dettol: 'ডেটল',
  dove: 'ডাভ',
  sunsilk: 'সানসিল্ক',
  'clinic plus': 'ক্লিনিক প্লাস',
  colgate: 'কোলগেট',
  cibaca: 'সিবাকা',
  pepsodent: 'পেপসোডেন্ট',
  dabur: 'ডাবর',
  patanjali: 'পতঞ্জলি',
  emami: 'ইমামি',
  aashirvaad: 'আশীর্বাদ',
  ashirvaad: 'আশীর্বাদ',
  sunrise: 'সানরাইজ',
  everest: 'এভারেস্ট',
  mdh: 'এমডিএইচ',
  ganesh: 'গণেশ',
  gonesh: 'গণেশ',
  dhara: 'ধারা',
  engine: 'ইঞ্জিন',
  saloni: 'সালোনি',
  'hira moti': 'হীরা মোতি',
  'doctor choice': 'ডক্টর চয়েস',
  savarkar: 'সাভারকার',
  debi: 'দেবী',
  'bangali ana': 'বাঙালিয়ানা',
  bangaliana: 'বাঙালিয়ানা',
  adrija: 'অদ্রিজা',
  maggi: 'ম্যাগি',
  yippee: 'ইপ্পি',
  lays: 'লেজ',
  kurkure: 'কুরকুরে',
  haldiram: 'হলদিরাম',
  horlicks: 'হরলিক্স',
  bournvita: 'বোর্নভিটা',
  nescafe: 'নেসক্যাফে',
  kissan: 'কিসান',
  harpic: 'হারপিক',
  lizol: 'লাইজল',
  'good knight': 'গুড নাইট',
  mortein: 'মর্টিন',
  himalaya: 'হিমালয়া',
  nivea: 'নিভিয়া',
  vaseline: 'ভ্যাসলিন',
  cinthol: 'সিন্থল',
  pears: 'পিয়ার্স',
  margo: 'মার্গো',
  sunlight: 'সানলাইট',
};

const CATEGORY_TRANSLATIONS: Record<string, { bn: string; en: string }> = {
  general: { bn: 'সাধারণ', en: 'General' },
  grocery: { bn: 'মুদিখানা', en: 'Grocery' },
  groceries: { bn: 'মুদি সামগ্রী', en: 'Groceries' },
  'rice & grains': { bn: 'চাল ও শস্য', en: 'Rice & Grains' },
  rice: { bn: 'চাল', en: 'Rice' },
  grains: { bn: 'শস্যদানা', en: 'Grains' },
  'cooking oil': { bn: 'ভোজ্য তেল', en: 'Cooking Oil' },
  'oils & ghee': { bn: 'তেল ও ঘি', en: 'Oils & Ghee' },
  oil: { bn: 'তেল', en: 'Oil' },
  'dal & pulses': { bn: 'ডাল ও ডালজাতীয়', en: 'Dal & Pulses' },
  pulses: { bn: 'ডাল', en: 'Pulses' },
  flours: { bn: 'আটা ও ময়দা', en: 'Flours' },
  'spices & masala': { bn: 'মসলাপাতি', en: 'Spices & Masala' },
  spices: { bn: 'মসলা', en: 'Spices' },
  masala: { bn: 'মসলা', en: 'Masala' },
  essentials: { bn: 'নিত্যপ্রয়োজনীয়', en: 'Essentials' },
  staples: { bn: 'নিত্যপণ্য', en: 'Staples' },
  'fresh & kitchen': { bn: 'সবজি ও রান্নাঘর', en: 'Fresh & Kitchen' },
  vegetables: { bn: 'শাকসবজি', en: 'Vegetables' },
  'tea & beverages': { bn: 'চা ও পানীয়', en: 'Tea & Beverages' },
  beverages: { bn: 'পানীয়', en: 'Beverages' },
  dairy: { bn: 'দুগ্ধজাত', en: 'Dairy' },
  'dairy & eggs': { bn: 'দুধ ও ডিম', en: 'Dairy & Eggs' },
  'dairy & ghee': { bn: 'দুধ ও ঘি', en: 'Dairy & Ghee' },
  'snacks & bakery': { bn: 'স্ন্যাকস ও বিস্কুট', en: 'Snacks & Bakery' },
  'snacks & biscuits': { bn: 'স্ন্যাকস ও বিস্কুট', en: 'Snacks & Biscuits' },
  'snacks & instant': { bn: 'হালকা খাবার ও ইনস্ট্যান্ট', en: 'Snacks & Instant' },
  'snacks & staples': { bn: 'জলখাবার ও নিত্যপণ্য', en: 'Snacks & Staples' },
  snacks: { bn: 'স্ন্যাকস', en: 'Snacks' },
  biscuits: { bn: 'বিস্কুট', en: 'Biscuits' },
  'personal care': { bn: 'ব্যক্তিগত যত্ন', en: 'Personal Care' },
  'household care': { bn: 'গৃহস্থালী সামগ্রী', en: 'Household Care' },
  household: { bn: 'গৃহস্থালী সামগ্রী', en: 'Household' },
  cleaning: { bn: 'পরিষ্কার সামগ্রী', en: 'Cleaning' },
  'dry fruits': { bn: 'ড্রাই ফ্রুটস ও বাদাম', en: 'Dry Fruits' },
  stationery: { bn: 'স্টেশনারি', en: 'Stationery' },
  puja: { bn: 'পূজা সামগ্রী', en: 'Puja Items' },
};

const UNIT_BN_MAP: Record<string, string> = {
  piece: 'পিস',
  pieces: 'পিস',
  pc: 'পিস',
  pcs: 'পিস',
  kg: 'কেজি',
  kilo: 'কেজি',
  kilogram: 'কেজি',
  gram: 'গ্রাম',
  grams: 'গ্রাম',
  gm: 'গ্রাম',
  gms: 'গ্রাম',
  g: 'গ্রাম',
  ml: 'মিলি',
  millilitre: 'মিলি',
  milliliter: 'মিলি',
  litre: 'লিটার',
  litres: 'লিটার',
  liter: 'লিটার',
  liters: 'লিটার',
  l: 'লিটার',
  ltr: 'লিটার',
  packet: 'প্যাকেট',
  packets: 'প্যাকেট',
  pkt: 'প্যাকেট',
  pack: 'প্যাকেট',
  box: 'বক্স',
  boxes: 'বক্স',
  dozen: 'ডজন',
};

const UNIT_EN_MAP: Record<string, string> = {
  'পিস': 'Piece',
  'টা': 'Piece',
  'টি': 'Piece',
  'কেজি': 'KG',
  'কিলো': 'KG',
  'গ্রাম': 'Gram',
  'মিলি': 'ML',
  'লিটার': 'Litre',
  'প্যাকেট': 'Packet',
  'বক্স': 'Box',
  'ডজন': 'Dozen',
};

export function getDisplayUnitLabel(unitOrLabel: string, language: ShopLanguage): string {
  const raw = (unitOrLabel || '').trim();
  if (!raw) return '';
  if (language === 'en') {
    let out = convertBengaliDigits(raw);
    for (const [bnUnit, enUnit] of Object.entries(UNIT_EN_MAP)) {
      out = out.replace(new RegExp(bnUnit, 'gi'), enUnit);
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  let out = raw;
  // Convert trailing/standalone English units into Bengali units
  for (const [enKey, bnUnit] of Object.entries(UNIT_BN_MAP)) {
    out = out.replace(new RegExp(`(^|\\d|\\s)${enKey}(?=\\b|$)`, 'gi'), `$1 ${bnUnit}`);
  }
  out = toBengaliDigits(out).replace(/\s+/g, ' ').trim();
  return out;
}

function translateQualifierTextToBn(text: string): string {
  const clean = text.trim();
  if (!clean) return '';
  if (hasBengaliScript(clean)) return clean;

  if (/^no\.?\s*(\d+)$/i.test(clean)) {
    const m = clean.match(/^no\.?\s*(\d+)$/i);
    if (m) return `${toBengaliDigits(m[1])} নং`;
  }

  const words = clean.toLowerCase().split(/\s+/).filter(Boolean);
  const translatedWords = words.map((w) => {
    const stripPunct = w.replace(/[^a-z0-9]/g, '');
    if (QUALIFIER_BN_MAP[stripPunct]) return QUALIFIER_BN_MAP[stripPunct];
    if (/^\d+$/.test(stripPunct)) return toBengaliDigits(stripPunct);
    // Handle numeric pack inside parentheses like "(1KG)"
    const unitMatch = w.match(/^(\d+(?:\.\d+)?)\s*(kg|gm|g|gram|ml|l|ltr|litre|pc|pcs|pkt|pack)$/i);
    if (unitMatch) {
      return `${toBengaliDigits(unitMatch[1])} ${UNIT_BN_MAP[unitMatch[2].toLowerCase()] || unitMatch[2]}`;
    }
    return w;
  });

  if (translatedWords.some((w) => hasBengaliScript(w) || /^[০-৯]+$/.test(w))) {
    return translatedWords.join(' ');
  }
  return clean;
}

function findLongestPhraseMatches(normalizedText: string): Array<{
  start: number;
  end: number;
  bn: string;
  en: string;
}> {
  const padded = ` ${normalizedText} `;
  const candidates: Array<{ start: number; end: number; bn: string; en: string; len: number }> = [];

  for (const entry of PHRASE_DICT) {
    for (const key of entry.keys) {
      if (!key) continue;
      const needle = ` ${key} `;
      let idx = padded.indexOf(needle);
      while (idx !== -1) {
        candidates.push({
          start: idx + 1,
          end: idx + 1 + key.length,
          bn: entry.bn,
          en: entry.en,
          len: key.length,
        });
        idx = padded.indexOf(needle, idx + key.length + 1);
      }
    }
  }

  // Sort by longest match first, then earliest position
  candidates.sort((a, b) => b.len - a.len || a.start - b.start);

  const accepted: Array<{ start: number; end: number; bn: string; en: string }> = [];
  for (const cand of candidates) {
    const overlaps = accepted.some(
      (a) => !(cand.end <= a.start || cand.start >= a.end)
    );
    if (!overlaps) {
      accepted.push({ start: cand.start, end: cand.end, bn: cand.bn, en: cand.en });
    }
  }

  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}

function splitEmbeddedMixedBilingualName(raw: string): { enPart?: string; bnPart?: string } {
  // e.g. "Mustard Oil (সরিষার তেল)" or "Potato · 1 KG"
  const parenMatch = raw.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (parenMatch) {
    const outer = parenMatch[1].trim();
    const inner = parenMatch[2].trim();
    if (!hasBengaliScript(outer) && hasBengaliScript(inner)) {
      return { enPart: outer, bnPart: inner };
    }
    if (hasBengaliScript(outer) && !hasBengaliScript(inner)) {
      return { enPart: inner, bnPart: outer };
    }
  }
  return {};
}

function formatBrandPrefixBn(words: string[]): string[] {
  const result: string[] = [];
  let i = 0;
  while (i < words.length) {
    const twoWord = i + 1 < words.length ? `${words[i]} ${words[i + 1]}`.toLowerCase() : '';
    const oneWord = words[i].toLowerCase();
    if (twoWord && BRAND_BN_MAP[twoWord]) {
      result.push(BRAND_BN_MAP[twoWord]);
      i += 2;
      continue;
    }
    if (BRAND_BN_MAP[oneWord]) {
      result.push(BRAND_BN_MAP[oneWord]);
      i += 1;
      continue;
    }
    if (QUALIFIER_BN_MAP[oneWord]) {
      result.push(QUALIFIER_BN_MAP[oneWord]);
      i += 1;
      continue;
    }
    const unitMatch = words[i].match(/^(\d+(?:\.\d+)?)\s*(kg|gm|gms|g|gram|grams|ml|l|ltr|litre|litres|liter|pc|pcs|piece|pkt|pack|packet|box|dozen)$/i);
    if (unitMatch) {
      const bnU = UNIT_BN_MAP[unitMatch[2].toLowerCase()] || unitMatch[2];
      result.push(`${toBengaliDigits(unitMatch[1])} ${bnU}`);
      i += 1;
      continue;
    }
    if (/^\d+(?:\.\d+)?$/.test(words[i])) {
      result.push(toBengaliDigits(words[i]));
      i += 1;
      continue;
    }
    result.push(words[i]);
    i += 1;
  }
  return result;
}

function translateRawPhraseDeterministically(rawInput: string): {
  bn: string;
  en: string;
  isDeterministicMatch: boolean;
} {
  const raw = (rawInput || '').trim();
  if (!raw) return { bn: '', en: '', isDeterministicMatch: true };

  // 1. Check if already mixed bilingual like "Fortune Mustard Oil (সরিষার তেল)"
  const mixed = splitEmbeddedMixedBilingualName(raw);
  if (mixed.enPart && mixed.bnPart) {
    return {
      en: mixed.enPart,
      bn: mixed.bnPart,
      isDeterministicMatch: true,
    };
  }

  // 2. Separate trailing parenthetical qualifiers like "(BIG)", "(SMALL)", "(500G)"
  const parenTokens: Array<{ raw: string; bn: string; en: string }> = [];
  const coreWithoutParens = raw
    .replace(/\(([^)]+)\)/g, (_full, inner: string) => {
      const cleanInner = inner.trim();
      const bnQual = translateQualifierTextToBn(cleanInner);
      parenTokens.push({
        raw: cleanInner,
        bn: bnQual,
        en: cleanInner,
      });
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();

  // Extract standalone unit suffix like "1L", "500 ML", "1 KG", or "10/10-26KG"
  let unitSuffixEn = '';
  let unitSuffixBn = '';
  const cleanedPackPrefix = coreWithoutParens.replace(/\b\d+\/\d+\s*-\s*/g, '').trim();
  const unitRegex = /(?:^|\s)(\d+(?:\.\d+)?)\s*(kg|kilo|kilos|gm|gms|g|gram|grams|ml|ltr|litre|litres|liter|liters|l|pc|pcs|piece|pieces|pkt|pack|packet|box|dozen|কেজি|গ্রাম|মিলি|লিটার|পিস|প্যাকেট|বক্স|ডজন)(?=\s|$)/i;
  const unitFound = cleanedPackPrefix.match(unitRegex);
  let coreStem = cleanedPackPrefix;
  if (unitFound) {
    const qtyRaw = convertBengaliDigits(unitFound[1]);
    const unitRaw = unitFound[2];
    const bnUnit = UNIT_BN_MAP[unitRaw.toLowerCase()] || (hasBengaliScript(unitRaw) ? unitRaw : unitRaw);
    const enUnit =
      UNIT_EN_MAP[unitRaw] ||
      unitRaw.replace(/^l$/i, 'Litre').replace(/^ltr$/i, 'Litre').replace(/^gm$/i, 'Gram').replace(/^g$/i, 'Gram');
    unitSuffixBn = `${toBengaliDigits(qtyRaw)} ${bnUnit}`;
    unitSuffixEn = `${qtyRaw} ${enUnit}`;
    coreStem = cleanedPackPrefix.replace(unitFound[0], ' ').replace(/\s+/g, ' ').trim();
  }

  const normalizedCore = normalizeTextForSearch(coreStem || coreWithoutParens);
  const matches = findLongestPhraseMatches(normalizedCore);

  // If the entire core is pure Bengali script already
  if (hasBengaliScript(coreStem) && !/[a-zA-Z]/.test(coreStem)) {
    const translatedEnCore =
      matches.length > 0 ? matches.map((m) => m.en).join(' ') : convertBengaliDigits(coreStem);
    const bnParens = parenTokens.map((p) => `(${p.bn})`).join(' ');
    const enParens = parenTokens.map((p) => `(${p.en})`).join(' ');
    const fullBn = [toBengaliDigits(coreStem), unitSuffixBn, bnParens].filter(Boolean).join(' ').trim();
    const fullEn = [translatedEnCore, unitSuffixEn, enParens].filter(Boolean).join(' ').trim();
    return {
      bn: fullBn,
      en: fullEn,
      isDeterministicMatch: true,
    };
  }

  if (matches.length > 0) {
    // Reconstruct sentence preserving unmatched brand/modifier words around matched product concepts
    const padded = ` ${normalizedCore} `;
    let cursor = 0;
    const bnParts: string[] = [];
    const enParts: string[] = [];

    for (const m of matches) {
      const before = padded.slice(cursor, m.start).trim();
      if (before) {
        const words = before.split(/\s+/).filter(Boolean);
        bnParts.push(...formatBrandPrefixBn(words));
        enParts.push(before);
      }
      bnParts.push(m.bn);
      enParts.push(m.en);
      cursor = m.end;
    }

    const tail = padded.slice(cursor).trim();
    if (tail) {
      const words = tail.split(/\s+/).filter(Boolean);
      bnParts.push(...formatBrandPrefixBn(words));
      enParts.push(tail);
    }

    const bnParens = parenTokens.map((p) => `(${p.bn})`).join(' ');
    const enParens = parenTokens.map((p) => `(${p.en})`).join(' ');

    const builtBn = [bnParts.join(' '), unitSuffixBn, bnParens]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    // For English customers: keep original owner name when owner typed English (e.g. MUSUR DAL (BIG)),
    // OR switch to clean English when owner typed Banglish (e.g. ALU -> Potato, Piyaj -> Onion)
    const lowerCore = normalizedCore;
    const isBanglishOnly = PHRASE_DICT.some(
      (p) =>
        p.isBanglish &&
        p.keys.some((k) => k === lowerCore || (` ${lowerCore} `).includes(` ${k} `)) &&
        !lowerCore.includes(p.en.toLowerCase())
    );

    const builtEn = isBanglishOnly
      ? [
          enParts
            .join(' ')
            .replace(/\b\w/g, (ch) => ch.toUpperCase()),
          unitSuffixEn,
          enParens,
        ]
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
      : raw;

    return {
      bn: builtBn,
      en: builtEn,
      isDeterministicMatch: true,
    };
  }

  // Check if all tokens are recognized brands/qualifiers/numbers (even without a base noun)
  const rawTokens = normalizedCore.split(/\s+/).filter(Boolean);
  const convertedTokens = formatBrandPrefixBn(rawTokens);
  const translatedAnyToken = convertedTokens.some((tok) => hasBengaliScript(tok));
  if (translatedAnyToken || parenTokens.some((p) => hasBengaliScript(p.bn))) {
    const bnParens = parenTokens.map((p) => `(${p.bn})`).join(' ');
    const builtBn = [convertedTokens.join(' '), unitSuffixBn, bnParens]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      bn: builtBn,
      en: raw,
      isDeterministicMatch: convertedTokens.every((t) => hasBengaliScript(t) || /^[০-৯0-9.]+$/.test(t)),
    };
  }

  return {
    bn: raw,
    en: raw,
    isDeterministicMatch: hasBengaliScript(raw),
  };
}

export function resolveProductDisplayNames(
  product: Pick<Product, 'name' | 'otherDetails' | 'categoryName'>
): {
  bn: string;
  en: string;
  hasCustomBn: boolean;
  hasCustomEn: boolean;
  hasConfirmedBengali: boolean;
} {
  const { customBn, customEn } = extractCustomTranslations(product.otherDetails);
  const det = translateRawPhraseDeterministically(product.name);
  const cache = getAiTranslationCache();
  const cacheKey = normalizeTextForSearch(product.name);
  const cached = cacheKey ? cache[cacheKey] : undefined;

  const bn =
    customBn ||
    (det.isDeterministicMatch && hasBengaliScript(det.bn) ? det.bn : '') ||
    cached?.bn ||
    det.bn ||
    product.name;

  const en =
    customEn ||
    (det.en && det.en !== product.name ? det.en : '') ||
    cached?.en ||
    det.en ||
    product.name;

  return {
    bn,
    en,
    hasCustomBn: Boolean(customBn),
    hasCustomEn: Boolean(customEn),
    hasConfirmedBengali: Boolean(customBn || (det.isDeterministicMatch && hasBengaliScript(det.bn)) || cached?.bn),
  };
}

export function getDisplayProductName(
  product: Pick<Product, 'name' | 'otherDetails' | 'categoryName'>,
  language: ShopLanguage
): string {
  const resolved = resolveProductDisplayNames(product);
  return language === 'bn' ? resolved.bn : resolved.en;
}

export function getDisplayCategoryName(categoryName: string, language: ShopLanguage): string {
  const clean = (categoryName || '').trim();
  if (!clean) return language === 'bn' ? 'সাধারণ' : 'General';

  const key = normalizeTextForSearch(clean);
  if (CATEGORY_TRANSLATIONS[key]) {
    return CATEGORY_TRANSLATIONS[key][language];
  }

  const det = translateRawPhraseDeterministically(clean);
  if (language === 'bn' && hasBengaliScript(det.bn)) {
    return det.bn;
  }
  if (language === 'en' && !hasBengaliScript(det.en)) {
    return det.en;
  }

  const cache = getAiTranslationCache();
  const cached = cache[`cat:${key}`];
  if (cached) {
    return language === 'bn' ? cached.bn : cached.en;
  }

  return clean;
}

export function getDisplayOrderItemName(
  item: Pick<OrderItem, 'productId' | 'productName'>,
  products: Array<Pick<Product, 'id' | 'name' | 'otherDetails' | 'categoryName'>>,
  language: ShopLanguage
): string {
  const liveProduct = products.find((p) => p.id === item.productId);
  if (liveProduct) {
    return getDisplayProductName(liveProduct, language);
  }
  return getDisplayProductName(
    { name: item.productName, otherDetails: '', categoryName: '' },
    language
  );
}

// Track pending / already requested keys in memory to prevent redundant API calls
const attemptedAiKeys = new Set<string>();
let activeBatchPromise: Promise<boolean> | null = null;

function getApiBaseUrl(): string {
  const raw = (import.meta.env?.VITE_AI_API_BASE_URL || '').trim();
  return raw.replace(/\/+$/, '');
}

export async function requestMissingProductTranslations(
  products: Array<Pick<Product, 'id' | 'name' | 'otherDetails' | 'categoryName'>>,
  categories: Array<{ name: string }> = []
): Promise<boolean> {
  if (activeBatchPromise) return activeBatchPromise;

  const cache = getAiTranslationCache();
  const missingItems: Array<{ key: string; name: string; categoryName?: string }> = [];

  for (const p of products) {
    const resolved = resolveProductDisplayNames(p);
    const cacheKey = normalizeTextForSearch(p.name);
    if (!cacheKey) continue;
    if (!resolved.hasConfirmedBengali && !cache[cacheKey] && !attemptedAiKeys.has(cacheKey)) {
      attemptedAiKeys.add(cacheKey);
      missingItems.push({ key: cacheKey, name: p.name, categoryName: p.categoryName });
    }
  }

  for (const cat of categories) {
    const catKey = normalizeTextForSearch(cat.name);
    if (!catKey) continue;
    const dictHit = CATEGORY_TRANSLATIONS[catKey];
    const det = translateRawPhraseDeterministically(cat.name);
    const fullKey = `cat:${catKey}`;
    if (!dictHit && !det.isDeterministicMatch && !cache[fullKey] && !attemptedAiKeys.has(fullKey)) {
      attemptedAiKeys.add(fullKey);
      missingItems.push({ key: fullKey, name: cat.name, categoryName: 'Category' });
    }
  }

  if (missingItems.length === 0) return false;

  activeBatchPromise = (async () => {
    try {
      const response = await fetch(`${getApiBaseUrl()}/api/translate-products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: missingItems.slice(0, 60) }),
      });

      const ct = response.headers.get('content-type') || '';
      if (!response.ok || !ct.includes('application/json')) {
        return false;
      }

      const data = (await response.json()) as {
        translations?: Array<{ key: string; en: string; bn: string }>;
      };

      if (!Array.isArray(data.translations) || data.translations.length === 0) {
        return false;
      }

      const nextCache = getAiTranslationCache();
      let updated = false;
      for (const item of data.translations) {
        if (item.key && (item.bn || item.en)) {
          nextCache[item.key] = {
            bn: (item.bn || '').trim(),
            en: (item.en || '').trim(),
          };
          updated = true;
        }
      }

      if (updated) {
        saveAiTranslationCache(nextCache);
      }
      return updated;
    } catch {
      return false;
    } finally {
      activeBatchPromise = null;
    }
  })();

  return activeBatchPromise;
}
