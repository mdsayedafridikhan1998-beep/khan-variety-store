import type { Product, ProductUnit, ProductUnitOption } from '../types';
import { getEffectiveProductUnitOptions, getMaxPurchasablePacks } from './productUnits';

export interface BilingualConcept {
  canonicalEn: string;
  canonicalBn: string;
  categoryHint: string;
  defaultUnit?: ProductUnit;
  terms: string[];
}

export interface NormalizedProductSuggestion {
  detectedLanguage: 'en' | 'bn' | 'banglish' | 'mixed';
  cleanedInput: string;
  suggestedEnglishName: string;
  suggestedBengaliName: string;
  suggestedDisplayName: string;
  suggestedCategoryHint: string;
  suggestedUnit: ProductUnit | null;
  suggestedPackLabel: string | null;
  searchKeywords: string[];
  otherDetailsTags: string;
}

export interface ParsedShoppingListItem {
  rawSegment: string;
  quantity: number;
  requestedPackHint?: string;
  product: Product;
  unitOption: ProductUnitOption;
  score: number;
}

const BENGALI_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const BENGALI_NUMBER_WORDS: Record<string, number> = {
  ek: 1,
  ekta: 1,
  ekti: 1,
  'এক': 1,
  'একটা': 1,
  'একটি': 1,
  dui: 2,
  duto: 2,
  duita: 2,
  'দুই': 2,
  'দুটো': 2,
  tin: 3,
  tinte: 3,
  'তিন': 3,
  'তিনটে': 3,
  char: 4,
  charte: 4,
  'চার': 4,
  pach: 5,
  panch: 5,
  'পাঁচ': 5,
  choy: 6,
  'ছয়': 6,
  sat: 7,
  'সাত': 7,
  at: 8,
  'আট': 8,
  noy: 9,
  'নয়': 9,
  dosh: 10,
  'দশ': 10,
  half: 0.5,
  ardhek: 0.5,
  'অর্ধেক': 0.5,
  'হাফ': 0.5,
};

export const BENGALI_ENGLISH_CONCEPTS: BilingualConcept[] = [
  // Oils & Ghee
  {
    canonicalEn: 'Mustard Oil',
    canonicalBn: 'সর্ষের তেল',
    categoryHint: 'Cooking Oil',
    defaultUnit: 'Litre',
    terms: [
      'mustard oil',
      'musterd oil',
      'musterd',
      'kachi ghani',
      'sorisha',
      'sorishar tel',
      'sorsher tel',
      'shorsher tel',
      'sorse tel',
      'shorse tel',
      'সরিষা',
      'সরিষার তেল',
      'সরষের তেল',
      'সর্ষের তেল',
      'খাঁটি সরিষার তেল',
    ],
  },
  {
    canonicalEn: 'Soybean Oil',
    canonicalBn: 'সয়াবিন তেল',
    categoryHint: 'Cooking Oil',
    defaultUnit: 'Litre',
    terms: [
      'soybean oil',
      'soyabean oil',
      'soya oil',
      'refined oil',
      'sada tel',
      'shada tel',
      'soyabean tel',
      'সয়াবিন',
      'সয়াবিন তেল',
      'সাদা তেল',
      'রিফাইন তেল',
    ],
  },
  {
    canonicalEn: 'Sunflower Oil',
    canonicalBn: 'সূর্যমুখী তেল',
    categoryHint: 'Cooking Oil',
    defaultUnit: 'Litre',
    terms: [
      'sunflower oil',
      'surjomukhi tel',
      'suryamukhi',
      'সূর্যমুখী',
      'সূর্যমুখী তেল',
    ],
  },
  {
    canonicalEn: 'Cooking Oil',
    canonicalBn: 'ভোজ্য তেল',
    categoryHint: 'Cooking Oil',
    defaultUnit: 'Litre',
    terms: ['oil', 'cooking oil', 'edible oil', 'tel', 'tail', 'তেল', 'ভোজ্য তেল', 'রান্নার তেল'],
  },
  {
    canonicalEn: 'Coconut Oil',
    canonicalBn: 'নারকেল তেল',
    categoryHint: 'Personal Care',
    defaultUnit: 'ML',
    terms: [
      'coconut oil',
      'hair oil',
      'narkel tel',
      'narikel tel',
      'mathar tel',
      'নারকেল তেল',
      'নারিকেল তেল',
      'মাথার তেল',
    ],
  },
  {
    canonicalEn: 'Ghee',
    canonicalBn: 'ঘি',
    categoryHint: 'Dairy & Ghee',
    defaultUnit: 'Gram',
    terms: ['ghee', 'clarified butter', 'cow ghee', 'deshi ghee', 'ghi', 'ঘি', 'গাওয়া ঘি'],
  },

  // Rice, Grains & Flours
  {
    canonicalEn: 'Basmati Rice',
    canonicalBn: 'বাসমতি চাল',
    categoryHint: 'Rice & Grains',
    defaultUnit: 'KG',
    terms: ['basmati rice', 'basmati', 'biryani rice', 'basmoti chal', 'বাসমতি', 'বাসমতি চাল'],
  },
  {
    canonicalEn: 'Miniket Rice',
    canonicalBn: 'মিনিকেট চাল',
    categoryHint: 'Rice & Grains',
    defaultUnit: 'KG',
    terms: ['miniket rice', 'miniket', 'minikit', 'miniket chal', 'মিনিকেট', 'মিনিকেট চাল'],
  },
  {
    canonicalEn: 'Gobindobhog Rice',
    canonicalBn: 'গোবিন্দভোগ চাল',
    categoryHint: 'Rice & Grains',
    defaultUnit: 'KG',
    terms: ['gobindobhog', 'gobindo bhog', 'gobindobhog chal', 'গোবিন্দভোগ', 'গোবিন্দভোগ চাল'],
  },
  {
    canonicalEn: 'Atop Rice',
    canonicalBn: 'আতপ চাল',
    categoryHint: 'Rice & Grains',
    defaultUnit: 'KG',
    terms: ['atob rice', 'atop rice', 'atob chal', 'atop chal', 'atob', 'atop', 'আতপ', 'আতপ চাল'],
  },
  {
    canonicalEn: 'Swarna Rice',
    canonicalBn: 'স্বর্ণ চাল',
    categoryHint: 'Rice & Grains',
    defaultUnit: 'KG',
    terms: ['sarno rice', 'swarna rice', 'sarno chal', 'swarna chal', 'sarno', 'swarna', 'স্বর্ণ', 'স্বর্ণ চাল'],
  },
  {
    canonicalEn: 'Rice',
    canonicalBn: 'চাল',
    categoryHint: 'Rice & Grains',
    defaultUnit: 'KG',
    terms: [
      'rice',
      'chal',
      'chawl',
      'chaal',
      'bhat',
      'boiled rice',
      'parboiled rice',
      'চাল',
      'চাউল',
      'সিদ্ধ চাল',
    ],
  },
  {
    canonicalEn: 'Whole Wheat Atta',
    canonicalBn: 'আটা',
    categoryHint: 'Flours',
    defaultUnit: 'KG',
    terms: ['atta', 'whole wheat flour', 'wheat flour', 'ata', 'aata', 'chakki atta', 'আটা', 'গমের আটা'],
  },
  {
    canonicalEn: 'Maida Refined Flour',
    canonicalBn: 'ময়দা',
    categoryHint: 'Flours',
    defaultUnit: 'KG',
    terms: ['maida', 'refined flour', 'all purpose flour', 'moyda', 'moida', 'ময়দা'],
  },
  {
    canonicalEn: 'Suji Semolina',
    canonicalBn: 'সুজি',
    categoryHint: 'Flours',
    defaultUnit: 'Packet',
    terms: ['suji', 'sooji', 'semolina', 'rava', 'সুজি'],
  },
  {
    canonicalEn: 'Besan Gram Flour',
    canonicalBn: 'বেসন',
    categoryHint: 'Flours',
    defaultUnit: 'Gram',
    terms: ['besan', 'gram flour', 'beshon', 'বেসন'],
  },
  {
    canonicalEn: 'Puffed Rice (Muri)',
    canonicalBn: 'মুড়ি',
    categoryHint: 'Snacks & Staples',
    defaultUnit: 'Packet',
    terms: ['puffed rice', 'muri', 'murmura', 'মুড়ি'],
  },
  {
    canonicalEn: 'Flattened Rice (Chira)',
    canonicalBn: 'চিড়া',
    categoryHint: 'Snacks & Staples',
    defaultUnit: 'KG',
    terms: ['flattened rice', 'poha', 'chira', 'chire', 'চিড়া', 'চিড়ে'],
  },
  {
    canonicalEn: 'Vermicelli (Semai)',
    canonicalBn: 'সেমাই',
    categoryHint: 'Snacks & Staples',
    defaultUnit: 'Packet',
    terms: ['vermicelli', 'semai', 'shemai', 'sewai', 'lachha semai', 'সেমাই', 'লাচ্ছা সেমাই'],
  },

  // Lentils & Pulses
  {
    canonicalEn: 'Musur Dal',
    canonicalBn: 'মুসুর ডাল',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: [
      'musur dal',
      'musur',
      'masoor dal',
      'masur dal',
      'red lentils',
      'moshur dal',
      'mosur dal',
      'moshurer dal',
      'মুসুর',
      'মুসুর ডাল',
      'মসুর',
      'মসুর ডাল',
      'মসুরের ডাল',
    ],
  },
  {
    canonicalEn: 'Moong Dal',
    canonicalBn: 'মুগ ডাল',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['moong dal', 'mung dal', 'moog dal', 'mug dal', 'মুগ', 'মুগ ডাল'],
  },
  {
    canonicalEn: 'Gota Boot (Whole Chickpeas)',
    canonicalBn: 'গোটা ছোলা',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['guta boot', 'gota boot', 'boot', 'গোটা বুট', 'গোটা ছোলা', 'বুট'],
  },
  {
    canonicalEn: 'Chana Dal',
    canonicalBn: 'ছোলার ডাল',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['chana dal', 'chola dal', 'cholar dal', 'boot dal', 'buter dal', 'chickpea lentils', 'ছোলা', 'ছোলার ডাল', 'বুটের ডাল'],
  },
  {
    canonicalEn: 'Motor (Yellow Peas)',
    canonicalBn: 'মটর',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['motor', 'matar', 'white peas', 'yellow peas', 'মটর'],
  },
  {
    canonicalEn: 'Dal / Lentils',
    canonicalBn: 'ডাল',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['dal', 'daal', 'lentils', 'pulses', 'motor dal', 'toor dal', 'arhar dal', 'ডাল'],
  },

  // Sugar, Salt & Sweeteners
  {
    canonicalEn: 'Sugar',
    canonicalBn: 'চিনি',
    categoryHint: 'Essentials',
    defaultUnit: 'KG',
    terms: ['sugar', 'chini', 'cheeni', 'চিনি'],
  },
  {
    canonicalEn: 'Salt',
    canonicalBn: 'লবণ',
    categoryHint: 'Essentials',
    defaultUnit: 'Packet',
    terms: ['salt', 'iodized salt', 'lobon', 'laban', 'nun', 'noon', 'লবণ', 'নুন'],
  },
  {
    canonicalEn: 'Jaggery (Gur)',
    canonicalBn: 'গুড়',
    categoryHint: 'Essentials',
    defaultUnit: 'KG',
    terms: ['jaggery', 'gur', 'goor', 'patali', 'khejurer gur', 'গুড়', 'পাটালি গুড়'],
  },
  {
    canonicalEn: 'Honey',
    canonicalBn: 'মধু',
    categoryHint: 'Essentials',
    defaultUnit: 'Gram',
    terms: ['honey', 'modhu', 'madhu', 'মধু'],
  },

  // Spices & Aromatics
  {
    canonicalEn: 'Turmeric Powder',
    canonicalBn: 'হলুদ গুঁড়ো',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: ['turmeric', 'turmeric powder', 'haldi', 'holud', 'holud guro', 'হলুদ', 'হলুদ গুঁড়ো', 'হলুদ গুঁড়া'],
  },
  {
    canonicalEn: 'Whole Dry Chilli',
    canonicalBn: 'গোটা শুকনো লঙ্কা',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['gota morich', 'guta morich', 'gota lonka', 'shukno lonka', 'গোটা মরিচ', 'গোটা শুকনো লঙ্কা'],
  },
  {
    canonicalEn: 'Red Chilli Powder',
    canonicalBn: 'লাল মরিচ গুঁড়ো',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: [
      'lal morich',
      'red chilli powder',
      'chilli',
      'chili',
      'red chilli',
      'mirch',
      'morich',
      'lonka',
      'lanka',
      'মরিচ',
      'লঙ্কা',
      'লঙ্কা গুঁড়ো',
      'মরিচ গুঁড়া',
    ],
  },
  {
    canonicalEn: 'Cumin Seeds / Powder',
    canonicalBn: 'জিরা',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: ['cumin', 'jeera', 'jira', 'jire', 'jeere', 'জিরা', 'জিরে', 'জিরা গুঁড়ো'],
  },
  {
    canonicalEn: 'Coriander Powder',
    canonicalBn: 'ধনে গুঁড়ো',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: ['coriander', 'dhania', 'dhonia', 'dhone', 'ধনে', 'ধনিয়া', 'ধনে গুঁড়ো'],
  },
  {
    canonicalEn: 'Garam Masala',
    canonicalBn: 'গরম মসলা',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: ['garam masala', 'gorom moshla', 'gorom mosla', 'মসলা', 'গরম মসলা', 'মশলা'],
  },
  {
    canonicalEn: 'Bay Leaf (Tejpata)',
    canonicalBn: 'তেজপাতা',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: ['bay leaf', 'tejpata', 'tej patta', 'তেজপাতা'],
  },
  {
    canonicalEn: 'Cardamom (Elach)',
    canonicalBn: 'এলাচ',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['cardamom', 'elaichi', 'elach', 'elachi', 'এলাচ'],
  },
  {
    canonicalEn: 'Cinnamon (Darchini)',
    canonicalBn: 'দারুচিনি',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['cinnamon', 'dalchini', 'darchini', 'দারুচিনি', 'দারচিনি'],
  },
  {
    canonicalEn: 'Black Pepper',
    canonicalBn: 'গোলমরিচ',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['black pepper', 'kali mirch', 'golmorich', 'gol morich', 'গোলমরিচ'],
  },
  {
    canonicalEn: 'Onion',
    canonicalBn: 'পেঁয়াজ',
    categoryHint: 'Fresh & Kitchen',
    defaultUnit: 'KG',
    terms: ['onion', 'onions', 'peyaj', 'piyaj', 'pyaj', 'পেঁয়াজ', 'পিয়াজ'],
  },
  {
    canonicalEn: 'Garlic',
    canonicalBn: 'রসুন',
    categoryHint: 'Fresh & Kitchen',
    defaultUnit: 'Gram',
    terms: ['garlic', 'roshun', 'rosun', 'rashun', 'lehsun', 'রসুন'],
  },
  {
    canonicalEn: 'Ginger',
    canonicalBn: 'আদা',
    categoryHint: 'Fresh & Kitchen',
    defaultUnit: 'Gram',
    terms: ['ginger', 'ada', 'aada', 'adrak', 'আদা'],
  },
  {
    canonicalEn: 'Potato',
    canonicalBn: 'আলু',
    categoryHint: 'Fresh & Kitchen',
    defaultUnit: 'KG',
    terms: ['potato', 'potatoes', 'alu', 'aaloo', 'aloo', 'আলু'],
  },

  // Beverages, Dairy, Bakery & Snacks
  {
    canonicalEn: 'Tea Leaf',
    canonicalBn: 'চা পাতা',
    categoryHint: 'Tea & Beverages',
    defaultUnit: 'Packet',
    terms: ['tea', 'tea leaf', 'chai', 'cha', 'cha pata', 'chaa', 'Assam tea', 'চা', 'চা পাতা'],
  },
  {
    canonicalEn: 'Coffee',
    canonicalBn: 'কফি',
    categoryHint: 'Tea & Beverages',
    defaultUnit: 'Packet',
    terms: ['coffee', 'nescafe', 'bru', 'kofi', 'কফি'],
  },
  {
    canonicalEn: 'Milk',
    canonicalBn: 'দুধ',
    categoryHint: 'Dairy',
    defaultUnit: 'Packet',
    terms: ['milk', 'milk powder', 'dudh', 'doodh', 'guro dudh', 'amul milk', 'amul taaza', 'দুধ', 'গুঁড়ো দুধ'],
  },
  {
    canonicalEn: 'Eggs',
    canonicalBn: 'ডিম',
    categoryHint: 'Dairy & Eggs',
    defaultUnit: 'Dozen',
    terms: ['egg', 'eggs', 'dim', 'deem', 'ডিম'],
  },
  {
    canonicalEn: 'Biscuits',
    canonicalBn: 'বিস্কুট',
    categoryHint: 'Snacks & Bakery',
    defaultUnit: 'Packet',
    terms: ['biscuit', 'biscuits', 'cookies', 'biskut', 'marie', 'parle', 'বিস্কুট'],
  },
  {
    canonicalEn: 'Bread',
    canonicalBn: 'পাউরুটি',
    categoryHint: 'Snacks & Bakery',
    defaultUnit: 'Packet',
    terms: ['bread', 'loaf', 'pauruti', 'pawruti', 'ruti', 'পাউরুটি'],
  },
  {
    canonicalEn: 'Noodles',
    canonicalBn: 'নুডলস',
    categoryHint: 'Snacks & Instant',
    defaultUnit: 'Packet',
    terms: ['noodles', 'maggi', 'yippee', 'chowmein', 'নুডলস', 'ম্যাগি'],
  },
  {
    canonicalEn: 'Chanachur Mixture',
    canonicalBn: 'চানাচুর',
    categoryHint: 'Snacks & Instant',
    defaultUnit: 'Packet',
    terms: ['chanachur', 'bhujia', 'mixture', 'namkeen', 'চানাচুর'],
  },
  {
    canonicalEn: 'Chips',
    canonicalBn: 'চিপস',
    categoryHint: 'Snacks & Instant',
    defaultUnit: 'Packet',
    terms: ['chips', 'lays', 'kurkure', 'wafer', 'চিপস'],
  },
  {
    canonicalEn: 'Soybean Chunks',
    canonicalBn: 'সয়াবিন বড়ি',
    categoryHint: 'Staples',
    defaultUnit: 'Packet',
    terms: ['soya chunks', 'soybean bori', 'soya bori', 'soyabin', 'luj soyabin', 'soyabadi', 'nutrela', 'সয়াবিন বড়ি'],
  },
  {
    canonicalEn: 'Chattu (Roasted Gram Flour)',
    canonicalBn: 'ছাতু',
    categoryHint: 'Flours',
    defaultUnit: 'Packet',
    terms: ['chattu', 'sattu', 'chana sattu', 'ছাতু'],
  },
  {
    canonicalEn: 'Mishri (Rock Sugar)',
    canonicalBn: 'মিছরি',
    categoryHint: 'Essentials',
    defaultUnit: 'Gram',
    terms: ['michri', 'misri', 'mishri', 'rock sugar', 'sugar candy', 'মিছরি'],
  },
  {
    canonicalEn: 'Dalda / Vanaspati',
    canonicalBn: 'ডালডা',
    categoryHint: 'Cooking Oil',
    defaultUnit: 'Packet',
    terms: ['dalda', 'vanaspati', 'ডালডা'],
  },

  // Household & Personal Care
  {
    canonicalEn: 'Bath Soap',
    canonicalBn: 'সাবান',
    categoryHint: 'Personal Care',
    defaultUnit: 'Piece',
    terms: ['soap', 'bath soap', 'lux', 'lifebuoy', 'dettol', 'saban', 'sabun', 'সাবান', 'গায়ের সাবান'],
  },
  {
    canonicalEn: 'Detergent Powder',
    canonicalBn: 'ডিটারজেন্ট / কাপড় কাচার সাবান',
    categoryHint: 'Household Care',
    defaultUnit: 'Packet',
    terms: [
      'detergent',
      'washing powder',
      'surf',
      'surf excel',
      'rin',
      'tide',
      'wheel',
      'kapor kacha saban',
      'ডিটারজেন্ট',
      'কাপড় কাচার সাবান',
      'সার্ফ',
    ],
  },
  {
    canonicalEn: 'Dishwash Bar / Gel',
    canonicalBn: 'বাসন মাজা সাবান',
    categoryHint: 'Household Care',
    defaultUnit: 'Piece',
    terms: ['dishwash', 'vim', 'pril', 'bason maja', 'বাসন মাজা', 'ডিশওয়াশ'],
  },
  {
    canonicalEn: 'Shampoo',
    canonicalBn: 'শ্যাম্পু',
    categoryHint: 'Personal Care',
    defaultUnit: 'Packet',
    terms: ['shampoo', 'clinic plus', 'sunsilk', 'dove', 'শ্যাম্পু'],
  },
  {
    canonicalEn: 'Toothpaste',
    canonicalBn: 'টুথপেস্ট',
    categoryHint: 'Personal Care',
    defaultUnit: 'Piece',
    terms: ['toothpaste', 'colgate', 'pepsodent', 'dabur red', 'majon', 'paste', 'টুথপেস্ট', 'মাজন'],
  },
  {
    canonicalEn: 'Mosquito Coil / Repellent',
    canonicalBn: 'মশার কয়েল',
    categoryHint: 'Household Care',
    defaultUnit: 'Box',
    terms: ['mosquito', 'coil', 'good knight', 'mortein', 'moshar coil', 'মশার কয়েল', 'মশা'],
  },
  {
    canonicalEn: 'Candle',
    canonicalBn: 'মোমবাতি',
    categoryHint: 'Household Care',
    defaultUnit: 'Packet',
    terms: ['candle', 'mombati', 'মোমবাতি'],
  },
  {
    canonicalEn: 'Matchbox',
    canonicalBn: 'দেশলাই',
    categoryHint: 'Household Care',
    defaultUnit: 'Box',
    terms: ['matchbox', 'match', 'deshlai', 'দেশলাই'],
  },
  {
    canonicalEn: 'Toilet Cleaner',
    canonicalBn: 'টয়লেট ক্লিনার',
    categoryHint: 'Household Care',
    defaultUnit: 'Piece',
    terms: ['toilet cleaner', 'harpic', 'lizol', 'phenyle', 'ফিনাইল', 'টয়লেট ক্লিনার'],
  },
  {
    canonicalEn: 'Green Chilli',
    canonicalBn: 'কাঁচা লঙ্কা',
    categoryHint: 'Fresh & Kitchen',
    defaultUnit: 'Gram',
    terms: ['green chilli', 'green chili', 'kacha lonka', 'kancha lonka', 'কাঁচা লঙ্কা', 'কাঁচা মরিচ'],
  },
  {
    canonicalEn: 'Tomato',
    canonicalBn: 'টমেটো',
    categoryHint: 'Fresh & Kitchen',
    defaultUnit: 'KG',
    terms: ['tomato', 'tomatoes', 'tometo', 'টমেটো'],
  },
  {
    canonicalEn: 'Lemon',
    canonicalBn: 'লেবু',
    categoryHint: 'Fresh & Kitchen',
    defaultUnit: 'Piece',
    terms: ['lemon', 'lemons', 'lime', 'lebu', 'পাতিলেবু', 'লেবু'],
  },
  {
    canonicalEn: 'Mustard Seeds',
    canonicalBn: 'সর্ষে',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['mustard seeds', 'mustard seed', 'sorshe', 'shorshe', 'rai', 'সর্ষে', 'সরিষা দানা'],
  },
  {
    canonicalEn: 'Nigella Seeds (Kalonji)',
    canonicalBn: 'কালোজিরা',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['kalonji', 'nigella', 'kalo jeera', 'kalo jira', 'kalojira', 'কালোজিরা', 'কালোজিরে'],
  },
  {
    canonicalEn: 'Panch Phoron',
    canonicalBn: 'পাঁচফোড়ন',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: ['panch phoron', 'panchphoron', 'panchforon', 'পাঁচফোড়ন'],
  },
  {
    canonicalEn: 'Poppy Seeds (Posto)',
    canonicalBn: 'পোস্ত',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['poppy seed', 'poppy seeds', 'posto', 'পোস্ত'],
  },
  {
    canonicalEn: 'Cloves (Lobongo)',
    canonicalBn: 'লবঙ্গ',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Gram',
    terms: ['cloves', 'clove', 'lobongo', 'laung', 'লবঙ্গ'],
  },
  {
    canonicalEn: 'Asafoetida (Hing)',
    canonicalBn: 'হিং',
    categoryHint: 'Spices & Masala',
    defaultUnit: 'Packet',
    terms: ['hing', 'asafoetida', 'heeng', 'হিং'],
  },
  {
    canonicalEn: 'Urad Dal (Biuli Dal)',
    canonicalBn: 'বিউলির ডাল',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['urad dal', 'biuli dal', 'biulir dal', 'kalai dal', 'বিউলির ডাল', 'কলাই ডাল'],
  },
  {
    canonicalEn: 'Motor Dal (Yellow Split Peas)',
    canonicalBn: 'মটর ডাল',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['motor dal', 'matar dal', 'yellow peas', 'মটর ডাল'],
  },
  {
    canonicalEn: 'Chana (Chickpeas)',
    canonicalBn: 'ছোলা',
    categoryHint: 'Dal & Pulses',
    defaultUnit: 'KG',
    terms: ['chana', 'chola', 'chickpeas', 'kabuli chana', 'ছোলা', 'কাবুলি ছোলা'],
  },
  {
    canonicalEn: 'Butter',
    canonicalBn: 'মাখন',
    categoryHint: 'Dairy',
    defaultUnit: 'Packet',
    terms: ['butter', 'makhan', 'makhon', 'amul butter', 'মাখন', 'বাটার'],
  },
  {
    canonicalEn: 'Paneer',
    canonicalBn: 'পনির',
    categoryHint: 'Dairy',
    defaultUnit: 'Gram',
    terms: ['paneer', 'ponir', 'পনির'],
  },
  {
    canonicalEn: 'Curd (Doi)',
    canonicalBn: 'দই',
    categoryHint: 'Dairy',
    defaultUnit: 'Packet',
    terms: ['curd', 'yogurt', 'yoghurt', 'doi', 'dahi', 'দই', 'টক দই', 'মিষ্টি দই'],
  },
  {
    canonicalEn: 'Ketchup / Tomato Sauce',
    canonicalBn: 'টমেটো সস',
    categoryHint: 'Snacks & Instant',
    defaultUnit: 'Piece',
    terms: ['ketchup', 'tomato sauce', 'sauce', 'kissan', 'টমেটো সস', 'সস'],
  },
  {
    canonicalEn: 'Pickle (Achar)',
    canonicalBn: 'আচার',
    categoryHint: 'Snacks & Staples',
    defaultUnit: 'Piece',
    terms: ['pickle', 'achar', 'aachar', 'আচার'],
  },
  {
    canonicalEn: 'Papad',
    canonicalBn: 'পাঁপড়',
    categoryHint: 'Snacks & Staples',
    defaultUnit: 'Packet',
    terms: ['papad', 'pampor', 'papor', 'পাঁপড়'],
  },
  {
    canonicalEn: 'Raisins (Kismis)',
    canonicalBn: 'কিশমিশ',
    categoryHint: 'Dry Fruits',
    defaultUnit: 'Gram',
    terms: ['raisin', 'raisins', 'kismis', 'kishmish', 'কিশমিশ'],
  },
  {
    canonicalEn: 'Cashew Nuts (Kaju)',
    canonicalBn: 'কাজু বাদাম',
    categoryHint: 'Dry Fruits',
    defaultUnit: 'Gram',
    terms: ['cashew', 'cashews', 'kaju', 'kaju badam', 'কাজু', 'কাজু বাদাম'],
  },
  {
    canonicalEn: 'Peanuts (Badam)',
    canonicalBn: 'চিনাবাদাম',
    categoryHint: 'Dry Fruits',
    defaultUnit: 'Gram',
    terms: ['peanut', 'peanuts', 'badam', 'chinabadam', 'বাদাম', 'চিনাবাদাম'],
  },
  {
    canonicalEn: 'Soft Drink / Cold Drink',
    canonicalBn: 'কোল্ড ড্রিঙ্কস',
    categoryHint: 'Tea & Beverages',
    defaultUnit: 'Piece',
    terms: ['cold drink', 'soft drink', 'coca cola', 'pepsi', 'sprite', 'thums up', 'fanta', 'কোল্ড ড্রিঙ্কস', 'ঠান্ডা পানীয়'],
  },
  {
    canonicalEn: 'Drinking Water',
    canonicalBn: 'পানীয় জল',
    categoryHint: 'Tea & Beverages',
    defaultUnit: 'Litre',
    terms: ['drinking water', 'mineral water', 'bisleri', 'water bottle', 'jol', 'জল', 'পানীয় জল'],
  },
  {
    canonicalEn: 'Cake',
    canonicalBn: 'কেক',
    categoryHint: 'Snacks & Bakery',
    defaultUnit: 'Piece',
    terms: ['cake', 'tiffin cake', 'fruit cake', 'কেক'],
  },
  {
    canonicalEn: 'Chocolate',
    canonicalBn: 'চকোলেট',
    categoryHint: 'Snacks & Bakery',
    defaultUnit: 'Piece',
    terms: ['chocolate', 'dairy milk', 'kitkat', 'munch', 'perk', '5 star', 'চকোলেট'],
  },
  {
    canonicalEn: 'Handwash',
    canonicalBn: 'হ্যান্ডওয়াশ',
    categoryHint: 'Personal Care',
    defaultUnit: 'Piece',
    terms: ['handwash', 'hand wash', 'liquid soap', 'হ্যান্ডওয়াশ'],
  },
  {
    canonicalEn: 'Incense Sticks (Agarbatti)',
    canonicalBn: 'ধূপকাঠি',
    categoryHint: 'Household Care',
    defaultUnit: 'Packet',
    terms: ['agarbatti', 'incense', 'dhup', 'dhupkathi', 'ধূপ', 'ধূপকাঠি'],
  },
  {
    canonicalEn: 'Toothbrush',
    canonicalBn: 'টুথব্রাশ',
    categoryHint: 'Personal Care',
    defaultUnit: 'Piece',
    terms: ['toothbrush', 'tooth brush', 'ব্রাশ', 'টুথব্রাশ'],
  },
];

const UNIT_ALIASES: Array<{ regex: RegExp; unit: ProductUnit; standardLabel: string }> = [
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:kg|kilo|kilos|kilogram|কেজি|কিলো)(?=\s|$)/i, unit: 'KG', standardLabel: 'KG' },
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:gm|gms|g|gram|grams|গ্রাম)(?=\s|$)/i, unit: 'Gram', standardLabel: 'Gram' },
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:ltr|litre|litres|liter|liters|l|লিটার|লিঃ)(?=\s|$)/i, unit: 'Litre', standardLabel: 'Litre' },
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:ml|millilitre|milliliter|মিলি|মিলিলিটার)(?=\s|$)/i, unit: 'ML', standardLabel: 'ML' },
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:pcs|pc|piece|pieces|পিস|টা|টি)(?=\s|$)/i, unit: 'Piece', standardLabel: 'Piece' },
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:pkt|pkts|pack|packet|packets|প্যাকেট)(?=\s|$)/i, unit: 'Packet', standardLabel: 'Packet' },
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:box|boxes|বক্স|পেটি)(?=\s|$)/i, unit: 'Box', standardLabel: 'Box' },
  { regex: /(?:^|\s)(\d+(?:\.\d+)?)\s*(?:dz|dozen|ডজন)(?=\s|$)/i, unit: 'Dozen', standardLabel: 'Dozen' },
];

const STOP_WORDS = new Set([
  'i',
  'want',
  'need',
  'give',
  'me',
  'please',
  'do',
  'you',
  'have',
  'buy',
  'find',
  'show',
  'for',
  'and',
  'or',
  'the',
  'a',
  'an',
  'with',
  'under',
  'price',
  'low',
  'cheap',
  'cheapest',
  'budget',
  'affordable',
  'rs',
  'inr',
  'amake',
  'amar',
  'amader',
  'dao',
  'deben',
  'dekhao',
  'dekha',
  'dekhaw',
  'dekhun',
  'dekhben',
  'ache',
  'achhe',
  'ki',
  'lagbe',
  'chai',
  'khabo',
  'kinbo',
  'koto',
  'dam',
  'damer',
  'kom',
  'sosta',
  'bhalo',
  'valo',
  'ektu',
  'din',
  'nibo',
  'আমাকে',
  'আমার',
  'দাও',
  'দিন',
  'আছে',
  'কি',
  'লাগবে',
  'চাই',
  'কিনব',
  'দেখাও',
  'দেখুন',
  'দেখান',
  'দেখাবেন',
  'কম',
  'দামের',
  'দাম',
  'সস্তা',
  'ভালো',
  'একটু',
  'কত',
]);

export function convertBengaliDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch);
}

export function hasBengaliScript(input: string): boolean {
  return /[\u0980-\u09FF]/.test(input);
}

export function normalizeTextForSearch(input: string): string {
  return convertBengaliDigits(input || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/([a-zA-Z0-9])([\u0980-\u09FF])/g, '$1 $2')
    .replace(/([\u0980-\u09FF])([a-zA-Z0-9])/g, '$1 $2')
    .replace(/[.,/#!$%^&*;:{}=\-_`~()'"?।|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchingConcepts(text: string): BilingualConcept[] {
  const norm = normalizeTextForSearch(text);
  if (!norm) return [];
  const padded = ` ${norm} `;
  const matched: BilingualConcept[] = [];

  for (const concept of BENGALI_ENGLISH_CONCEPTS) {
    let hit = false;
    for (const term of concept.terms) {
      const cleanTerm = normalizeTextForSearch(term);
      if (!cleanTerm) continue;
      if (padded.includes(` ${cleanTerm} `) || (cleanTerm.length >= 4 && norm.includes(cleanTerm))) {
        hit = true;
        break;
      }
    }
    if (hit) {
      matched.push(concept);
    }
  }
  return matched;
}

export function extractBilingualSearchTokens(text: string): string[] {
  const norm = normalizeTextForSearch(text);
  if (!norm) return [];

  const tokens = new Set<string>();
  for (const word of norm.split(' ')) {
    if (word && !STOP_WORDS.has(word)) {
      tokens.add(word);
    }
  }

  const concepts = findMatchingConcepts(norm);
  for (const concept of concepts) {
    for (const part of normalizeTextForSearch(concept.canonicalEn).split(' ')) {
      if (part) tokens.add(part);
    }
    for (const part of normalizeTextForSearch(concept.canonicalBn).split(' ')) {
      if (part) tokens.add(part);
    }
    for (const term of concept.terms) {
      for (const part of normalizeTextForSearch(term).split(' ')) {
        if (part && part.length >= 2) tokens.add(part);
      }
    }
  }

  return Array.from(tokens);
}

export function getProductNormalizedHaystack(
  product: Pick<Product, 'name' | 'description' | 'categoryName' | 'otherDetails' | 'barcode' | 'unit'>
): { rawNormalized: string; expandedTokens: Set<string>; concepts: BilingualConcept[] } {
  const rawCombined = [
    product.name,
    product.categoryName,
    product.description,
    product.otherDetails,
    product.barcode,
    product.unit,
  ]
    .filter(Boolean)
    .join(' ');

  const rawNormalized = normalizeTextForSearch(rawCombined);
  const concepts = findMatchingConcepts(rawCombined);
  const expandedTokens = new Set<string>(extractBilingualSearchTokens(rawCombined));

  return { rawNormalized, expandedTokens, concepts };
}

export function scoreBilingualProductMatch(
  product: Pick<Product, 'name' | 'description' | 'categoryName' | 'otherDetails' | 'barcode' | 'unit'>,
  query: string
): number {
  const normQuery = normalizeTextForSearch(query);
  if (!normQuery) return 1;

  const { rawNormalized, expandedTokens, concepts } = getProductNormalizedHaystack(product);
  const rawName = normalizeTextForSearch(product.name);

  if (rawName === normQuery) return 100;
  if (rawName.includes(normQuery)) return 85;
  if (rawNormalized.includes(normQuery)) return 70;

  const queryConcepts = findMatchingConcepts(normQuery);
  let score = 0;

  if (queryConcepts.length > 0 && concepts.length > 0) {
    for (const qc of queryConcepts) {
      if (concepts.some((pc) => pc.canonicalEn === qc.canonicalEn)) {
        score += 65;
      }
    }
  }

  const rawWords = normQuery.split(' ').filter((w) => w && !STOP_WORDS.has(w));
  const queryExpanded = extractBilingualSearchTokens(normQuery);

  let directWordHits = 0;
  for (const w of rawWords) {
    if (rawName.includes(w)) {
      directWordHits += 2;
    } else if (rawNormalized.includes(w) || expandedTokens.has(w)) {
      directWordHits += 1;
    }
  }

  if (rawWords.length > 0 && directWordHits >= rawWords.length) {
    score += 45 + directWordHits * 4;
  } else {
    score += directWordHits * 15;
  }

  let crossHits = 0;
  for (const tok of queryExpanded) {
    if (expandedTokens.has(tok)) {
      crossHits += 1;
    }
  }
  score += Math.min(35, crossHits * 8);

  // Require meaningful overlap for multi-word queries when direct match didn't occur
  if (rawWords.length > 1 && directWordHits === 0 && score < 50) {
    return 0;
  }

  return score;
}

export function matchesBilingualProductQuery(
  product: Pick<Product, 'name' | 'description' | 'categoryName' | 'otherDetails' | 'barcode' | 'unit'>,
  query: string
): boolean {
  if (!query.trim()) return true;
  return scoreBilingualProductMatch(product, query) >= 18;
}

function titleCaseClean(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => {
      if (!word) return '';
      if (/^[A-Z0-9]{2,5}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

export function normalizeProductInput(input: {
  name: string;
  description?: string;
  unit?: ProductUnit;
  categoryName?: string;
}): NormalizedProductSuggestion {
  const rawName = (input.name || '').trim();
  const converted = convertBengaliDigits(rawName).normalize('NFC').trim();
  const combined = `${converted} ${input.description || ''}`.trim();

  const hasBn = hasBengaliScript(rawName);
  const hasEn = /[a-zA-Z]/.test(rawName);
  const matchedConcepts = findMatchingConcepts(combined);

  let detectedLanguage: NormalizedProductSuggestion['detectedLanguage'] = 'en';
  if (hasBn && hasEn) {
    detectedLanguage = 'mixed';
  } else if (hasBn) {
    detectedLanguage = 'bn';
  } else if (
    matchedConcepts.some((c) =>
      c.terms.some((t) => !hasBengaliScript(t) && normalizeTextForSearch(converted).includes(t) && t !== c.canonicalEn.toLowerCase())
    )
  ) {
    detectedLanguage = 'banglish';
  }

  let detectedUnit: ProductUnit | null = null;
  let detectedPackLabel: string | null = null;
  for (const rule of UNIT_ALIASES) {
    const m = converted.match(rule.regex);
    if (m) {
      detectedUnit = rule.unit;
      detectedPackLabel = `${m[1]} ${rule.standardLabel}`;
      break;
    }
  }

  const primaryConcept = matchedConcepts[0];
  const suggestedEnglishName = primaryConcept
    ? primaryConcept.canonicalEn
    : titleCaseClean(converted.replace(/[\u0980-\u09FF]+/g, ' ').trim() || converted);

  const suggestedBengaliName = primaryConcept ? primaryConcept.canonicalBn : '';

  const baseDisplay =
    suggestedBengaliName && suggestedEnglishName && !suggestedEnglishName.includes(suggestedBengaliName)
      ? `${suggestedEnglishName} (${suggestedBengaliName})`
      : suggestedEnglishName || converted;

  const suggestedDisplayName = detectedPackLabel && !baseDisplay.toLowerCase().includes(detectedPackLabel.toLowerCase())
    ? `${baseDisplay} · ${detectedPackLabel}`
    : baseDisplay;

  const keywords = new Set<string>();
  if (primaryConcept) {
    keywords.add(primaryConcept.canonicalEn);
    keywords.add(primaryConcept.canonicalBn);
    primaryConcept.terms.slice(0, 6).forEach((t) => keywords.add(t));
  }
  if (detectedPackLabel) keywords.add(detectedPackLabel);

  const keywordArray = Array.from(keywords).slice(0, 8);
  const otherDetailsTags = keywordArray.length
    ? `Search tags: ${keywordArray.join(', ')}`.slice(0, 500)
    : '';

  return {
    detectedLanguage,
    cleanedInput: converted,
    suggestedEnglishName,
    suggestedBengaliName,
    suggestedDisplayName: suggestedDisplayName.slice(0, 120),
    suggestedCategoryHint: primaryConcept?.categoryHint || input.categoryName || 'General',
    suggestedUnit: detectedUnit || primaryConcept?.defaultUnit || null,
    suggestedPackLabel: detectedPackLabel,
    searchKeywords: keywordArray,
    otherDetailsTags,
  };
}

function extractRequestedQuantityAndPack(segment: string): {
  quantity: number;
  packHint?: string;
  strippedSegment: string;
} {
  const norm = normalizeTextForSearch(segment);
  let quantity = 1;
  let packHint: string | undefined;

  for (const rule of UNIT_ALIASES) {
    const match = norm.match(rule.regex);
    if (match) {
      packHint = `${match[1]} ${rule.standardLabel}`;
      break;
    }
  }

  // Standalone leading or trailing quantity e.g. "2 soap", "chal 3"
  const leadingNum = norm.match(/^(\d+(?:\.\d+)?)\s+/);
  if (leadingNum && !packHint) {
    const val = Number(leadingNum[1]);
    if (Number.isFinite(val) && val > 0 && val <= 50) {
      quantity = Math.max(1, Math.round(val));
    }
  } else {
    for (const token of norm.split(' ')) {
      if (token in BENGALI_NUMBER_WORDS && !packHint) {
        const val = BENGALI_NUMBER_WORDS[token];
        if (val >= 1) quantity = Math.round(val);
        break;
      }
    }
  }

  const strippedSegment = norm
    .replace(/(?:^|\s)\d+(?:\.\d+)?\s*(?:kg|kilo|kilos|kilogram|gm|gms|g|gram|grams|ltr|litre|litres|liter|liters|l|ml|pcs|pc|piece|pieces|pkt|pkts|pack|packet|packets|box|boxes|dozen|কেজি|কিলো|গ্রাম|লিটার|মিলি|পিস|প্যাকেট|বক্স|ডজন)(?=\s|$)/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { quantity, packHint, strippedSegment: strippedSegment || norm };
}

export function parseMultiItemShoppingList(query: string, products: Product[]): ParsedShoppingListItem[] {
  const available = products.filter((p) => p.isPublished && !p.isArchived && p.stock > 0);
  if (!available.length || !query.trim()) return [];

  const normFull = normalizeTextForSearch(query);
  const wantsLowPrice = /(?:kom\s+dam|কম\s+দাম|sosta|সস্তা|cheap|cheapest|low\s+price|lowest|budget)/.test(
    normFull
  );

  // Split by comma, newline, 'and', 'ও', 'এবং', 'ar'
  const rawSegments = query
    .split(/[,;\n]+|\s+(?:and|&|ও|এবং|আর|plus)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const segments = rawSegments.length > 0 ? rawSegments : [query.trim()];
  const pickedProductIds = new Set<string>();
  const results: ParsedShoppingListItem[] = [];

  // Single-phrase browsing query (e.g. "Amake alu dekhao", "কম দামের সাবান দেখাও", "Show me biscuits")
  if (segments.length === 1) {
    const { quantity, packHint, strippedSegment } = extractRequestedQuantityAndPack(segments[0]);
    const ranked = available
      .map((product) => ({
        product,
        score: Math.max(
          scoreBilingualProductMatch(product, strippedSegment),
          scoreBilingualProductMatch(product, segments[0])
        ),
      }))
      .filter((entry) => entry.score >= 22)
      .sort((a, b) => {
        if (wantsLowPrice) {
          const priceDiff = a.product.sellingPrice - b.product.sellingPrice;
          if (priceDiff !== 0) return priceDiff;
        }
        return b.score - a.score;
      });

    for (const entry of ranked.slice(0, 5)) {
      const unitOptions = getEffectiveProductUnitOptions(entry.product);
      let chosenUnit = unitOptions[0];
      if (packHint) {
        const hintNorm = normalizeTextForSearch(packHint);
        const exactUnit = unitOptions.find((u) =>
          normalizeTextForSearch(u.label).includes(hintNorm)
        );
        if (exactUnit) chosenUnit = exactUnit;
      }
      const maxPacks = getMaxPurchasablePacks(entry.product.stock, chosenUnit);
      if (maxPacks <= 0) continue;

      pickedProductIds.add(entry.product.id);
      results.push({
        rawSegment: segments[0],
        quantity: Math.min(Math.max(1, quantity), maxPacks),
        requestedPackHint: packHint,
        product: entry.product,
        unitOption: chosenUnit,
        score: entry.score,
      });
    }
    return results;
  }

  for (const segment of segments) {
    const { quantity, packHint, strippedSegment } = extractRequestedQuantityAndPack(segment);
    const ranked = available
      .map((product) => ({
        product,
        score: Math.max(
          scoreBilingualProductMatch(product, strippedSegment),
          scoreBilingualProductMatch(product, segment)
        ),
      }))
      .filter((entry) => entry.score >= 22)
      .sort((a, b) => {
        if (wantsLowPrice) {
          const priceDiff = a.product.sellingPrice - b.product.sellingPrice;
          if (priceDiff !== 0) return priceDiff;
        }
        return b.score - a.score;
      });

    const best = ranked.find((r) => !pickedProductIds.has(r.product.id)) || ranked[0];
    if (!best) continue;

    const unitOptions = getEffectiveProductUnitOptions(best.product);
    let chosenUnit = unitOptions[0];
    if (packHint) {
      const hintNorm = normalizeTextForSearch(packHint);
      const exactUnit = unitOptions.find((u) =>
        normalizeTextForSearch(u.label).includes(hintNorm)
      );
      if (exactUnit) {
        chosenUnit = exactUnit;
      }
    }

    const maxPacks = getMaxPurchasablePacks(best.product.stock, chosenUnit);
    if (maxPacks <= 0) continue;

    pickedProductIds.add(best.product.id);
    results.push({
      rawSegment: segment,
      quantity: Math.min(Math.max(1, quantity), maxPacks),
      requestedPackHint: packHint,
      product: best.product,
      unitOption: chosenUnit,
      score: best.score,
    });
  }

  return results;
}
