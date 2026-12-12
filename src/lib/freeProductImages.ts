import type { Product } from '../types';
import { BENGALI_ENGLISH_CONCEPTS, convertBengaliDigits, hasBengaliScript, normalizeTextForSearch } from './bengaliNormalizer';
import { STUDIO_PRODUCT_IMAGES } from './format';
import {
  compressImageToFreeDataUrl,
  estimateBase64BinaryBytes,
  isValidImageUrlValue,
} from './imageCompression';

export type FreeImageSourceKind =
  | 'cache'
  | 'store_library'
  | 'wikipedia'
  | 'themealdb'
  | 'open_food_facts'
  | 'wikimedia_commons'
  | 'bundled_asset'
  | 'manual';

export interface FreeImageCandidate {
  id: string;
  url: string;
  thumbnailUrl: string;
  source: FreeImageSourceKind;
  sourceLabel: string;
  title: string;
  license?: string;
  conceptKey?: string;
}

export interface FreeImageSearchResult {
  status: 'matched' | 'ambiguous' | 'no_match';
  conceptKey: string | null;
  canonicalLabel: string;
  categoryLabel?: string;
  queryUsed: string;
  candidates: FreeImageCandidate[];
  reason?: string;
}

interface VisualConceptSpec {
  conceptKey: string;
  canonicalEn: string;
  categoryLabel: string;
  aliases: string[];
  wikiTitle?: string;
  mealDbIngredient?: string;
  offQuery?: string;
  offRequiredTerms?: string[];
  commonsQuery: string;
  preferMealDb?: boolean;
  preferOpenFoodFacts?: boolean;
  isNonFoodCare?: boolean;
  bundledAssetUrl?: string;
}

interface CachedFreeImageEntry {
  dataUrl: string;
  source: FreeImageSourceKind;
  sourceLabel: string;
  title: string;
  license?: string;
  conceptKey?: string;
  savedAt: number;
}

const FREE_IMAGE_CACHE_KEY = 'aahan_free_img_cache_v2';
const CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const MAX_LOCAL_CACHE_ENTRIES = 60;

const ASSET_RICE = STUDIO_PRODUCT_IMAGES[0]?.url;
const ASSET_SPICES = STUDIO_PRODUCT_IMAGES[1]?.url;
const ASSET_OIL = STUDIO_PRODUCT_IMAGES[2]?.url;
const ASSET_TEA_BISCUIT = STUDIO_PRODUCT_IMAGES[3]?.url;
const ASSET_HOUSEHOLD = STUDIO_PRODUCT_IMAGES[4]?.url;

const VISUAL_CONCEPTS: VisualConceptSpec[] = [
  // Dal & Pulses (Placed first so specific dal names always win cleanly)
  {
    conceptKey: 'motor_dal',
    canonicalEn: 'Dried Yellow Peas (Motor Dal)',
    categoryLabel: 'Dal & Pulses',
    aliases: [
      'motor', 'matar', 'motor dal', 'matar dal', 'motor daler', 'matar daler',
      'white peas', 'yellow peas', 'dried peas', 'split peas', 'yellow split peas',
      'ghugni motor', 'sada motor', 'মটর', 'মটর ডাল', 'সাদা মটর', 'ঘুগনি মটর',
    ],
    wikiTitle: 'Split_pea',
    mealDbIngredient: 'Yellow Split Peas',
    offQuery: 'yellow split peas matar',
    commonsQuery: 'dried yellow split peas food grocery',
  },
  {
    conceptKey: 'musur_dal',
    canonicalEn: 'Red Lentils (Musur Dal)',
    categoryLabel: 'Dal & Pulses',
    aliases: [
      'musur dal', 'musur', 'masoor dal', 'masur dal', 'red lentils', 'moshur dal',
      'mosur dal', 'moshurer dal', 'choto musur', 'boro musur',
      'মুসুর', 'মুসুর ডাল', 'মসুর', 'মসুর ডাল', 'মসুরের ডাল',
    ],
    wikiTitle: 'Lentil',
    mealDbIngredient: 'Lentils',
    offQuery: 'masoor dal red lentils',
    commonsQuery: 'red lentils masoor dal food grocery',
  },
  {
    conceptKey: 'moong_dal',
    canonicalEn: 'Yellow Mung Lentils (Moong Dal)',
    categoryLabel: 'Dal & Pulses',
    aliases: [
      'moong dal', 'mung dal', 'moog dal', 'mug dal', 'sona moong', 'shona mug',
      'moong', 'mung beans', 'মুগ', 'মুগ ডাল', 'সোনা মুগ',
    ],
    wikiTitle: 'Mung_bean',
    mealDbIngredient: 'Lentils',
    offQuery: 'moong dal',
    commonsQuery: 'yellow moong dal mung beans food grocery',
  },
  {
    conceptKey: 'chana_dal',
    canonicalEn: 'Split Chickpeas (Chana Dal)',
    categoryLabel: 'Dal & Pulses',
    aliases: [
      'chana dal', 'chola dal', 'cholar dal', 'boot dal', 'buter dal', 'gota boot', 'guta boot',
      'boot', 'chana', 'chola', 'chickpeas', 'kabuli chana', 'chana masala',
      'ছোলা', 'ছোলার ডাল', 'গোটা বুট', 'বুট', 'কাবুলি ছোলা',
    ],
    wikiTitle: 'Chickpea',
    mealDbIngredient: 'Chickpeas',
    offQuery: 'chana dal chickpeas',
    commonsQuery: 'chana dal chickpeas food grocery',
  },
  {
    conceptKey: 'toor_dal',
    canonicalEn: 'Toor / Arhar Dal',
    categoryLabel: 'Dal & Pulses',
    aliases: ['toor dal', 'arhar dal', 'arhar', 'tuar dal', 'orhor dal', 'অড়হর ডাল', 'তুর ডাল'],
    wikiTitle: 'Lentil',
    mealDbIngredient: 'Yellow Split Peas',
    offQuery: 'toor dal',
    commonsQuery: 'toor dal yellow lentils food grocery',
  },
  {
    conceptKey: 'urad_dal',
    canonicalEn: 'Black Gram (Biuli / Urad Dal)',
    categoryLabel: 'Dal & Pulses',
    aliases: [
      'urad dal', 'biuli dal', 'biulir dal', 'kalai dal', 'mashkalai', 'black gram',
      'বিউলির ডাল', 'কলাই ডাল', 'উড়দ ডাল',
    ],
    wikiTitle: 'Vigna_mungo',
    mealDbIngredient: 'Lentils',
    commonsQuery: 'urad dal black gram food grocery',
  },
  {
    conceptKey: 'rajma',
    canonicalEn: 'Red Kidney Beans (Rajma)',
    categoryLabel: 'Dal & Pulses',
    aliases: ['rajma', 'kidney beans', 'red kidney beans', 'rajma chitra', 'রাজমা'],
    wikiTitle: 'Kidney_bean',
    mealDbIngredient: 'Kidney Beans',
    commonsQuery: 'red kidney beans rajma food grocery',
  },
  {
    conceptKey: 'soya_chunks',
    canonicalEn: 'Soybean Chunks (Soya Bori)',
    categoryLabel: 'Dal & Pulses',
    aliases: ['soya chunks', 'soybean bori', 'soya bori', 'soyabin', 'luj soyabin', 'soyabadi', 'nutrela', 'সয়াবিন বড়ি', 'নিউট্রেলা'],
    wikiTitle: 'Textured_vegetable_protein',
    mealDbIngredient: 'Soya Bean',
    offQuery: 'soya chunks',
    commonsQuery: 'soya chunks soy protein food grocery',
  },
  {
    conceptKey: 'dal',
    canonicalEn: 'Lentils / Dal',
    categoryLabel: 'Dal & Pulses',
    aliases: ['dal', 'daal', 'lentils', 'pulses', 'ডাল'],
    wikiTitle: 'Lentil',
    mealDbIngredient: 'Lentils',
    commonsQuery: 'indian lentils dal food grocery',
  },

  // Cooking Oils & Ghee
  {
    conceptKey: 'mustard_oil',
    canonicalEn: 'Mustard Oil',
    categoryLabel: 'Cooking Oils & Ghee',
    aliases: [
      'mustard oil', 'musterd oil', 'musterd', 'kachi ghani', 'sorisha', 'sorishar tel',
      'sorsher tel', 'shorsher tel', 'sorse tel', 'shorse tel', 'fortune mustard', 'dhara mustard',
      'সরিষা', 'সরিষার তেল', 'সরষের তেল', 'সর্ষের তেল', 'খাঁটি সরিষার তেল',
    ],
    preferOpenFoodFacts: true,
    offQuery: 'kachi ghani mustard oil',
    offRequiredTerms: ['mustard', 'oil'],
    mealDbIngredient: 'Sunflower Oil',
    commonsQuery: 'mustard oil bottle cooking food grocery',
    bundledAssetUrl: ASSET_OIL,
  },
  {
    conceptKey: 'soybean_oil',
    canonicalEn: 'Soybean Cooking Oil',
    categoryLabel: 'Cooking Oils & Ghee',
    aliases: [
      'soybean oil', 'soyabean oil', 'soya oil', 'refined oil', 'sada tel', 'shada tel',
      'soyabean tel', 'edible oil', 'cooking oil', 'fortune soya', 'সয়াবিন তেল', 'সাদা তেল', 'ভোজ্য তেল', 'রান্নার তেল',
    ],
    wikiTitle: 'Soybean_oil',
    mealDbIngredient: 'Vegetable Oil',
    offQuery: 'soybean cooking oil',
    offRequiredTerms: ['oil'],
    commonsQuery: 'soybean cooking oil bottle food grocery',
    bundledAssetUrl: ASSET_OIL,
  },
  {
    conceptKey: 'sunflower_oil',
    canonicalEn: 'Sunflower Cooking Oil',
    categoryLabel: 'Cooking Oils & Ghee',
    aliases: ['sunflower oil', 'surjomukhi tel', 'suryamukhi', 'sundrop', 'সূর্যমুখী তেল'],
    preferMealDb: true,
    mealDbIngredient: 'Sunflower Oil',
    wikiTitle: 'Cooking_oil',
    offQuery: 'sunflower cooking oil',
    offRequiredTerms: ['oil'],
    commonsQuery: 'sunflower cooking oil bottle food grocery',
    bundledAssetUrl: ASSET_OIL,
  },
  {
    conceptKey: 'coconut_oil',
    canonicalEn: 'Coconut Oil',
    categoryLabel: 'Cooking Oils & Personal Care',
    aliases: ['coconut oil', 'hair oil', 'narkel tel', 'narikel tel', 'mathar tel', 'parachute', 'নারকেল তেল', 'নারিকেল তেল'],
    wikiTitle: 'Coconut_oil',
    mealDbIngredient: 'Coconut Oil',
    commonsQuery: 'coconut oil bottle jar',
  },
  {
    conceptKey: 'ghee',
    canonicalEn: 'Cow Ghee',
    categoryLabel: 'Cooking Oils & Ghee',
    aliases: ['ghee', 'cow ghee', 'deshi ghee', 'clarified butter', 'ghi', 'jharna ghee', 'amul ghee', 'ঘি', 'গাওয়া ঘি'],
    preferMealDb: true,
    mealDbIngredient: 'Ghee',
    wikiTitle: 'Ghee',
    offQuery: 'cow ghee',
    commonsQuery: 'ghee clarified butter jar food grocery',
  },
  {
    conceptKey: 'dalda',
    canonicalEn: 'Vanaspati / Dalda',
    categoryLabel: 'Cooking Oils & Ghee',
    aliases: ['dalda', 'vanaspati', 'ডালডা'],
    wikiTitle: 'Dalda',
    offQuery: 'vanaspati ghee',
    commonsQuery: 'vanaspati vegetable ghee food grocery',
    bundledAssetUrl: ASSET_OIL,
  },

  // Vegetables & Fruits
  {
    conceptKey: 'potato',
    canonicalEn: 'Fresh Potatoes',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['potato', 'potatoes', 'alu', 'aloo', 'aaloo', 'jyoti alu', 'chandramukhi alu', 'আলু'],
    wikiTitle: 'Potato',
    mealDbIngredient: 'Potatoes',
    commonsQuery: 'fresh potatoes vegetable food grocery',
  },
  {
    conceptKey: 'onion',
    canonicalEn: 'Fresh Onions',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['onion', 'onions', 'piyaj', 'peyaj', 'pyaj', 'পেঁয়াজ', 'পিয়াজ'],
    wikiTitle: 'Onion',
    mealDbIngredient: 'Onions',
    commonsQuery: 'fresh red onions vegetable food grocery',
  },
  {
    conceptKey: 'garlic',
    canonicalEn: 'Garlic',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['garlic', 'roshun', 'rosun', 'rashun', 'lehsun', 'রসুন'],
    preferMealDb: true,
    mealDbIngredient: 'Garlic',
    commonsQuery: 'garlic bulbs cloves fresh food grocery',
  },
  {
    conceptKey: 'ginger',
    canonicalEn: 'Ginger',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['ginger', 'ada', 'aada', 'adrak', 'আদা'],
    preferMealDb: true,
    mealDbIngredient: 'Ginger',
    commonsQuery: 'fresh ginger root vegetable food grocery',
  },
  {
    conceptKey: 'tomato',
    canonicalEn: 'Fresh Tomatoes',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['tomato', 'tomatoes', 'tometo', 'টমেটো'],
    wikiTitle: 'Tomato',
    mealDbIngredient: 'Tomatoes',
    commonsQuery: 'fresh red tomatoes vegetable food grocery',
  },
  {
    conceptKey: 'lemon',
    canonicalEn: 'Fresh Lemon',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['lemon', 'lemons', 'lime', 'lebu', 'patilebu', 'gandhoraj', 'পাতিলেবু', 'লেবু'],
    wikiTitle: 'Lemon',
    mealDbIngredient: 'Lemons',
    commonsQuery: 'fresh lemons citrus food grocery',
  },
  {
    conceptKey: 'green_chilli',
    canonicalEn: 'Green Chilli',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['green chilli', 'green chili', 'kacha lonka', 'kancha lonka', 'kacha morich', 'কাঁচা লঙ্কা', 'কাঁচা মরিচ'],
    preferMealDb: true,
    mealDbIngredient: 'Green Chilli',
    commonsQuery: 'fresh green chili peppers food grocery',
  },
  {
    conceptKey: 'brinjal',
    canonicalEn: 'Brinjal / Eggplant',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['brinjal', 'eggplant', 'aubergine', 'begun', 'baingan', 'বেগুন'],
    wikiTitle: 'Eggplant',
    mealDbIngredient: 'Aubergine',
    commonsQuery: 'fresh purple eggplant brinjal vegetable food',
  },
  {
    conceptKey: 'cauliflower',
    canonicalEn: 'Cauliflower',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['cauliflower', 'phulkopi', 'fulkopi', 'gobhi', 'ফুলকপি'],
    wikiTitle: 'Cauliflower',
    commonsQuery: 'fresh cauliflower vegetable food grocery',
  },
  {
    conceptKey: 'cabbage',
    canonicalEn: 'Cabbage',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['cabbage', 'bandhakopi', 'badhakopi', 'patta gobhi', 'বাঁধাকপি'],
    wikiTitle: 'Cabbage',
    mealDbIngredient: 'Cabbage',
    commonsQuery: 'fresh green cabbage vegetable food grocery',
  },
  {
    conceptKey: 'carrot',
    canonicalEn: 'Carrots',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['carrot', 'carrots', 'gajor', 'gajar', 'গাজর'],
    wikiTitle: 'Carrot',
    mealDbIngredient: 'Carrots',
    commonsQuery: 'fresh carrots vegetable food grocery',
  },
  {
    conceptKey: 'cucumber',
    canonicalEn: 'Cucumber',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['cucumber', 'shosha', 'sosa', 'kheera', 'শসা'],
    wikiTitle: 'Cucumber',
    mealDbIngredient: 'Cucumber',
    commonsQuery: 'fresh cucumber vegetable food grocery',
  },
  {
    conceptKey: 'banana',
    canonicalEn: 'Banana',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['banana', 'bananas', 'kola', 'kala', 'kela', 'martaman kola', 'কলা'],
    wikiTitle: 'Banana',
    mealDbIngredient: 'Banana',
    commonsQuery: 'fresh ripe bananas fruit food grocery',
  },
  {
    conceptKey: 'apple',
    canonicalEn: 'Apple',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['apple', 'apples', 'apel', 'seb', 'আপেল'],
    wikiTitle: 'Apple',
    mealDbIngredient: 'Apples',
    commonsQuery: 'fresh red apples fruit food grocery',
  },
  {
    conceptKey: 'mango',
    canonicalEn: 'Mango',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['mango', 'mangoes', 'aam', 'himsagar', 'langra', 'আম'],
    wikiTitle: 'Mango',
    mealDbIngredient: 'Mango',
    commonsQuery: 'fresh ripe mango fruit food grocery',
  },
  {
    conceptKey: 'orange',
    canonicalEn: 'Orange',
    categoryLabel: 'Vegetables & Fruits',
    aliases: ['orange', 'oranges', 'komlalebu', 'komla', 'kamala', 'কমলা', 'কমলালেবু'],
    wikiTitle: 'Orange_(fruit)',
    mealDbIngredient: 'Orange',
    commonsQuery: 'fresh orange fruit citrus food grocery',
  },

  // Rice, Grains & Flours
  {
    conceptKey: 'basmati_rice',
    canonicalEn: 'Basmati Rice',
    categoryLabel: 'Rice & Grains',
    aliases: ['basmati rice', 'basmati', 'biryani rice', 'basmoti chal', 'india gate', 'বাসমতি চাল', 'বাসমতি'],
    wikiTitle: 'Basmati',
    mealDbIngredient: 'Basmati Rice',
    commonsQuery: 'basmati rice grains food grocery',
    bundledAssetUrl: ASSET_RICE,
  },
  {
    conceptKey: 'rice',
    canonicalEn: 'Rice',
    categoryLabel: 'Rice & Grains',
    aliases: [
      'rice', 'chal', 'chawl', 'chaal', 'bhat', 'miniket', 'minikit', 'gobindobhog',
      'gobindo bhog', 'atob', 'atop', 'swarna', 'sarno', 'parboiled rice', 'boiled rice',
      'banskathi', 'dudheswar', 'চাল', 'চাউল', 'মিনিকেট', 'গোবিন্দভোগ চাল', 'আতপ চাল', 'স্বর্ণ চাল', 'সিদ্ধ চাল',
    ],
    wikiTitle: 'White_rice',
    mealDbIngredient: 'Rice',
    commonsQuery: 'white rice grains bowl food grocery',
    bundledAssetUrl: ASSET_RICE,
  },
  {
    conceptKey: 'besan',
    canonicalEn: 'Gram Flour (Besan)',
    categoryLabel: 'Flour & Baking',
    aliases: ['besan', 'beshon', 'gram flour', 'chickpea flour', 'বেসন'],
    wikiTitle: 'Gram_flour',
    mealDbIngredient: 'Chickpea Flour',
    offQuery: 'besan gram flour',
    commonsQuery: 'gram flour besan chickpea flour food grocery',
  },
  {
    conceptKey: 'atta',
    canonicalEn: 'Wheat Flour (Atta)',
    categoryLabel: 'Flour & Baking',
    aliases: ['atta', 'ata', 'aata', 'wheat flour', 'whole wheat flour', 'chakki atta', 'aashirvaad', 'আটা', 'গমের আটা'],
    wikiTitle: 'Atta_flour',
    mealDbIngredient: 'Flour',
    offQuery: 'chakki atta wheat flour',
    commonsQuery: 'whole wheat flour atta food grocery',
  },
  {
    conceptKey: 'maida',
    canonicalEn: 'Refined Wheat Flour (Maida)',
    categoryLabel: 'Flour & Baking',
    aliases: ['maida', 'moyda', 'moida', 'refined flour', 'all purpose flour', 'ময়দা'],
    preferMealDb: true,
    mealDbIngredient: 'Plain Flour',
    wikiTitle: 'Maida_(flour)',
    offQuery: 'maida flour',
    commonsQuery: 'white refined wheat flour maida food grocery',
  },
  {
    conceptKey: 'suji',
    canonicalEn: 'Semolina (Suji)',
    categoryLabel: 'Flour & Baking',
    aliases: ['suji', 'sooji', 'semolina', 'rava', 'সুজি'],
    preferMealDb: true,
    mealDbIngredient: 'Semolina',
    wikiTitle: 'Semolina',
    offQuery: 'suji semolina',
    commonsQuery: 'semolina suji bowl food grocery',
  },
  {
    conceptKey: 'chattu',
    canonicalEn: 'Roasted Gram Flour (Sattu)',
    categoryLabel: 'Flour & Baking',
    aliases: ['chattu', 'sattu', 'chana sattu', 'ছাতু'],
    preferMealDb: true,
    mealDbIngredient: 'Chickpea Flour',
    offQuery: 'sattu flour',
    commonsQuery: 'roasted gram flour sattu food grocery',
  },
  {
    conceptKey: 'cornflour',
    canonicalEn: 'Cornflour / Cornstarch',
    categoryLabel: 'Flour & Baking',
    aliases: ['cornflour', 'corn flour', 'cornstarch', 'corn starch', 'কর্নফ্লাওয়ার'],
    preferMealDb: true,
    mealDbIngredient: 'Corn Flour',
    wikiTitle: 'Corn_starch',
    commonsQuery: 'cornflour corn starch bowl food grocery',
  },
  {
    conceptKey: 'baking_powder',
    canonicalEn: 'Baking Powder / Soda',
    categoryLabel: 'Flour & Baking',
    aliases: ['baking powder', 'baking soda', 'khawar soda', 'বেকিং পাউডার', 'খাওয়ার সোডা'],
    preferMealDb: true,
    mealDbIngredient: 'Baking Powder',
    commonsQuery: 'baking powder cooking food grocery',
  },
  {
    conceptKey: 'puffed_rice',
    canonicalEn: 'Puffed Rice (Muri)',
    categoryLabel: 'Rice & Grains',
    aliases: ['puffed rice', 'muri', 'murmura', 'মুড়ি'],
    wikiTitle: 'Puffed_rice',
    commonsQuery: 'puffed rice muri food grocery',
  },
  {
    conceptKey: 'flattened_rice',
    canonicalEn: 'Flattened Rice (Chira)',
    categoryLabel: 'Rice & Grains',
    aliases: ['flattened rice', 'poha', 'chira', 'chire', 'চিড়া', 'চিড়ে'],
    wikiTitle: 'Flattened_rice',
    commonsQuery: 'flattened rice poha food grocery',
  },
  {
    conceptKey: 'vermicelli',
    canonicalEn: 'Vermicelli (Semai)',
    categoryLabel: 'Rice & Grains',
    aliases: ['vermicelli', 'semai', 'shemai', 'sewai', 'lachha semai', 'সেমাই', 'লাচ্ছা সেমাই'],
    wikiTitle: 'Vermicelli',
    mealDbIngredient: 'Vermicelli Rice Noodles',
    offQuery: 'vermicelli semai',
    commonsQuery: 'vermicelli semai noodles food grocery',
  },
  {
    conceptKey: 'sabudana',
    canonicalEn: 'Sabudana (Sago Pearls)',
    categoryLabel: 'Rice & Grains',
    aliases: ['sabudana', 'sago', 'sabu', 'সাবু', 'সাবুদানা'],
    wikiTitle: 'Tapioca_pearls',
    commonsQuery: 'tapioca pearls sabudana food grocery',
  },
  {
    conceptKey: 'oats',
    canonicalEn: 'Rolled Oats',
    categoryLabel: 'Rice & Grains',
    aliases: ['oats', 'oatmeal', 'rolled oats', 'quaker oats', 'saffola oats', 'ওটস'],
    preferMealDb: true,
    mealDbIngredient: 'Oats',
    wikiTitle: 'Oat',
    offQuery: 'quaker oats',
    commonsQuery: 'rolled oats breakfast cereal food grocery',
  },
  {
    conceptKey: 'cornflakes',
    canonicalEn: 'Corn Flakes',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['cornflakes', 'corn flakes', 'kelloggs', 'কর্নফ্লেক্স'],
    offQuery: 'kelloggs corn flakes',
    commonsQuery: 'corn flakes breakfast cereal bowl food',
  },

  // Sugar, Salt & Essentials
  {
    conceptKey: 'sugar',
    canonicalEn: 'Sugar',
    categoryLabel: 'Sugar, Salt & Essentials',
    aliases: ['sugar', 'chini', 'cheeni', 'white sugar', 'চিনি'],
    wikiTitle: 'Sugar',
    mealDbIngredient: 'Sugar',
    commonsQuery: 'white granulated sugar bowl food grocery',
  },
  {
    conceptKey: 'jaggery',
    canonicalEn: 'Jaggery (Gur)',
    categoryLabel: 'Sugar, Salt & Essentials',
    aliases: ['jaggery', 'gur', 'goor', 'patali', 'khejurer gur', 'nolen gur', 'গুড়', 'পাটালি গুড়'],
    wikiTitle: 'Jaggery',
    commonsQuery: 'jaggery gur sweet food grocery',
  },
  {
    conceptKey: 'mishri',
    canonicalEn: 'Rock Sugar (Mishri)',
    categoryLabel: 'Sugar, Salt & Essentials',
    aliases: ['michri', 'misri', 'mishri', 'tal mishri', 'rock sugar', 'sugar candy', 'মিছরি', 'তাল মিছরি'],
    wikiTitle: 'Rock_candy',
    commonsQuery: 'rock sugar candy crystals food grocery',
  },
  {
    conceptKey: 'salt',
    canonicalEn: 'Salt',
    categoryLabel: 'Sugar, Salt & Essentials',
    aliases: ['salt', 'iodized salt', 'lobon', 'laban', 'nun', 'noon', 'tata salt', 'aashirvaad salt', 'লবণ', 'নুন', 'সৈন্ধব লবণ'],
    preferMealDb: true,
    mealDbIngredient: 'Salt',
    wikiTitle: 'Salt',
    offQuery: 'tata salt',
    commonsQuery: 'table cooking salt bowl food grocery',
  },
  {
    conceptKey: 'honey',
    canonicalEn: 'Honey',
    categoryLabel: 'Sugar, Salt & Essentials',
    aliases: ['honey', 'modhu', 'madhu', 'dabur honey', 'sundarban honey', 'মধু'],
    preferMealDb: true,
    mealDbIngredient: 'Honey',
    wikiTitle: 'Honey',
    offQuery: 'dabur honey',
    commonsQuery: 'honey jar food grocery',
  },

  // Spices & Masala
  {
    conceptKey: 'turmeric',
    canonicalEn: 'Turmeric Powder',
    categoryLabel: 'Spices & Masala',
    aliases: ['turmeric', 'turmeric powder', 'haldi', 'holud', 'holud guro', 'হলুদ', 'হলুদ গুঁড়ো', 'হলুদ গুঁড়া'],
    preferMealDb: true,
    mealDbIngredient: 'Turmeric',
    wikiTitle: 'Turmeric',
    offQuery: 'turmeric powder haldi',
    commonsQuery: 'turmeric powder spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'red_chilli',
    canonicalEn: 'Red Chilli Powder',
    categoryLabel: 'Spices & Masala',
    aliases: [
      'red chilli powder', 'lal morich', 'chilli', 'chili', 'red chilli', 'mirch', 'morich',
      'lonka', 'lanka', 'gota morich', 'guta morich', 'gota lonka', 'shukno lonka', 'kashmiri mirch',
      'মরিচ', 'লঙ্কা', 'লঙ্কা গুঁড়ো', 'গোটা মরিচ', 'শুকনো লঙ্কা',
    ],
    preferMealDb: true,
    mealDbIngredient: 'Chili Powder',
    wikiTitle: 'Chili_powder',
    offQuery: 'red chilli powder',
    commonsQuery: 'red chili powder spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'cumin',
    canonicalEn: 'Cumin Seeds',
    categoryLabel: 'Spices & Masala',
    aliases: ['cumin', 'jeera', 'jira', 'jire', 'jeere', 'gota jeera', 'jeera guro', 'জিরা', 'জিরে'],
    preferMealDb: true,
    mealDbIngredient: 'Cumin',
    wikiTitle: 'Cumin',
    commonsQuery: 'cumin seeds jeera spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'coriander',
    canonicalEn: 'Coriander Seeds / Powder',
    categoryLabel: 'Spices & Masala',
    aliases: ['coriander', 'dhania', 'dhonia', 'dhone', 'dhone guro', 'gota dhone', 'ধনে', 'ধনিয়া', 'ধনে গুঁড়ো'],
    preferMealDb: true,
    mealDbIngredient: 'Coriander',
    commonsQuery: 'coriander seeds powder spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'black_pepper',
    canonicalEn: 'Black Pepper (Golmorich)',
    categoryLabel: 'Spices & Masala',
    aliases: ['black pepper', 'pepper', 'golmorich', 'gol morich', 'kali mirch', 'গোলমরিচ'],
    preferMealDb: true,
    mealDbIngredient: 'Black Pepper',
    wikiTitle: 'Black_pepper',
    commonsQuery: 'black pepper peppercorns spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'cardamom',
    canonicalEn: 'Green Cardamom (Elaichi)',
    categoryLabel: 'Spices & Masala',
    aliases: ['cardamom', 'elaichi', 'elach', 'choto elach', 'boro elach', 'এলাচ'],
    preferMealDb: true,
    mealDbIngredient: 'Cardamom',
    commonsQuery: 'green cardamom pods spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'cinnamon',
    canonicalEn: 'Cinnamon (Darchini)',
    categoryLabel: 'Spices & Masala',
    aliases: ['cinnamon', 'darchini', 'dalchini', 'দারুচিনি'],
    preferMealDb: true,
    mealDbIngredient: 'Cinnamon',
    wikiTitle: 'Cinnamon',
    commonsQuery: 'cinnamon sticks spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'cloves',
    canonicalEn: 'Cloves (Lobongo)',
    categoryLabel: 'Spices & Masala',
    aliases: ['clove', 'cloves', 'lobongo', 'laung', 'লবঙ্গ'],
    preferMealDb: true,
    mealDbIngredient: 'Cloves',
    commonsQuery: 'dried cloves spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'bay_leaf',
    canonicalEn: 'Bay Leaf (Tejpata)',
    categoryLabel: 'Spices & Masala',
    aliases: ['bay leaf', 'bay leaves', 'tejpata', 'tejpatta', 'তেজপাতা'],
    preferMealDb: true,
    mealDbIngredient: 'Bay Leaf',
    commonsQuery: 'dried bay leaves spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'mustard_seeds',
    canonicalEn: 'Mustard Seeds (Shorshe)',
    categoryLabel: 'Spices & Masala',
    aliases: ['mustard seeds', 'mustard seed', 'shorshe', 'kalo shorshe', 'sada shorshe', 'rai', 'সরষে', 'সর্ষে দানা'],
    preferMealDb: true,
    mealDbIngredient: 'Mustard Seeds',
    wikiTitle: 'Mustard_seed',
    commonsQuery: 'mustard seeds spice food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'poppy_seeds',
    canonicalEn: 'Poppy Seeds (Posto)',
    categoryLabel: 'Spices & Masala',
    aliases: ['poppy seed', 'poppy seeds', 'posto', 'khas khas', 'পোস্ত'],
    preferMealDb: true,
    mealDbIngredient: 'Poppy Seeds',
    commonsQuery: 'white poppy seeds posto food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },
  {
    conceptKey: 'garam_masala',
    canonicalEn: 'Garam Masala & Indian Spices',
    categoryLabel: 'Spices & Masala',
    aliases: [
      'garam masala', 'gorom moshla', 'gorom mosla', 'masala', 'spices',
      'panch phoron', 'kalonji', 'kalo jeera', 'hing', 'asafoetida', 'meat masala',
      'chicken masala', 'biryani masala', 'sabji masala', 'sambhar masala', 'kitchen king',
      'মসলা', 'গরম মসলা', 'পাঁচ ফোড়ন', 'কালোজিরা',
    ],
    wikiTitle: 'Garam_masala',
    mealDbIngredient: 'Garam Masala',
    offQuery: 'garam masala',
    commonsQuery: 'indian garam masala spices food grocery',
    bundledAssetUrl: ASSET_SPICES,
  },

  // Milk, Dairy & Eggs
  {
    conceptKey: 'milk',
    canonicalEn: 'Milk',
    categoryLabel: 'Milk, Dairy & Eggs',
    aliases: ['milk', 'milk powder', 'dudh', 'doodh', 'guro dudh', 'amul milk', 'amul taaza', 'mother dairy', 'দুধ', 'গুঁড়ো দুধ'],
    wikiTitle: 'Milk',
    mealDbIngredient: 'Milk',
    offQuery: 'amul milk',
    commonsQuery: 'milk glass bottle dairy food grocery',
  },
  {
    conceptKey: 'eggs',
    canonicalEn: 'Eggs',
    categoryLabel: 'Milk, Dairy & Eggs',
    aliases: ['egg', 'eggs', 'dim', 'deem', 'poultry egg', 'duck egg', 'ডিম'],
    preferMealDb: true,
    mealDbIngredient: 'Eggs',
    commonsQuery: 'fresh chicken eggs food grocery',
  },
  {
    conceptKey: 'butter',
    canonicalEn: 'Butter',
    categoryLabel: 'Milk, Dairy & Eggs',
    aliases: ['butter', 'makhan', 'makhon', 'amul butter', 'মাখন', 'বাটার'],
    preferMealDb: true,
    mealDbIngredient: 'Butter',
    wikiTitle: 'Butter',
    offQuery: 'amul butter',
    commonsQuery: 'butter dairy block food grocery',
  },
  {
    conceptKey: 'paneer',
    canonicalEn: 'Paneer',
    categoryLabel: 'Milk, Dairy & Eggs',
    aliases: ['paneer', 'ponir', 'chhana', 'পনির', 'ছানা'],
    preferMealDb: true,
    mealDbIngredient: 'Paneer',
    wikiTitle: 'Paneer',
    commonsQuery: 'fresh paneer cottage cheese cubes food grocery',
  },
  {
    conceptKey: 'curd',
    canonicalEn: 'Curd (Yogurt)',
    categoryLabel: 'Milk, Dairy & Eggs',
    aliases: ['curd', 'yogurt', 'yoghurt', 'doi', 'dahi', 'mishti doi', 'tok doi', 'দই'],
    preferMealDb: true,
    mealDbIngredient: 'Yogurt',
    wikiTitle: 'Yogurt',
    commonsQuery: 'plain yogurt curd bowl food grocery',
  },

  // Tea, Coffee & Beverages
  {
    conceptKey: 'tea',
    canonicalEn: 'Tea Leaves',
    categoryLabel: 'Tea, Coffee & Beverages',
    aliases: ['tea', 'tea leaf', 'tea leaves', 'chai', 'cha', 'cha pata', 'assam tea', 'red label', 'taaza tea', 'tata tea', 'চা', 'চা পাতা'],
    wikiTitle: 'Black_tea',
    offQuery: 'tea leaves',
    commonsQuery: 'black tea leaves cup food grocery',
    bundledAssetUrl: ASSET_TEA_BISCUIT,
  },
  {
    conceptKey: 'coffee',
    canonicalEn: 'Coffee',
    categoryLabel: 'Tea, Coffee & Beverages',
    aliases: ['coffee', 'nescafe', 'bru', 'kofi', 'instant coffee', 'কফি'],
    wikiTitle: 'Coffee',
    offQuery: 'nescafe coffee',
    commonsQuery: 'coffee powder jar cup food grocery',
  },
  {
    conceptKey: 'health_drink',
    canonicalEn: 'Health & Malt Drink',
    categoryLabel: 'Tea, Coffee & Beverages',
    aliases: ['horlicks', 'bournvita', 'complan', 'boost', 'malt drink', 'হর্লিক্স', 'বোর্নভিটা'],
    preferOpenFoodFacts: true,
    offQuery: 'horlicks',
    commonsQuery: 'chocolate malt health drink jar food grocery',
  },
  {
    conceptKey: 'cold_drink',
    canonicalEn: 'Soft Drink',
    categoryLabel: 'Tea, Coffee & Beverages',
    aliases: ['cold drink', 'soft drink', 'coca cola', 'pepsi', 'sprite', 'thums up', 'fanta', 'limca', 'কোল্ড ড্রিঙ্কস'],
    wikiTitle: 'Soft_drink',
    offQuery: 'coca cola',
    commonsQuery: 'cold drink soda bottle beverage',
  },
  {
    conceptKey: 'juice',
    canonicalEn: 'Fruit Juice',
    categoryLabel: 'Tea, Coffee & Beverages',
    aliases: ['juice', 'fruit juice', 'mango juice', 'frooti', 'maaza', 'slice', 'real juice', 'tropicana', 'জুস'],
    preferOpenFoodFacts: true,
    offQuery: 'mango fruit juice',
    commonsQuery: 'fruit juice bottle drink food grocery',
  },
  {
    conceptKey: 'water',
    canonicalEn: 'Drinking Water Bottle',
    categoryLabel: 'Tea, Coffee & Beverages',
    aliases: ['drinking water', 'mineral water', 'bisleri', 'kinley', 'water bottle', 'jol', 'জল', 'পানীয় জল'],
    wikiTitle: 'Bottled_water',
    offQuery: 'bisleri mineral water',
    commonsQuery: 'bottled drinking water',
  },

  // Biscuits, Noodles & Snacks
  {
    conceptKey: 'biscuits',
    canonicalEn: 'Biscuits',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: [
      'biscuit', 'biscuits', 'cookies', 'biskut', 'marie', 'marie gold', 'parle', 'parle g',
      'good day', 'britannia', 'krackjack', 'monaco', 'bourbon', 'oreo', 'tiger biscuit',
      'বিস্কুট', 'মেরি বিস্কুট',
    ],
    wikiTitle: 'Biscuit',
    mealDbIngredient: 'Digestive Biscuits',
    offQuery: 'parle biscuit',
    commonsQuery: 'tea biscuits cookies bakery food grocery',
    bundledAssetUrl: ASSET_TEA_BISCUIT,
  },
  {
    conceptKey: 'rusk',
    canonicalEn: 'Toast Rusk Biscuit',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['rusk', 'toast biscuit', 'suji rusk', 'টোস্ট বিস্কুট', 'রাস্ক'],
    wikiTitle: 'Rusk',
    offQuery: 'britannia rusk',
    commonsQuery: 'rusk toast biscuits bakery food grocery',
    bundledAssetUrl: ASSET_TEA_BISCUIT,
  },
  {
    conceptKey: 'bread',
    canonicalEn: 'Bread',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['bread', 'loaf', 'pauruti', 'pawruti', 'পাউরুটি'],
    wikiTitle: 'Bread',
    mealDbIngredient: 'Bread',
    commonsQuery: 'sliced bread loaf bakery food grocery',
  },
  {
    conceptKey: 'cake',
    canonicalEn: 'Cake',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['cake', 'tiffin cake', 'fruit cake', 'gobindobhog cake', 'কেক'],
    wikiTitle: 'Cake',
    offQuery: 'britannia cake',
    commonsQuery: 'sponge cake slices bakery food grocery',
  },
  {
    conceptKey: 'chocolate',
    canonicalEn: 'Chocolate',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['chocolate', 'dairy milk', 'kitkat', 'munch', 'perk', '5 star', 'চকোলেট'],
    wikiTitle: 'Chocolate',
    offQuery: 'dairy milk chocolate',
    commonsQuery: 'chocolate bar food grocery',
  },
  {
    conceptKey: 'noodles',
    canonicalEn: 'Instant Noodles',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['noodles', 'maggi', 'yippee', 'chowmein', 'pasta', 'macaroni', 'নুডলস', 'ম্যাগি', 'চাউমিন'],
    preferMealDb: true,
    mealDbIngredient: 'Noodles',
    wikiTitle: 'Instant_noodles',
    offQuery: 'maggi noodles',
    commonsQuery: 'instant noodles packet food grocery',
  },
  {
    conceptKey: 'chips',
    canonicalEn: 'Potato Chips & Snacks',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['chips', 'lays', 'kurkure', 'wafer', 'uncle chips', 'bingo', 'চিপস'],
    wikiTitle: 'Potato_chip',
    offQuery: 'lays potato chips',
    commonsQuery: 'potato chips crispy snack food grocery',
  },
  {
    conceptKey: 'chanachur',
    canonicalEn: 'Chanachur Mixture',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['chanachur', 'bhujia', 'mixture', 'namkeen', 'haldiram', 'চানাচুর', 'ভুজিয়া'],
    wikiTitle: 'Bombay_mix',
    offQuery: 'haldiram bhujia',
    commonsQuery: 'indian namkeen chanachur snack food grocery',
  },
  {
    conceptKey: 'ketchup',
    canonicalEn: 'Tomato Ketchup',
    categoryLabel: 'Sugar, Salt & Essentials',
    aliases: ['ketchup', 'tomato sauce', 'sauce', 'kissan', 'maggi sauce', 'টমেটো সস'],
    wikiTitle: 'Ketchup',
    offQuery: 'kissan tomato ketchup',
    commonsQuery: 'tomato ketchup bottle sauce food grocery',
  },
  {
    conceptKey: 'pickle',
    canonicalEn: 'Pickle (Achar)',
    categoryLabel: 'Sugar, Salt & Essentials',
    aliases: ['pickle', 'achar', 'aachar', 'mango pickle', 'আচার'],
    wikiTitle: 'South_Asian_pickle',
    offQuery: 'mango pickle',
    commonsQuery: 'indian mango pickle achar food grocery',
  },
  {
    conceptKey: 'papad',
    canonicalEn: 'Papad',
    categoryLabel: 'Biscuits, Noodles & Snacks',
    aliases: ['papad', 'pampor', 'papor', 'lijjat papad', 'পাঁপড়'],
    wikiTitle: 'Papadam',
    commonsQuery: 'papadam papad food grocery',
  },
  {
    conceptKey: 'peanuts',
    canonicalEn: 'Peanuts (Badam)',
    categoryLabel: 'Dry Fruits & Essentials',
    aliases: ['peanut', 'peanuts', 'badam', 'chinabadam', 'বাদাম', 'চিনাবাদাম'],
    wikiTitle: 'Peanut',
    mealDbIngredient: 'Peanuts',
    commonsQuery: 'peanuts nuts food grocery',
  },
  {
    conceptKey: 'cashew',
    canonicalEn: 'Cashew Nuts (Kaju)',
    categoryLabel: 'Dry Fruits & Essentials',
    aliases: ['cashew', 'cashews', 'kaju', 'kaju badam', 'কাজু', 'কাজু বাদাম'],
    wikiTitle: 'Cashew',
    mealDbIngredient: 'Cashew Nuts',
    commonsQuery: 'cashew nuts kaju food grocery',
  },
  {
    conceptKey: 'raisins',
    canonicalEn: 'Raisins (Kismis)',
    categoryLabel: 'Dry Fruits & Essentials',
    aliases: ['raisin', 'raisins', 'kismis', 'kishmish', 'কিশমিশ'],
    wikiTitle: 'Raisin',
    mealDbIngredient: 'Raisins',
    commonsQuery: 'golden raisins kismis food grocery',
  },

  // Household & Personal Care (explicit brand guards so "tide", "surf", "wheel", "dove" never return nature/car photos)
  {
    conceptKey: 'soap',
    canonicalEn: 'Bath Soap',
    categoryLabel: 'Household & Personal Care',
    aliases: ['soap', 'bath soap', 'lux', 'lifebuoy', 'dettol', 'pears', 'cinthol', 'dove', 'saban', 'sabun', 'সাবান', 'গায়ের সাবান'],
    wikiTitle: 'Soap',
    commonsQuery: 'bar of bath soap',
    isNonFoodCare: true,
    bundledAssetUrl: ASSET_HOUSEHOLD,
  },
  {
    conceptKey: 'detergent',
    canonicalEn: 'Detergent Powder',
    categoryLabel: 'Household & Personal Care',
    aliases: ['detergent', 'washing powder', 'surf', 'surf excel', 'rin', 'tide', 'wheel', 'sunlight', 'ghadi', 'ariel', 'kapor kacha saban', 'ডিটারজেন্ট', 'সার্ফ'],
    commonsQuery: 'laundry detergent powder box',
    isNonFoodCare: true,
    bundledAssetUrl: ASSET_HOUSEHOLD,
  },
  {
    conceptKey: 'dishwash',
    canonicalEn: 'Dishwash Bar / Liquid',
    categoryLabel: 'Household & Personal Care',
    aliases: ['dishwash', 'vim', 'pril', 'exo', 'bason maja', 'বাসন মাজা', 'ডিশওয়াশ'],
    commonsQuery: 'dishwashing liquid bottle',
    isNonFoodCare: true,
    bundledAssetUrl: ASSET_HOUSEHOLD,
  },
  {
    conceptKey: 'handwash',
    canonicalEn: 'Handwash',
    categoryLabel: 'Household & Personal Care',
    aliases: ['handwash', 'hand wash', 'liquid soap', 'হ্যান্ডওয়াশ'],
    commonsQuery: 'liquid soap dispenser bottle',
    isNonFoodCare: true,
    bundledAssetUrl: ASSET_HOUSEHOLD,
  },
  {
    conceptKey: 'shampoo',
    canonicalEn: 'Shampoo',
    categoryLabel: 'Household & Personal Care',
    aliases: ['shampoo', 'clinic plus', 'sunsilk', 'head shoulders', 'শ্যাম্পু'],
    wikiTitle: 'Shampoo',
    commonsQuery: 'shampoo bottle',
    isNonFoodCare: true,
  },
  {
    conceptKey: 'toothpaste',
    canonicalEn: 'Toothpaste',
    categoryLabel: 'Household & Personal Care',
    aliases: ['toothpaste', 'colgate', 'cibaca', 'pepsodent', 'dabur red', 'closeup', 'majon', 'টুথপেস্ট', 'মাজন'],
    wikiTitle: 'Toothpaste',
    commonsQuery: 'toothpaste tube',
    isNonFoodCare: true,
  },
  {
    conceptKey: 'toothbrush',
    canonicalEn: 'Toothbrush',
    categoryLabel: 'Household & Personal Care',
    aliases: ['toothbrush', 'tooth brush', 'টুথব্রাশ'],
    wikiTitle: 'Toothbrush',
    commonsQuery: 'toothbrush',
    isNonFoodCare: true,
  },
  {
    conceptKey: 'toilet_cleaner',
    canonicalEn: 'Toilet Cleaner / Phenyl',
    categoryLabel: 'Household & Personal Care',
    aliases: ['toilet cleaner', 'harpic', 'lizol', 'phenyle', 'phenyl', 'ফিনাইল', 'টয়লেট ক্লিনার'],
    commonsQuery: 'household cleaner bottle',
    isNonFoodCare: true,
    bundledAssetUrl: ASSET_HOUSEHOLD,
  },
  {
    conceptKey: 'mosquito_coil',
    canonicalEn: 'Mosquito Coil',
    categoryLabel: 'Household & Personal Care',
    aliases: ['mosquito', 'mosquito coil', 'coil', 'good knight', 'mortein', 'moshar coil', 'মশার কয়েল'],
    wikiTitle: 'Mosquito_coil',
    commonsQuery: 'mosquito coil',
    isNonFoodCare: true,
  },
  {
    conceptKey: 'candle',
    canonicalEn: 'Candle',
    categoryLabel: 'Household & Personal Care',
    aliases: ['candle', 'candles', 'mombati', 'মোমবাতি'],
    wikiTitle: 'Candle',
    commonsQuery: 'wax candles',
    isNonFoodCare: true,
  },
  {
    conceptKey: 'matchbox',
    canonicalEn: 'Matchbox',
    categoryLabel: 'Household & Personal Care',
    aliases: ['matchbox', 'matches', 'deshlai', 'দেশলাই'],
    wikiTitle: 'Match',
    commonsQuery: 'matchbox matches',
    isNonFoodCare: true,
  },
  {
    conceptKey: 'agarbatti',
    canonicalEn: 'Incense Sticks (Agarbatti)',
    categoryLabel: 'Household & Personal Care',
    aliases: ['agarbatti', 'incense', 'dhup', 'dhupkathi', 'ধূপ', 'ধূপকাঠি'],
    wikiTitle: 'Incense',
    commonsQuery: 'incense sticks',
    isNonFoodCare: true,
  },
];

const AMBIGUOUS_SINGLE_WORDS = new Set([
  'test', 'testing', 'sample', 'demo', 'misc', 'miscellaneous', 'other', 'others',
  'general', 'item', 'items', 'product', 'products', 'goods', 'unknown', 'na',
  'n a', 'none', 'null', 'temp', 'stuff', 'thing', 'new', 'abc', 'xyz', 'aaa', 'bbb',
  'engine', 'car', 'cars', 'truck', 'bike', 'bicycle', 'motorcycle', 'auto', 'vehicle',
  'tractor', 'machine', 'machinery', 'gear', 'tire', 'tyre', 'battery', 'wire', 'cable',
  'pipe', 'bulb', 'switch', 'fan', 'classic', 'premium', 'special', 'super', 'deluxe',
  'gold', 'star', 'royal', 'fresh', 'pure', 'best', 'mini', 'big', 'small', 'large',
  'medium', 'pack', 'packet', 'loose', 'luj', 'combo', 'offer', 'original', 'brand',
  'deshi', 'desi', 'gota', 'guta', 'guro', 'regular', 'standard', 'extra', 'family',
  'economy', 'quality', 'local', 'indian', 'bengali', 'store', 'shop', 'aahan',
]);

// Cache the public TheMealDB ingredient index in memory (1 lightweight JSON fetch per session)
let mealDbIngredientSetPromise: Promise<Map<string, string>> | null = null;

async function getMealDbIngredientIndex(): Promise<Map<string, string>> {
  if (mealDbIngredientSetPromise) return mealDbIngredientSetPromise;
  mealDbIngredientSetPromise = (async () => {
    const map = new Map<string, string>();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch('https://www.themealdb.com/api/json/v1/1/list.php?i=list', {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return map;
      const data = (await res.json()) as {
        meals?: Array<{ strIngredient?: string }>;
      };
      for (const item of data.meals || []) {
        const name = (item.strIngredient || '').trim();
        if (name) {
          map.set(name.toLowerCase(), name);
        }
      }
    } catch {
      // Ignore network hiccup cleanly
    }
    return map;
  })();
  return mealDbIngredientSetPromise;
}

function getApiBaseUrl(): string {
  if (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string> }).env) {
    const raw = ((import.meta as { env?: Record<string, string> }).env?.VITE_AI_API_BASE_URL || '').trim();
    return raw.replace(/\/+$/, '');
  }
  return '';
}

function cleanProductNameForImageSearch(rawName: string): string {
  const raw = convertBengaliDigits(rawName || '').normalize('NFC').trim();
  if (!raw) return '';
  return raw
    .replace(/\b\d+\/\d+\s*-\s*/g, ' ')
    .replace(/\((?:[^)]+)\)/g, ' ')
    .replace(
      /(?:^|\s)\d+(?:\.\d+)?\s*(?:kg|kilo|kilos|kilogram|gm|gms|g|gram|grams|ml|ltr|litre|litres|liter|liters|l|pc|pcs|piece|pieces|pkt|pkts|pack|packet|packets|box|boxes|dozen|কেজি|গ্রাম|মিলি|লিটার|পিস|প্যাকেট|বক্স|ডজন)(?=\s|$)/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchGroceryVisualConcept(rawName: string): VisualConceptSpec | null {
  const normFull = normalizeTextForSearch(rawName);
  const cleaned = normalizeTextForSearch(cleanProductNameForImageSearch(rawName));
  const checkStr = cleaned || normFull;
  if (!checkStr) return null;

  const padded = ` ${checkStr} `;
  let bestSpec: VisualConceptSpec | null = null;
  let bestLen = 0;

  for (const spec of VISUAL_CONCEPTS) {
    for (const alias of spec.aliases) {
      const cleanAlias = normalizeTextForSearch(alias);
      if (!cleanAlias) continue;
      if (checkStr === cleanAlias) {
        if (cleanAlias.length + 100 > bestLen) {
          bestSpec = spec;
          bestLen = cleanAlias.length + 100;
        }
      } else if (padded.includes(` ${cleanAlias} `)) {
        if (cleanAlias.length > bestLen) {
          bestSpec = spec;
          bestLen = cleanAlias.length;
        }
      }
    }
  }

  if (bestSpec) return bestSpec;

  for (const concept of BENGALI_ENGLISH_CONCEPTS) {
    for (const term of concept.terms) {
      const cleanTerm = normalizeTextForSearch(term);
      if (!cleanTerm) continue;
      if (padded.includes(` ${cleanTerm} `)) {
        const key = concept.canonicalEn.toLowerCase().replace(/[^a-z0-9]+/g, '_');
        return {
          conceptKey: key,
          canonicalEn: concept.canonicalEn,
          categoryLabel: concept.categoryHint || 'Grocery',
          aliases: concept.terms,
          commonsQuery: `${concept.canonicalEn.replace(/\(.*?\)/g, '').trim()} food grocery`,
        };
      }
    }
  }

  return null;
}

export function isAmbiguousProductImageQuery(
  rawName: string,
  categoryName?: string
): {
  ambiguous: boolean;
  reason?: string;
  cleanedQuery: string;
  concept: VisualConceptSpec | null;
} {
  const cleanedRaw = cleanProductNameForImageSearch(rawName);
  const norm = normalizeTextForSearch(cleanedRaw || rawName);
  const concept = matchGroceryVisualConcept(rawName);

  if (concept) {
    return {
      ambiguous: false,
      cleanedQuery: concept.commonsQuery,
      concept,
    };
  }

  if (!norm || norm.length < 3) {
    return {
      ambiguous: true,
      reason: 'Product name is too short to match a grocery image — showing placeholder.',
      cleanedQuery: '',
      concept: null,
    };
  }

  if (AMBIGUOUS_SINGLE_WORDS.has(norm)) {
    return {
      ambiguous: true,
      reason: `"${rawName.trim()}" is ambiguous for grocery matching — showing clean placeholder unless you upload a photo.`,
      cleanedQuery: '',
      concept: null,
    };
  }

  const tokens = norm.split(' ').filter(Boolean);
  const meaningfulAlphaTokens = tokens.filter((t) => {
    if (hasBengaliScript(t)) return t.length >= 2;
    if (/^\d+$/.test(t)) return false;
    if (/[a-z]\d|\d[a-z]/i.test(t) && t.length <= 10) return false;
    if (/^(.)\1{2,}$/.test(t)) return false;
    if (t.length >= 3 && !/[aeiouy]/i.test(t) && !hasBengaliScript(t)) return false;
    return t.length >= 3 && !AMBIGUOUS_SINGLE_WORDS.has(t);
  });

  if (meaningfulAlphaTokens.length === 0) {
    return {
      ambiguous: true,
      reason: `"${rawName.trim()}" does not identify a clear grocery item — showing placeholder.`,
      cleanedQuery: '',
      concept: null,
    };
  }

  // Never search with an unrecognized, uncategorized single ambiguous/brand word alone
  const cleanCat = normalizeTextForSearch(categoryName || '');
  const hasFoodCategory =
    cleanCat.length >= 3 && cleanCat !== 'general' && cleanCat !== 'other';

  if (meaningfulAlphaTokens.length === 1 && !hasFoodCategory) {
    return {
      ambiguous: true,
      reason: `"${rawName.trim()}" is not in the grocery dictionary yet — select a category or upload a photo to avoid wrong images.`,
      cleanedQuery: '',
      concept: null,
    };
  }

  const contextSuffix = hasFoodCategory ? `${cleanCat} food grocery` : 'food grocery';
  return {
    ambiguous: false,
    cleanedQuery: `${meaningfulAlphaTokens.join(' ')} ${contextSuffix}`,
    concept: null,
  };
}

function readLocalFreeImageCache(): Record<string, CachedFreeImageEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(FREE_IMAGE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedFreeImageEntry>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const cleaned: Record<string, CachedFreeImageEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.dataUrl === 'string' && v.dataUrl && now - (v.savedAt || 0) < CACHE_TTL_MS) {
        cleaned[k] = v;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeLocalFreeImageCache(entryKey: string, entry: CachedFreeImageEntry): void {
  if (typeof window === 'undefined' || !window.localStorage || !entryKey) return;
  try {
    const current = readLocalFreeImageCache();
    current[entryKey] = entry;
    const sorted = Object.entries(current)
      .sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0))
      .slice(0, MAX_LOCAL_CACHE_ENTRIES);
    window.localStorage.setItem(FREE_IMAGE_CACHE_KEY, JSON.stringify(Object.fromEntries(sorted)));
  } catch {
    // Gracefully ignore localStorage quota overflow
  }
}

export function getCachedFreeImageForName(rawName: string): FreeImageCandidate | null {
  const cache = readLocalFreeImageCache();
  const concept = matchGroceryVisualConcept(rawName);
  const normKey = normalizeTextForSearch(cleanProductNameForImageSearch(rawName) || rawName);
  const hit = (concept ? cache[`concept:${concept.conceptKey}`] : undefined) || cache[`q:${normKey}`];
  if (!hit) return null;
  return {
    id: `cache_${concept?.conceptKey || normKey}`,
    url: hit.dataUrl,
    thumbnailUrl: hit.dataUrl,
    source: 'cache',
    sourceLabel: 'Cached Free Library',
    title: hit.title,
    license: hit.license,
    conceptKey: concept?.conceptKey,
  };
}

function isSafeWikimediaImage(title: string, mime?: string, url?: string, width?: number, height?: number): boolean {
  if (!url || !url.startsWith('https://')) return false;
  if (mime && !['image/jpeg', 'image/png', 'image/webp'].includes(mime.toLowerCase())) return false;
  if ((width && width < 140) || (height && height < 100)) return false;
  const combined = `${title} ${url}`.toLowerCase();
  if (
    /\.svg|\.pdf|\.webm|\.ogv|\.tif|diagram|chart|map_of|flag_of|coat_of_arms|signature|chemical|molecule|saccharose|formula|grave|tombstone|wiki-logo|pictogram|emblem|stamp|coin|koeh-|k%c3%b6hler|kohler|woodwill|blanco|botanical|herbarium|electric_motor|induction_motor|dc_motor|stepper_motor|motor_vehicle/.test(
      combined
    )
  ) {
    return false;
  }
  if (
    /(?:^|[^a-z])(car|cars|automobile|automobiles|vehicle|vehicles|engine|engines|motor|motors|motorcycle|motorcycles|motorbike|scooter|truck|trucks|tractor|train|locomotive|airplane|aircraft|helicopter|turbine|machinery|machine|robot|robots|gear|gears|wheel|wheels|tire|tires|tyre|tyres|portrait|portraits|headshot|selfie|statue|monument|drawing|sketch|engraving|lithograph|painting|watercolor|building|bridge|museum)(?:[^a-z]|$)/.test(
      combined
    )
  ) {
    return false;
  }
  return true;
}

// CDN-cached Wikipedia REST Summary endpoint (fast, zero-key, resilient against w/api.php rate limits)
export async function fetchWikipediaRestSummaryCandidate(
  wikiTitle: string
): Promise<FreeImageCandidate | null> {
  const cleanTitle = wikiTitle.trim();
  if (!cleanTitle) return null;
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanTitle)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      thumbnail?: { source?: string; width?: number; height?: number };
    };
    const src = data.thumbnail?.source;
    const pageTitle = data.title || cleanTitle.replace(/_/g, ' ');
    if (
      src &&
      isSafeWikimediaImage(pageTitle, undefined, src, data.thumbnail?.width, data.thumbnail?.height)
    ) {
      return {
        id: `wiki_rest_${cleanTitle}`,
        url: src,
        thumbnailUrl: src,
        source: 'wikipedia',
        sourceLabel: 'Wikipedia Commons',
        title: pageTitle,
        license: 'Wikimedia / CC',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function searchMealDbIngredientCandidate(
  preferredName?: string,
  fallbackQuery?: string
): Promise<FreeImageCandidate | null> {
  const index = await getMealDbIngredientIndex();
  if (index.size === 0) return null;

  const tryLookup = (term?: string): string | undefined => {
    const clean = (term || '').trim().toLowerCase();
    if (!clean) return undefined;
    if (index.has(clean)) return index.get(clean);
    if (!clean.endsWith('s') && index.has(`${clean}s`)) return index.get(`${clean}s`);
    if (clean.endsWith('s') && index.has(clean.slice(0, -1))) return index.get(clean.slice(0, -1));
    return undefined;
  };

  const matchedIngredient = tryLookup(preferredName) || tryLookup(fallbackQuery);
  if (!matchedIngredient) return null;

  const imgUrl = `https://www.themealdb.com/images/ingredients/${encodeURIComponent(
    matchedIngredient
  )}-Medium.png`;
  return {
    id: `mealdb_${matchedIngredient}`,
    url: imgUrl,
    thumbnailUrl: imgUrl,
    source: 'themealdb',
    sourceLabel: 'TheMealDB Public Library',
    title: matchedIngredient,
    license: 'Free Public Culinary Asset',
  };
}

export async function searchWikimediaCommonsCandidates(
  searchQuery: string,
  limit = 6,
  isNonFoodCare = false
): Promise<FreeImageCandidate[]> {
  const clean = searchQuery.trim();
  if (!clean) return [];

  const guardedSearch = `${clean} filetype:bitmap -car -automobile -engine -vehicle -motorcycle -truck -machine -tractor -locomotive -aircraft -robot -portrait -diagram -drawing -illustration -botanical -logo`;
  const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
    guardedSearch
  )}&gsrlimit=${Math.min(12, Math.max(5, limit + 4))}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=480&format=json&origin=*`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(apiUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const text = await res.text();
    if (!text.trim().startsWith('{')) return [];

    const json = JSON.parse(text) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            index?: number;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              mime?: string;
              width?: number;
              height?: number;
              extmetadata?: {
                LicenseShortName?: { value?: string };
              };
            }>;
          }
        >;
      };
    };

    const stopTokens = new Set(['food', 'grocery', 'fresh', 'bowl', 'bottle', 'powder', 'seeds']);
    const queryTokens = normalizeTextForSearch(clean)
      .split(' ')
      .filter((w) => w.length >= 3 && !stopTokens.has(w));
    const scored: Array<{ score: number; cand: FreeImageCandidate }> = [];

    for (const p of Object.values(json.query?.pages || {})) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const thumb = info.thumburl || info.url;
      const title = (p.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, '');
      if (!isSafeWikimediaImage(title, info.mime, thumb, info.width, info.height)) continue;

      const lowerTitle = title.toLowerCase();
      let titleMatches = 0;
      for (const tok of queryTokens) {
        if (lowerTitle.includes(tok)) titleMatches += 1;
      }
      // Require actual keyword relevance so completely off-topic files are never selected
      if (queryTokens.length > 0 && titleMatches === 0 && !isNonFoodCare) continue;

      let titleScore = titleMatches * 10;
      if (/(food|dal|lentil|rice|flour|spice|vegetable|fruit|kitchen|cooking|oil|milk|egg|pea|peas|sugar|salt|tea|coffee|biscuit)/.test(lowerTitle)) {
        titleScore += 4;
      }

      scored.push({
        score: titleScore - (p.index ?? 10) * 0.2,
        cand: {
          id: `commons_${p.pageid || scored.length}`,
          url: thumb!,
          thumbnailUrl: thumb!,
          source: 'wikimedia_commons',
          sourceLabel: 'Wikimedia Commons (Free)',
          title: title.slice(0, 80),
          license: info.extmetadata?.LicenseShortName?.value || 'Free Media License',
        },
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.cand);
  } catch {
    return [];
  }
}

export async function searchOpenFoodFactsCandidates(
  searchQuery: string,
  limit = 4,
  requiredTerms?: string[]
): Promise<FreeImageCandidate[]> {
  const clean = searchQuery.trim();
  if (!clean) return [];

  const apiUrl = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
    clean
  )}&search_simple=1&action=process&json=1&page_size=${limit + 6}&fields=code,product_name,brands,image_front_small_url,image_front_url`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(apiUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      products?: Array<{
        code?: string;
        product_name?: string;
        brands?: string;
        image_front_small_url?: string;
        image_front_url?: string;
      }>;
    };

    const reqTerms = (requiredTerms || []).map((t) => t.toLowerCase()).filter(Boolean);
    const out: FreeImageCandidate[] = [];
    for (const prod of data.products || []) {
      const img = prod.image_front_small_url || prod.image_front_url;
      if (!img || !img.startsWith('https://')) continue;
      const label = [prod.brands, prod.product_name].filter(Boolean).join(' · ') || clean;
      const lowerLabel = label.toLowerCase();
      if (reqTerms.length > 0 && !reqTerms.every((t) => lowerLabel.includes(t))) {
        continue;
      }
      out.push({
        id: `off_${prod.code || out.length}`,
        url: img,
        thumbnailUrl: img,
        source: 'open_food_facts',
        sourceLabel: 'Open Food Facts (Free)',
        title: label.slice(0, 80),
        license: 'ODbL / Open Food Facts',
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

function findMatchingStoreLibraryImage(
  rawName: string,
  concept: VisualConceptSpec | null,
  existingProducts: Product[] = []
): FreeImageCandidate | null {
  const normQuery = normalizeTextForSearch(cleanProductNameForImageSearch(rawName) || rawName);
  for (const p of existingProducts) {
    if (p.isArchived || !p.imageUrl || !p.imageUrl.trim()) continue;
    const pConcept = matchGroceryVisualConcept(p.name);
    if (concept && pConcept && pConcept.conceptKey === concept.conceptKey) {
      return {
        id: `store_${p.id}`,
        url: p.imageUrl,
        thumbnailUrl: p.imageUrl,
        source: 'store_library',
        sourceLabel: 'Existing Store Library',
        title: p.name,
        conceptKey: concept.conceptKey,
      };
    }
    const pNorm = normalizeTextForSearch(cleanProductNameForImageSearch(p.name) || p.name);
    if (normQuery && pNorm === normQuery) {
      return {
        id: `store_${p.id}`,
        url: p.imageUrl,
        thumbnailUrl: p.imageUrl,
        source: 'store_library',
        sourceLabel: 'Existing Store Library',
        title: p.name,
        conceptKey: concept?.conceptKey,
      };
    }
  }
  return null;
}

export async function findFreeProductImages(params: {
  productName: string;
  categoryName?: string;
  existingProducts?: Product[];
  includeExternalSources?: boolean;
  skipLocalCache?: boolean;
  limit?: number;
}): Promise<FreeImageSearchResult> {
  const {
    productName,
    categoryName,
    existingProducts = [],
    includeExternalSources = true,
    skipLocalCache = false,
    limit = 6,
  } = params;

  const analysis = isAmbiguousProductImageQuery(productName, categoryName);
  if (analysis.ambiguous) {
    return {
      status: 'ambiguous',
      conceptKey: null,
      canonicalLabel: productName.trim(),
      queryUsed: '',
      candidates: [],
      reason: analysis.reason,
    };
  }

  const concept = analysis.concept;
  const queryUsed = analysis.cleanedQuery;
  const canonicalLabel = concept?.canonicalEn || cleanProductNameForImageSearch(productName) || productName.trim();
  const candidates: FreeImageCandidate[] = [];
  const seenUrls = new Set<string>();

  const pushCandidate = (c: FreeImageCandidate | null | undefined) => {
    if (!c || !c.url || seenUrls.has(c.url)) return;
    seenUrls.add(c.url);
    candidates.push({
      ...c,
      conceptKey: c.conceptKey || concept?.conceptKey,
    });
  };

  // 1. Local cache first
  if (!skipLocalCache) {
    pushCandidate(getCachedFreeImageForName(productName));
  }

  // 2. Existing store product image sharing same concept
  pushCandidate(findMatchingStoreLibraryImage(productName, concept, existingProducts));

  // 3. Free public sources (no API key, no paid subscription, no billing)
  // Food-first priority order:
  // - preferOpenFoodFacts (e.g. packaged Mustard Oil bottles) -> Open Food Facts first
  // - preferMealDb (spices, eggs, garlic, ginger, salt, butter, honey) -> clean culinary assets first
  // - otherwise Wikipedia REST summary + TheMealDB -> Wikimedia Commons (food-guarded) -> Open Food Facts
  if (includeExternalSources) {
    const cleanInputForSearch = cleanProductNameForImageSearch(productName) || queryUsed;
    const wikiQueryTitle = concept?.wikiTitle;
    const offTerm = concept?.offQuery || queryUsed || cleanInputForSearch;

    const [wikiCand, mealDbCand, offPreferredResults] = await Promise.all([
      wikiQueryTitle ? fetchWikipediaRestSummaryCandidate(wikiQueryTitle) : Promise.resolve(null),
      concept?.isNonFoodCare
        ? Promise.resolve(null)
        : searchMealDbIngredientCandidate(concept?.mealDbIngredient, concept ? undefined : cleanInputForSearch),
      concept?.preferOpenFoodFacts
        ? searchOpenFoodFactsCandidates(offTerm, 3, concept.offRequiredTerms)
        : Promise.resolve([] as FreeImageCandidate[]),
    ]);

    if (concept?.preferOpenFoodFacts) {
      for (const o of offPreferredResults) pushCandidate(o);
      if (concept.bundledAssetUrl) {
        pushCandidate({
          id: `bundled_${concept.conceptKey}`,
          url: concept.bundledAssetUrl,
          thumbnailUrl: concept.bundledAssetUrl,
          source: 'bundled_asset',
          sourceLabel: 'App Bundled Asset',
          title: `${concept.canonicalEn} (Store Asset)`,
          conceptKey: concept.conceptKey,
        });
      }
      pushCandidate(wikiCand);
      pushCandidate(mealDbCand);
    } else if (concept?.preferMealDb) {
      pushCandidate(mealDbCand);
      pushCandidate(wikiCand);
    } else {
      pushCandidate(wikiCand);
      pushCandidate(mealDbCand);
    }

    const needMoreCandidates = skipLocalCache || candidates.length < 2;
    if (needMoreCandidates) {
      const shouldQueryCommons = skipLocalCache || candidates.length < 2;
      const commonsResults = shouldQueryCommons
        ? await searchWikimediaCommonsCandidates(queryUsed, limit, Boolean(concept?.isNonFoodCare))
        : [];
      for (const c of commonsResults) pushCandidate(c);

      if ((candidates.length === 0 || skipLocalCache) && !concept?.preferOpenFoodFacts && !concept?.isNonFoodCare) {
        const offResults = await searchOpenFoodFactsCandidates(offTerm, 3, concept?.offRequiredTerms);
        for (const o of offResults) pushCandidate(o);
      }
    }
  }

  // 4. Matching bundled store asset (only when concept genuinely aligns)
  if (concept?.bundledAssetUrl) {
    pushCandidate({
      id: `bundled_${concept.conceptKey}`,
      url: concept.bundledAssetUrl,
      thumbnailUrl: concept.bundledAssetUrl,
      source: 'bundled_asset',
      sourceLabel: 'App Bundled Asset',
      title: `${concept.canonicalEn} (Store Asset)`,
      conceptKey: concept.conceptKey,
    });
  }

  return {
    status: candidates.length > 0 ? 'matched' : 'no_match',
    conceptKey: concept?.conceptKey || null,
    canonicalLabel,
    categoryLabel: concept?.categoryLabel || categoryName || 'Grocery & Food',
    queryUsed,
    candidates: candidates.slice(0, limit + 2),
    reason:
      candidates.length === 0
        ? `No confident food match found for "${canonicalLabel}" — showing clean placeholder unless you upload a photo.`
        : undefined,
  };
}

export async function testImageLoadable(
  url: string,
  timeoutMs = 7000
): Promise<{ ok: boolean; width: number; height: number; error?: string }> {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return { ok: false, width: 0, height: 0, error: 'Empty image URL' };
  }
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return { ok: true, width: 0, height: 0 };
  }
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (res: { ok: boolean; width: number; height: number; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(res);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, width: 0, height: 0, error: 'Timed out loading image' });
    }, timeoutMs);

    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      img.referrerPolicy = 'no-referrer';
    }
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish({ ok: true, width: img.naturalWidth, height: img.naturalHeight });
      } else {
        finish({ ok: false, width: 0, height: 0, error: 'Image loaded with 0×0 dimensions' });
      }
    };
    img.onerror = () => {
      finish({ ok: false, width: 0, height: 0, error: 'Browser/WebView could not load image URL' });
    };
    img.src = trimmed;
  });
}

async function compressRemoteCorsImageViaCanvas(url: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 6500);
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        if (!img.naturalWidth || !img.naturalHeight) {
          finish(null);
          return;
        }
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const webp = canvas.toDataURL('image/webp', 0.8);
        if (webp.startsWith('data:image/') && webp.length < 280000) {
          finish(webp);
          return;
        }
        const jpeg = canvas.toDataURL('image/jpeg', 0.78);
        finish(jpeg.startsWith('data:image/') && jpeg.length < 280000 ? jpeg : null);
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

export async function prepareFreeImageCandidateForSave(params: {
  candidate: FreeImageCandidate;
  productName: string;
}): Promise<{
  imageUrl: string;
  storedVia: 'compressed_cache' | 'bundled_asset' | 'store_reuse' | 'remote_https_fallback';
  binaryBytes?: number;
  note: string;
}> {
  const { candidate, productName } = params;
  const concept = matchGroceryVisualConcept(productName);
  const conceptKey = candidate.conceptKey || concept?.conceptKey;
  const normKey = normalizeTextForSearch(cleanProductNameForImageSearch(productName) || productName);

  if (candidate.url.startsWith('/src/assets/')) {
    return {
      imageUrl: candidate.url,
      storedVia: 'bundled_asset',
      note: 'Using bundled app image asset (zero external dependency).',
    };
  }

  if (candidate.url.startsWith('data:image/')) {
    const bytes = estimateBase64BinaryBytes(candidate.url);
    if (isValidImageUrlValue(candidate.url)) {
      if (conceptKey) {
        writeLocalFreeImageCache(`concept:${conceptKey}`, {
          dataUrl: candidate.url,
          source: candidate.source,
          sourceLabel: candidate.sourceLabel,
          title: candidate.title,
          license: candidate.license,
          conceptKey,
          savedAt: Date.now(),
        });
      }
      return {
        imageUrl: candidate.url,
        storedVia: candidate.source === 'store_library' ? 'store_reuse' : 'compressed_cache',
        binaryBytes: bytes,
        note: `Ready from free cached image (${Math.max(1, Math.ceil(bytes / 1024))} KB).`,
      };
    }
  }

  const fetchCandidateBlob = async (): Promise<Blob> => {
    try {
      const directRes = await fetch(candidate.url);
      if (directRes.ok) {
        const blob = await directRes.blob();
        if (blob.size > 0 && blob.type.startsWith('image/')) return blob;
      }
    } catch {
      // Fall back to server allowlisted proxy when CORS blocks direct bytes download
    }

    const proxyUrl = `${getApiBaseUrl()}/api/free-image-proxy?url=${encodeURIComponent(candidate.url)}`;
    const proxyRes = await fetch(proxyUrl);
    const contentType = (proxyRes.headers.get('content-type') || '').toLowerCase();
    if (!proxyRes.ok || !contentType.startsWith('image/')) {
      throw new Error(`Could not download free image (${proxyRes.status}).`);
    }
    const blob = await proxyRes.blob();
    if (blob.size <= 0) throw new Error('Downloaded empty image file.');
    return blob;
  };

  try {
    let dataUrl = '';
    let binaryBytes = 0;

    try {
      const blob = await fetchCandidateBlob();
      const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
      const safeFile = new File([blob], `auto_product.${ext}`, {
        type: blob.type || 'image/jpeg',
      });
      const compressed = await compressImageToFreeDataUrl(safeFile, { target: 'product' });
      dataUrl = compressed.dataUrl;
      binaryBytes = compressed.binaryBytes;
    } catch {
      const canvasDataUrl = await compressRemoteCorsImageViaCanvas(candidate.url);
      if (!canvasDataUrl) {
        throw new Error('Direct compression unavailable.');
      }
      dataUrl = canvasDataUrl;
      binaryBytes = estimateBase64BinaryBytes(canvasDataUrl);
    }

    const cacheEntry: CachedFreeImageEntry = {
      dataUrl,
      source: candidate.source,
      sourceLabel: candidate.sourceLabel,
      title: candidate.title,
      license: candidate.license,
      conceptKey,
      savedAt: Date.now(),
    };
    if (conceptKey) writeLocalFreeImageCache(`concept:${conceptKey}`, cacheEntry);
    if (normKey) writeLocalFreeImageCache(`q:${normKey}`, cacheEntry);

    return {
      imageUrl: dataUrl,
      storedVia: 'compressed_cache',
      binaryBytes,
      note: `Saved free ${candidate.sourceLabel} image (${Math.max(
        1,
        Math.ceil(binaryBytes / 1024)
      )} KB compressed · no Storage billing upgrade needed).`,
    };
  } catch {
    if (isValidImageUrlValue(candidate.url)) {
      const check = await testImageLoadable(candidate.url, 5500);
      if (check.ok) {
        return {
          imageUrl: candidate.url,
          storedVia: 'remote_https_fallback',
          note: `Using verified free ${candidate.sourceLabel} image URL (${check.width}×${check.height}px).`,
        };
      }
    }
    throw new Error('Could not load or verify this image URL. Please try another candidate or upload a photo.');
  }
}

const FREE_DISPLAY_URL_CACHE_KEY = 'aahan_free_display_urls_v2';
const DISPLAY_URL_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const MAX_DISPLAY_URL_CACHE_ENTRIES = 120;

interface CachedDisplayUrlEntry {
  url: string;
  sourceLabel: string;
  savedAt: number;
}

function readDisplayUrlCache(): Record<string, CachedDisplayUrlEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(FREE_DISPLAY_URL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedDisplayUrlEntry>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const cleaned: Record<string, CachedDisplayUrlEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.url === 'string' && v.url && now - (v.savedAt || 0) < DISPLAY_URL_CACHE_TTL_MS) {
        cleaned[k] = v;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeDisplayUrlCache(entryKey: string, url: string, sourceLabel: string): void {
  if (typeof window === 'undefined' || !window.localStorage || !entryKey || !url) return;
  try {
    const current = readDisplayUrlCache();
    current[entryKey] = { url, sourceLabel, savedAt: Date.now() };
    const sorted = Object.entries(current)
      .sort((a, b) => (b[1].savedAt || 0) - (a[1].savedAt || 0))
      .slice(0, MAX_DISPLAY_URL_CACHE_ENTRIES);
    window.localStorage.setItem(FREE_DISPLAY_URL_CACHE_KEY, JSON.stringify(Object.fromEntries(sorted)));
  } catch {
    // Ignore localStorage quota limits cleanly
  }
}

export function getDisplayCacheKeyForProductName(rawName: string): string {
  const concept = matchGroceryVisualConcept(rawName);
  if (concept) return `c:${concept.conceptKey}`;
  const norm = normalizeTextForSearch(cleanProductNameForImageSearch(rawName) || rawName);
  return norm ? `q:${norm}` : '';
}

export function resolveProductImageSync(product: Product, allProducts: Product[] = []): string {
  if (product.imageUrl && product.imageUrl.trim()) {
    return product.imageUrl.trim();
  }
  const cachedCompressed = getCachedFreeImageForName(product.name);
  if (cachedCompressed?.url) return cachedCompressed.url;

  const concept = matchGroceryVisualConcept(product.name);
  const storeMatch = findMatchingStoreLibraryImage(product.name, concept, allProducts);
  if (storeMatch?.url) return storeMatch.url;

  const key = getDisplayCacheKeyForProductName(product.name);
  if (key) {
    const urlCache = readDisplayUrlCache();
    if (urlCache[key]?.url) return urlCache[key].url;
  }

  if (concept?.bundledAssetUrl) return concept.bundledAssetUrl;
  return '';
}

export async function resolveLoadableAutoImageForProduct(
  productName: string,
  allProducts: Product[] = [],
  categoryName?: string
): Promise<{ url: string; sourceLabel: string } | null> {
  const result = await findFreeProductImages({
    productName,
    categoryName,
    existingProducts: allProducts,
    includeExternalSources: true,
    limit: 5,
  });

  if (result.candidates.length === 0) return null;

  for (const cand of result.candidates) {
    if (cand.url.startsWith('data:image/') || cand.url.startsWith('/src/assets/')) {
      return { url: cand.url, sourceLabel: cand.sourceLabel };
    }
    const check = await testImageLoadable(cand.url, 5000);
    if (check.ok) {
      const key = getDisplayCacheKeyForProductName(productName);
      if (key) writeDisplayUrlCache(key, cand.url, cand.sourceLabel);
      return { url: cand.url, sourceLabel: cand.sourceLabel };
    }
  }
  return null;
}

export interface BulkMissingScanRow {
  product: Product;
  searchResult: FreeImageSearchResult;
  selectedCandidate: FreeImageCandidate | null;
  candidateIndex: number;
  approved: boolean;
  customFileDataUrl?: string;
  error?: string;
}

export async function scanMissingProductImages(params: {
  missingProducts: Product[];
  allProducts: Product[];
  onProgress?: (info: { processed: number; total: number; currentName: string }) => void;
}): Promise<BulkMissingScanRow[]> {
  const { missingProducts, allProducts, onProgress } = params;
  if (missingProducts.length === 0) return [];

  // Pre-warm TheMealDB ingredient index once before scanning items
  await getMealDbIngredientIndex();

  const sessionSearchCache = new Map<string, FreeImageSearchResult>();
  const rows: BulkMissingScanRow[] = [];

  for (let i = 0; i < missingProducts.length; i += 1) {
    const product = missingProducts[i];
    onProgress?.({
      processed: i,
      total: missingProducts.length,
      currentName: product.name,
    });

    const analysis = isAmbiguousProductImageQuery(product.name, product.categoryName);
    const cacheKey = analysis.concept?.conceptKey
      ? `c:${analysis.concept.conceptKey}`
      : `q:${normalizeTextForSearch(analysis.cleanedQuery || product.name)}`;

    let result = sessionSearchCache.get(cacheKey);
    if (!result) {
      result = await findFreeProductImages({
        productName: product.name,
        categoryName: product.categoryName,
        existingProducts: allProducts,
        includeExternalSources: true,
        limit: 5,
      });
      sessionSearchCache.set(cacheKey, result);
    }

    const firstCand = result.candidates[0] || null;
    rows.push({
      product,
      searchResult: result,
      selectedCandidate: firstCand,
      candidateIndex: 0,
      approved: Boolean(firstCand && result.status === 'matched'),
    });
  }

  onProgress?.({
    processed: missingProducts.length,
    total: missingProducts.length,
    currentName: '',
  });

  return rows;
}
