import { Analytics } from '@vercel/analytics/next';
import { StructuredData } from "@/components/structured-data";
import { FONT_CLASS } from "@/lib/fonts";
import { getMetadata, VIEWPORT } from "@/lib/seo";
import "@/app/globals.css";

export const metadata = getMetadata("en");
export const viewport = VIEWPORT;

export default function EnglishLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={FONT_CLASS} suppressHydrationWarning>
      <head>
        {/* Lets the CSS hide the title only when a script will reveal it. */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
        <StructuredData locale="en" />
      </head>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
