"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { LayoutGrid, Radio } from "lucide-react";
import { Column, DataTable } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField } from "@/components/admin/fields";
import { useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { CameraLiveModal, streamStatusTone } from "@/components/camera-live-modal";
import { Figures, Notice, Plate, Tag } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { LiveCameraPanel } from "@/components/live-camera-panel";
import { MaliTerritoryMap } from "@/components/mali-territory-map";
import { RoiEditorPanel } from "@/components/roi-editor-panel";
import { VehicleDocumentsStrip } from "@/components/vehicle-documents";
import { useCameras, useInfractionTypes, useRegions, useSites, useVehicles } from "@/lib/admin";
import { apiFetch, CameraInfo, InfractionTypeInfo, RegionHierarchyResponse, SyntheticVehicle } from "@/lib/api";
import { cn } from "@/lib/utils";

const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

const cameraColumns: Column<CameraInfo>[] = [
  {
    key: "camera",
    header: "Caméra",
    sort: (camera) => camera.code,
    cell: (camera) => (
      <div className="min-w-0 max-w-44">
        <Link
          href={`/cameras/${camera.id}`}
          className="font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {camera.code}
        </Link>
        <span className="block truncate text-xs text-muted-foreground">{camera.name}</span>
      </div>
    ),
  },
  {
    key: "site",
    header: "Site",
    sort: (camera) => camera.site_name ?? "",
    cell: (camera) => (
      <>
        {camera.site_name ?? "Sans site"}
        <span className="block text-xs text-muted-foreground">
          {[camera.region_name, camera.circonscription_name].filter(Boolean).join(", ")}
        </span>
      </>
    ),
  },
  {
    key: "role",
    header: "Montage",
    sort: (camera) => camera.camera_role_display,
    cell: (camera) => (
      <>
        {camera.camera_role_display}
        <span className="block text-xs text-muted-foreground">
          {[camera.direction, `${camera.fps_nominal} images/s`].filter(Boolean).join(", ")}
        </span>
      </>
    ),
  },
  {
    key: "infractions",
    header: "Infractions",
    cell: (camera) => (
      <div className="flex max-w-48 flex-wrap gap-1">
        {camera.infraction_types.map((type) => (
          <Tag key={type.code}>{type.short_label}</Tag>
        ))}
      </div>
    ),
  },
  {
    key: "state",
    header: "État",
    sort: (camera) => (camera.is_active ? 0 : 1),
    cell: (camera) => <Status tone={camera.is_active ? "ok" : "off"}>{camera.is_active ? "Active" : "Inactive"}</Status>,
  },
];

const infractionColumns: Column<InfractionTypeInfo>[] = [
  {
    key: "label",
    header: "Infraction",
    sort: (type) => type.label,
    cell: (type) => (
      <div className="min-w-0 max-w-60">
        <span className="font-medium">{type.label}</span>
        <span className="block text-xs text-muted-foreground">{type.category_group_display}</span>
      </div>
    ),
  },
  { key: "vehicles", header: "Véhicules visés", cell: (type) => type.target_vehicles },
  {
    key: "ai",
    header: "Analyse IA",
    sort: (type) => type.pipeline_status,
    cell: (type) => (
      <Status tone={type.pipeline_status === "ACTIVE_MVP" ? "ok" : "off"}>
        {type.pipeline_status === "ACTIVE_MVP" ? "En service" : "Prévue"}
      </Status>
    ),
  },
  {
    key: "zone",
    header: "ROI",
    sort: (type) => (type.requires_roi ? 0 : 1),
    cell: (type) => (type.requires_roi ? "Oui" : "Non"),
  },
  {
    key: "cameras",
    header: "Caméras",
    sort: (type) => type.cameras_count,
    className: "text-right tabular-nums",
    cell: (type) => type.cameras_count,
  },
  {
    key: "dossiers",
    header: "Dossiers",
    sort: (type) => type.dossiers_count,
    className: "text-right tabular-nums",
    cell: (type) => type.dossiers_count,
  },
];

const vehicleColumns: Column<SyntheticVehicle>[] = [
  { key: "plate", header: "Plaque", sort: (vehicle) => vehicle.plate_number, cell: (vehicle) => <Plate>{vehicle.plate_number}</Plate> },
  {
    key: "vehicle",
    header: "Véhicule",
    sort: (vehicle) => vehicle.brand_model,
    cell: (vehicle) => (
      <>
        {vehicle.brand_model}
        <span className="block text-xs text-muted-foreground">
          {vehicle.color}, {vehicle.year}
        </span>
      </>
    ),
  },
  {
    key: "owner",
    header: "Titulaire fictif",
    sort: (vehicle) => vehicle.owner.full_name,
    cell: (vehicle) => (
      <>
        {vehicle.owner.full_name}
        <span className="block text-xs text-muted-foreground">
          {vehicle.owner.commune}, {vehicle.owner.phone_synthetic}
        </span>
      </>
    ),
  },
  { key: "zone", header: "Zone", sort: (vehicle) => vehicle.registration_region, cell: (vehicle) => vehicle.registration_region },
  {
    key: "documents",
    header: "Documents",
    sort: (vehicle) => vehicle.compliance_summary?.overall_status ?? "COMPLIANT",
    cell: (vehicle) => <VehicleDocumentsStrip vehicle={vehicle} />,
  },
];

export default function TerritoryPage() {
  const [tab, setTab] = useState("map");
  const [region, setRegion] = useState(ALL);
  const [division, setDivision] = useState(ALL);
  const [locality, setLocality] = useState(ALL);
  const [siteCode, setSiteCode] = useState<string | null>(null);
  const [liveCameraId, setLiveCameraId] = useState<string>("");
  const liveModal = useDialogTarget<CameraInfo>();

  const regions = useRegions();
  const sites = useSites();
  const cameras = useCameras();
  const infractionTypes = useInfractionTypes();
  const vehicles = useVehicles();
  const liveModalCamera = liveModal.target.record
    ? cameras.data?.find((c) => c.id === liveModal.target.record?.id) ?? liveModal.target.record
    : null;
  const { data: hierarchy } = useQuery<RegionHierarchyResponse>({
    queryKey: ["region-hierarchy", region],
    queryFn: () => apiFetch(`/geo/regions/${encodeURIComponent(region)}/hierarchy/`),
    enabled: region !== ALL,
  });

  const summary = regions.data?.summary;
  const features = regions.data?.geojson.features ?? [];
  const place = features.find((feature) => feature.properties.pcode === region)?.properties;
  const activeDivision = hierarchy?.divisions.find((item) => String(item.id) === division);
  const regionOptions = features.map(({ properties }) => ({ value: properties.pcode, label: properties.name }));
  const site = sites.data?.find((item) => item.code === siteCode);
  const selectedLiveCameraId = liveCameraId || (cameras.data?.[0] ? String(cameras.data[0].id) : "");

  const cameraColumnsWithLive: Column<CameraInfo>[] = [
    ...cameraColumns,
    {
      key: "live",
      header: "Direct",
      cell: (camera) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {camera.live_monitoring_enabled ? (
            <Status tone={streamStatusTone(camera.stream_status)}>
              {camera.stream_status_display}
            </Status>
          ) : null}
          <Button size="sm" onClick={() => liveModal.show(camera)}>
            <Radio />
            Direct
          </Button>
          <Button size="sm" variant="ghost" render={<Link href={`/cameras/${camera.id}`} />}>
            Ouvrir
          </Button>
        </div>
      ),
    },
  ];

  const visibleSites = (sites.data ?? []).filter(
    (item) =>
      (region === ALL || item.region_pcode === region) &&
      (division === ALL || String(item.circonscription) === division) &&
      (locality === ALL || item.locality_label === locality)
  );

  function chooseRegion(pcode: string) {
    // The map names its "everything" choice in capitals.
    setRegion(pcode === "ALL" ? ALL : pcode);
    setDivision(ALL);
    setLocality(ALL);
    setSiteCode(null);
  }

  const withAll = (label: string, options: { value: string; label: string }[]) => [{ value: ALL, label }, ...options];

  return (
    <>
      <PageHeader title="Territoire" description="Les sites de contrôle, leurs caméras et ce qu'elles surveillent.">
        <Button render={<Link href="/direct" />}>
          <LayoutGrid />
          Mur vidéo
        </Button>
      </PageHeader>
      <Figures
        items={[
          { label: "Régions et district", value: summary?.regions_count ?? "—" },
          {
            label: "Population (2022)",
            value: summary?.total_population ? `${(summary.total_population / 1_000_000).toFixed(1).replace(".", ",")} M` : "—",
          },
          { label: "Sites actifs", value: summary?.sites_count ?? "—" },
          { label: "Caméras", value: summary?.cameras_count ?? "—" },
          {
            label: "Infractions analysées",
            value: summary ? `${summary.infraction_types_active} sur ${summary.infraction_types_total}` : "—",
          },
        ]}
      />

      <Tabs value={tab} onValueChange={(next) => setTab(String(next))}>
        <div className="-mx-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
          <TabsList aria-label="Territoire">
            <TabsTab value="map">Carte</TabsTab>
            <TabsTab value="cameras">Caméras</TabsTab>
            <TabsTab value="live">Direct</TabsTab>
            <TabsTab value="roi">Zones ROI</TabsTab>
            <TabsTab value="infractions">Infractions</TabsTab>
            <TabsTab value="vehicles">Registre fictif</TabsTab>
          </TabsList>
        </div>
        <TabsPanels className="mt-4">
          <TabsPanel value="map">
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="overflow-hidden rounded-lg border">
                <MaliTerritoryMap
                  features={features}
                  sites={sites.data ?? []}
                  selectedRegionPcode={region === ALL ? "ALL" : region}
                  selectedSiteCode={siteCode}
                  onSelectRegion={chooseRegion}
                  onSelectSite={(chosen) => {
                    chooseRegion(chosen.region_pcode);
                    setSiteCode(chosen.code);
                  }}
                />
              </div>

              <div className="min-w-0">
                <div className="grid gap-3">
                  <SelectField name="region" label="Région" value={region} onChange={chooseRegion} options={withAll("Tout le Mali", regionOptions)} />
                  {region !== ALL && hierarchy ? (
                    <div className="grid grid-cols-2 gap-3">
                      <SelectField
                        name="division"
                        label={hierarchy.level2_label}
                        value={division}
                        onChange={(value) => {
                          setDivision(value);
                          setLocality(ALL);
                        }}
                        options={withAll("Tous", hierarchy.divisions.map((item) => ({ value: String(item.id), label: item.name })))}
                      />
                      <SelectField
                        name="locality"
                        label={hierarchy.level3_label}
                        value={locality}
                        onChange={setLocality}
                        disabled={!activeDivision}
                        options={withAll("Tous", (activeDivision?.children ?? []).map((item) => ({ value: item.name, label: item.name })))}
                      />
                    </div>
                  ) : null}
                  {place ? (
                    <p className="text-xs text-muted-foreground">
                      {place.population_2022 ? `${place.population_2022.toLocaleString("fr-FR")} habitants, ` : ""}
                      {place.is_district
                        ? `${count(place.arrondissements_count, "arrondissement", "arrondissements")}, ${count(place.communes_count, "quartier", "quartiers")}`
                        : `${count(place.cercles_count, "cercle", "cercles")}, ${count(place.communes_count, "commune", "communes")}`}
                    </p>
                  ) : null}
                </div>

                <div className="mt-5 mb-2 flex h-7 items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold">{count(visibleSites.length, "site", "sites")}</h2>
                  {site ? (
                    <Button size="sm" onClick={() => setTab("cameras")}>
                      Voir ses caméras
                    </Button>
                  ) : null}
                </div>
                {sites.data && visibleSites.length === 0 ? (
                  <Notice>Aucun site ici.</Notice>
                ) : (
                  <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border text-[13px]">
                    {visibleSites.map((item) => {
                      const selected = item.code === siteCode;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setSiteCode(selected ? null : item.code)}
                            className={cn(
                              "w-full cursor-pointer px-3 py-2.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                              selected && "bg-primary/8 hover:bg-primary/10"
                            )}
                          >
                            <span className="flex justify-between gap-3">
                              <span className="font-medium">{item.name}</span>
                              <span className="shrink-0 text-xs leading-5 text-muted-foreground">
                                {count(item.cameras_count, "caméra", "caméras")}
                              </span>
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {[item.site_type_display, item.locality_label || item.circonscription_name || item.region_name].join(", ")}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </TabsPanel>

          <TabsPanel value="cameras">
            <DataTable
              rows={cameras.data?.filter(
                (camera) => (region === ALL || camera.region_pcode === region) && (!siteCode || camera.site_code === siteCode)
              )}
              error={cameras.data ? null : cameras.error}
              onRetry={() => void cameras.refetch()}
              columns={cameraColumnsWithLive}
              rowKey={(camera) => camera.id}
              rowLabel={(camera) => camera.code}
              searchText={(camera) => `${camera.code} ${camera.name} ${camera.site_name ?? ""} ${camera.region_name ?? ""} ${camera.address_label}`}
              searchPlaceholder="Rechercher une caméra ou un site"
              noun={["caméra", "caméras"]}
              filtered={region !== ALL || siteCode !== null}
              onResetFilters={() => chooseRegion(ALL)}
              filters={
                <>
                  <FilterSelect label="Région" allLabel="Toutes les régions" value={region} onChange={chooseRegion} options={regionOptions} />
                  <FilterSelect
                    label="Site"
                    allLabel="Tous les sites"
                    value={siteCode ?? ALL}
                    onChange={(value) => setSiteCode(value === ALL ? null : value)}
                    options={(sites.data ?? [])
                      .filter((item) => region === ALL || item.region_pcode === region)
                      .map((item) => ({ value: item.code, label: item.name }))}
                  />
                </>
              }
              emptyTitle="Aucune caméra"
              emptyDescription="Un administrateur peut en ajouter depuis Administration, Caméras."
            />
          </TabsPanel>

          <TabsPanel value="live">
            <LiveCameraPanel
              cameras={cameras.data ?? []}
              selectedCameraId={selectedLiveCameraId}
              onSelectCamera={setLiveCameraId}
              onRefresh={() => void cameras.refetch()}
            />
          </TabsPanel>

          <TabsPanel value="roi">
            <RoiEditorPanel
              cameras={cameras.data ?? []}
              selectedCameraId={selectedLiveCameraId}
              onSelectCamera={setLiveCameraId}
              onRefresh={() => void cameras.refetch()}
            />
          </TabsPanel>

          <TabsPanel value="infractions">
            <Notice className="mb-4">
              4 infractions sont analysées par l&apos;IA aujourd&apos;hui (casque moto, feu rouge, ceinture de sécurité, téléphone au volant). Aucune sanction n&apos;est automatique.
            </Notice>
            <DataTable
              rows={infractionTypes.data}
              error={infractionTypes.data ? null : infractionTypes.error}
              onRetry={() => void infractionTypes.refetch()}
              columns={infractionColumns}
              rowKey={(type) => type.id}
              rowLabel={(type) => type.label}
              searchText={(type) => `${type.label} ${type.code} ${type.category_group_display} ${type.target_vehicles}`}
              searchPlaceholder="Rechercher une infraction"
              noun={["infraction", "infractions"]}
              emptyTitle="Aucune infraction"
              emptyDescription="Le catalogue est vide."
            />
          </TabsPanel>

          <TabsPanel value="vehicles">
            <Notice tone="warning" className="mb-4">Données fictives uniquement : aucune vraie plaque ni aucune vraie personne.</Notice>
            <DataTable
              rows={vehicles.data?.results}
              error={vehicles.data ? null : vehicles.error}
              onRetry={() => void vehicles.refetch()}
              columns={vehicleColumns}
              rowKey={(vehicle) => vehicle.id}
              rowLabel={(vehicle) => vehicle.plate_number}
              searchText={(vehicle) =>
                `${vehicle.plate_number} ${vehicle.plate_normalized} ${vehicle.brand_model} ${vehicle.owner.full_name} ${vehicle.owner.commune}`
              }
              searchPlaceholder="Rechercher une plaque ou un nom"
              noun={["véhicule", "véhicules"]}
              emptyTitle="Aucun véhicule"
              emptyDescription="Le registre fictif est vide."
            />
          </TabsPanel>
        </TabsPanels>
      </Tabs>
      <CameraLiveModal
        open={liveModal.target.open}
        onOpenChange={liveModal.setOpen}
        camera={liveModalCamera}
        onRefresh={() => void cameras.refetch()}
      />
    </>
  );
}
