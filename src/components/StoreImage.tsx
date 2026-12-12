import React, { useEffect, useRef, useState } from 'react';
import { Package, ShoppingBasket } from 'lucide-react';

export type StoreImageStatus = 'empty' | 'loading' | 'loaded' | 'error';

interface StoreImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  onLoadStatusChange?: (status: StoreImageStatus, info?: string) => void;
}

export const StoreImage: React.FC<StoreImageProps> = ({
  src,
  alt,
  className = '',
  fallbackLabel,
  onLoadStatusChange,
}) => {
  const cleanSrc = (src || '').trim();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [status, setStatus] = useState<StoreImageStatus>(() => (cleanSrc ? 'loading' : 'empty'));

  useEffect(() => {
    if (!cleanSrc) {
      setStatus('empty');
      onLoadStatusChange?.('empty', 'No image URL');
      return;
    }

    const el = imgRef.current;
    if (el && el.complete) {
      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
        setStatus('loaded');
        onLoadStatusChange?.('loaded', `${el.naturalWidth}×${el.naturalHeight}px`);
        return;
      }
    }

    setStatus('loading');
    onLoadStatusChange?.('loading');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleanSrc]);

  if (!cleanSrc || status === 'error') {
    return (
      <div
        className={`flex w-full h-full flex-col items-center justify-center bg-gradient-to-br from-emerald-50/90 via-stone-100 to-stone-200 text-stone-600 p-3 text-center select-none ${className}`}
        role="img"
        aria-label={alt}
      >
        <div className="w-10 h-10 rounded-full bg-white/85 border border-stone-200/80 flex items-center justify-center mb-1.5 shadow-2xs shrink-0">
          {status === 'error' ? (
            <Package className="w-5 h-5 text-amber-700" strokeWidth={1.75} />
          ) : (
            <ShoppingBasket className="w-5 h-5 text-[#0F5132]" strokeWidth={1.75} />
          )}
        </div>
        <span className="text-[11px] font-semibold text-stone-700 line-clamp-2 leading-snug max-w-full">
          {fallbackLabel || alt}
        </span>
      </div>
    );
  }

  const isRemoteHttp = cleanSrc.startsWith('https://') || cleanSrc.startsWith('http://');

  return (
    <div className="relative w-full h-full bg-stone-100 overflow-hidden">
      {status === 'loading' && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-emerald-50/70 via-stone-100 to-stone-200/80 animate-pulse p-3 text-center"
        >
          <ShoppingBasket className="w-6 h-6 text-[#0F5132]/50 mb-1" strokeWidth={1.6} />
          <span className="text-[10px] font-medium text-stone-500 line-clamp-1">
            {fallbackLabel || alt}
          </span>
        </div>
      )}
      <img
        ref={imgRef}
        src={cleanSrc}
        alt={alt}
        referrerPolicy={isRemoteHttp ? 'no-referrer' : undefined}
        loading="eager"
        decoding="async"
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            setStatus('loaded');
            onLoadStatusChange?.('loaded', `${img.naturalWidth}×${img.naturalHeight}px`);
          } else {
            setStatus('error');
            onLoadStatusChange?.('error', 'Image loaded with 0×0 dimensions');
          }
        }}
        onError={() => {
          setStatus('error');
          onLoadStatusChange?.('error', 'Failed to load image resource');
        }}
        className={`relative z-10 block w-full h-full ${className}`}
      />
    </div>
  );
};
