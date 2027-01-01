"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, MoreHorizontal, Search } from "lucide-react";
import { Button } from "@/components/keyframery/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/keyframery/empty";
import { Input, InputClear, InputGroup } from "@/components/keyframery/input";
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuTrigger } from "@/components/keyframery/menu";
import { Skeleton } from "@/components/keyframery/skeleton";
import { useI18n } from "@/components/i18n-provider";
import { intlLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Makes the column sortable. */
  sort?: (row: T) => string | number;
  className?: string;
}

export interface RowAction {
  value: string;
  label: string;
  icon: React.ReactNode;
  destructive?: boolean;
  onSelect: () => void;
}

export interface ServerPaging {
  /** From 1. */
  page: number;
  pageSize: number;
  /** How many rows match, over all the pages. */
  count: number;
  onPageChange: (page: number) => void;
  /** The key of a sortable column. */
  sort: { key: string; desc: boolean } | null;
  onSortChange: (sort: { key: string; desc: boolean } | null) => void;
}

interface DataTableProps<T> {
  rows: T[] | undefined;
  error: Error | null;
  onRetry: () => void;
  columns: Column<T>[];
  rowKey: (row: T) => React.Key;
  rowLabel: (row: T) => string;
  /** The text the search box looks through. */
  searchText: (row: T) => string;
  searchPlaceholder: string;
  /** Hands the search to the server: the rows given are then already the matching ones. */
  search?: { value: string; onChange: (value: string) => void };
  /** Hands paging and sorting to the server too: the rows given are then one page, in order. */
  paging?: ServerPaging;
  /** What a row is called, singular then plural. */
  noun?: [string, string];
  /** How many rows exist when the server sent only the first ones. */
  total?: number;
  filters?: React.ReactNode;
  filtered?: boolean;
  onResetFilters?: () => void;
  actions?: (row: T) => RowAction[];
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: React.ReactNode;
}

const PAGE_SIZE = 20;

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export function DataTable<T>({
  rows,
  error,
  onRetry,
  columns,
  rowKey,
  rowLabel,
  searchText,
  searchPlaceholder,
  search,
  paging,
  noun,
  total,
  filters,
  filtered = false,
  onResetFilters,
  actions,
  emptyTitle,
  emptyDescription,
  emptyAction,
}: DataTableProps<T>) {
  const { locale, tr } = useI18n();
  const resolvedNoun: [string, string] = noun ?? [tr("fiche", "record"), tr("fiches", "records")];
  const [ownQuery, setOwnQuery] = useState("");
  const query = search ? search.value : ownQuery;
  const setQuery = search ? search.onChange : setOwnQuery;
  const [ownSort, setOwnSort] = useState<{ key: string; desc: boolean } | null>(null);
  const [ownPage, setOwnPage] = useState(0);
  const sort = paging ? paging.sort : ownSort;
  const setSort = paging ? paging.onSortChange : setOwnSort;
  const setPage = paging ? (next: number) => paging.onPageChange(next + 1) : setOwnPage;
  const sortKey = paging ? undefined : ownSort?.key;
  const sortDesc = ownSort?.desc;

  const visible = useMemo(() => {
    const words = search ? [] : fold(query).split(/\s+/).filter(Boolean);
    const found = (rows ?? []).filter((row) => {
      const text = fold(searchText(row));
      return words.every((word) => text.includes(word));
    });
    const by = columns.find((column) => column.key === sortKey)?.sort;
    if (!by) return found;
    return [...found].sort((a, b) => {
      const x = by(a);
      const y = by(b);
      const order =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), intlLocale(locale), { numeric: true });
      return sortDesc ? -order : order;
    });
  }, [rows, query, sortKey, sortDesc, columns, searchText, search, locale]);

  const pageSize = paging?.pageSize ?? PAGE_SIZE;
  const count = paging?.count ?? visible.length;
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  const current = Math.min(paging ? paging.page - 1 : ownPage, pageCount - 1);
  const shown = paging ? visible : visible.slice(current * pageSize, (current + 1) * pageSize);
  const narrowed = query.trim() !== "" || filtered;

  function toggleSort(key: string) {
    setPage(0);
    setSort(sort?.key !== key ? { key, desc: false } : sort.desc ? null : { key, desc: true });
  }

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:w-72">
          <Search aria-hidden />
          <Input
            type="text"
            role="searchbox"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
          <InputClear aria-label={tr("Effacer la recherche", "Clear search")} />
        </InputGroup>
        {filters ? <div className="grid w-full grid-cols-2 gap-2 sm:contents">{filters}</div> : null}
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border p-6 text-sm">
          <p className="font-medium">{tr("La liste n'a pas pu être chargée.", "The list could not be loaded.")}</p>
          <p className="mt-1 mb-4 text-muted-foreground">{error.message}</p>
          <Button onClick={onRetry}>{tr("Réessayer", "Retry")}</Button>
        </div>
      ) : rows && visible.length === 0 ? (
        <Empty className="rounded-lg border border-dashed">
          <EmptyHeader>
            <EmptyTitle>{narrowed ? tr("Aucun résultat", "No results") : emptyTitle}</EmptyTitle>
            <EmptyDescription>
              {narrowed
                ? tr("Rien ne correspond à la recherche ou aux filtres.", "Nothing matches your search or filters.")
                : emptyDescription}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {narrowed ? (
              <Button
                onClick={() => {
                  setQuery("");
                  onResetFilters?.();
                }}
              >
                {tr("Tout afficher", "Show all")}
              </Button>
            ) : (
              emptyAction
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-lg border" aria-busy={!rows}>
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b bg-muted">
                {columns.map((column) => {
                  const active = sort?.key === column.key;
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
                      className={cn("h-10 px-2.5 font-medium whitespace-nowrap text-muted-foreground first:pl-3.5 last:pr-3.5", column.className)}
                    >
                      {column.sort ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(column.key)}
                          className={cn(
                            "-mx-1 inline-flex h-7 cursor-pointer items-center gap-1 rounded px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                            active && "text-foreground"
                          )}
                        >
                          {column.header}
                          {active ? (
                            sort.desc ? (
                              <ArrowDown aria-hidden className="size-3.5" />
                            ) : (
                              <ArrowUp aria-hidden className="size-3.5" />
                            )
                          ) : null}
                        </button>
                      ) : (
                        column.header
                      )}
                    </th>
                  );
                })}
                {actions ? (
                  <th scope="col" className="sticky right-0 w-12 bg-muted px-2">
                    <span className="sr-only">{tr("Actions", "Actions")}</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {!rows
                ? Array.from({ length: 6 }, (_, index) => (
                    <tr key={index} className="border-b last:border-0">
                      {columns.map((column) => (
                        <td key={column.key} className={cn("h-12 px-2.5 first:pl-3.5 last:pr-3.5", column.className)}>
                          <Skeleton className="h-3.5 w-3/4 min-w-12" />
                        </td>
                      ))}
                      {actions ? <td /> : null}
                    </tr>
                  ))
                : shown.map((row) => {
                    const items = actions?.(row);
                    return (
                      <tr key={rowKey(row)} className="group border-b last:border-0 hover:bg-muted/40">
                        {columns.map((column) => (
                          <td key={column.key} className={cn("px-2.5 py-2.5 align-middle first:pl-3.5 last:pr-3.5", column.className)}>
                            {column.cell(row)}
                          </td>
                        ))}
                        {items ? (
                          <td className="sticky right-0 bg-background px-2 text-right group-hover:bg-muted/40">
                            <Menu
                              onAction={(value) => items.find((item) => item.value === value)?.onSelect()}
                            >
                              <MenuTrigger
                                render={
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={tr(`Actions pour ${rowLabel(row)}`, `Actions for ${rowLabel(row)}`)}
                                  />
                                }
                              >
                                <MoreHorizontal />
                              </MenuTrigger>
                              <MenuContent align="end" className="min-w-52">
                                {items.map((item) => (
                                  <MenuItem key={item.value} value={item.value} destructive={item.destructive}>
                                    <MenuItemIcon>{item.icon}</MenuItemIcon>
                                    {item.label}
                                  </MenuItem>
                                ))}
                              </MenuContent>
                            </Menu>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
            </tbody>
          </table>
        </div>
      )}

      {rows && visible.length > 0 ? (
        <div className="mt-3 flex min-h-8 items-center justify-between gap-3 text-[13px] text-muted-foreground">
          <p aria-live="polite" className="tabular-nums">
            {count > pageSize
              ? tr(
                  `${(current * pageSize + 1).toLocaleString(intlLocale(locale))} à ${(current * pageSize + shown.length).toLocaleString(intlLocale(locale))} sur ${count.toLocaleString(intlLocale(locale))}`,
                  `${(current * pageSize + 1).toLocaleString(intlLocale(locale))} to ${(current * pageSize + shown.length).toLocaleString(intlLocale(locale))} of ${count.toLocaleString(intlLocale(locale))}`
                )
              : `${count.toLocaleString(intlLocale(locale))} ${resolvedNoun[locale === "en" ? (count === 1 ? 0 : 1) : count > 1 ? 1 : 0]}`}
            {total !== undefined && total > count
              ? tr(
                  ` (les plus récentes, ${total.toLocaleString(intlLocale(locale))} au total)`,
                  ` (most recent, ${total.toLocaleString(intlLocale(locale))} total)`
                )
              : null}
          </p>
          {pageCount > 1 ? (
            <div className="flex gap-1.5">
              <Button
                size="icon"
                aria-label={tr("Page précédente", "Previous page")}
                disabled={current === 0}
                onClick={() => setPage(current - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon"
                aria-label={tr("Page suivante", "Next page")}
                disabled={current >= pageCount - 1}
                onClick={() => setPage(current + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** The first cell of a row: opens the record. */
export function RowTitle({
  title,
  subtitle,
  onClick,
  href,
}: {
  title: string;
  subtitle?: string;
  onClick?: () => void;
  /** Opens a page instead of a dialog. */
  href?: string;
}) {
  const look =
    "cursor-pointer rounded text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div className="min-w-0">
      {href ? (
        <Link href={href} className={look}>
          {title}
        </Link>
      ) : (
        <button type="button" onClick={onClick} className={look}>
          {title}
        </button>
      )}
      {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
    </div>
  );
}
