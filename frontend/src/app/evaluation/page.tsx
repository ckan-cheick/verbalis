"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/admin/page-header";
import { DetailList, Figures, Notice, Panel } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/keyframery/empty";
import { Skeleton } from "@/components/keyframery/skeleton";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { ApiError, apiFetch, EvaluationCondition, EvaluationRun } from "@/lib/api";
import { formatDate, formatPct } from "@/lib/utils";

const CONDITION_COLUMNS: { header: string; cell: (condition: EvaluationCondition) => React.ReactNode }[] = [
  { header: "Vidéos", cell: (c) => c.videos_count },
  { header: "Précision", cell: (c) => formatPct(c.precision) },
  { header: "Rappel", cell: (c) => formatPct(c.recall) },
  { header: "F1", cell: (c) => <span className="font-medium">{formatPct(c.f1)}</span> },
  { header: "Fausses alertes", cell: (c) => c.fp },
  { header: "Manquées", cell: (c) => c.fn },
  { header: "Plaques exactes", cell: (c) => (c.plate_total > 0 ? `${c.plate_exact_matches} sur ${c.plate_total}` : "—") },
  { header: "Erreur de lecture", cell: (c) => (c.plate_total > 0 ? formatPct(c.plate_cer) : "—") },
  { header: "Durée par vidéo", cell: (c) => `${(c.avg_latency_ms / 1000).toFixed(1).replace(".", ",")} s` },
];

function Report({ run }: { run: EvaluationRun }) {
  const metrics = run.overall_metrics;
  const errors = run.conditions.flatMap((condition) => condition.error_cases);

  return (
    <>
      <p className="mb-3 text-[13px] text-muted-foreground">
        {run.run_label}, {formatDate(run.created_at)}, {metrics.videos_evaluated} vidéos
      </p>
      <Figures
        items={[
          {
            label: "Score F1",
            value: formatPct(metrics.f1),
            hint: `Précision ${formatPct(metrics.precision)}, rappel ${formatPct(metrics.recall)}`,
          },
          {
            label: "Fausses alertes",
            value: formatPct(metrics.false_positive_rate),
            hint: `${metrics.fp} sur ${metrics.fp + metrics.tn} cas conformes`,
          },
          {
            label: "Infractions manquées",
            value: formatPct(metrics.missed_infraction_rate),
            hint: `${metrics.fn} sur ${metrics.fn + metrics.tp} infractions`,
          },
          {
            label: "Plaques exactes",
            value: `${metrics.plate_exact_matches} sur ${metrics.plate_total}`,
            hint: `Erreur de lecture ${formatPct(metrics.plate_cer)}`,
          },
        ]}
      />

      <Tabs defaultValue="conditions">
        <div className="-mx-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
          <TabsList aria-label="Détail de l'évaluation">
            <TabsTab value="conditions">Par condition</TabsTab>
            <TabsTab value="errors">Erreurs ({errors.length})</TabsTab>
            <TabsTab value="limits">Limites</TabsTab>
            <TabsTab value="models">Modèles</TabsTab>
          </TabsList>
        </div>
        <TabsPanels className="mt-4">
          <TabsPanel value="conditions">
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b bg-muted text-muted-foreground">
                    <th scope="col" className="h-10 px-3 font-medium">Condition</th>
                    {CONDITION_COLUMNS.map((column) => (
                      <th key={column.header} scope="col" className="h-10 px-3 text-right font-medium whitespace-nowrap">
                        {column.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {run.conditions.map((condition) => (
                    <tr key={condition.condition_name} className="border-b last:border-0">
                      <th scope="row" className="min-w-44 px-3 py-2.5 font-medium">{condition.condition_label}</th>
                      {CONDITION_COLUMNS.map((column) => (
                        <td key={column.header} className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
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
                Aucune erreur sur ce petit jeu de test. Un jeu réel (pluie, nuit, foule, poussière) reste indispensable avant tout déploiement.
              </Notice>
            ) : (
              <ul className="divide-y rounded-lg border text-[13px]">
                {errors.map((item, index) => (
                  <li key={index} className="px-4 py-3">
                    <p className="font-medium">{item.filename}</p>
                    <p className="mt-0.5">{item.note || item.type}</p>
                    {item.expected_plate ? (
                      <p className="mt-0.5 text-muted-foreground">
                        Plaque attendue {item.expected_plate}, lue {item.predicted_plate || "illisible"} (erreur {formatPct(item.cer)})
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </TabsPanel>

          <TabsPanel value="limits">
            <Panel title="Limites techniques et cadre légal">
              <ul className="list-disc space-y-2 pl-4 text-[13px] marker:text-muted-foreground">
                {run.limitations.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
            </Panel>
          </TabsPanel>

          <TabsPanel value="models">
            <Panel title="Modèles utilisés" description="Tous au format ONNX, sans dépendance sous licence AGPL-3.0.">
              <DetailList items={Object.entries(run.model_versions).map(([label, value]) => ({ label, value: String(value) }))} />
              <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                Jeu de données HELMET : Lin et al. (2020), IEEE Access, CC BY 4.0. Annotations au format CVAT 1.1 dans
                data/videos/cvat_annotations.xml.
              </p>
            </Panel>
          </TabsPanel>
        </TabsPanels>
      </Tabs>
    </>
  );
}

export default function EvaluationPage() {
  const { data: run, error, refetch } = useQuery<EvaluationRun, Error>({
    queryKey: ["evaluation-latest"],
    queryFn: () => apiFetch("/evaluations/latest/"),
  });

  return (
    <>
      <PageHeader title="Évaluation de l'IA" description="Ce que l'IA réussit et ce qu'elle rate sur les vidéos de test." />
      {run ? (
        <Report run={run} />
      ) : error instanceof ApiError && error.status === 404 ? (
        <Empty className="rounded-lg border border-dashed">
          <EmptyHeader>
            <EmptyTitle>Aucune évaluation</EmptyTitle>
            <EmptyDescription>
              Lancez-la avec <code>docker compose exec worker python -m eval.benchmark</code>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : error ? (
        <div role="alert" className="rounded-lg border p-6 text-sm">
          <p className="font-medium">L&apos;évaluation n&apos;a pas pu être chargée.</p>
          <p className="mt-1 mb-4 text-muted-foreground">{error.message}</p>
          <Button onClick={() => void refetch()}>Réessayer</Button>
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
