import { ImageResponse } from "next/og";

/**
 * Lighter icon rendered from code (no binary files in the repo):
 * a light leaf whose stem forms an L, forest green + lime.
 * Maskable variant keeps the mark inside the central safe zone.
 */
export function iconImage(size: number, maskable = false): ImageResponse {
  const pad = maskable ? size * 0.14 : 0;
  const inner = size - pad * 2;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%", height: "100%", display: "flex",
          alignItems: "center", justifyContent: "center",
          background: "#123524",
        }}
      >
        <svg width={inner} height={inner} viewBox="0 0 100 100">
          <path d="M34 20 L34 72 L70 72 L70 84 L22 84 L22 20 Z" fill="#a3e635" />
          <path d="M84 10 C64 12 46 24 38 48 C60 46 78 32 84 10 Z" fill="#d9f99d" />
          <path d="M42 45 C54 32 68 21 81 13" stroke="#123524" strokeWidth="4" strokeLinecap="round" fill="none" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
