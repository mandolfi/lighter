import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Lighter — live lighter",
    short_name: "Lighter",
    description:
      "Free household coach for euros, CO₂e and kilos of waste. Scan, report, scenarios, other levers, your promise, quarterly checkpoints. Data stays on your device.",
    id: "/app",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    lang: "en",
    theme_color: "#123524",
    background_color: "#123524",
    categories: ["lifestyle", "utilities"],
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Scan", short_name: "Scan", url: "/app?step=scan" },
      { name: "Report", short_name: "Report", url: "/app?step=report" },
      { name: "Your promise", short_name: "Promise", url: "/app?step=promise" },
    ],
  };
}
