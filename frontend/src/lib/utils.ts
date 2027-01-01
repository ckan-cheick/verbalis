import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { intlLocale, type Locale } from "@/lib/i18n";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDateTime(iso: string | null | undefined, locale: Locale = "fr"): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat(intlLocale(locale), {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatBytes(bytes: number, locale: Locale = "fr"): string {
  const units = locale === "en" ? ["B", "KB", "MB", "GB"] : ["o", "Ko", "Mo", "Go"];
  if (!bytes || bytes <= 0) return `0 ${units[0]}`;
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatPct(val: number | null | undefined, locale: Locale = "fr"): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return locale === "en" ? `${Math.round(val * 100)}%` : `${Math.round(val * 100)} %`;
}

export function shortenHash(hash: string | null | undefined, n = 10): string {
  if (!hash) return "—";
  if (hash.length <= n * 2 + 2) return hash;
  return `${hash.slice(0, n)}…${hash.slice(-n)}`;
}

/** Date and time to the minute, for lists. */
export function formatDate(iso: string | null | undefined, locale: Locale = "fr"): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(intlLocale(locale), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Calendar date (YYYY-MM-DD) formatted without timezone shift. */
export function formatDateOnly(isoDate: string | null | undefined, locale: Locale = "fr"): string {
  if (!isoDate) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (match) return locale === "en" ? `${match[1]}-${match[2]}-${match[3]}` : `${match[3]}/${match[2]}/${match[1]}`;
  return new Date(isoDate).toLocaleDateString(intlLocale(locale));
}
