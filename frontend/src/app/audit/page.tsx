"use client";

import React, { useDeferredValue, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Download, ShieldCheck } from "lucide-react";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect } from "@/components/admin/fields";
import { useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { DetailList, Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/keyframery/dialog";
import { toast } from "@/components/keyframery/toast";
import { useI18n } from "@/components/i18n-provider";
import { actionLabel, getRoleOptions, useRoles } from "@/lib/admin";
import { apiFetch, AuditLogItem, downloadAuthenticatedFile } from "@/lib/api";
import { intlLocale, translateRole } from "@/lib/i18n";
import { formatDate, formatDateTime } from "@/lib/utils";

interface ChainCheck {
  valid: boolean;
  total_entries: number;
  head_hash: string;
  broken_at_sequence: number | null;
  reason: string;
}

const refused = (action: string) => /FAILED|BLOCKED/.test(action);
const Hash = ({ children }: { children: string }) => <span className="font-mono text-xs break-all">{children}</span>;

export default function AuditPage() {
  const { locale, tr } = useI18n();
  const [action, setAction] = useState(ALL);
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());
  const [chain, setChain] = useState<ChainCheck | null>(null);
  const [exporting, setExporting] = useState(false);
  const details = useDialogTarget<AuditLogItem>();
  const rolesQuery = useRoles();
  const roleOptions = getRoleOptions(locale);
  const dynamicRoleLabel = (code: string) => {
    const roleName = rolesQuery.data?.find((r) => r.code === code)?.name;
    const fallback =
      roleName ?? roleOptions.find((option) => option.value === code)?.label ?? (code === "SYSTEM" ? tr("Système", "System") : code);
    return translateRole(code, fallback, locale);
  };

  const logs = useQuery<{ count: number; actions: string[]; results: AuditLogItem[] }, Error>({
    queryKey: ["audit-logs", action, query],
    queryFn: () => {
      const params = new URLSearchParams();
      if (action !== ALL) params.set("action", action);
      if (query) params.set("q", query);
      return apiFetch(`/audit/?${params}`);
    },
    refetchInterval: 15_000,
    placeholderData: keepPreviousData,
  });

  async function verify() {
    try {
      setChain(await apiFetch<ChainCheck>("/audit/verify/"));
    } catch (error) {
      toast.error(tr("Vérification impossible", "Verification failed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (action !== ALL) params.set("action", action);
      if (query) params.set("q", query);
      await downloadAuthenticatedFile(`/audit/export/csv/?${params.toString()}`, "verbalis-audit.csv");
      toast.success(tr("Export CSV du journal téléchargé", "Audit log CSV downloaded"));
    } catch (error) {
      toast.error(tr("Export CSV impossible", "CSV export failed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  }

  const columns: Column<AuditLogItem>[] = [
    {
      key: "sequence",
      header: tr("N°", "#"),
      sort: (entry) => entry.sequence_number,
      className: "text-muted-foreground tabular-nums",
      cell: (entry) => entry.sequence_number,
    },
    {
      key: "date",
      header: tr("Date", "Date"),
      sort: (entry) => entry.timestamp,
      className: "whitespace-nowrap tabular-nums",
      cell: (entry) => formatDate(entry.timestamp, locale),
    },
    {
      key: "action",
      header: tr("Action", "Action"),
      sort: (entry) => actionLabel(entry.action, locale),
      cell: (entry) => (
        <div className={refused(entry.action) ? "text-destructive" : undefined}>
          <RowTitle title={actionLabel(entry.action, locale)} onClick={() => details.show(entry)} />
        </div>
      ),
    },
    {
      key: "actor",
      header: tr("Par", "By"),
      sort: (entry) => entry.actor_username,
      className: "whitespace-nowrap",
      cell: (entry) => (
        <>
          {entry.actor_username}
          <span className="block text-xs text-muted-foreground">{dynamicRoleLabel(entry.actor_role)}</span>
        </>
      ),
    },
    {
      key: "reason",
      header: tr("Détail", "Details"),
      cell: (entry) => <span className="line-clamp-2 min-w-0 max-w-md">{entry.reason || "—"}</span>,
    },
  ];

  const entry = details.target.record;

  return (
    <>
      <PageHeader
        title={tr("Journal d'audit", "Audit log")}
        description={tr(
          "Tout ce qui est consulté, décidé ou modifié. Aucune ligne ne peut être changée ni effacée.",
          "Everything viewed, decided, or modified. No entry can be altered or deleted."
        )}
      >
        <Button disabled={exporting} onClick={() => void exportCsv()}>
          <Download />
          {exporting ? tr("Export…", "Exporting…") : tr("Exporter CSV", "Export CSV")}
        </Button>
        <Button onClick={verify}>
          <ShieldCheck />
          {tr("Vérifier le journal", "Verify audit log")}
        </Button>
      </PageHeader>

      {chain ? (
        <Notice tone={chain.valid ? "ok" : "danger"} className="mb-5">
          <p className="font-medium">
            {chain.valid
              ? tr(
                  `Journal intact : ${chain.total_entries.toLocaleString(intlLocale(locale))} lignes vérifiées.`,
                  `Audit log intact: ${chain.total_entries.toLocaleString(intlLocale(locale))} entries verified.`
                )
              : tr(
                  `Journal altéré à la ligne ${chain.broken_at_sequence}.`,
                  `Audit log tampered at entry #${chain.broken_at_sequence}.`
                )}
          </p>
          <p>{chain.reason}</p>
        </Notice>
      ) : null}

      <DataTable
        rows={logs.data?.results}
        total={logs.data?.count}
        error={logs.data ? null : logs.error}
        onRetry={() => void logs.refetch()}
        columns={columns}
        rowKey={(row) => row.id}
        rowLabel={(row) => actionLabel(row.action, locale)}
        searchText={() => ""}
        search={{ value: search, onChange: setSearch }}
        searchPlaceholder={tr("Rechercher un compte, un motif…", "Search an account, a reason…")}
        noun={[tr("ligne", "entry"), tr("lignes", "entries")]}
        filtered={action !== ALL}
        onResetFilters={() => setAction(ALL)}
        filters={
          <FilterSelect
            label={tr("Action", "Action")}
            allLabel={tr("Toutes les actions", "All actions")}
            value={action}
            onChange={setAction}
            options={(logs.data?.actions ?? [])
              .map((value) => ({ value, label: actionLabel(value, locale) }))
              .sort((a, b) => a.label.localeCompare(b.label, intlLocale(locale)))}
          />
        }
        emptyTitle={tr("Journal vide", "Empty audit log")}
        emptyDescription={tr("Les actions apparaîtront ici.", "Actions will appear here.")}
      />

      <Dialog open={details.target.open} onOpenChange={details.setOpen}>
        <DialogBackdrop />
        <DialogContent style={{ "--dialog-width": "600px" } as React.CSSProperties}>
          <DialogHeader>
            <DialogTitle>{entry ? actionLabel(entry.action, locale) : tr("Ligne du journal", "Audit log entry")}</DialogTitle>
            <DialogDescription>
              {tr(`Ligne ${entry?.sequence_number} du journal`, `Audit log entry #${entry?.sequence_number}`)}
            </DialogDescription>
          </DialogHeader>
          {entry ? (
            <DetailList
              className="mt-4"
              items={[
                { label: tr("Date et heure", "Date and time"), value: formatDateTime(entry.timestamp, locale) },
                { label: tr("Par", "By"), value: `${entry.actor_username}, ${dynamicRoleLabel(entry.actor_role)}` },
                { label: tr("Détail", "Details"), value: entry.reason || "—" },
                {
                  label: tr("Élément concerné", "Target"),
                  value: entry.target_id ? (
                    <>
                      {entry.target_type} <Hash>{entry.target_id}</Hash>
                    </>
                  ) : (
                    "—"
                  ),
                },
                { label: tr("Adresse IP", "IP address"), value: entry.ip_address || "—" },
                { label: tr("Code de l'action", "Action code"), value: <Hash>{entry.action}</Hash> },
                { label: tr("Empreinte précédente", "Previous hash"), value: <Hash>{entry.prev_hash}</Hash> },
                { label: tr("Empreinte", "Hash"), value: <Hash>{entry.entry_hash}</Hash> },
              ]}
            />
          ) : null}
          <DialogClose variant="icon" aria-label={tr("Fermer", "Close")} />
        </DialogContent>
      </Dialog>
    </>
  );
}
