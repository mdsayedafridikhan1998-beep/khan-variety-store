import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Languages,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react';
import type { CartItem, Product, ProductUnitOption, ShopSettings } from '../../types';
import { askShoppingAssistant, type AssistantRecommendation, type AssistantTurn } from '../../lib/aiShoppingAssistant';
import {
  getDisplayProductName,
  getDisplayUnitLabel,
  toBengaliDigits,
  type ShopLanguage,
} from '../../lib/bilingualDisplay';
import { registerBackAction } from '../../lib/capacitorBridge';
import { formatCurrency } from '../../lib/format';
import { getCartItemKey } from '../../lib/productUnits';
import { StoreImage } from '../StoreImage';

interface AiShoppingAssistantProps {
  isOpen: boolean;
  onClose: () => void;
  products: Product[];
  resolvedImages?: Record<string, string>;
  shop: ShopSettings;
  cart: CartItem[];
  language: ShopLanguage;
  onAddToCart: (product: Product, qty?: number, selectedUnit?: ProductUnitOption) => void;
  onOpenCart: () => void;
}

const STARTER_PROMPTS = [
  'Amake alu dekhao',
  'Amake dudh dekhao',
  'কম দামের সাবান দেখাও',
  'Show me biscuits',
];

export const AiShoppingAssistant: React.FC<AiShoppingAssistantProps> = ({
  isOpen,
  onClose,
  products,
  resolvedImages = {},
  shop,
  cart,
  language,
  onAddToCart,
  onOpenCart,
}) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    return registerBackAction(() => {
      onClose();
      return true;
    });
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, turns, loading]);

  if (!isOpen) return null;

  const isBn = language === 'bn';

  const isInCart = (productId: string, unitOptionId: string) =>
    cart.some((i) => getCartItemKey(i.product.id, i.selectedUnit) === getCartItemKey(productId, unitOptionId));

  const sendQuery = async (rawQuery: string) => {
    const clean = rawQuery.trim();
    if (!clean || loading) return;

    const userTurn: AssistantTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
    };

    const nextHistory = [...turns, userTurn];
    setTurns(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const result = await askShoppingAssistant({
        query: clean,
        history: turns,
        products,
        shop,
        language,
      });

      setTurns((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          ...result,
        },
      ]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reach AI Shopping Assistant.';
      setTurns((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: msg,
          errorText: msg,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleAddAllRecommended = (items: AssistantRecommendation[]) => {
    if (!shop.isOpen) return;
    for (const item of items) {
      onAddToCart(item.product, item.quantity, item.unitOption);
    }
  };

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-lg bg-[#FAF9F6] h-full flex flex-col border-l border-stone-200 shadow-2xl">
        {/* Header */}
        <div className="bg-white px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0F5132] text-white flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-stone-900 truncate">
                {isBn ? 'AI শপিং অ্যাসিস্ট্যান্ট' : 'AI Shopping Assistant'}
              </h2>
              <p className="text-xs text-stone-500 flex items-center gap-1.5 truncate">
                <Languages className="w-3.5 h-3.5 text-[#0F5132] shrink-0" />
                <span>বাংলা · English · Banglish</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => setTurns([])}
                className="p-2 text-stone-500 hover:text-stone-900 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Clear assistant conversation"
                title="New conversation"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-stone-500 hover:text-stone-900 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Close AI Shopping Assistant"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {turns.length === 0 ? (
            <div className="space-y-5">
              <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#0F5132]">
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {isBn ? 'বাংলা, English বা Banglish-এ জিজ্ঞাসা করুন' : 'Ask for groceries in any language'}
                  </span>
                </div>
                <p className="text-sm text-stone-700 leading-relaxed">
                  {isBn
                    ? `আপনার পছন্দের পণ্যের নাম বা বাজারের তালিকা লিখুন (যেমন: "Amake alu dekhao", "কম দামের সাবান দেখাও", "সর্ষের তেল")। আমি ${shop.shopName}-এর আসল স্টক ও দাম দেখে আপনাকে সাহায্য করব।`
                    : `Ask in English, বাংলা, or Banglish (e.g. "Amake alu dekhao", "Amake dudh dekhao", "কম দামের সাবান দেখাও", or "Show me biscuits"). I only recommend live in-stock items from ${shop.shopName} with real prices and let you add them to your cart.`}
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-stone-600">
                  {isBn ? 'নমুনা প্রশ্ন:' : 'Try asking:'}
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {STARTER_PROMPTS.map((promptText) => (
                    <button
                      key={promptText}
                      type="button"
                      onClick={() => void sendQuery(promptText)}
                      className="text-left rounded-xl border border-stone-200 bg-white px-4 py-3 text-xs sm:text-sm text-stone-800 hover:border-[#0F5132] hover:bg-emerald-50/40 transition-colors"
                    >
                      {promptText}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            turns.map((turn) => (
              <div
                key={turn.id}
                className={`flex flex-col gap-2.5 ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    turn.role === 'user'
                      ? 'bg-[#0F5132] text-white rounded-br-sm'
                      : turn.errorText
                        ? 'border border-red-200 bg-red-50 text-red-900 rounded-bl-sm'
                        : 'border border-stone-200 bg-white text-stone-800 rounded-bl-sm'
                  }`}
                >
                  {turn.role === 'assistant' && turn.mode === 'offline-catalog' && (
                    <p className="text-[11px] font-medium text-amber-800 mb-1">
                      {isBn ? 'লাইভ ক্যাটালগ অনুসন্ধান' : 'Direct Catalog Search'}
                    </p>
                  )}
                  <p className="whitespace-pre-line">{turn.text}</p>
                  {turn.normalizedTerms && turn.normalizedTerms.length > 0 && (
                    <p className="mt-2 text-[11px] text-stone-500">
                      {isBn ? 'খোঁজা হয়েছে:' : 'Matched terms:'} {turn.normalizedTerms.join(' · ')}
                    </p>
                  )}
                </div>

                {turn.recommendations && turn.recommendations.length > 0 && (
                  <div className="w-full space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-xs font-semibold text-stone-700">
                        {isBn
                          ? `উপলব্ধ পণ্য (${toBengaliDigits(String(turn.recommendations.length))})`
                          : `Available Items (${turn.recommendations.length})`}
                      </span>
                      {turn.recommendations.length > 1 && shop.isOpen && (
                        <button
                          type="button"
                          onClick={() => handleAddAllRecommended(turn.recommendations!)}
                          className="text-xs font-semibold text-[#0F5132] hover:underline whitespace-nowrap"
                        >
                          {isBn ? '+ সব কার্টে যোগ করুন' : '+ Add All to Cart'}
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {turn.recommendations.map((rec) => {
                        const alreadyInCart = isInCart(rec.product.id, rec.unitOption.id);
                        const displayName = getDisplayProductName(rec.product, language);
                        const displayUnit = getDisplayUnitLabel(rec.unitOption.label, language);
                        const displayStockUnit = getDisplayUnitLabel(rec.product.unit, language);
                        return (
                          <div
                            key={`${turn.id}_${rec.product.id}_${rec.unitOption.id}`}
                            className="rounded-xl border border-stone-200 bg-white p-3 flex items-center gap-3"
                          >
                            <div className="w-14 h-14 rounded-lg overflow-hidden bg-stone-100 shrink-0">
                              <StoreImage
                                src={(rec.product.imageUrl && rec.product.imageUrl.trim()) || resolvedImages[rec.product.id] || ''}
                                alt={displayName}
                                fallbackLabel={displayName}
                                className="w-full h-full object-cover"
                              />
                            </div>

                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-stone-900 truncate">
                                {displayName}
                              </p>
                              <p className="text-xs text-stone-600 truncate">
                                {displayUnit} ·{' '}
                                <span className="font-mono font-semibold text-stone-900 tabular-nums">
                                  {formatCurrency(rec.unitOption.sellingPrice * rec.quantity)}
                                </span>
                                {' · '}
                                <span className="text-emerald-800">
                                  {isBn
                                    ? `স্টক: ${toBengaliDigits(String(rec.product.stock))} ${displayStockUnit}`
                                    : `${rec.product.stock} ${displayStockUnit} left`}
                                </span>
                              </p>
                              {rec.reason && (
                                <p className="text-[11px] text-stone-500 truncate mt-0.5">{rec.reason}</p>
                              )}
                            </div>

                            <button
                              type="button"
                              disabled={!shop.isOpen}
                              onClick={() => onAddToCart(rec.product, rec.quantity, rec.unitOption)}
                              className={`inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 min-h-[38px] transition-colors ${
                                !shop.isOpen
                                  ? 'bg-stone-200 text-stone-500 cursor-not-allowed'
                                  : alreadyInCart
                                    ? 'border border-[#0F5132] bg-emerald-50 text-[#0F5132] hover:bg-emerald-100'
                                    : 'bg-[#0F5132] text-white hover:bg-[#0c4228]'
                              }`}
                            >
                              {alreadyInCart ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  {isBn ? 'আরও যোগ' : 'Add Again'}
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3.5 h-3.5" />
                                  {isBn ? 'যোগ করুন' : 'Add'}
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {turn.followUpSuggestions && turn.followUpSuggestions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {turn.followUpSuggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        disabled={loading}
                        onClick={() => void sendQuery(suggestion)}
                        className="rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-700 hover:border-[#0F5132] hover:text-[#0F5132] transition-colors"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-stone-600 bg-white border border-stone-200 rounded-xl px-4 py-3 w-fit">
              <Loader2 className="w-4 h-4 animate-spin text-[#0F5132]" />
              <span>
                {isBn ? 'দোকানের স্টক থেকে পণ্য খোঁজা হচ্ছে...' : 'Searching store inventory...'}
              </span>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Footer Input + Quick Cart Button */}
        <div className="bg-white border-t border-stone-200 p-4 space-y-2.5 pb-safe">
          {cartCount > 0 && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCart();
              }}
              className="w-full rounded-lg border border-[#0F5132]/30 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-[#0F5132] flex items-center justify-between hover:bg-emerald-100"
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4" />
                {isBn
                  ? `পিকআপ কার্ট দেখুন (${toBengaliDigits(String(cartCount))})`
                  : `View Pickup Cart (${cartCount} ${cartCount === 1 ? 'item' : 'items'})`}
              </span>
              <span>{isBn ? 'অর্ডার পর্যালোচনা →' : 'Review Order →'}</span>
            </button>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuery(input);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              maxLength={400}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isBn
                  ? 'বাংলা, English বা Banglish-এ লিখুন...'
                  : 'Ask in English, বাংলা, or Banglish...'
              }
              className="flex-1 rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#0F5132] focus:outline-none min-h-[44px]"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex items-center justify-center rounded-xl bg-[#0F5132] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0c4228] disabled:opacity-50 min-h-[44px] min-w-[44px] shrink-0"
              aria-label="Send shopping question"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
