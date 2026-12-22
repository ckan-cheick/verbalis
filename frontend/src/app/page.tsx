"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Download, Plus } from "lucide-react";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect } from "@/components/admin/fields";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { DossierStatus, FilterTabs, Plate, Score, Thumbnail } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { useCameras, useInfractionTypes, useRegions } from "@/lib/admin";
import { apiFetch, DossierListItem, downloadAuthenticatedFile } from "@/lib/api";
import { toast } from "@/components/keyframery/toast";
import { formatDate, formatPct } from "@/lib/utils";

const TABS = [
  { value: "TO_REVIEW", label: "À examiner" },
  { value: "PENDING_SUPERVISION", label: "En supervision" },
  { value: "VALIDATED", label: "Validés" },
  { value: "REJECTED", label: "Rejetés" },
  { value: ALL, label: "Tous" },
];

const SCORE_OPTIONS = [
  { value: "0.55", label: "Score de 55 % ou plus" },
  { value: "0.75", label: "Score de 75 % ou plus" },
  { value: "0.9", label: "Score de 90 % ou plus" },
];

const MATCH_LABELS = { EXACT: "Trouvée", FUZZY: "Approchée", NOT_FOUND: "Inconnue" };

const columns: Column<DossierListItem>[] = [
  {
    key: "reference",
    header: "Dossier",
    sort: (dossier) => dossier.event_timestamp,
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
    key: "date",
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
    key: "score",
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

const searchText = (dossier: DossierListItem) =>
  [
    dossier.reference,
    dossier.display_plate,
    dossier.plate_raw_ocr,
    dossier.plate_normalized,
    dossier.plate_corrected,
    dossier.camera_code,
    dossier.camera_name,
    dossier.site_name,
    dossier.owner_name,
  ].join(" ");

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
  const dossiers = useQuery<{ results: DossierListItem[] }, Error>({
    queryKey: ["dossiers"],
    queryFn: () => apiFetch("/dossiers/"),
    refetchInterval: 15_000,
  });

  const matching = dossiers.data?.results.filter(
    (dossier) =>
      (region === ALL || dossier.region_pcode === region) &&
      (site === ALL || dossier.site_code === site) &&
      (category === ALL || dossier.infraction_type_code === category) &&
      (camera === ALL || dossier.camera_code === camera) &&
      (minScore === ALL || dossier.helmet_no_helmet_score >= Number(minScore))
  );
  const inStatus = (value: string) => matching?.filter((dossier) => value === ALL || dossier.status === value);

  async function exportCsv() {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (status !== ALL) params.set("status", status);
      if (region !== ALL) params.set("region", region);
      if (site !== ALL) params.set("site", site);
      if (category !== ALL) params.set("category", category);
      if (camera !== ALL) params.set("camera", camera);
      if (minScore !== ALL) params.set("min_score", minScore);
      await downloadAuthenticatedFile(`/dossiers/export/csv/?${params.toString()}`, "siraba-dossiers.csv");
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
        options={TABS.map((tab) => ({ ...tab, count: inStatus(tab.value)?.length }))}
      />

      <DataTable
        rows={inStatus(status)}
        error={dossiers.data ? null : dossiers.error}
        onRetry={() => void dossiers.refetch()}
        columns={columns}
        rowKey={(dossier) => dossier.id}
        rowLabel={(dossier) => dossier.reference}
        searchText={searchText}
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
