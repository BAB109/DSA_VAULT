/**
 * Official DSA Vault `< keyhole >` squircle brand mark.
 */
export function BrandMark({ size = 'md', className = '' }) {
  const dimensions = size === 'sm' ? 'w-7 h-7 rounded-md' : 'w-11 h-11 rounded-[10px]';
  const iconSize = size === 'sm' ? 18 : 26;

  return (
    <div
      className={`${dimensions} bg-light-primary text-light-on-primary flex items-center justify-center shrink-0 ${className}`}
      aria-hidden="true"
    >
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M10.5 10.5L6 16L10.5 21.5"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="13.2" r="3.1" fill="currentColor" />
        <rect x="14.3" y="15.2" width="3.4" height="6.8" rx="1.7" fill="currentColor" />
        <path
          d="M21.5 10.5L26 16L21.5 21.5"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
