import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Verbalis — Surveillance routière IA open source",
    short_name: "Verbalis",
    description:
      "Prototype open source de surveillance routière assistée par IA et lecture de plaques (LAPI/ALPR) sur CPU, avec validation humaine obligatoire.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f7f6",
    theme_color: "#145c42",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
