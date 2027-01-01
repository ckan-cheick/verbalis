import type { Metadata } from "next";
import "./globals.css";
import { AppShell } from "@/components/app-shell";
import { Providers } from "@/components/providers";

export const metadata: Metadata = {
  title: "Verbalis — AI Road Safety Surveillance (Mali)",
  description: "AI-assisted traffic violation review platform with mandatory human validation. AI flags, an officer decides.",
  robots: { index: false, follow: false },
};

const prefsInitScript = `
try {
  var t = window.localStorage.getItem('sr_theme');
  var isDark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
  var l = window.localStorage.getItem('sr_locale');
  if (l === 'fr' || l === 'en') document.documentElement.lang = l;
} catch (e) {}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The motion style, locale and theme class are applied to <html> from the user's saved preferences.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: prefsInitScript }} />
      </head>
      <body className="font-sans antialiased">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
