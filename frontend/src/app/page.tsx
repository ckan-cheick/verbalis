"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect } from "@/components/admin/fields";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { DossierStatus, FilterTabs, Plate, Score, Thumbnail } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { useCameras, useInfractionTypes, useRegions } from "@/lib/admin";
import { DossierListItem, DossierPage, downloadAuthenticatedFile } from "@/lib/api";
import { dossierParams, useDossierPage } from "@/lib/dossiers";
import { toast } from "@/components/keyframery/toast";
import { formatDate, formatPct } from "@/lib/utils";

const TABS = [
  { value: "TO_REVIEW", label: "À examiner" },
  { value: "PENDING_SUPERVISION", label: "En supervision" },
  { value: "VALIDATED", label: "Validés" },
  { value: "REJECTED", label: "Rejetés" },
  { value: ALL, label: "Tous" },
];

const tabCount = (page: DossierPage | undefined, tab: string) =>
  page?.status_counts[tab === ALL ? "ALL" : (tab as DossierListItem["status"])];

const SCORE_OPTIONS = [
  { value: "0.55", label: "Score de 55 % ou plus" },
  { value: "0.75", label: "Score de 75 % ou plus" },
  { value: "0.9", label: "Score de 90 % ou plus" },
];

const MATCH_LABELS = { EXACT: "Trouvée", FUZZY: "Approchée", NOT_FOUND: "Inconnue" };

// The keys of the sortable columns are the orders the API knows.
const columns: Column<DossierListItem>[] = [
  {
    key: "reference",
    header: "Dossier",
    sort: (dossier) => dossier.reference,
    cell: (dossier) => (
      <div className="flex items-center gap-2.5">
        <Thumbnail src={dossier.thumbnail_url} />
        <RowTitle
          title={dossier.reference}
          subtitle={dossier.infraction_type_label || dossier.category_display}
          href={`/dossiers/${dossier.id}`}
        />
      </div>
    ),
  },
  {
    key: "event_timestamp",
    header: "Date",
    sort: (dossier) => dossier.event_timestamp,
    className: "whitespace-nowrap tabular-nums",
    cell: (dossier) => formatDate(dossier.event_timestamp),
  },
  {
    key: "place",
    header: "Lieu",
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
    header: "Plaque",
    sort: (dossier) => dossier.display_plate,
    cell: (dossier) => (
      <>
        <Plate>{dossier.display_plate}</Plate>
        <span className="mt-1 block text-xs text-muted-foreground">
          {MATCH_LABELS[dossier.plate_match_status]}, lue à {formatPct(dossier.plate_ocr_score)}
        </span>
        {dossier.plate_match_status === "EXACT" && dossier.document_alerts?.length > 0 ? (
          <span className="mt-0.5 block text-xs whitespace-nowrap">
            <Status tone="danger">
              {dossier.document_alerts.length} doc{dossier.document_alerts.length > 1 ? "s" : ""} non conforme{dossier.document_alerts.length > 1 ? "s" : ""}
            </Status>
          </span>
        ) : null}
      </>
    ),
  },
  {
    key: "helmet_no_helmet_score",
    header: "Score IA",
    sort: (dossier) => dossier.helmet_no_helmet_score,
    cell: (dossier) => <Score value={dossier.helmet_no_helmet_score} />,
  },
  {
    key: "status",
    header: "Statut",
    sort: (dossier) => dossier.status_display,
    cell: (dossier) => (
      <>
        <DossierStatus status={dossier.status} label={dossier.status_display} />
        {dossier.requires_supervision && dossier.status === "TO_REVIEW" ? (
          <span className="mt-0.5 block text-xs whitespace-nowrap text-muted-foreground">Deux avis requis</span>
        ) : null}
      </>
    ),
  },
];

export default function QueuePage() {
  const [status, setStatus] = useState("TO_REVIEW");
  const [region, setRegion] = useState(ALL);
  const [site, setSite] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [camera, setCamera] = useState(ALL);
  const [minScore, setMinScore] = useState(ALL);
  const [exporting, setExporting] = useState(false);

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
      toast.success("Export CSV téléchargé");
    } catch (err) {
      toast.error("Export CSV impossible", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  }

  const analyse = (
    <Button variant="primary" render={<Link href="/videos?onglet=nouvelle" />}>
      <Plus />
      Analyser une vidéo
    </Button>
  );

  return (
    <>
      <PageHeader title="Dossiers" description="Ouvrez un dossier pour voir la vidéo et décider.">
        <Button disabled={exporting} onClick={() => void exportCsv()}>
          <Download />
          {exporting ? "Export…" : "Exporter CSV"}
        </Button>
        {analyse}
      </PageHeader>

      <FilterTabs
        label="Statut des dossiers"
        value={status}
        onChange={setStatus}
        options={TABS.map((tab) => ({ ...tab, count: tabCount(dossiers.data, tab.value) }))}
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
        searchPlaceholder="Plaque, référence, site ou nom"
        noun={["dossier", "dossiers"]}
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
              label="Région"
              allLabel="Toutes les régions"
              value={region}
              onChange={setRegion}
              options={(regions.data?.geojson.features ?? []).map(({ properties }) => ({
                value: properties.pcode,
                label: properties.name,
              }))}
            />
            <FilterSelect
              label="Infraction"
              allLabel="Toutes les infractions"
              value={category}
              onChange={setCategory}
              options={(infractionTypes.data ?? []).map((type) => ({ value: type.code, label: type.short_label }))}
            />
            <FilterSelect
              label="Caméra"
              allLabel="Toutes les caméras"
              value={camera}
              onChange={setCamera}
              options={(cameras.data ?? []).map((item) => ({ value: item.code, label: item.code }))}
            />
            <FilterSelect
              label="Score de l'IA"
              allLabel="Tous les scores"
              value={minScore}
              onChange={setMinScore}
              options={SCORE_OPTIONS}
            />
          </>
        }
        emptyTitle={status === "TO_REVIEW" ? "Rien à examiner" : "Aucun dossier"}
        emptyDescription="Les dossiers apparaissent ici après l'analyse d'une vidéo."
        emptyAction={analyse}
      />
    </>
  );
}
