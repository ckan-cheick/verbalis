"use client";

import React from "react";
import { Status } from "@/components/admin/status";
import { useI18n } from "@/components/i18n-provider";
import { SegmentedControl, SegmentedControlItem } from "@/components/keyframery/segmented-control";
import type { DossierListItem } from "@/lib/api";
import { translateDossierStatus } from "@/lib/i18n";
import { cn, formatPct } from "@/lib/utils";

/** A titled block. No fill and no shadow: the border is enough to group. */
export function Panel({
  title,
  description,
  action,
  flush,
  className,
  children,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  /** Lets tables and lists reach the border. */
  flush?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("min-w-0 rounded-lg border", className)}>
      {title ? (
        <div className={cn("flex flex-wrap items-start justify-between gap-3 px-4 pt-4", flush && "border-b pb-3")}>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{title}</h2>
            {description ? <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      <div className={flush ? undefined : "p-4"}>{children}</div>
    </section>
  );
}

/** Label and value pairs, aligned so the eye runs down one column. */
export function DetailList({
  items,
  className,
}: {
  items: { label: string; value: React.ReactNode }[];
  className?: string;
}) {
  return (
    <dl className={cn("divide-y text-[13px]", className)}>
      {items.map((item) => (
        <div key={item.label} className="grid gap-x-4 gap-y-0.5 py-2 first:pt-0 last:pb-0 sm:grid-cols-[11rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="min-w-0 break-words">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Key figures in one strip rather than one card each. */
export function Figures({ items }: { items: { label: string; value: React.ReactNode; hint?: string }[] }) {
  return (
    <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
      {items.map((item) => (
        <div key={item.label} className="flex flex-col bg-background px-4 py-3 max-sm:last:odd:col-span-2">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{item.value}</dd>
          {item.hint ? <dd className="mt-0.5 text-xs text-muted-foreground">{item.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

const NOTICE_TONES = {
  info: "bg-muted text-foreground",
  ok: "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200",
  warning: "bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
  danger: "bg-destructive/8 text-destructive dark:bg-destructive/15 dark:text-red-300",
};

export function Notice({
  tone = "info",
  className,
  children,
}: {
  tone?: keyof typeof NOTICE_TONES;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : tone === "ok" ? "status" : undefined}
      className={cn("rounded-lg px-3 py-2.5 text-[13px] leading-5", NOTICE_TONES[tone], className)}
    >
      {children}
    </div>
  );
}

export function Tag({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-xs whitespace-nowrap", className)}>
      {children}
    </span>
  );
}

export function Plate({ children, large }: { children: string; large?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center overflow-hidden rounded-md border border-foreground/25 bg-background font-mono font-semibold whitespace-nowrap text-foreground",
        large ? "text-lg" : "text-[13px]"
      )}
    >
      <span className={cn("self-stretch bg-primary text-primary-foreground", large ? "px-2 py-1 text-sm" : "px-1.5 py-0.5 text-[11px]")}>
        ML
      </span>
      <span className={large ? "px-2.5 py-1" : "px-2 py-0.5"}>{children}</span>
    </span>
  );
}

/** A score from 0 to 1. It is an indication, so it stays neutral whatever its value. */
export function Score({ value, label }: { value: number; label?: string }) {
  const { locale } = useI18n();
  const width = `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
  const bar = (
    <span aria-hidden className="block h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <span className="block h-full rounded-full bg-foreground/60" style={{ width }} />
    </span>
  );
  if (!label) {
    return (
      <span className="flex w-24 items-center gap-2">
        <span className="w-10 shrink-0 text-right whitespace-nowrap tabular-nums">{formatPct(value, locale)}</span>
        {bar}
      </span>
    );
  }
  return (
    <div className="text-[13px]">
      <div className="mb-1.5 flex justify-between gap-3">
        <span>{label}</span>
        <span className="font-medium tabular-nums">{formatPct(value, locale)}</span>
      </div>
      {bar}
    </div>
  );
}

const DOSSIER_TONES = {
  TO_REVIEW: "off",
  PENDING_SUPERVISION: "warning",
  VALIDATED: "ok",
  REJECTED: "danger",
} as const;

export function DossierStatus({ status, label }: { status: DossierListItem["status"]; label: string }) {
  const { locale } = useI18n();
  return <Status tone={DOSSIER_TONES[status]}>{translateDossierStatus(status, label, locale)}</Status>;
}

export function Thumbnail({ src }: { src: string | null }) {
  const { tr } = useI18n();
  return src ? (
    <img src={src} alt="" loading="lazy" className="h-10 w-16 shrink-0 rounded-md bg-muted object-cover" />
  ) : (
    <span className="grid h-10 w-16 shrink-0 place-items-center rounded-md bg-muted text-[11px] text-muted-foreground">
      {tr("Sans image", "No image")}
    </span>
  );
}

/** One choice that narrows a list, with the number of rows behind each choice. */
export function FilterTabs<V extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: V;
  onChange: (value: V) => void;
  options: { value: V; label: string; count?: number }[];
}) {
  return (
    <div className="-mx-1 mb-4 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
      <SegmentedControl aria-label={label} value={value} onValueChange={(next) => next && onChange(next as V)}>
        {options.map((option) => (
          <SegmentedControlItem key={option.value} value={option.value}>
            {option.label}
            {option.count === undefined ? null : (
              <span className="font-normal tabular-nums opacity-70">{option.count}</span>
            )}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </div>
  );
}
