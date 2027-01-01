"use client";

import * as React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/keyframery/button";
import { SegmentedControl, SegmentedControlItem } from "@/components/keyframery/segmented-control";
import { cn } from "@/lib/utils";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "sr_theme";

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyResolvedTheme(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
}

interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (next: ThemePreference) => void;
  toggleTheme: () => void;
  mounted: boolean;
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = React.useState<ThemePreference>("light");
  const [resolvedTheme, setResolvedTheme] = React.useState<ResolvedTheme>("light");
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    let initial: ThemePreference = "light";
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (isThemePreference(stored)) initial = stored;
    } catch {
      // Ignore storage access errors (private browsing, etc.).
    }
    const resolved: ResolvedTheme = initial === "system" ? getSystemTheme() : initial;
    setThemeState(initial);
    setResolvedTheme(resolved);
    applyResolvedTheme(resolved);
    setMounted(true);
  }, []);

  React.useEffect(() => {
    if (!mounted) return;
    if (theme !== "system") return;

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      const next: ResolvedTheme = media.matches ? "dark" : "light";
      setResolvedTheme(next);
      applyResolvedTheme(next);
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [mounted, theme]);

  const setTheme = React.useCallback((next: ThemePreference) => {
    setThemeState(next);
    const resolved: ResolvedTheme = next === "system" ? getSystemTheme() : next;
    setResolvedTheme(resolved);
    applyResolvedTheme(resolved);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
  }, []);

  const toggleTheme = React.useCallback(() => {
    const next: ThemePreference = resolvedTheme === "dark" ? "light" : "dark";
    setTheme(next);
  }, [resolvedTheme, setTheme]);

  const value = React.useMemo(
    () => ({ theme, resolvedTheme, setTheme, toggleTheme, mounted }),
    [theme, resolvedTheme, setTheme, toggleTheme, mounted]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used inside a ThemeProvider.");
  }
  return ctx;
}

export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, toggleTheme, mounted } = useTheme();
  const { tr } = useI18n();
  const isDark = mounted && resolvedTheme === "dark";
  const label = isDark ? tr("Passer au thème clair", "Switch to light theme") : tr("Passer au thème sombre", "Switch to dark theme");

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
      aria-pressed={isDark}
      suppressHydrationWarning
      className={cn("h-8 gap-1.5 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground", className)}
    >
      {!mounted ? (
        <Sun className="size-4 shrink-0 opacity-60" aria-hidden="true" />
      ) : isDark ? (
        <Sun className="size-4 shrink-0" aria-hidden="true" />
      ) : (
        <Moon className="size-4 shrink-0" aria-hidden="true" />
      )}
      <span className="hidden sm:inline" suppressHydrationWarning>
        {isDark ? tr("Clair", "Light") : tr("Sombre", "Dark")}
      </span>
    </Button>
  );
}

export function ThemeSwitcher({
  className,
  style,
  "aria-label": ariaLabel,
}: {
  className?: string;
  style?: React.CSSProperties;
  "aria-label"?: string;
}) {
  const { theme, setTheme } = useTheme();
  const { tr } = useI18n();
  const themeVars = {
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
      value={theme}
      onValueChange={(next) => {
        if (next === "light" || next === "dark" || next === "system") {
          setTheme(next);
        }
      }}
      aria-label={ariaLabel ?? tr("Thème de l'interface", "Interface theme")}
      className={cn("[--kf-preferences-key:var(--background)] dark:[--kf-preferences-key:var(--accent)]", className)}
      style={{ ...themeVars, ...style }}
    >
      <SegmentedControlItem value="light">
        <span className="inline-flex items-center gap-1.5">
          <Sun className="size-3.5" aria-hidden="true" />
          {tr("Clair", "Light")}
        </span>
      </SegmentedControlItem>
      <SegmentedControlItem value="dark">
        <span className="inline-flex items-center gap-1.5">
          <Moon className="size-3.5" aria-hidden="true" />
          {tr("Sombre", "Dark")}
        </span>
      </SegmentedControlItem>
      <SegmentedControlItem value="system">
        <span className="inline-flex items-center gap-1.5">
          <Monitor className="size-3.5" aria-hidden="true" />
          {tr("Système", "System")}
        </span>
      </SegmentedControlItem>
    </SegmentedControl>
  );
}
