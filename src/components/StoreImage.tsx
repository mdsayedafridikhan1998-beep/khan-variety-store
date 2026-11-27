import React, { useEffect, useState } from 'react';
import { Package } from 'lucide-react';

interface StoreImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export const StoreImage: React.FC<StoreImageProps> = ({ src, alt, className = '', fallbackLabel }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-stone-100 to-stone-200 text-stone-500 p-4 text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <Package className="w-8 h-8 mb-1.5 text-stone-400" strokeWidth={1.5} />
        <span className="text-xs font-medium text-stone-500 line-clamp-2">{fallbackLabel || alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
    />
  );
};
