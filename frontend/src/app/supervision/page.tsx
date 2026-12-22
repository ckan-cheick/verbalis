"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { PageHeader } from "@/components/admin/page-header";
import { DetailList, Figures, Notice, Panel, Plate, Thumbnail } from "@/components/display";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { apiFetch, DossierListItem, getStoredUser, hasPermission, StatsSummary } from "@/lib/api";
import { formatDate, formatPct } from "@/lib/utils";

interface QualityStats extends StatsSummary {
  rejections_by_reason: { reason_code: string; label: string; count: number }[];
}

const OUTCOMES: Record<string, string> = { VALIDATED: "Validé", REJECTED: "Rejeté", ESCALATED: "Second avis demandé" };

export default function SupervisionPage() {
  const user = getStoredUser();
  const supervises = hasPermission(user, "dossiers:supervise");
  const queue = useQuery<{ results: DossierListItem[] }, Error>({
    queryKey: ["dossiers", "supervision"],
    queryFn: () => apiFetch("/dossiers/?status=PENDING_SUPERVISION"),
    refetchInterval: 15_000,
  });
  const { data: stats } = useQuery<QualityStats>({
    queryKey: ["stats-summary"],
    queryFn: () => apiFetch("/stats/summary/"),
  });

  const columns: Column<DossierListItem>[] = [
    {
      key: "reference",
      header: "Dossier",
      sort: (dossier) => dossier.event_timestamp,
      cell: (dossier) => (
        <div className="flex items-center gap-3">
          <Thumbnail src={dossier.thumbnail_url} />
          <RowTitle
            title={dossier.reference}
            subtitle={formatDate(dossier.event_timestamp)}
            href={`/dossiers/${dossier.id}`}
          />
        </div>
      ),
    },
    {
      key: "plate",
      header: "Plaque",
      sort: (dossier) => dossier.display_plate,
      cell: (dossier) => <Plate>{dossier.display_plate}</Plate>,
    },
    {
      key: "why",
      header: "Pourquoi un second avis",
      className: "min-w-0 max-w-60",
      cell: (dossier) => dossier.supervision_reason || "Seconde validation requise",
    },
    {
      key: "first",
      header: "Premier examen",
      sort: (dossier) => dossier.initial_decision?.decided_by_username ?? "",
      className: "min-w-0 max-w-52",
      cell: (dossier) => {
        const first = dossier.initial_decision;
        if (!first) return "—";
        return (
          <>
            {first.decided_by_id === user?.id ? "Vous" : first.decided_by_username}, {(OUTCOMES[first.outcome] ?? first.outcome).toLowerCase()}
            <span className="block text-xs text-muted-foreground">
              {first.decided_by_id === user?.id ? "Une autre personne doit conclure" : first.reason_code_display}
            </span>
          </>
        );
      },
    },
  ];

  const rate = stats?.supervision.agreement_rate;
  const thresholds = stats?.supervision_thresholds;
  const retention = stats?.retention_policy;
  const rejections = stats?.rejections_by_reason ?? [];
  const most = Math.max(1, ...rejections.map((item) => item.count));

  return (
    <>
      <PageHeader
        title="Supervision"
        description="Les dossiers qui demandent un second avis. La même personne ne peut pas faire les deux examens."
      />
      {supervises ? null : (
        <Notice className="mb-5">Lecture seule : la seconde validation revient à un superviseur ou à un administrateur.</Notice>
      )}

      <Tabs defaultValue="queue">
        <TabsList aria-label="Supervision">
          <TabsTab value="queue">À contrôler</TabsTab>
          <TabsTab value="quality">Qualité</TabsTab>
          <TabsTab value="rules">Règles</TabsTab>
        </TabsList>
        <TabsPanels className="mt-4">
          <TabsPanel value="queue">
            <DataTable
              rows={queue.data?.results}
              error={queue.data ? null : queue.error}
              onRetry={() => void queue.refetch()}
              columns={columns}
              rowKey={(dossier) => dossier.id}
              rowLabel={(dossier) => dossier.reference}
              searchText={(dossier) =>
                `${dossier.reference} ${dossier.display_plate} ${dossier.camera_code} ${dossier.initial_decision?.decided_by_username ?? ""}`
              }
              searchPlaceholder="Plaque ou référence"
              noun={["dossier", "dossiers"]}
              emptyTitle="Rien à contrôler"
              emptyDescription="Un dossier arrive ici quand un agent demande un second avis ou quand un score est trop bas."
            />
          </TabsPanel>

          <TabsPanel value="quality">
            <Figures
              items={[
                { label: "Accord entre agent et superviseur", value: formatPct(rate) },
                { label: "Contrôles effectués", value: stats?.supervision.reviewed_total ?? "—" },
                { label: "Avis identiques", value: stats?.supervision.agreement_count ?? "—" },
              ]}
            />
            <Panel title="Motifs de rejet" description="Pourquoi les signalements de l'IA ont été écartés.">
              {rejections.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">Aucun rejet enregistré.</p>
              ) : (
                <ul className="grid gap-3 text-[13px]">
                  {rejections.map((item) => (
                    <li key={item.reason_code}>
                      <div className="mb-1.5 flex justify-between gap-4">
                        <span>{item.label}</span>
                        <span className="font-medium tabular-nums">{item.count}</span>
                      </div>
                      <div aria-hidden className="h-1.5 rounded-full bg-muted">
                        <div className="h-full rounded-full bg-foreground/60" style={{ width: `${(item.count / most) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </TabsPanel>

          <TabsPanel value="rules">
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <Panel title="Second avis automatique">
                <DetailList
                  items={[
                    { label: "Score de l'IA", value: `En dessous de ${formatPct(thresholds?.helmet_confidence_min)}` },
                    { label: "Lecture de plaque", value: `En dessous de ${formatPct(thresholds?.ocr_confidence_min)}` },
                    { label: "Contrôle au hasard", value: `${formatPct(thresholds?.qa_sample_rate)} des dossiers` },
                  ]}
                />
              </Panel>
              <Panel title="Durée de conservation">
                <DetailList
                  items={[
                    { label: "À examiner", value: `${retention?.default_days ?? "—"} jours` },
                    { label: "Rejeté", value: `${retention?.rejected_days ?? "—"} jours` },
                    { label: "Validé", value: `${retention?.validated_days ?? "—"} jours` },
                  ]}
                />
              </Panel>
            </div>
          </TabsPanel>
        </TabsPanels>
      </Tabs>
    </>
  );
}
