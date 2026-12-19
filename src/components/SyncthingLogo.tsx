import React from 'react';

interface SyncthingLogoProps {
  readonly size?: number;
  readonly className?: string;
}

/**
 * Authentic Syncthing sky-blue P2P node-mesh emblem matching upstream `assets/logo-only.svg`.
 */
export const SyncthingLogo: React.FC<SyncthingLogoProps> = ({
  size = 32,
  className = '',
}) => {
  const gradId = React.useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 117.3 117.3"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={gradId}
          gradientUnits="userSpaceOnUse"
          x1="58.666"
          y1="117.332"
          x2="58.666"
          y2="0"
        >
          <stop offset="0" stopColor="#0882C8" />
          <stop offset="1" stopColor="#26B6DB" />
        </linearGradient>
      </defs>
      <circle cx="58.7" cy="58.7" r="58.7" fill={`url(#${gradId})`} />
      <circle
        cx="58.7"
        cy="58.5"
        r="43.7"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="6"
        strokeMiterlimit="10"
      />
      <line
        x1="97.6"
        y1="39.4"
        x2="67.5"
        y2="64.4"
        stroke="#FFFFFF"
        strokeWidth="6"
        strokeMiterlimit="10"
      />
      <line
        x1="86.5"
        y1="91.8"
        x2="67.5"
        y2="64.4"
        stroke="#FFFFFF"
        strokeWidth="6"
        strokeMiterlimit="10"
      />
      <line
        x1="16.6"
        y1="69.1"
        x2="67.5"
        y2="64.4"
        stroke="#FFFFFF"
        strokeWidth="6"
        strokeMiterlimit="10"
      />
      <circle cx="97.6" cy="39.4" r="9" fill="#FFFFFF" />
      <circle cx="86.5" cy="91.8" r="9" fill="#FFFFFF" />
      <circle cx="67.5" cy="64.4" r="9" fill="#FFFFFF" />
      <circle cx="16.6" cy="69.1" r="9" fill="#FFFFFF" />
    </svg>
  );
};
