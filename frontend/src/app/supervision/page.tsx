"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { PageHeader } from "@/components/admin/page-header";
import { DetailList, Figures, Notice, Panel, Plate, Thumbnail } from "@/components/display";
import { useI18n } from "@/components/i18n-provider";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { apiFetch, DossierListItem, getStoredUser, hasPermission, StatsSummary } from "@/lib/api";
import { useDossierPage } from "@/lib/dossiers";
import { translateDecisionOutcome, translateReasonCode } from "@/lib/i18n";
import { formatDate, formatPct } from "@/lib/utils";

interface QualityStats extends StatsSummary {
  rejections_by_reason: { reason_code: string; label: string; count: number }[];
}

const OUTCOMES_FR: Record<string, string> = { VALIDATED: "Validé", REJECTED: "Rejeté", ESCALATED: "Second avis demandé" };

export default function SupervisionPage() {
  const { locale, tr } = useI18n();
  const user = getStoredUser();
  const supervises = hasPermission(user, "dossiers:supervise");
  const { query: queue, search, paging } = useDossierPage({ status: "PENDING_SUPERVISION" });
  const { data: stats } = useQuery<QualityStats>({
    queryKey: ["stats-summary"],
    queryFn: () => apiFetch("/stats/summary/"),
  });

  const columns: Column<DossierListItem>[] = [
    {
      key: "event_timestamp",
      header: tr("Dossier", "Case"),
      sort: (dossier) => dossier.event_timestamp,
      cell: (dossier) => (
        <div className="flex items-center gap-3">
          <Thumbnail src={dossier.thumbnail_url} />
          <RowTitle
            title={dossier.reference}
            subtitle={formatDate(dossier.event_timestamp, locale)}
            href={`/dossiers/${dossier.id}`}
          />
        </div>
      ),
    },
    {
      key: "plate",
      header: tr("Plaque", "Plate"),
      sort: (dossier) => dossier.display_plate,
      cell: (dossier) => <Plate>{dossier.display_plate}</Plate>,
    },
    {
      key: "why",
      header: tr("Pourquoi un second avis", "Why a second review"),
      className: "min-w-0 max-w-60",
      cell: (dossier) => dossier.supervision_reason || tr("Seconde validation requise", "Second review required"),
    },
    {
      key: "first",
      header: tr("Premier examen", "First review"),
      className: "min-w-0 max-w-52",
      cell: (dossier) => {
        const first = dossier.initial_decision;
        if (!first) return "—";
        const outcomeText = translateDecisionOutcome(
          first.outcome,
          OUTCOMES_FR[first.outcome] ?? first.outcome,
          locale
        );
        return (
          <>
            {first.decided_by_id === user?.id ? tr("Vous", "You") : first.decided_by_username}, {outcomeText.toLowerCase()}
            <span className="block text-xs text-muted-foreground">
              {first.decided_by_id === user?.id
                ? tr("Une autre personne doit conclure", "Another person must finalize")
                : translateReasonCode(first.reason_code, first.reason_code_display, locale)}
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
        title={tr("Supervision", "Supervision")}
        description={tr(
          "Les dossiers qui demandent un second avis. La même personne ne peut pas faire les deux examens.",
          "Cases requiring a second review. The same person cannot perform both reviews."
        )}
      />
      {supervises ? null : (
        <Notice className="mb-5">
          {tr(
            "Lecture seule : la seconde validation revient à un superviseur ou à un administrateur.",
            "Read-only: the second review must be performed by a supervisor or an administrator."
          )}
        </Notice>
      )}

      <Tabs defaultValue="queue">
        <TabsList aria-label={tr("Supervision", "Supervision")}>
          <TabsTab value="queue">{tr("À contrôler", "To review")}</TabsTab>
          <TabsTab value="quality">{tr("Qualité", "Quality")}</TabsTab>
          <TabsTab value="rules">{tr("Règles", "Rules")}</TabsTab>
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
              searchText={() => ""}
              search={search}
              paging={paging}
              searchPlaceholder={tr("Plaque ou référence", "Plate or reference")}
              noun={locale === "en" ? ["case", "cases"] : ["dossier", "dossiers"]}
              emptyTitle={tr("Rien à contrôler", "Nothing to review")}
              emptyDescription={tr(
                "Un dossier arrive ici quand un agent demande un second avis ou quand un score est trop bas.",
                "A case appears here when an officer requests a second review or when a score is too low."
              )}
            />
          </TabsPanel>

          <TabsPanel value="quality">
            <Figures
              items={[
                { label: tr("Accord entre agent et superviseur", "Officer–supervisor agreement"), value: formatPct(rate, locale) },
                { label: tr("Contrôles effectués", "Reviews completed"), value: stats?.supervision.reviewed_total ?? "—" },
                { label: tr("Avis identiques", "Matching decisions"), value: stats?.supervision.agreement_count ?? "—" },
              ]}
            />
            <Panel
              title={tr("Motifs de rejet", "Rejection reasons")}
              description={tr("Pourquoi les signalements de l'IA ont été écartés.", "Why AI flags were dismissed.")}
            >
              {rejections.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">{tr("Aucun rejet enregistré.", "No rejections recorded.")}</p>
              ) : (
                <ul className="grid gap-3 text-[13px]">
                  {rejections.map((item) => (
                    <li key={item.reason_code}>
                      <div className="mb-1.5 flex justify-between gap-4">
                        <span>{translateReasonCode(item.reason_code, item.label, locale)}</span>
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
              <Panel title={tr("Second avis automatique", "Automatic second review")}>
                <DetailList
                  items={[
                    {
                      label: tr("Score de l'IA", "AI score"),
                      value: tr(
                        `En dessous de ${formatPct(thresholds?.helmet_confidence_min, locale)}`,
                        `Below ${formatPct(thresholds?.helmet_confidence_min, locale)}`
                      ),
                    },
                    {
                      label: tr("Lecture de plaque", "Plate reading"),
                      value: tr(
                        `En dessous de ${formatPct(thresholds?.ocr_confidence_min, locale)}`,
                        `Below ${formatPct(thresholds?.ocr_confidence_min, locale)}`
                      ),
                    },
                    {
                      label: tr("Contrôle au hasard", "Random quality sample"),
                      value: tr(
                        `${formatPct(thresholds?.qa_sample_rate, locale)} des dossiers`,
                        `${formatPct(thresholds?.qa_sample_rate, locale)} of cases`
                      ),
                    },
                  ]}
                />
              </Panel>
              <Panel title={tr("Durée de conservation", "Retention period")}>
                <DetailList
                  items={[
                    {
                      label: tr("À examiner", "To review"),
                      value: tr(`${retention?.default_days ?? "—"} jours`, `${retention?.default_days ?? "—"} days`),
                    },
                    {
                      label: tr("Rejeté", "Rejected"),
                      value: tr(`${retention?.rejected_days ?? "—"} jours`, `${retention?.rejected_days ?? "—"} days`),
                    },
                    {
                      label: tr("Validé", "Validated"),
                      value: tr(`${retention?.validated_days ?? "—"} jours`, `${retention?.validated_days ?? "—"} days`),
                    },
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
