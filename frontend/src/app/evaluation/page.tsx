"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/admin/page-header";
import { DetailList, Figures, Notice, Panel } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/keyframery/empty";
import { Skeleton } from "@/components/keyframery/skeleton";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { useI18n } from "@/components/i18n-provider";
import { ApiError, apiFetch, EvaluationCondition, EvaluationRun } from "@/lib/api";
import { intlLocale, type Locale } from "@/lib/i18n";
import { formatDate, formatPct } from "@/lib/utils";

function getConditionColumns(
  locale: Locale,
  tr: (fr: string, en: string) => string
): { key: string; header: string; cell: (condition: EvaluationCondition) => React.ReactNode }[] {
  return [
    { key: "videos", header: tr("Vidéos", "Videos"), cell: (c) => c.videos_count.toLocaleString(intlLocale(locale)) },
    { key: "precision", header: tr("Précision", "Precision"), cell: (c) => formatPct(c.precision, locale) },
    { key: "recall", header: tr("Rappel", "Recall"), cell: (c) => formatPct(c.recall, locale) },
    { key: "f1", header: "F1", cell: (c) => <span className="font-medium">{formatPct(c.f1, locale)}</span> },
    { key: "fp", header: tr("Fausses alertes", "False positives"), cell: (c) => c.fp.toLocaleString(intlLocale(locale)) },
    { key: "fn", header: tr("Manquées", "Missed"), cell: (c) => c.fn.toLocaleString(intlLocale(locale)) },
    {
      key: "plates",
      header: tr("Plaques exactes", "Exact plates"),
      cell: (c) =>
        c.plate_total > 0
          ? tr(`${c.plate_exact_matches} sur ${c.plate_total}`, `${c.plate_exact_matches} of ${c.plate_total}`)
          : "—",
    },
    {
      key: "cer",
      header: tr("Erreur de lecture", "Reading error"),
      cell: (c) => (c.plate_total > 0 ? formatPct(c.plate_cer, locale) : "—"),
    },
    {
      key: "latency",
      header: tr("Durée par vidéo", "Time per video"),
      cell: (c) =>
        locale === "en"
          ? `${(c.avg_latency_ms / 1000).toFixed(1)} s`
          : `${(c.avg_latency_ms / 1000).toFixed(1).replace(".", ",")} s`,
    },
  ];
}

function Report({ run }: { run: EvaluationRun }) {
  const { locale, tr } = useI18n();
  const metrics = run.overall_metrics;
  const errors = run.conditions.flatMap((condition) => condition.error_cases);
  const conditionColumns = getConditionColumns(locale, tr);

  return (
    <>
      <p className="mb-3 text-[13px] text-muted-foreground">
        {run.run_label}, {formatDate(run.created_at, locale)},{" "}
        {tr(
          `${metrics.videos_evaluated.toLocaleString(intlLocale(locale))} vidéos`,
          `${metrics.videos_evaluated.toLocaleString(intlLocale(locale))} ${metrics.videos_evaluated === 1 ? "video" : "videos"}`
        )}
      </p>
      <Figures
        items={[
          {
            label: tr("Score F1", "F1 score"),
            value: formatPct(metrics.f1, locale),
            hint: tr(
              `Précision ${formatPct(metrics.precision, locale)}, rappel ${formatPct(metrics.recall, locale)}`,
              `Precision ${formatPct(metrics.precision, locale)}, recall ${formatPct(metrics.recall, locale)}`
            ),
          },
          {
            label: tr("Fausses alertes", "False positives"),
            value: formatPct(metrics.false_positive_rate, locale),
            hint: tr(
              `${metrics.fp} sur ${metrics.fp + metrics.tn} cas conformes`,
              `${metrics.fp} of ${metrics.fp + metrics.tn} compliant cases`
            ),
          },
          {
            label: tr("Infractions manquées", "Missed violations"),
            value: formatPct(metrics.missed_infraction_rate, locale),
            hint: tr(
              `${metrics.fn} sur ${metrics.fn + metrics.tp} infractions`,
              `${metrics.fn} of ${metrics.fn + metrics.tp} violations`
            ),
          },
          {
            label: tr("Plaques exactes", "Exact plates"),
            value: tr(
              `${metrics.plate_exact_matches} sur ${metrics.plate_total}`,
              `${metrics.plate_exact_matches} of ${metrics.plate_total}`
            ),
            hint: tr(
              `Erreur de lecture ${formatPct(metrics.plate_cer, locale)}`,
              `Reading error ${formatPct(metrics.plate_cer, locale)}`
            ),
          },
        ]}
      />

      <Tabs defaultValue="conditions">
        <div className="-mx-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
          <TabsList aria-label={tr("Détail de l'évaluation", "Evaluation details")}>
            <TabsTab value="conditions">{tr("Par condition", "By condition")}</TabsTab>
            <TabsTab value="errors">{tr(`Erreurs (${errors.length})`, `Errors (${errors.length})`)}</TabsTab>
            <TabsTab value="limits">{tr("Limites", "Limitations")}</TabsTab>
            <TabsTab value="models">{tr("Modèles", "Models")}</TabsTab>
          </TabsList>
        </div>
        <TabsPanels className="mt-4">
          <TabsPanel value="conditions">
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b bg-muted text-muted-foreground">
                    <th scope="col" className="h-10 px-3 font-medium">{tr("Condition", "Condition")}</th>
                    {conditionColumns.map((column) => (
                      <th key={column.key} scope="col" className="h-10 px-3 text-right font-medium whitespace-nowrap">
                        {column.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {run.conditions.map((condition) => (
                    <tr key={condition.condition_name} className="border-b last:border-0">
                      <th scope="row" className="min-w-44 px-3 py-2.5 font-medium">{condition.condition_label}</th>
                      {conditionColumns.map((column) => (
                        <td key={column.key} className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                          {column.cell(condition)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </TabsPanel>

          <TabsPanel value="errors">
            {errors.length === 0 ? (
              <Notice>
                {tr(
                  "Aucune erreur sur ce petit jeu de test. Un jeu réel (pluie, nuit, foule, poussière) reste indispensable avant tout déploiement.",
                  "No errors on this small test set. A real-world dataset (rain, night, crowds, dust) remains essential before any deployment."
                )}
              </Notice>
            ) : (
              <ul className="divide-y rounded-lg border text-[13px]">
                {errors.map((item, index) => (
                  <li key={index} className="px-4 py-3">
                    <p className="font-medium">{item.filename}</p>
                    <p className="mt-0.5">{item.note || item.type}</p>
                    {item.expected_plate ? (
                      <p className="mt-0.5 text-muted-foreground">
                        {tr(
                          `Plaque attendue ${item.expected_plate}, lue ${item.predicted_plate || "illisible"} (erreur ${formatPct(item.cer, locale)})`,
                          `Expected plate ${item.expected_plate}, read ${item.predicted_plate || "unreadable"} (error ${formatPct(item.cer, locale)})`
                        )}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </TabsPanel>

          <TabsPanel value="limits">
            <Panel title={tr("Limites techniques et cadre légal", "Technical limitations and legal framework")}>
              <ul className="list-disc space-y-2 pl-4 text-[13px] marker:text-muted-foreground">
                {run.limitations.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
            </Panel>
          </TabsPanel>

          <TabsPanel value="models">
            <Panel
              title={tr("Modèles utilisés", "Models used")}
              description={tr(
                "Tous au format ONNX, sans dépendance sous licence AGPL-3.0.",
                "All in ONNX format, with no AGPL-3.0 licensed dependencies."
              )}
            >
              <DetailList items={Object.entries(run.model_versions).map(([label, value]) => ({ label, value: String(value) }))} />
              <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                {tr(
                  "Jeu de données HELMET : Lin et al. (2020), IEEE Access, CC BY 4.0. Annotations au format CVAT 1.1 dans data/videos/cvat_annotations.xml.",
                  "HELMET dataset: Lin et al. (2020), IEEE Access, CC BY 4.0. Annotations in CVAT 1.1 format at data/videos/cvat_annotations.xml."
                )}
              </p>
            </Panel>
          </TabsPanel>
        </TabsPanels>
      </Tabs>
    </>
  );
}

export default function EvaluationPage() {
  const { tr } = useI18n();
  const { data: run, error, refetch } = useQuery<EvaluationRun, Error>({
    queryKey: ["evaluation-latest"],
    queryFn: () => apiFetch("/evaluations/latest/"),
  });

  return (
    <>
      <PageHeader
        title={tr("Évaluation de l'IA", "AI evaluation")}
        description={tr(
          "Ce que l'IA réussit et ce qu'elle rate sur les vidéos de test.",
          "What the AI gets right and misses on test videos."
        )}
      />
      {run ? (
        <Report run={run} />
      ) : error instanceof ApiError && error.status === 404 ? (
        <Empty className="rounded-lg border border-dashed">
          <EmptyHeader>
            <EmptyTitle>{tr("Aucune évaluation", "No evaluation yet")}</EmptyTitle>
            <EmptyDescription>
              {tr("Lancez-la avec ", "Run it with ")}
              <code>docker compose exec worker python -m eval.benchmark</code>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : error ? (
        <div role="alert" className="rounded-lg border p-6 text-sm">
          <p className="font-medium">
            {tr("L'évaluation n'a pas pu être chargée.", "The evaluation could not be loaded.")}
          </p>
          <p className="mt-1 mb-4 text-muted-foreground">{error.message}</p>
          <Button onClick={() => void refetch()}>{tr("Réessayer", "Retry")}</Button>
        </div>
      ) : (
        <div aria-busy className="grid gap-4">
          <Skeleton className="h-24 rounded-lg" />
          <Skeleton className="h-64 rounded-lg" />
        </div>
      )}
    </>
  );
}
