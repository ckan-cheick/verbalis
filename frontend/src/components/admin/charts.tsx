"use client";

import React, { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { intlLocale, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/keyframery/button";
import { Panel } from "@/components/display";

export interface Series {
  key: string;
  label: string;
  /** A --chart-* variable. The colour belongs to the series, whatever its rank. */
  color: string;
}

export interface StackRow {
  key: string;
  label: string;
  /** Full wording for the tooltip and the table. */
  title: string;
  counts: Record<string, number>;
}

const total = (row: StackRow, series: Series[]) => series.reduce((sum, s) => sum + (row.counts[s.key] ?? 0), 0);

const share = (value: number, whole: number) => (whole ? Math.round((value / whole) * 100) : 0);

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function StackTable({ rows, series, heading }: { rows: StackRow[]; series: Series[]; heading: string }) {
  const { locale, tr } = useI18n();
  const numLocale = intlLocale(locale);
  return (
    <div className="max-h-72 overflow-auto rounded-md border">
      <table className="w-full text-[13px] tabular-nums">
        <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">{heading}</th>
            {series.map((s) => (
              <th key={s.key} className="px-3 py-2 text-right font-medium">
                {s.label}
              </th>
            ))}
            <th className="px-3 py-2 text-right font-medium">{tr("Total", "Total")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr key={row.key}>
              <th className="px-3 py-1.5 text-left font-normal whitespace-nowrap">{row.title}</th>
              {series.map((s) => (
                <td key={s.key} className="px-3 py-1.5 text-right">
                  {(row.counts[s.key] ?? 0).toLocaleString(numLocale)}
                </td>
              ))}
              <td className="px-3 py-1.5 text-right font-medium">{total(row, series).toLocaleString(numLocale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Readout({ row, series, className, style }: { row: StackRow; series: Series[]; className?: string; style?: React.CSSProperties }) {
  const { locale } = useI18n();
  const numLocale = intlLocale(locale);
  return (
    <div
      aria-hidden
      className={cn("pointer-events-none absolute z-10 w-max max-w-60 rounded-md border bg-popover px-3 py-2 text-xs shadow-md", className)}
      style={style}
    >
      <p className="mb-1.5 text-muted-foreground">{row.title}</p>
      {series.map((s) => (
        <p key={s.key} className="flex items-center gap-2 leading-5">
          <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} />
          <span className="min-w-5 text-right font-semibold tabular-nums">{(row.counts[s.key] ?? 0).toLocaleString(numLocale)}</span>
          <span className="text-muted-foreground">{s.label}</span>
        </p>
      ))}
    </div>
  );
}

const describe = (row: StackRow, series: Series[], locale: Locale) =>
  `${row.title}${locale === "en" ? ":" : " :"} ${series
    .map((s) => `${s.label} ${(row.counts[s.key] ?? 0).toLocaleString(intlLocale(locale))}`)
    .join(", ")}`;

/** Clean steps in whole numbers: there is no half report. */
function axisTicks(max: number) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, max / 4)));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n * 4 >= max) ?? max);
  return Array.from({ length: Math.max(1, Math.ceil(max / step)) + 1 }, (_, i) => i * step);
}

/** A chart with the same figures one click away as a table. */
export function StackPanel({
  title,
  description,
  heading,
  rows,
  series,
  empty,
  form,
  className,
}: {
  title: string;
  description: string;
  heading: string;
  rows: StackRow[];
  series: Series[];
  empty: string;
  form: "columns" | "bars";
  className?: string;
}) {
  const { tr } = useI18n();
  const [table, setTable] = useState(false);
  const hasData = rows.some((row) => total(row, series) > 0);
  return (
    <Panel
      title={title}
      description={description}
      className={className}
      action={
        hasData ? (
          <Button size="sm" variant="ghost" aria-pressed={table} onClick={() => setTable((shown) => !shown)}>
            {table ? tr("Voir le graphique", "View chart") : tr("Voir le tableau", "View table")}
          </Button>
        ) : null
      }
    >
      {!hasData ? (
        <NoData>{empty}</NoData>
      ) : table ? (
        <StackTable rows={rows} series={series} heading={heading} />
      ) : (
        <>
          <Legend series={series} />
          {form === "columns" ? <Columns rows={rows} series={series} /> : <StackBars rows={rows} series={series} />}
        </>
      )}
    </Panel>
  );
}

function Columns({ rows, series }: { rows: StackRow[]; series: Series[] }) {
  const { locale } = useI18n();
  const [active, setActive] = useState<number | null>(null);
  const ticks = axisTicks(Math.max(...rows.map((row) => total(row, series))));
  const top = ticks[ticks.length - 1];
  const every = Math.ceil(rows.length / 7);
  const shown = active === null ? null : rows[active];
  const center = active === null ? 0 : ((active + 0.5) / rows.length) * 100;

  return (
    <div className="mt-4 flex gap-2 text-xs text-muted-foreground">
      <div aria-hidden className="relative h-52 w-6 shrink-0 tabular-nums">
        {ticks.map((tick) => (
          <span key={tick} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(tick / top) * 100}%` }}>
            {tick.toLocaleString(intlLocale(locale))}
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative h-52" onPointerLeave={() => setActive(null)}>
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden
              className={cn("absolute inset-x-0 h-px", tick === 0 ? "bg-foreground/25" : "bg-border")}
              style={{ bottom: `${(tick / top) * 100}%` }}
            />
          ))}
          <ul className="absolute inset-0 flex">
            {rows.map((row, index) => {
              const parts = series.filter((s) => row.counts[s.key]);
              return (
                <li key={row.key} className="h-full min-w-0 flex-1">
                  <div
                    role="img"
                    tabIndex={0}
                    aria-label={describe(row, series, locale)}
                    onPointerEnter={() => setActive(index)}
                    onPointerDown={() => setActive(index)}
                    onFocus={() => setActive(index)}
                    onBlur={() => setActive(null)}
                    className={cn(
                      "flex h-full flex-col-reverse items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active === index && "bg-foreground/5"
                    )}
                  >
                    {parts.map((s, i) => (
                      <span
                        key={s.key}
                        className={cn("w-3/5 max-w-6 shrink-0", i === parts.length - 1 ? "rounded-t" : "border-t-2 border-background")}
                        style={{ height: `${(row.counts[s.key] / top) * 100}%`, background: s.color }}
                      />
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
          {shown ? (
            <Readout
              row={shown}
              series={series}
              className="top-0"
              style={center > 50 ? { right: `calc(${100 - center}% + 1rem)` } : { left: `calc(${center}% + 1rem)` }}
            />
          ) : null}
        </div>
        <div aria-hidden className="mt-2 flex tabular-nums">
          {rows.map((row, index) => (
            <span key={row.key} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
              {/* Counted from the right, so that today always has its label. */}
              {(rows.length - 1 - index) % every === 0 ? row.label : ""}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function StackBars({ rows, series }: { rows: StackRow[]; series: Series[] }) {
  const { locale } = useI18n();
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(...rows.map((row) => total(row, series)));
  return (
    <ul className="mt-3 space-y-1">
      {rows.map((row) => {
        const parts = series.filter((s) => row.counts[s.key]);
        return (
          <li key={row.key} className="relative">
            <div
              role="img"
              tabIndex={0}
              aria-label={describe(row, series, locale)}
              onPointerEnter={() => setActive(row.key)}
              onPointerLeave={() => setActive(null)}
              onPointerDown={() => setActive(row.key)}
              onFocus={() => setActive(row.key)}
              onBlur={() => setActive(null)}
              className={cn(
                "-mx-2 rounded-md px-2 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active === row.key && "bg-muted/60"
              )}
            >
              <div className="mb-1 flex justify-between gap-3">
                <span className="truncate">{row.label}</span>
                <span className="font-medium tabular-nums">{total(row, series).toLocaleString(intlLocale(locale))}</span>
              </div>
              <div className="flex h-2.5 gap-0.5" style={{ width: `${(total(row, series) / max) * 100}%` }}>
                {parts.map((s, i) => (
                  <span
                    key={s.key}
                    className={i === parts.length - 1 ? "rounded-r" : undefined}
                    style={{ flexGrow: row.counts[s.key], flexBasis: 0, background: s.color }}
                  />
                ))}
              </div>
            </div>
            {active === row.key ? <Readout row={row} series={series} className="top-full right-0 mt-1" /> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** One whole split into parts, with every value written out beside it. */
export function SharePanel({
  title,
  description,
  series,
  counts,
  empty,
}: {
  title: string;
  description: string;
  series: Series[];
  counts: Record<string, number>;
  empty: string;
}) {
  const { locale } = useI18n();
  const numLocale = intlLocale(locale);
  const whole = series.reduce((sum, s) => sum + (counts[s.key] ?? 0), 0);
  return (
    <Panel title={title} description={description}>
      {whole === 0 ? (
        <NoData>{empty}</NoData>
      ) : (
        <>
          <div aria-hidden className="flex h-3 gap-0.5 overflow-hidden rounded-full">
            {series
              .filter((s) => counts[s.key])
              .map((s) => (
                <span key={s.key} style={{ flexGrow: counts[s.key], flexBasis: 0, background: s.color }} />
              ))}
          </div>
          <dl className="mt-3 divide-y text-[13px]">
            {series.map((s) => {
              const pct = share(counts[s.key] ?? 0, whole);
              return (
                <div key={s.key} className="flex items-center gap-2 py-2">
                  <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: s.color }} />
                  <dt className="flex-1">{s.label}</dt>
                  <dd className="font-medium tabular-nums">{(counts[s.key] ?? 0).toLocaleString(numLocale)}</dd>
                  <dd className="w-12 text-right text-muted-foreground tabular-nums">
                    {locale === "en" ? `${pct}%` : `${pct} %`}
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
    </Panel>
  );
}

const MAX_BARS = 6;

/** Ranking in a single colour: the length already says it all. */
export function RankPanel({
  title,
  description,
  items,
  empty,
}: {
  title: string;
  description: string;
  items: { label: string; hint?: string; count: number }[];
  empty: string;
}) {
  const { locale, tr } = useI18n();
  const rest = items.slice(MAX_BARS);
  const rows = rest.length
    ? [
        ...items.slice(0, MAX_BARS),
        {
          label: tr(`Autres (${rest.length})`, `Others (${rest.length})`),
          hint: undefined,
          count: rest.reduce((sum, item) => sum + item.count, 0),
        },
      ]
    : items;
  const max = Math.max(1, ...rows.map((item) => item.count));
  return (
    <Panel title={title} description={description}>
      {rows.length === 0 ? (
        <NoData>{empty}</NoData>
      ) : (
        <ul className="space-y-3 text-[13px]">
          {rows.map((item) => (
            <li key={item.hint ?? item.label}>
              <div className="mb-1 flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  {item.label}
                  {item.hint ? <span className="ml-2 text-xs text-muted-foreground">{item.hint}</span> : null}
                </span>
                <span className="font-medium tabular-nums">{item.count.toLocaleString(intlLocale(locale))}</span>
              </div>
              <span
                aria-hidden
                className="block h-2.5 rounded-r"
                style={{ width: `${(item.count / max) * 100}%`, background: "var(--chart-1)" }}
              />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function NoData({ children }: { children: React.ReactNode }) {
  return <p className="grid min-h-28 place-items-center text-center text-[13px] text-muted-foreground">{children}</p>;
}
