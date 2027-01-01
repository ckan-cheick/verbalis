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
import { intlLocale, translateInfraction, translateReasonCode, type Locale } from "@/lib/i18n";
import { useI18n } from "@/components/i18n-provider";
import { RankPanel, SharePanel, StackPanel, type Series } from "@/components/admin/charts";
import { Figures, FilterTabs, Panel } from "@/components/display";
import { ReportsHeatmap } from "@/components/reports-heatmap";
import { PageHeader } from "@/components/admin/page-header";
import { Button } from "@/components/keyframery/button";
import { Skeleton } from "@/components/keyframery/skeleton";

const plural = (count: number, one: string, many: string) => (count > 1 ? many : one);

type Period = "7" | "30" | "90";

// The API sends plain dates: read them as local days, not as midnight UTC.
const day = (iso: string, options: Intl.DateTimeFormatOptions, locale: Locale) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(intlLocale(locale), options);
const shortDay = (iso: string, locale: Locale) => day(iso, { day: "2-digit", month: "2-digit" }, locale);
const longDay = (iso: string, locale: Locale) => day(iso, { day: "numeric", month: "long" }, locale);

function duration(seconds: number | null, locale: Locale) {
  if (seconds === null) return "–";
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "< 1 min";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) {
    const rest = minutes % 60;
    if (locale === "en") {
      return rest ? `${Math.floor(minutes / 60)}h ${String(rest).padStart(2, "0")}m` : `${minutes / 60}h`;
    }
    return rest ? `${Math.floor(minutes / 60)} h ${String(rest).padStart(2, "0")}` : `${minutes / 60} h`;
  }
  const daysCount = Math.round(minutes / 1440);
  return locale === "en"
    ? `${daysCount} ${plural(daysCount, "day", "days")}`
    : `${daysCount} ${plural(daysCount, "jour", "jours")}`;
}

function Overview() {
  const { locale, tr } = useI18n();
  const [period, setPeriod] = useState<Period>("30");
  const overview = useQuery<StatsOverview, Error>({
    queryKey: ["stats-overview", period],
    queryFn: () => apiFetch(`/stats/overview/?days=${period}`),
    placeholderData: keepPreviousData,
  });
  const data = overview.data;
  const closed = data ? data.by_status.VALIDATED + data.by_status.REJECTED : 0;
  const weekly = data ? data.timeline.length < data.days : false;

  const statusSeries: Series[] = [
    { key: "TO_REVIEW", label: tr("À examiner", "To review"), color: "var(--chart-1)" },
    { key: "PENDING_SUPERVISION", label: tr("En supervision", "Pending supervision"), color: "var(--chart-2)" },
    { key: "VALIDATED", label: tr("Validés", "Validated"), color: "var(--chart-3)" },
    { key: "REJECTED", label: tr("Rejetés", "Rejected"), color: "var(--chart-4)" },
  ];

  // Same colours as the matching dossier status.
  const outcomeSeries: Series[] = [
    { key: "ESCALATED", label: tr("Second avis demandé", "Escalated"), color: "var(--chart-2)" },
    { key: "VALIDATED", label: tr("Validé", "Validated"), color: "var(--chart-3)" },
    { key: "REJECTED", label: tr("Rejeté", "Rejected"), color: "var(--chart-4)" },
  ];

  const periods: { value: Period; label: string }[] = [
    { value: "7", label: tr("7 jours", "7 days") },
    { value: "30", label: tr("30 jours", "30 days") },
    { value: "90", label: tr("90 jours", "90 days") },
  ];

  return (
    <section aria-label={tr("Statistiques", "Statistics")} className="mt-8">
      <div className="flex flex-wrap items-start justify-between gap-x-6">
        <h2 className="mb-3 text-base font-semibold">{tr("Statistiques", "Statistics")}</h2>
        <FilterTabs label={tr("Période", "Period")} value={period} onChange={setPeriod} options={periods} />
      </div>

      {overview.error ? (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          <p>
            {tr("Les statistiques n'ont pas pu être chargées :", "Could not load statistics:")} {overview.error.message}
          </p>
          <Button onClick={() => overview.refetch()}>{tr("Réessayer", "Retry")}</Button>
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
                label: tr("Signalements", "Reports"),
                value: data.dossiers_total,
                hint: tr(
                  `${data.dossiers_previous} sur les ${data.days} jours d'avant`,
                  `${data.dossiers_previous} over the previous ${data.days} days`
                ),
              },
              {
                label: tr("Décisions prises", "Decisions made"),
                value: data.decisions_total,
                hint: tr("Agents et superviseurs", "Officers and supervisors"),
              },
              {
                label: tr("Attente avant décision", "Wait before decision"),
                value: duration(data.first_decision_median_seconds, locale),
                hint: tr("Un dossier sur deux attend moins", "Half of cases wait less"),
              },
              {
                label: tr("Précision IA (humain)", "AI precision (human)"),
                value:
                  data.ai_precision?.confirmation_rate !== null &&
                  data.ai_precision?.confirmation_rate !== undefined
                    ? formatPct(data.ai_precision.confirmation_rate, locale)
                    : "–",
                hint:
                  data.ai_precision && data.ai_precision.closed > 0
                    ? tr(
                        `${data.ai_precision.validated} confirmé${data.ai_precision.validated > 1 ? "s" : ""} / ${data.ai_precision.closed} clos`,
                        `${data.ai_precision.validated} confirmed / ${data.ai_precision.closed} closed`
                      )
                    : tr("Aucun dossier clos", "No closed cases"),
              },
              {
                label: tr("Signalements rejetés", "Rejected reports"),
                value: closed ? formatPct(data.by_status.REJECTED / closed, locale) : "–",
                hint: closed
                  ? tr(
                      `${data.by_status.REJECTED} sur ${closed} ${plural(closed, "dossier clos", "dossiers clos")}`,
                      `${data.by_status.REJECTED} of ${closed} ${plural(closed, "closed case", "closed cases")}`
                    )
                  : tr("Aucun dossier clos", "No closed cases"),
              },
              {
                label: tr("Vidéos envoyées", "Videos submitted"),
                value: data.videos.total,
                hint: data.videos.failed
                  ? tr(`${data.videos.failed} en échec`, `${data.videos.failed} failed`)
                  : tr("Aucun échec", "No failures"),
              },
            ]}
          />

          <Panel
            className="mb-5"
            title={tr("Carte de chaleur des signalements (Mali)", "Report heatmap (Mali)")}
            description={tr(
              "Zones concentrant le plus de signalements sur la période sélectionnée. Cliquez sur un point pour accéder aux dossiers du site.",
              "Areas with the highest concentration of reports over the selected period. Click a point to view cases for that site."
            )}
          >
            <ReportsHeatmap points={data.heatmap_points ?? []} />
            {data.by_region && data.by_region.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-muted-foreground">{tr("Par région :", "By region:")}</span>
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
              title={weekly ? tr("Signalements par semaine", "Reports per week") : tr("Signalements par jour", "Reports per day")}
              description={tr("Selon l'état actuel du dossier.", "By current case status.")}
              heading={weekly ? tr("Semaine", "Week") : tr("Jour", "Day")}
              series={statusSeries}
              rows={data.timeline.map((bucket) => ({
                key: bucket.start,
                label: shortDay(bucket.start, locale),
                title:
                  bucket.start === bucket.end
                    ? longDay(bucket.start, locale)
                    : tr(
                        `${longDay(bucket.start, locale)} au ${longDay(bucket.end, locale)}`,
                        `${longDay(bucket.start, locale)} to ${longDay(bucket.end, locale)}`
                      ),
                counts: bucket.counts,
              }))}
              empty={tr("Aucun signalement sur cette période.", "No reports during this period.")}
            />
            <SharePanel
              title={tr("État des dossiers", "Case status")}
              description={tr("Où en sont les signalements de la période.", "Current status of reports in this period.")}
              series={statusSeries}
              counts={data.by_status}
              empty={tr("Aucun signalement sur cette période.", "No reports during this period.")}
            />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <RankPanel
              title={tr("Signalements par caméra", "Reports by camera")}
              description={tr("Les caméras qui signalent le plus.", "Cameras generating the most reports.")}
              items={data.by_camera.map((camera) => ({ label: camera.name, hint: camera.code, count: camera.count }))}
              empty={tr("Aucun signalement sur cette période.", "No reports during this period.")}
            />
            <RankPanel
              title={tr("Signalements par site", "Reports by site")}
              description={tr("Points de contrôle les plus sollicités.", "Busiest enforcement sites.")}
              items={(data.by_site ?? []).map((site) => ({
                label: site.name,
                hint: site.region,
                count: site.count,
              }))}
              empty={tr("Aucun signalement sur cette période.", "No reports during this period.")}
            />
            <Panel
              title={tr("Heures de pointe (0h–23h)", "Peak hours (00:00–23:00)")}
              description={tr(
                "Répartition des signalements selon l'heure locale (Bamako).",
                "Distribution of reports by local hour (Bamako)."
              )}
              className="lg:col-span-2"
            >
              {(() => {
                const hours = data.by_hour ?? [];
                const maxHour = Math.max(1, ...hours.map((h) => h.count));
                if (!hours.some((h) => h.count > 0)) {
                  return (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      {tr("Aucun signalement sur cette période.", "No reports during this period.")}
                    </p>
                  );
                }
                return (
                  <div className="grid grid-cols-12 gap-1.5 pt-2 sm:grid-cols-[repeat(24,minmax(0,1fr))]">
                    {hours.map((h) => {
                      const heightPct = h.count > 0 ? Math.max(10, Math.round((h.count / maxHour) * 100)) : 0;
                      return (
                        <div
                          key={h.hour}
                          title={tr(
                            `${h.label} : ${h.count} signalement${h.count > 1 ? "s" : ""}`,
                            `${h.label}: ${h.count} ${plural(h.count, "report", "reports")}`
                          )}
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
              title={tr("Décisions par personne", "Decisions by reviewer")}
              description={tr("Qui a traité les dossiers, et comment.", "Who reviewed cases and how.")}
              heading={tr("Personne", "Reviewer")}
              series={outcomeSeries}
              rows={data.decisions_by_person.map((person) => ({
                key: person.username,
                label: person.username,
                title: person.username,
                counts: person.counts,
              }))}
              empty={tr("Aucune décision sur cette période.", "No decisions during this period.")}
            />
            <RankPanel
              title={tr("Types d'infraction", "Violation types")}
              description={tr("Ce que l'IA a signalé.", "What the AI detected.")}
              items={data.by_category.map((item) => ({
                ...item,
                label: translateInfraction(null, item.label, locale),
              }))}
              empty={tr("Aucun signalement sur cette période.", "No reports during this period.")}
            />
            <RankPanel
              title={tr("Motifs de rejet", "Rejection reasons")}
              description={tr("Pourquoi des signalements ont été écartés.", "Why reports were dismissed.")}
              items={data.rejections_by_reason.map((item) => ({
                ...item,
                label: translateReasonCode("", item.label, locale),
              }))}
              empty={tr("Aucun rejet sur cette période.", "No rejections during this period.")}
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
  const { locale, tr } = useI18n();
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
      key: "to_review",
      count: dossiers?.to_review ?? 0,
      label: (n: number) =>
        tr(plural(n, "dossier à examiner", "dossiers à examiner"), plural(n, "case to review", "cases to review")),
      href: "/",
    },
    {
      key: "pending_supervision",
      count: dossiers?.pending_supervision ?? 0,
      label: (n: number) =>
        tr(
          plural(n, "dossier attend un superviseur", "dossiers attendent un superviseur"),
          plural(n, "case awaiting supervisor", "cases awaiting supervisor")
        ),
      href: "/supervision",
    },
    {
      key: "failed_jobs",
      count: jobs.data?.filter((job) => job.status === "FAILED").length ?? 0,
      label: (n: number) =>
        tr(
          plural(n, "analyse vidéo a échoué", "analyses vidéo ont échoué"),
          plural(n, "video analysis failed", "video analyses failed")
        ),
      href: "/videos",
    },
    {
      key: "no_2fa",
      count: users.data?.filter((user) => user.is_active && !user.totp_confirmed).length ?? 0,
      label: (n: number) =>
        tr(
          plural(n, "compte actif sans double authentification", "comptes actifs sans double authentification"),
          plural(n, "active account without 2FA", "active accounts without 2FA")
        ),
      href: "/admin/utilisateurs",
    },
    {
      key: "disabled_cameras",
      count: cameras.data?.filter((camera) => !camera.is_active).length ?? 0,
      label: (n: number) =>
        tr(plural(n, "caméra désactivée", "caméras désactivées"), plural(n, "disabled camera", "disabled cameras")),
      href: "/admin/cameras",
    },
    {
      key: "sites_without_cameras",
      count: sites.data?.filter((site) => site.is_active && site.cameras_count === 0).length ?? 0,
      label: (n: number) =>
        tr(
          plural(n, "site actif sans caméra", "sites actifs sans caméra"),
          plural(n, "active site without a camera", "active sites without a camera")
        ),
      href: "/admin/sites",
    },
  ].filter((item) => item.count > 0);

  const inventory = [
    { label: tr("Utilisateurs", "Users"), href: "/admin/utilisateurs", count: users.data?.length },
    { label: tr("Sites de contrôle", "Enforcement sites"), href: "/admin/sites", count: sites.data?.length },
    { label: tr("Caméras", "Cameras"), href: "/admin/cameras", count: cameras.data?.length },
    { label: tr("Types d'infraction", "Violation types"), href: "/admin/infractions", count: infractions.data?.length },
    { label: tr("Véhicules (fictifs)", "Vehicles (fictional)"), href: "/admin/vehicules", count: vehicles.data?.count },
  ];

  const entries = activity.data?.results.filter((entry) => !["DOSSIER_VIEWED", "LOGIN_PASSWORD_OK"].includes(entry.action)).slice(0, 6);

  return (
    <>
      <PageHeader
        title={tr("Administration", "Administration")}
        description={tr(
          "Ce qui demande une action, l'activité en chiffres et les dernières modifications.",
          "Items requiring action, activity metrics, and recent changes."
        )}
      />

      {failed.length > 0 ? (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          <p>
            {tr("Une partie des données n'a pas pu être chargée :", "Some data could not be loaded:")}{" "}
            {failed[0].error?.message}
          </p>
          <Button onClick={() => Promise.all(failed.map((source) => source.refetch()))}>
            {tr("Réessayer", "Retry")}
          </Button>
        </div>
      ) : null}

          <Panel title={tr("À traiter maintenant", "Needs attention")} flush>
            {loading ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-3/5" />
              </div>
            ) : attention.length === 0 ? (
              <p className="p-4 text-[13px] text-muted-foreground">
                {failed.length > 0
                  ? tr("Données incomplètes.", "Incomplete data.")
                  : tr("Rien ne demande votre attention.", "Nothing requires your attention.")}
              </p>
            ) : (
              <div className="flex flex-wrap gap-px overflow-hidden rounded-b-lg bg-border">
                {attention.map((item) => (
                <Link key={item.key} href={item.href} className={cn(rowClass, "flex-[1_1_18rem] border-0 bg-background hover:bg-muted")}>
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
            title={tr("Activité récente", "Recent activity")}
            flush
            action={
              <Link href="/audit" className="text-[13px] font-medium text-primary underline-offset-4 hover:underline">
                {tr("Tout le journal", "Full log")}
              </Link>
            }
          >
            {activity.error ? (
              <p className="p-4 text-[13px] text-muted-foreground">
                {tr("Le journal n'a pas pu être chargé.", "Could not load the activity log.")}
              </p>
            ) : !entries ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : entries.length === 0 ? (
              <p className="p-4 text-[13px] text-muted-foreground">
                {tr("Aucune activité enregistrée.", "No activity recorded.")}
              </p>
            ) : (
              <ul>
                {entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b px-4 py-2.5 text-[13px] last:border-0"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{actionLabel(entry.action, locale)}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        {tr("par", "by")} {entry.actor_username || tr("le système", "the system")}
                      </span>
                    </span>
                    <time dateTime={entry.timestamp} className="text-xs text-muted-foreground tabular-nums">
                      {formatDate(entry.timestamp, locale)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title={tr("Référentiels", "Reference data")} flush>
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
