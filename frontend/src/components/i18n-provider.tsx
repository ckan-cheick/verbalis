"use client";

import * as React from "react";
import { Languages } from "lucide-react";
import { Button } from "@/components/keyframery/button";
import { SegmentedControl, SegmentedControlItem } from "@/components/keyframery/segmented-control";
import { isLocale, LOCALE_STORAGE_KEY, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface I18nContextValue {
  locale: Locale;
  isEn: boolean;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  mounted: boolean;
  tr: (fr: string, en: string) => string;
}

const I18nContext = React.createContext<I18nContextValue | null>(null);

function applyDocumentLocale(next: Locale) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = next;
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>("en");
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    let initial: Locale = "en";
    try {
      const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (isLocale(stored)) {
        initial = stored;
      }
    } catch {
      // Ignore storage access errors.
    }
    setLocaleState(initial);
    applyDocumentLocale(initial);
    setMounted(true);
  }, []);

  const setLocale = React.useCallback((next: Locale) => {
    setLocaleState(next);
    applyDocumentLocale(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
  }, []);

  const toggleLocale = React.useCallback(() => {
    setLocale(locale === "en" ? "fr" : "en");
  }, [locale, setLocale]);

  const tr = React.useCallback((fr: string, en: string) => (locale === "en" ? en : fr), [locale]);

  const value = React.useMemo<I18nContextValue>(
    () => ({
      locale,
      isEn: locale === "en",
      setLocale,
      toggleLocale,
      mounted,
      tr,
    }),
    [locale, setLocale, toggleLocale, mounted, tr]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = React.useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider.");
  }
  return ctx;
}

export function LanguageToggle({ className }: { className?: string }) {
  const { locale, toggleLocale, mounted } = useI18n();
  const nextLabel = locale === "en" ? "Passer en français" : "Switch to English";
  const short = mounted ? (locale === "en" ? "FR" : "EN") : "FR";

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={toggleLocale}
      title={nextLabel}
      aria-label={nextLabel}
      suppressHydrationWarning
      className={cn("h-8 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground", className)}
    >
      <Languages className="size-4 shrink-0" aria-hidden="true" />
      <span className="font-mono text-[11px] font-semibold" suppressHydrationWarning>
        {short}
      </span>
    </Button>
  );
}

export function LanguageSwitcher({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  const { locale, setLocale, tr } = useI18n();
  const vars = {
    "--segmented-control-track": "var(--preferences-track,var(--muted))",
    "--segmented-control-key": "var(--preferences-key,var(--kf-preferences-key))",
    "--segmented-control-ink": "var(--preferences-ink,var(--muted-foreground))",
    "--segmented-control-selected-ink": "var(--preferences-selected-ink,var(--foreground))",
    "--segmented-control-height": "var(--preferences-height,2rem)",
    "--segmented-control-radius": "var(--preferences-radius,12px)",
    "--segmented-control-key-radius": "var(--preferences-key-radius,9px)",
    "--segmented-control-gap": "var(--preferences-gap,0.125rem)",
  } as React.CSSProperties;

  return (
    <SegmentedControl
      value={locale}
      onValueChange={(next) => {
        if (isLocale(next)) setLocale(next);
      }}
      aria-label={tr("Langue de l'interface", "Interface language")}
      className={cn("[--kf-preferences-key:var(--background)] dark:[--kf-preferences-key:var(--accent)]", className)}
      style={{ ...vars, ...style }}
    >
      <SegmentedControlItem value="en">English</SegmentedControlItem>
      <SegmentedControlItem value="fr">Français</SegmentedControlItem>
    </SegmentedControl>
  );
}
