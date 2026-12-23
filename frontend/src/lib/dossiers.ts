"use client";

import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ALL } from "@/components/admin/fields";
import type { ServerPaging } from "@/components/admin/data-table";
import { apiFetch, DossierPage } from "@/lib/api";

/** The filters as the API reads them, without the ones left on "all". */
export function dossierParams(filters: Record<string, string>): URLSearchParams {
  return new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== "" && value !== ALL));
}

/** One page of dossiers: the server searches, filters, sorts and cuts. */
export function useDossierPage(filters: Record<string, string>) {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<ServerPaging["sort"]>(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const params = dossierParams({ ...filters, q });
  if (sort) params.set("ordering", `${sort.desc ? "-" : ""}${sort.key}`);

  // Another selection starts again at its first page.
  const selection = params.toString();
  const [seen, setSeen] = useState(selection);
  if (seen !== selection) {
    setSeen(selection);
    setPage(1);
  }

  params.set("page", String(page));
  const query = useQuery<DossierPage, Error>({
    queryKey: ["dossiers", "page", params.toString()],
    queryFn: () => apiFetch(`/dossiers/?${params.toString()}`),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
  });

  const paging: ServerPaging = {
    page: query.data?.page ?? page,
    pageSize: query.data?.page_size ?? 20,
    count: query.data?.count ?? 0,
    onPageChange: setPage,
    sort,
    onSortChange: setSort,
  };
  return { query, q, search: { value: search, onChange: setSearch }, paging };
}
