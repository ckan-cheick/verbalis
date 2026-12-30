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
import { actionLabel, ROLE_OPTIONS, useRoles } from "@/lib/admin";
import { apiFetch, AuditLogItem, downloadAuthenticatedFile } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/utils";

interface ChainCheck {
  valid: boolean;
  total_entries: number;
  head_hash: string;
  broken_at_sequence: number | null;
  reason: string;
}

const roleLabel = (role: string) => ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role;
const refused = (action: string) => /FAILED|BLOCKED/.test(action);
const Hash = ({ children }: { children: string }) => <span className="font-mono text-xs break-all">{children}</span>;

export default function AuditPage() {
  const [action, setAction] = useState(ALL);
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());
  const [chain, setChain] = useState<ChainCheck | null>(null);
  const [exporting, setExporting] = useState(false);
  const details = useDialogTarget<AuditLogItem>();
  const rolesQuery = useRoles();
  const dynamicRoleLabel = (code: string) =>
    rolesQuery.data?.find((r) => r.code === code)?.name ?? roleLabel(code);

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
      toast.error("Vérification impossible", { description: error instanceof Error ? error.message : undefined });
    }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (action !== ALL) params.set("action", action);
      if (query) params.set("q", query);
      await downloadAuthenticatedFile(`/audit/export/csv/?${params.toString()}`, "verbalis-audit.csv");
      toast.success("Export CSV du journal téléchargé");
    } catch (error) {
      toast.error("Export CSV impossible", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setExporting(false);
    }
  }

  const columns: Column<AuditLogItem>[] = [
    {
      key: "sequence",
      header: "N°",
      sort: (entry) => entry.sequence_number,
      className: "text-muted-foreground tabular-nums",
      cell: (entry) => entry.sequence_number,
    },
    {
      key: "date",
      header: "Date",
      sort: (entry) => entry.timestamp,
      className: "whitespace-nowrap tabular-nums",
      cell: (entry) => formatDate(entry.timestamp),
    },
    {
      key: "action",
      header: "Action",
      sort: (entry) => actionLabel(entry.action),
      cell: (entry) => (
        <div className={refused(entry.action) ? "text-destructive" : undefined}>
          <RowTitle title={actionLabel(entry.action)} onClick={() => details.show(entry)} />
        </div>
      ),
    },
    {
      key: "actor",
      header: "Par",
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
      header: "Détail",
      cell: (entry) => <span className="line-clamp-2 min-w-0 max-w-md">{entry.reason || "—"}</span>,
    },
  ];

  const entry = details.target.record;

  return (
    <>
      <PageHeader title="Journal d'audit" description="Tout ce qui est consulté, décidé ou modifié. Aucune ligne ne peut être changée ni effacée.">
        <Button disabled={exporting} onClick={() => void exportCsv()}>
          <Download />
          {exporting ? "Export…" : "Exporter CSV"}
        </Button>
        <Button onClick={verify}>
          <ShieldCheck />
          Vérifier le journal
        </Button>
      </PageHeader>

      {chain ? (
        <Notice tone={chain.valid ? "ok" : "danger"} className="mb-5">
          <p className="font-medium">
            {chain.valid
              ? `Journal intact : ${chain.total_entries} lignes vérifiées.`
              : `Journal altéré à la ligne ${chain.broken_at_sequence}.`}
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
        rowLabel={(row) => actionLabel(row.action)}
        searchText={() => ""}
        search={{ value: search, onChange: setSearch }}
        searchPlaceholder="Rechercher un compte, un motif…"
        noun={["ligne", "lignes"]}
        filtered={action !== ALL}
        onResetFilters={() => setAction(ALL)}
        filters={
          <FilterSelect
            label="Action"
            allLabel="Toutes les actions"
            value={action}
            onChange={setAction}
            options={(logs.data?.actions ?? [])
              .map((value) => ({ value, label: actionLabel(value) }))
              .sort((a, b) => a.label.localeCompare(b.label, "fr"))}
          />
        }
        emptyTitle="Journal vide"
        emptyDescription="Les actions apparaîtront ici."
      />

      <Dialog open={details.target.open} onOpenChange={details.setOpen}>
        <DialogBackdrop />
        <DialogContent style={{ "--dialog-width": "600px" } as React.CSSProperties}>
          <DialogHeader>
            <DialogTitle>{entry ? actionLabel(entry.action) : "Ligne du journal"}</DialogTitle>
            <DialogDescription>Ligne {entry?.sequence_number} du journal</DialogDescription>
          </DialogHeader>
          {entry ? (
            <DetailList
              className="mt-4"
              items={[
                { label: "Date et heure", value: formatDateTime(entry.timestamp) },
                { label: "Par", value: `${entry.actor_username}, ${dynamicRoleLabel(entry.actor_role)}` },
                { label: "Détail", value: entry.reason || "—" },
                { label: "Élément concerné", value: entry.target_id ? <>{entry.target_type} <Hash>{entry.target_id}</Hash></> : "—" },
                { label: "Adresse IP", value: entry.ip_address || "—" },
                { label: "Code de l'action", value: <Hash>{entry.action}</Hash> },
                { label: "Empreinte précédente", value: <Hash>{entry.prev_hash}</Hash> },
                { label: "Empreinte", value: <Hash>{entry.entry_hash}</Hash> },
              ]}
            />
          ) : null}
          <DialogClose variant="icon" aria-label="Fermer" />
        </DialogContent>
      </Dialog>
    </>
  );
}
