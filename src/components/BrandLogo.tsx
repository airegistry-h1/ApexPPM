import React from 'react';

export const BrandLogo: React.FC<{ className?: string }> = ({ className = 'w-10 h-10' }) => (
  <svg viewBox="0 0 512 512" className={className}>
    <rect width="512" height="512" rx="112" fill="#0d1526" />
    <path
      d="M 358 148 A 148 148 0 1 1 218 113"
      fill="none"
      stroke="#10b981"
      strokeWidth="28"
      strokeLinecap="round"
    />
    <polygon
      points="256,104 386,352 126,352"
      fill="none"
      stroke="#ffffff"
      strokeWidth="28"
      strokeLinejoin="round"
      strokeLinecap="round"
    />
    <circle cx="256" cy="266" r="30" fill="#10b981" />
  </svg>
);
