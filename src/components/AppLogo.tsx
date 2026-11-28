import React from 'react';

interface AppLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AppLogoProps['size']>, string> = {
  xs: 'w-7 h-7',
  sm: 'w-9 h-9',
  md: 'w-11 h-11',
  lg: 'w-14 h-14',
  xl: 'w-20 h-20',
};

export const AppLogo: React.FC<AppLogoProps> = ({ size = 'sm', className = '' }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      fill="none"
      role="img"
      aria-label="AAHAN SHOP APP logo"
      className={`${SIZE_CLASSES[size]} shrink-0 ${className}`}
    >
      <rect width="512" height="512" rx="108" fill="#0F5132" />
      <rect
        x="28"
        y="28"
        width="456"
        height="456"
        rx="84"
        stroke="#D1E7DD"
        strokeOpacity="0.22"
        strokeWidth="6"
      />
      <path
        d="M204 166V142C204 113.281 227.281 90 256 90C284.719 90 308 113.281 308 142V166"
        stroke="#F59E0B"
        strokeWidth="24"
        strokeLinecap="round"
      />
      <path
        d="M144 190C144 171.222 159.222 156 178 156H334C352.778 156 368 171.222 368 190V354C368 377.196 349.196 396 326 396H186C162.804 396 144 377.196 144 354V190Z"
        fill="#FAF9F6"
      />
      <path
        d="M256 218L206 338"
        stroke="#0F5132"
        strokeWidth="26"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M256 218L306 338"
        stroke="#0F5132"
        strokeWidth="26"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M225 298H287" stroke="#D97706" strokeWidth="22" strokeLinecap="round" />
      <circle cx="256" cy="218" r="10" fill="#F59E0B" />
    </svg>
  );
};
