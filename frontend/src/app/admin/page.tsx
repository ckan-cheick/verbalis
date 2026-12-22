"use client";

import React, { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { apiFetch, StatsOverview, StatsSummary, VideoJobItem } from "@/lib/api";
import {
  actionLabel,
  useAuditEntries,
  useCameras,
  useInfractionTypes,
  useSites,
  useUsers,
  useVehicles,
} from "@/lib/admin";
import { cn, formatDate, formatPct } from "@/lib/utils";
import { RankPanel, SharePanel, StackPanel, type Series } from "@/components/admin/charts";
import { Figures, FilterTabs, Panel } from "@/components/display";
import { ReportsHeatmap } from "@/components/reports-heatmap";
import { PageHeader } from "@/components/admin/page-header";
import { Button } from "@/components/keyframery/button";
import { Skeleton } from "@/components/keyframery/skeleton";

const plural = (count: number, one: string, many: string) => (count > 1 ? many : one);

const STATUS_SERIES: Series[] = [
  { key: "TO_REVIEW", label: "À examiner", color: "var(--chart-1)" },
  { key: "PENDING_SUPERVISION", label: "En supervision", color: "var(--chart-2)" },
  { key: "VALIDATED", label: "Validés", color: "var(--chart-3)" },
  { key: "REJECTED", label: "Rejetés", color: "var(--chart-4)" },
];

// Same colours as the matching dossier status.
const OUTCOME_SERIES: Series[] = [
  { key: "ESCALATED", label: "Second avis demandé", color: "var(--chart-2)" },
  { key: "VALIDATED", label: "Validé", color: "var(--chart-3)" },
  { key: "REJECTED", label: "Rejeté", color: "var(--chart-4)" },
];

type Period = "7" | "30" | "90";
const PERIODS: { value: Period; label: string }[] = [
  { value: "7", label: "7 jours" },
  { value: "30", label: "30 jours" },
  { value: "90", label: "90 jours" },
];

// The API sends plain dates: read them as local days, not as midnight UTC.
const day = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("fr-FR", options);
const shortDay = (iso: string) => day(iso, { day: "2-digit", month: "2-digit" });
const longDay = (iso: string) => day(iso, { day: "numeric", month: "long" });

function duration(seconds: number | null) {
  if (seconds === null) return "–";
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) {
    const rest = minutes % 60;
    return rest ? `${Math.floor(minutes / 60)} h ${String(rest).padStart(2, "0")}` : `${minutes / 60} h`;
  }
  return `${Math.round(minutes / 1440)} jours`;
}

function Overview() {
  const [period, setPeriod] = useState<Period>("30");
  const overview = useQuery<StatsOverview, Error>({
    queryKey: ["stats-overview", period],
    queryFn: () => apiFetch(`/stats/overview/?days=${period}`),
    placeholderData: keepPreviousData,
  });
  const data = overview.data;
  const closed = data ? data.by_status.VALIDATED + data.by_status.REJECTED : 0;
  const weekly = data ? data.timeline.length < data.days : false;

  return (
    <section aria-label="Statistiques" className="mt-8">
      <div className="flex flex-wrap items-start justify-between gap-x-6">
        <h2 className="mb-3 text-base font-semibold">Statistiques</h2>
        <FilterTabs label="Période" value={period} onChange={setPeriod} options={PERIODS} />
      </div>

      {overview.error ? (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          <p>Les statistiques n&apos;ont pas pu être chargées : {overview.error.message}</p>
          <Button onClick={() => overview.refetch()}>Réessayer</Button>
        </div>
      ) : !data ? (
        <div className="space-y-5">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-80 w-full" />
        </div>
      ) : (
        <div aria-busy={overview.isPlaceholderData} className={cn("transition-opacity", overview.isPlaceholderData && "opacity-60")}>
          <Figures
            items={[
              {
                label: "Signalements",
                value: data.dossiers_total,
                hint: `${data.dossiers_previous} sur les ${data.days} jours d'avant`,
              },
              { label: "Décisions prises", value: data.decisions_total, hint: "Agents et superviseurs" },
              {
                label: "Attente avant décision",
                value: duration(data.first_decision_median_seconds),
                hint: "Un dossier sur deux attend moins",
              },
              {
                label: "Précision IA (humain)",
                value:
                  data.ai_precision?.confirmation_rate !== null &&
                  data.ai_precision?.confirmation_rate !== undefined
                    ? formatPct(data.ai_precision.confirmation_rate)
                    : "–",
                hint:
                  data.ai_precision && data.ai_precision.closed > 0
                    ? `${data.ai_precision.validated} confirmé${data.ai_precision.validated > 1 ? "s" : ""} / ${data.ai_precision.closed} clos`
                    : "Aucun dossier clos",
              },
              {
                label: "Signalements rejetés",
                value: closed ? formatPct(data.by_status.REJECTED / closed) : "–",
                hint: closed ? `${data.by_status.REJECTED} sur ${closed} ${plural(closed, "dossier clos", "dossiers clos")}` : "Aucun dossier clos",
              },
              {
                label: "Vidéos envoyées",
                value: data.videos.total,
                hint: data.videos.failed ? `${data.videos.failed} en échec` : "Aucun échec",
              },
            ]}
          />

          <Panel
            className="mb-5"
            title="Carte de chaleur des signalements (Mali)"
            description="Zones concentrant le plus de signalements sur la période sélectionnée. Cliquez sur un point pour accéder aux dossiers du site."
          >
            <ReportsHeatmap points={data.heatmap_points ?? []} />
            {data.by_region && data.by_region.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-muted-foreground">Par région :</span>
                {data.by_region.slice(0, 6).map((reg) => (
                  <span
                    key={reg.pcode}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 tabular-nums"
                  >
                    <span>{reg.name}</span>
                    <strong className="font-semibold text-foreground">{reg.count}</strong>
                  </span>
                ))}
              </div>
            ) : null}
          </Panel>

          <div className="grid gap-5 lg:grid-cols-3">
            <StackPanel
              className="lg:col-span-2"
              form="columns"
              title={weekly ? "Signalements par semaine" : "Signalements par jour"}
              description="Selon l'état actuel du dossier."
              heading={weekly ? "Semaine" : "Jour"}
              series={STATUS_SERIES}
              rows={data.timeline.map((bucket) => ({
                key: bucket.start,
                label: shortDay(bucket.start),
                title: bucket.start === bucket.end ? longDay(bucket.start) : `${longDay(bucket.start)} au ${longDay(bucket.end)}`,
                counts: bucket.counts,
              }))}
              empty="Aucun signalement sur cette période."
            />
            <SharePanel
              title="État des dossiers"
              description="Où en sont les signalements de la période."
              series={STATUS_SERIES}
              counts={data.by_status}
              empty="Aucun signalement sur cette période."
            />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <RankPanel
              title="Signalements par caméra"
              description="Les caméras qui signalent le plus."
              items={data.by_camera.map((camera) => ({ label: camera.name, hint: camera.code, count: camera.count }))}
              empty="Aucun signalement sur cette période."
            />
            <RankPanel
              title="Signalements par site"
              description="Points de contrôle les plus sollicités."
              items={(data.by_site ?? []).map((site) => ({
                label: site.name,
                hint: site.region,
                count: site.count,
              }))}
              empty="Aucun signalement sur cette période."
            />
            <Panel
              title="Heures de pointe (0h–23h)"
              description="Répartition des signalements selon l'heure locale (Bamako)."
              className="lg:col-span-2"
            >
              {(() => {
                const hours = data.by_hour ?? [];
                const maxHour = Math.max(1, ...hours.map((h) => h.count));
                if (!hours.some((h) => h.count > 0)) {
                  return <p className="py-6 text-center text-sm text-muted-foreground">Aucun signalement sur cette période.</p>;
                }
                return (
                  <div className="grid grid-cols-12 gap-1.5 pt-2 sm:grid-cols-[repeat(24,minmax(0,1fr))]">
                    {hours.map((h) => {
                      const heightPct = h.count > 0 ? Math.max(10, Math.round((h.count / maxHour) * 100)) : 0;
                      return (
                        <div
                          key={h.hour}
                          title={`${h.label} : ${h.count} signalement${h.count > 1 ? "s" : ""}`}
                          className="flex flex-col items-center gap-1"
                        >
                          <div className="flex h-24 w-full items-end rounded-sm bg-muted/60">
                            <div
                              className="w-full rounded-sm bg-primary transition-all"
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-muted-foreground tabular-nums">
                            {h.hour % 3 === 0 ? `${h.hour}h` : ""}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </Panel>
            <StackPanel
              form="bars"
              title="Décisions par personne"
              description="Qui a traité les dossiers, et comment."
              heading="Personne"
              series={OUTCOME_SERIES}
              rows={data.decisions_by_person.map((person) => ({
                key: person.username,
                label: person.username,
                title: person.username,
                counts: person.counts,
              }))}
              empty="Aucune décision sur cette période."
            />
            <RankPanel
              title="Types d'infraction"
              description="Ce que l'IA a signalé."
              items={data.by_category}
              empty="Aucun signalement sur cette période."
            />
            <RankPanel
              title="Motifs de rejet"
              description="Pourquoi des signalements ont été écartés."
              items={data.rejections_by_reason}
              empty="Aucun rejet sur cette période."
            />
          </div>
        </div>
      )}
    </section>
  );
}

const rowClass =
  "group flex min-h-11 items-center gap-3 border-b px-4 py-2 text-[13px] outline-none last:border-0 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

export default function AdminOverviewPage() {
  const users = useUsers();
  const sites = useSites();
  const cameras = useCameras();
  const infractions = useInfractionTypes();
  const vehicles = useVehicles();
  const activity = useAuditEntries(60);
  const stats = useQuery<StatsSummary, Error>({
    queryKey: ["stats-summary"],
    queryFn: () => apiFetch("/stats/summary/"),
  });
  const jobs = useQuery<VideoJobItem[], Error>({
    queryKey: ["video-jobs"],
    queryFn: () => apiFetch("/videos/jobs/"),
  });

  const sources = [users, sites, cameras, stats, jobs];
  const failed = sources.filter((source) => source.error);
  const loading = sources.some((source) => source.isPending);
  const dossiers = stats.data?.dossiers;

  const attention = [
    {
      count: dossiers?.to_review ?? 0,
      label: (n: number) => plural(n, "dossier à examiner", "dossiers à examiner"),
      href: "/",
    },
    {
      count: dossiers?.pending_supervision ?? 0,
      label: (n: number) => plural(n, "dossier attend un superviseur", "dossiers attendent un superviseur"),
      href: "/supervision",
    },
    {
      count: jobs.data?.filter((job) => job.status === "FAILED").length ?? 0,
      label: (n: number) => plural(n, "analyse vidéo a échoué", "analyses vidéo ont échoué"),
      href: "/videos",
    },
    {
      count: users.data?.filter((user) => user.is_active && !user.totp_confirmed).length ?? 0,
      label: (n: number) =>
        plural(n, "compte actif sans double authentification", "comptes actifs sans double authentification"),
      href: "/admin/utilisateurs",
    },
    {
      count: cameras.data?.filter((camera) => !camera.is_active).length ?? 0,
      label: (n: number) => plural(n, "caméra désactivée", "caméras désactivées"),
      href: "/admin/cameras",
    },
    {
      count: sites.data?.filter((site) => site.is_active && site.cameras_count === 0).length ?? 0,
      label: (n: number) => plural(n, "site actif sans caméra", "sites actifs sans caméra"),
      href: "/admin/sites",
    },
  ].filter((item) => item.count > 0);

  const inventory = [
    { label: "Utilisateurs", href: "/admin/utilisateurs", count: users.data?.length },
    { label: "Sites de contrôle", href: "/admin/sites", count: sites.data?.length },
    { label: "Caméras", href: "/admin/cameras", count: cameras.data?.length },
    { label: "Types d'infraction", href: "/admin/infractions", count: infractions.data?.length },
    { label: "Véhicules (fictifs)", href: "/admin/vehicules", count: vehicles.data?.count },
  ];

  const entries = activity.data?.results.filter((entry) => !["DOSSIER_VIEWED", "LOGIN_PASSWORD_OK"].includes(entry.action)).slice(0, 6);

  return (
    <>
      <PageHeader
        title="Administration"
        description="Ce qui demande une action, l'activité en chiffres et les dernières modifications."
      />

      {failed.length > 0 ? (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          <p>
            Une partie des données n&apos;a pas pu être chargée : {failed[0].error?.message}
          </p>
          <Button onClick={() => Promise.all(failed.map((source) => source.refetch()))}>Réessayer</Button>
        </div>
      ) : null}

          <Panel title="À traiter maintenant" flush>
            {loading ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-3/5" />
              </div>
            ) : attention.length === 0 ? (
              <p className="p-4 text-[13px] text-muted-foreground">
                {failed.length > 0 ? "Données incomplètes." : "Rien ne demande votre attention."}
              </p>
            ) : (
              <div className="flex flex-wrap gap-px overflow-hidden rounded-b-lg bg-border">
                {attention.map((item) => (
                <Link key={item.href + item.label(2)} href={item.href} className={cn(rowClass, "flex-[1_1_18rem] border-0 bg-background hover:bg-muted")}>
                  <span className="min-w-7 text-right text-sm font-semibold tabular-nums">{item.count}</span>
                  <span className="flex-1">{item.label(item.count)}</span>
                  <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                </Link>
              ))}
              </div>
            )}
          </Panel>

      <Overview />

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <Panel
            title="Activité récente"
            flush
            action={
              <Link href="/audit" className="text-[13px] font-medium text-primary underline-offset-4 hover:underline">
                Tout le journal
              </Link>
            }
          >
            {activity.error ? (
              <p className="p-4 text-[13px] text-muted-foreground">Le journal n&apos;a pas pu être chargé.</p>
            ) : !entries ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : entries.length === 0 ? (
              <p className="p-4 text-[13px] text-muted-foreground">Aucune activité enregistrée.</p>
            ) : (
              <ul>
                {entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b px-4 py-2.5 text-[13px] last:border-0"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{actionLabel(entry.action)}</span>
                      <span className="text-muted-foreground"> par {entry.actor_username || "le système"}</span>
                    </span>
                    <time dateTime={entry.timestamp} className="text-xs text-muted-foreground tabular-nums">
                      {formatDate(entry.timestamp)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Référentiels" flush>
            {inventory.map((item) => (
              <Link key={item.href} href={item.href} className={rowClass}>
                <span className="flex-1">{item.label}</span>
                <span className="font-medium tabular-nums">{item.count ?? "–"}</span>
                <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
              </Link>
            ))}
          </Panel>
      </div>
    </>
  );
}
