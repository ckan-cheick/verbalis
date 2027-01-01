import { Overpass, Overpass_Mono, Public_Sans } from "next/font/google";

// Overpass descends from the lettering of road signs; Public Sans is the font of the application.
const sign = Overpass({ variable: "--font-overpass", subsets: ["latin"], display: "swap" });
const text = Public_Sans({ variable: "--font-public-sans", subsets: ["latin"], display: "swap" });
const data = Overpass_Mono({ variable: "--font-overpass-mono", subsets: ["latin"], display: "swap" });

export const FONT_CLASS = `${sign.variable} ${text.variable} ${data.variable} antialiased`;
