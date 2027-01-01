"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { LayoutGrid, Radio } from "lucide-react";
import { Column, DataTable } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField } from "@/components/admin/fields";
import { useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { DetectionStatus, Status } from "@/components/admin/status";
import { CameraLiveModal, streamStatusTone } from "@/components/camera-live-modal";
import { Figures, Notice, Plate, Tag } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { useI18n } from "@/components/i18n-provider";
import { LiveCameraPanel } from "@/components/live-camera-panel";
import { MaliTerritoryMap } from "@/components/mali-territory-map";
import { RoiEditorPanel } from "@/components/roi-editor-panel";
import { VehicleDocumentsStrip } from "@/components/vehicle-documents";
import { useCameras, useInfractionTypes, useRegions, useSites, useVehicles } from "@/lib/admin";
import { apiFetch, CameraInfo, InfractionTypeInfo, RegionHierarchyResponse, SyntheticVehicle } from "@/lib/api";
import {
  intlLocale,
  translateCameraRole,
  translateCategoryGroup,
  translateInfraction,
  translateInfractionShort,
  translateSiteType,
  translateStreamStatus,
} from "@/lib/i18n";
import { cn } from "@/lib/utils";

export default function TerritoryPage() {
  const { locale, tr } = useI18n();
  const [tab, setTab] = useState("map");
  const [region, setRegion] = useState(ALL);
  const [division, setDivision] = useState(ALL);
  const [locality, setLocality] = useState(ALL);
  const [siteCode, setSiteCode] = useState<string | null>(null);
  const [liveCameraId, setLiveCameraId] = useState<string>("");
  const liveModal = useDialogTarget<CameraInfo>();

  const count = (n: number, frOne: string, frMany: string, enOne: string, enMany: string) =>
    locale === "en" ? `${n} ${n === 1 ? enOne : enMany}` : `${n} ${n > 1 ? frMany : frOne}`;

  const translateAdminLevel = (label: string) => {
    if (locale === "fr") return label;
    const map: Record<string, string> = {
      Quartier: "Neighborhood",
      Quartiers: "Neighborhoods",
      "Commune / Quartier": "Commune / Neighborhood",
    };
    return map[label] ?? label;
  };

  const cameraColumns: Column<CameraInfo>[] = [
    {
      key: "camera",
      header: tr("Caméra", "Camera"),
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
      header: tr("Site", "Site"),
      sort: (camera) => camera.site_name ?? "",
      cell: (camera) => (
        <>
          {camera.site_name ?? tr("Sans site", "No site")}
          <span className="block text-xs text-muted-foreground">
            {[camera.region_name, camera.circonscription_name].filter(Boolean).join(", ")}
          </span>
        </>
      ),
    },
    {
      key: "role",
      header: tr("Montage", "Camera role"),
      sort: (camera) => translateCameraRole(camera.camera_role, camera.camera_role_display, locale),
      cell: (camera) => (
        <>
          {translateCameraRole(camera.camera_role, camera.camera_role_display, locale)}
          <span className="block text-xs text-muted-foreground">
            {[camera.direction, tr(`${camera.fps_nominal} images/s`, `${camera.fps_nominal} fps`)].filter(Boolean).join(", ")}
          </span>
        </>
      ),
    },
    {
      key: "infractions",
      header: tr("Infractions", "Violations"),
      cell: (camera) => (
        <div className="flex max-w-48 flex-wrap gap-1">
          {camera.infraction_types.map((type) => (
            <Tag key={type.code}>{translateInfractionShort(type.code, type.short_label, locale)}</Tag>
          ))}
        </div>
      ),
    },
    {
      key: "state",
      header: tr("État", "Status"),
      sort: (camera) => (camera.is_active ? 0 : 1),
      cell: (camera) => (
        <Status tone={camera.is_active ? "ok" : "off"}>
          {camera.is_active ? tr("Active", "Active") : tr("Inactive", "Inactive")}
        </Status>
      ),
    },
  ];

  const infractionColumns: Column<InfractionTypeInfo>[] = [
    {
      key: "label",
      header: tr("Infraction", "Violation"),
      sort: (type) => translateInfraction(type.code, type.label, locale),
      cell: (type) => (
        <div className="min-w-0 max-w-60">
          <span className="font-medium">{translateInfraction(type.code, type.label, locale)}</span>
          <span className="block text-xs text-muted-foreground">
            {translateCategoryGroup(type.category_group, type.category_group_display, locale)}
          </span>
        </div>
      ),
    },
    { key: "vehicles", header: tr("Véhicules visés", "Target vehicles"), cell: (type) => type.target_vehicles },
    {
      key: "ai",
      header: tr("Analyse IA", "AI detection"),
      sort: (type) => type.pipeline_status,
      cell: (type) => <DetectionStatus infraction={type} />,
    },
    {
      key: "zone",
      header: tr("Zones à régler", "Zones required"),
      sort: (type) => (type.requires_roi ? 0 : 1),
      cell: (type) => (type.requires_roi ? tr("Oui", "Yes") : tr("Non", "No")),
    },
    {
      key: "cameras",
      header: tr("Caméras", "Cameras"),
      sort: (type) => type.cameras_count,
      className: "text-right tabular-nums",
      cell: (type) => type.cameras_count,
    },
    {
      key: "dossiers",
      header: tr("Dossiers", "Cases"),
      sort: (type) => type.dossiers_count,
      className: "text-right tabular-nums",
      cell: (type) => type.dossiers_count,
    },
  ];

  const vehicleColumns: Column<SyntheticVehicle>[] = [
    { key: "plate", header: tr("Plaque", "Plate"), sort: (vehicle) => vehicle.plate_number, cell: (vehicle) => <Plate>{vehicle.plate_number}</Plate> },
    {
      key: "vehicle",
      header: tr("Véhicule", "Vehicle"),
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
      header: tr("Titulaire fictif", "Fictional owner"),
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
    { key: "zone", header: tr("Zone", "Region"), sort: (vehicle) => vehicle.registration_region, cell: (vehicle) => vehicle.registration_region },
    {
      key: "documents",
      header: tr("Documents", "Documents"),
      sort: (vehicle) => vehicle.compliance_summary?.overall_status ?? "COMPLIANT",
      cell: (vehicle) => <VehicleDocumentsStrip vehicle={vehicle} />,
    },
  ];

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
      header: tr("Direct", "Live"),
      cell: (camera) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {camera.live_monitoring_enabled ? (
            <Status tone={streamStatusTone(camera.stream_status)}>
              {translateStreamStatus(camera.stream_status, camera.stream_status_display, locale)}
            </Status>
          ) : null}
          <Button size="sm" onClick={() => liveModal.show(camera)}>
            <Radio />
            {tr("Direct", "Live")}
          </Button>
          <Button size="sm" variant="ghost" render={<Link href={`/cameras/${camera.id}`} />}>
            {tr("Ouvrir", "Open")}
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
      <PageHeader
        title={tr("Territoire", "Territory")}
        description={tr(
          "Les sites de contrôle, leurs caméras et ce qu'elles surveillent.",
          "Monitoring sites, their cameras, and the violations they track."
        )}
      >
        <Button render={<Link href="/direct" />}>
          <LayoutGrid />
          {tr("Mur vidéo", "Video wall")}
        </Button>
      </PageHeader>
      <Figures
        items={[
          { label: tr("Régions et district", "Regions & district"), value: summary?.regions_count ?? "—" },
          {
            label: tr("Population (2022)", "Population (2022)"),
            value: summary?.total_population
              ? locale === "en"
                ? `${(summary.total_population / 1_000_000).toFixed(1)}M`
                : `${(summary.total_population / 1_000_000).toFixed(1).replace(".", ",")} M`
              : "—",
          },
          { label: tr("Sites actifs", "Active sites"), value: summary?.sites_count ?? "—" },
          { label: tr("Caméras", "Cameras"), value: summary?.cameras_count ?? "—" },
          {
            label: tr("Infractions analysées", "Active violations"),
            value: summary
              ? tr(
                  `${summary.infraction_types_active} sur ${summary.infraction_types_total}`,
                  `${summary.infraction_types_active} of ${summary.infraction_types_total}`
                )
              : "—",
          },
        ]}
      />

      <Tabs value={tab} onValueChange={(next) => setTab(String(next))}>
        <div className="-mx-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
          <TabsList aria-label={tr("Territoire", "Territory")}>
            <TabsTab value="map">{tr("Carte", "Map")}</TabsTab>
            <TabsTab value="cameras">{tr("Caméras", "Cameras")}</TabsTab>
            <TabsTab value="live">{tr("Direct", "Live")}</TabsTab>
            <TabsTab value="roi">{tr("Tracer les zones", "Draw zones")}</TabsTab>
            <TabsTab value="infractions">{tr("Infractions", "Violations")}</TabsTab>
            <TabsTab value="vehicles">{tr("Registre fictif", "Fictional registry")}</TabsTab>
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
                  <SelectField
                    name="region"
                    label={tr("Région", "Region")}
                    value={region}
                    onChange={chooseRegion}
                    options={withAll(tr("Tout le Mali", "All of Mali"), regionOptions)}
                  />
                  {region !== ALL && hierarchy ? (
                    <div className="grid grid-cols-2 gap-3">
                      <SelectField
                        name="division"
                        label={translateAdminLevel(hierarchy.level2_label)}
                        value={division}
                        onChange={(value) => {
                          setDivision(value);
                          setLocality(ALL);
                        }}
                        options={withAll(
                          tr("Tous", "All"),
                          hierarchy.divisions.map((item) => ({ value: String(item.id), label: item.name }))
                        )}
                      />
                      <SelectField
                        name="locality"
                        label={translateAdminLevel(hierarchy.level3_label)}
                        value={locality}
                        onChange={setLocality}
                        disabled={!activeDivision}
                        options={withAll(
                          tr("Tous", "All"),
                          (activeDivision?.children ?? []).map((item) => ({ value: item.name, label: item.name }))
                        )}
                      />
                    </div>
                  ) : null}
                  {place ? (
                    <p className="text-xs text-muted-foreground">
                      {place.population_2022
                        ? `${place.population_2022.toLocaleString(intlLocale(locale))} ${tr("habitants", "inhabitants")}, `
                        : ""}
                      {place.is_district
                        ? `${count(place.arrondissements_count, "arrondissement", "arrondissements", "arrondissement", "arrondissements")}, ${count(place.communes_count, "quartier", "quartiers", "neighborhood", "neighborhoods")}`
                        : `${count(place.cercles_count, "cercle", "cercles", "cercle", "cercles")}, ${count(place.communes_count, "commune", "communes", "commune", "communes")}`}
                    </p>
                  ) : null}
                </div>

                <div className="mt-5 mb-2 flex h-7 items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold">
                    {count(visibleSites.length, "site", "sites", "site", "sites")}
                  </h2>
                  {site ? (
                    <Button size="sm" onClick={() => setTab("cameras")}>
                      {tr("Voir ses caméras", "View cameras")}
                    </Button>
                  ) : null}
                </div>
                {sites.data && visibleSites.length === 0 ? (
                  <Notice>{tr("Aucun site ici.", "No sites here.")}</Notice>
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
                                {count(item.cameras_count, "caméra", "caméras", "camera", "cameras")}
                              </span>
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {[
                                translateSiteType(item.site_type, item.site_type_display, locale),
                                item.locality_label || item.circonscription_name || item.region_name,
                              ].join(", ")}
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
              searchPlaceholder={tr("Rechercher une caméra ou un site", "Search a camera or site")}
              noun={[tr("caméra", "camera"), tr("caméras", "cameras")]}
              filtered={region !== ALL || siteCode !== null}
              onResetFilters={() => chooseRegion(ALL)}
              filters={
                <>
                  <FilterSelect
                    label={tr("Région", "Region")}
                    allLabel={tr("Toutes les régions", "All regions")}
                    value={region}
                    onChange={chooseRegion}
                    options={regionOptions}
                  />
                  <FilterSelect
                    label={tr("Site", "Site")}
                    allLabel={tr("Tous les sites", "All sites")}
                    value={siteCode ?? ALL}
                    onChange={(value) => setSiteCode(value === ALL ? null : value)}
                    options={(sites.data ?? [])
                      .filter((item) => region === ALL || item.region_pcode === region)
                      .map((item) => ({ value: item.code, label: item.name }))}
                  />
                </>
              }
              emptyTitle={tr("Aucune caméra", "No cameras")}
              emptyDescription={tr(
                "Un administrateur peut en ajouter depuis Administration, Caméras.",
                "An administrator can add cameras from Administration, Cameras."
              )}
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
              {tr(
                "Seules les infractions « En service » sont signalées par l'IA. « À venir » : la détection n'est pas encore développée, ou n'a pas encore réussi son contrôle. Aucune sanction n'est automatique.",
                'Only "Active" violations are flagged by the AI. "Coming soon" means detection is not built yet or has not passed verification. No sanction is automated.'
              )}
            </Notice>
            <DataTable
              rows={infractionTypes.data}
              error={infractionTypes.data ? null : infractionTypes.error}
              onRetry={() => void infractionTypes.refetch()}
              columns={infractionColumns}
              rowKey={(type) => type.id}
              rowLabel={(type) => translateInfraction(type.code, type.label, locale)}
              searchText={(type) =>
                `${type.label} ${translateInfraction(type.code, type.label, locale)} ${type.code} ${type.category_group_display} ${translateCategoryGroup(type.category_group, type.category_group_display, locale)} ${type.target_vehicles}`
              }
              searchPlaceholder={tr("Rechercher une infraction", "Search a violation")}
              noun={[tr("infraction", "violation"), tr("infractions", "violations")]}
              emptyTitle={tr("Aucune infraction", "No violations")}
              emptyDescription={tr("Le catalogue est vide.", "The catalog is empty.")}
            />
          </TabsPanel>

          <TabsPanel value="vehicles">
            <Notice tone="warning" className="mb-4">
              {tr(
                "Données fictives uniquement : aucune vraie plaque ni aucune vraie personne.",
                "Fictional data only: no real license plates and no real individuals."
              )}
            </Notice>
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
              searchPlaceholder={tr("Rechercher une plaque ou un nom", "Search a plate or name")}
              noun={[tr("véhicule", "vehicle"), tr("véhicules", "vehicles")]}
              emptyTitle={tr("Aucun véhicule", "No vehicles")}
              emptyDescription={tr("Le registre fictif est vide.", "The fictional registry is empty.")}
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
