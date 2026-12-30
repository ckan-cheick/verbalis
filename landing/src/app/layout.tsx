import type { Metadata, Viewport } from "next";
import { Overpass, Overpass_Mono, Public_Sans } from "next/font/google";
import { SITE_URL } from "@/lib/site";
import "./globals.css";

// Overpass descends from the lettering of road signs; Public Sans is the font of the application.
const sign = Overpass({ variable: "--font-overpass", subsets: ["latin"], display: "swap" });
const text = Public_Sans({ variable: "--font-public-sans", subsets: ["latin"], display: "swap" });
const data = Overpass_Mono({ variable: "--font-overpass-mono", subsets: ["latin"], display: "swap" });

const title = "Verbalis : l'IA signale, l'agent décide";
const description =
  "Verbalis repère les infractions dans les vidéos de circulation, lit la plaque et prépare un dossier. Un agent humain décide toujours. Prototype libre pour le Mali, sous licence MIT.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title,
  description,
  alternates: { canonical: "/" },
  openGraph: { url: "/", title, description, type: "website", locale: "fr_ML", siteName: "Verbalis" },
  twitter: { card: "summary_large_image", title, description },
};

export const viewport: Viewport = { themeColor: "#145c42" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className={`${sign.variable} ${text.variable} ${data.variable} antialiased`} suppressHydrationWarning>
      <head>
        {/* Lets the CSS hide the title only when a script will reveal it. */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
