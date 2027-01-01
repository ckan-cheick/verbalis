import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Verbalis — Open-Source AI Traffic Violation Detection & ALPR",
    short_name: "Verbalis",
    description:
      "Open-source AI road-safety prototype for Mali: CPU-only ONNX violation detection, ALPR license plate reading, tamper-evident WORM evidence, and mandatory human review.",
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
