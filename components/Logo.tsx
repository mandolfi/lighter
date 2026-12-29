/** Lighter mark: a light leaf whose stem forms an L. Same geometry as the PWA icons. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <rect width="100" height="100" rx="22" fill="#123524" />
      <path d="M34 20 L34 72 L70 72 L70 84 L22 84 L22 20 Z" fill="#a3e635" />
      <path d="M84 10 C64 12 46 24 38 48 C60 46 78 32 84 10 Z" fill="#d9f99d" />
      <path d="M42 45 C54 32 68 21 81 13" stroke="#123524" strokeWidth="4" strokeLinecap="round" fill="none" />
    </svg>
  );
}
