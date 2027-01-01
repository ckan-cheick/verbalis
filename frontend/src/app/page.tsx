"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect } from "@/components/admin/fields";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { DossierStatus, FilterTabs, Plate, Score, Thumbnail } from "@/components/display";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/keyframery/button";
import { useCameras, useInfractionTypes, useRegions } from "@/lib/admin";
import { DossierListItem, DossierPage, downloadAuthenticatedFile } from "@/lib/api";
import { dossierParams, useDossierPage } from "@/lib/dossiers";
import {
  translateDossierStatus,
  translateInfraction,
  translateInfractionShort,
  translateMatchStatus,
} from "@/lib/i18n";
import { toast } from "@/components/keyframery/toast";
import { formatDate, formatPct } from "@/lib/utils";

const tabCount = (page: DossierPage | undefined, tab: string) =>
  page?.status_counts[tab === ALL ? "ALL" : (tab as DossierListItem["status"])];

const MATCH_LABELS_FR = { EXACT: "Trouvée", FUZZY: "Approchée", NOT_FOUND: "Inconnue" };

export default function QueuePage() {
  const { locale, tr } = useI18n();
  const [status, setStatus] = useState("TO_REVIEW");
  const [region, setRegion] = useState(ALL);
  const [site, setSite] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [camera, setCamera] = useState(ALL);
  const [minScore, setMinScore] = useState(ALL);
  const [exporting, setExporting] = useState(false);

  const tabs = [
    { value: "TO_REVIEW", label: tr("À examiner", "To review") },
    { value: "PENDING_SUPERVISION", label: tr("En supervision", "Supervision") },
    { value: "VALIDATED", label: tr("Validés", "Validated") },
    { value: "REJECTED", label: tr("Rejetés", "Rejected") },
    { value: ALL, label: tr("Tous", "All") },
  ];

  const scoreOptions = [
    { value: "0.55", label: tr("Score de 55 % ou plus", "Score 55% or higher") },
    { value: "0.75", label: tr("Score de 75 % ou plus", "Score 75% or higher") },
    { value: "0.9", label: tr("Score de 90 % ou plus", "Score 90% or higher") },
  ];

  // The keys of the sortable columns are the orders the API knows.
  const columns: Column<DossierListItem>[] = [
    {
      key: "reference",
      header: tr("Dossier", "Case"),
      sort: (dossier) => dossier.reference,
      cell: (dossier) => (
        <div className="flex items-center gap-2.5">
          <Thumbnail src={dossier.thumbnail_url} />
          <RowTitle
            title={dossier.reference}
            subtitle={translateInfraction(
              dossier.infraction_type_code || dossier.category,
              dossier.infraction_type_label || dossier.category_display,
              locale
            )}
            href={`/dossiers/${dossier.id}`}
          />
        </div>
      ),
    },
    {
      key: "event_timestamp",
      header: tr("Date", "Date"),
      sort: (dossier) => dossier.event_timestamp,
      className: "whitespace-nowrap tabular-nums",
      cell: (dossier) => formatDate(dossier.event_timestamp, locale),
    },
    {
      key: "place",
      header: tr("Lieu", "Location"),
      sort: (dossier) => dossier.site_name ?? dossier.camera_name,
      cell: (dossier) => (
        <div className="min-w-0 max-w-44">
          <span className="block truncate">{dossier.site_name ?? dossier.camera_name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[dossier.region_name, dossier.camera_code].filter(Boolean).join(", ")}
          </span>
        </div>
      ),
    },
    {
      key: "plate",
      header: tr("Plaque", "Plate"),
      sort: (dossier) => dossier.display_plate,
      cell: (dossier) => {
        const matchLabel = translateMatchStatus(
          dossier.plate_match_status,
          MATCH_LABELS_FR[dossier.plate_match_status],
          locale
        );
        return (
          <>
            <Plate>{dossier.display_plate}</Plate>
            <span className="mt-1 block text-xs text-muted-foreground">
              {tr(
                `${matchLabel}, lue à ${formatPct(dossier.plate_ocr_score, locale)}`,
                `${matchLabel}, read at ${formatPct(dossier.plate_ocr_score, locale)}`
              )}
            </span>
            {dossier.plate_match_status === "EXACT" && dossier.document_alerts?.length > 0 ? (
              <span className="mt-0.5 block text-xs whitespace-nowrap">
                <Status tone="danger">
                  {tr(
                    `${dossier.document_alerts.length} doc${dossier.document_alerts.length > 1 ? "s" : ""} non conforme${dossier.document_alerts.length > 1 ? "s" : ""}`,
                    `${dossier.document_alerts.length} non-compliant doc${dossier.document_alerts.length > 1 ? "s" : ""}`
                  )}
                </Status>
              </span>
            ) : null}
          </>
        );
      },
    },
    {
      key: "helmet_no_helmet_score",
      header: tr("Score IA", "AI score"),
      sort: (dossier) => dossier.helmet_no_helmet_score,
      cell: (dossier) => <Score value={dossier.helmet_no_helmet_score} />,
    },
    {
      key: "status",
      header: tr("Statut", "Status"),
      sort: (dossier) => translateDossierStatus(dossier.status, dossier.status_display, locale),
      cell: (dossier) => (
        <>
          <DossierStatus status={dossier.status} label={dossier.status_display} />
          {dossier.requires_supervision && dossier.status === "TO_REVIEW" ? (
            <span className="mt-0.5 block text-xs whitespace-nowrap text-muted-foreground">
              {tr("Deux avis requis", "Two reviews required")}
            </span>
          ) : null}
        </>
      ),
    },
  ];

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const siteParam = params.get("site");
    if (siteParam) {
      setSite(siteParam);
      setStatus(ALL);
    }
  }, []);

  const regions = useRegions();
  const cameras = useCameras();
  const infractionTypes = useInfractionTypes();
  const filters = { status, region, site, category, camera, min_score: minScore };
  const { query: dossiers, q, search, paging } = useDossierPage(filters);

  async function exportCsv() {
    setExporting(true);
    try {
      const params = dossierParams({ ...filters, q });
      await downloadAuthenticatedFile(`/dossiers/export/csv/?${params.toString()}`, "verbalis-dossiers.csv");
      toast.success(tr("Export CSV téléchargé", "CSV export downloaded"));
    } catch (err) {
      toast.error(tr("Export CSV impossible", "CSV export failed"), {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  }

  const analyse = (
    <Button variant="primary" render={<Link href="/videos?onglet=nouvelle" />}>
      <Plus />
      {tr("Analyser une vidéo", "Analyze a video")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={tr("Dossiers", "Cases")}
        description={tr("Ouvrez un dossier pour voir la vidéo et décider.", "Open a case to review the video and decide.")}
      >
        <Button disabled={exporting} onClick={() => void exportCsv()}>
          <Download />
          {exporting ? tr("Export…", "Exporting…") : tr("Exporter CSV", "Export CSV")}
        </Button>
        {analyse}
      </PageHeader>

      <FilterTabs
        label={tr("Statut des dossiers", "Case status")}
        value={status}
        onChange={setStatus}
        options={tabs.map((tab) => ({ ...tab, count: tabCount(dossiers.data, tab.value) }))}
      />

      <DataTable
        rows={dossiers.data?.results}
        error={dossiers.data ? null : dossiers.error}
        onRetry={() => void dossiers.refetch()}
        columns={columns}
        rowKey={(dossier) => dossier.id}
        rowLabel={(dossier) => dossier.reference}
        searchText={() => ""}
        search={search}
        paging={paging}
        searchPlaceholder={tr("Plaque, référence, site ou nom", "Plate, reference, site or name")}
        noun={locale === "en" ? ["case", "cases"] : ["dossier", "dossiers"]}
        filtered={[region, site, category, camera, minScore].some((value) => value !== ALL)}
        onResetFilters={() => {
          setRegion(ALL);
          setSite(ALL);
          setCategory(ALL);
          setCamera(ALL);
          setMinScore(ALL);
        }}
        filters={
          <>
            <FilterSelect
              label={tr("Région", "Region")}
              allLabel={tr("Toutes les régions", "All regions")}
              value={region}
              onChange={setRegion}
              options={(regions.data?.geojson.features ?? []).map(({ properties }) => ({
                value: properties.pcode,
                label: properties.name,
              }))}
            />
            <FilterSelect
              label={tr("Infraction", "Violation")}
              allLabel={tr("Toutes les infractions", "All violations")}
              value={category}
              onChange={setCategory}
              options={(infractionTypes.data ?? []).map((type) => ({
                value: type.code,
                label: translateInfractionShort(type.code, type.short_label, locale),
              }))}
            />
            <FilterSelect
              label={tr("Caméra", "Camera")}
              allLabel={tr("Toutes les caméras", "All cameras")}
              value={camera}
              onChange={setCamera}
              options={(cameras.data ?? []).map((item) => ({ value: item.code, label: item.code }))}
            />
            <FilterSelect
              label={tr("Score de l'IA", "AI score")}
              allLabel={tr("Tous les scores", "All scores")}
              value={minScore}
              onChange={setMinScore}
              options={scoreOptions}
            />
          </>
        }
        emptyTitle={status === "TO_REVIEW" ? tr("Rien à examiner", "Nothing to review") : tr("Aucun dossier", "No cases")}
        emptyDescription={tr("Les dossiers apparaissent ici après l'analyse d'une vidéo.", "Cases appear here after a video is analyzed.")}
        emptyAction={analyse}
      />
    </>
  );
}
