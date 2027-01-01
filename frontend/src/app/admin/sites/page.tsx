"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { apiFetch, LocatePointResponse, RegionHierarchyResponse, SiteInfo } from "@/lib/api";
import { getSiteTypeOptions, getStateOptions, send, useRegions, useSites } from "@/lib/admin";
import { intlLocale, translateSiteType } from "@/lib/i18n";
import { useI18n } from "@/components/i18n-provider";
import { useConfirm } from "@/components/admin/confirm-dialog";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField, TextField } from "@/components/admin/fields";
import { FormApi, FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { Button } from "@/components/keyframery/button";
import { Skeleton } from "@/components/keyframery/skeleton";
import { toast } from "@/components/keyframery/toast";

const MaliTerritoryMap = dynamic(
  () => import("@/components/mali-territory-map").then((module) => module.MaliTerritoryMap),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> }
);

interface SiteForm {
  code: string;
  name: string;
  site_type: string;
  lat: string;
  lon: string;
  circonscription: string;
  locality_label: string;
  address_label: string;
}

const NO_SITES: SiteInfo[] = [];
const noop = () => {};
/** Accepts the decimal comma. */
const parse = (text: string) => (text.trim() === "" ? NaN : Number(text.replace(",", ".")));

function SiteFields({ values, errors, set, patch }: FormApi<SiteForm>) {
  const { locale, tr } = useI18n();
  const siteTypeOptions = getSiteTypeOptions(locale);
  const regions = useRegions();
  const lat = parse(values.lat);
  const lon = parse(values.lon);
  const placed = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const picked = React.useMemo(() => (placed ? { lat, lon } : null), [placed, lat, lon]);

  const located = useQuery<LocatePointResponse, Error>({
    queryKey: ["geo-locate", lat, lon],
    queryFn: () => apiFetch(`/geo/locate/?lat=${lat}&lon=${lon}`),
    enabled: placed,
    staleTime: Infinity,
  });
  const region = placed ? located.data?.region : null;
  const hierarchy = useQuery<RegionHierarchyResponse, Error>({
    queryKey: ["region-hierarchy", region?.pcode],
    queryFn: () => apiFetch(`/geo/regions/${region?.pcode}/hierarchy/`),
    enabled: Boolean(region),
    staleTime: Infinity,
  });
  const divisions = (region && hierarchy.data?.divisions) || [];

  // A district of the previous region cannot stay on a site that has moved.
  function move(point: Partial<SiteForm>) {
    patch({ ...point, circonscription: "" });
  }

  return (
    <>
      <TextField name="code" label={tr("Code", "Code")} required maxLength={32} placeholder="SITE-BKO-07" spellCheck={false} value={values.code} onChange={(v) => set("code", v)} error={errors.code} />
      <SelectField name="site_type" label={tr("Type", "Type")} required value={values.site_type} onChange={(v) => set("site_type", v)} options={siteTypeOptions} error={errors.site_type} />
      <TextField className="sm:col-span-2" name="name" label={tr("Nom", "Name")} required maxLength={160} value={values.name} onChange={(v) => set("name", v)} error={errors.name} />

      <div className="sm:col-span-2">
        <MaliTerritoryMap
          features={regions.data?.geojson.features ?? []}
          sites={NO_SITES}
          selectedRegionPcode="ALL"
          selectedSiteCode={null}
          pickMode
          pickedCoords={picked}
          className="h-64 rounded-lg border"
          onSelectRegion={noop}
          onSelectSite={noop}
          onPickCoords={(point) => move({ lat: point.lat.toFixed(6), lon: point.lon.toFixed(6) })}
        />
        <p aria-live="polite" className="mt-2 text-xs text-muted-foreground">
          {!placed
            ? tr(
                "Cliquez sur la carte ou saisissez les coordonnées. La région est trouvée automatiquement.",
                "Click on the map or enter coordinates. The region is detected automatically."
              )
            : located.isPending
              ? tr("Recherche de la région…", "Looking up region…")
              : located.error
                ? tr("La région n'a pas pu être vérifiée.", "Could not verify the region.")
                : region
                  ? tr(`Région : ${region.name}`, `Region: ${region.name}`)
                  : tr("Ce point est hors du Mali.", "This point is outside Mali.")}
        </p>
      </div>

      <TextField name="lat" label={tr("Latitude", "Latitude")} required inputMode="decimal" value={values.lat} onChange={(v) => move({ lat: v })} error={errors.lat} />
      <TextField name="lon" label={tr("Longitude", "Longitude")} required inputMode="decimal" value={values.lon} onChange={(v) => move({ lon: v })} error={errors.lon} />
      <SelectField
        name="circonscription"
        label={region?.is_district ? tr("Arrondissement", "District") : tr("Cercle", "Cercle")}
        value={values.circonscription}
        onChange={(v) => set("circonscription", v)}
        disabled={divisions.length === 0}
        placeholder={divisions.length ? tr("Non précisé", "Not specified") : tr("Placez d'abord le site", "Place the site first")}
        options={divisions.map((division) => ({ value: String(division.id), label: division.name }))}
        error={errors.circonscription}
      />
      <TextField name="locality_label" label={tr("Quartier ou localité", "Neighborhood or locality")} maxLength={160} value={values.locality_label} onChange={(v) => set("locality_label", v)} error={errors.locality_label} />
      <TextField className="sm:col-span-2" name="address_label" label={tr("Adresse ou repère", "Address or landmark")} required maxLength={255} value={values.address_label} onChange={(v) => set("address_label", v)} error={errors.address_label} />
    </>
  );
}

export default function SitesPage() {
  const { locale, tr } = useI18n();
  const siteTypeOptions = getSiteTypeOptions(locale);
  const stateOptions = getStateOptions(locale);
  const queryClient = useQueryClient();
  const sites = useSites();
  const [region, setRegion] = useState(ALL);
  const [type, setType] = useState(ALL);
  const [state, setState] = useState(ALL);
  const form = useDialogTarget<SiteInfo>();
  const [confirmDialog, confirm] = useConfirm();
  const editing = form.target.record;
  const refresh = () => queryClient.invalidateQueries();

  const regionOptions = [...new Map(sites.data?.map((site) => [site.region_pcode, site.region_name])).entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, intlLocale(locale)));
  const rows = sites.data?.filter(
    (site) =>
      (region === ALL || site.region_pcode === region) &&
      (type === ALL || site.site_type === type) &&
      (state === ALL || site.is_active === (state === "active"))
  );

  async function toggle(site: SiteInfo) {
    try {
      await send("PATCH", `/sites/${site.id}/`, { is_active: !site.is_active });
      toast.success(
        site.is_active ? tr("Site désactivé", "Site disabled") : tr("Site réactivé", "Site reactivated"),
        { description: site.name }
      );
      void refresh();
    } catch (error) {
      toast.error(tr("L'état du site n'a pas changé", "Could not update site status"), {
        description: (error as Error).message,
      });
    }
  }

  const columns: Column<SiteInfo>[] = [
    {
      key: "name",
      header: tr("Site", "Site"),
      sort: (site) => site.name,
      cell: (site) => <RowTitle title={site.name} subtitle={site.code} onClick={() => form.show(site)} />,
    },
    {
      key: "type",
      header: tr("Type", "Type"),
      sort: (site) => translateSiteType(site.site_type, site.site_type_display, locale),
      cell: (site) => translateSiteType(site.site_type, site.site_type_display, locale),
    },
    {
      key: "place",
      header: tr("Localisation", "Location"),
      sort: (site) => `${site.region_name} ${site.circonscription_name ?? ""}`,
      cell: (site) => (
        <>
          {site.region_name}
          {site.circonscription_name ? (
            <span className="block text-xs text-muted-foreground">{site.circonscription_name}</span>
          ) : null}
        </>
      ),
    },
    {
      key: "cameras",
      header: tr("Caméras", "Cameras"),
      sort: (site) => site.cameras_count,
      className: "text-right tabular-nums",
      cell: (site) => site.cameras_count,
    },
    {
      key: "state",
      header: tr("État", "Status"),
      sort: (site) => (site.is_active ? 0 : 1),
      cell: (site) =>
        site.is_active ? (
          <Status tone="ok">{tr("Actif", "Active")}</Status>
        ) : (
          <Status tone="off">{tr("Désactivé", "Disabled")}</Status>
        ),
    },
  ];

  const createButton = (
    <Button variant="primary" onClick={() => form.show(null)}>
      <Plus />
      {tr("Nouveau site", "New site")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={tr("Sites de contrôle", "Enforcement sites")}
        description={tr(
          "Les carrefours, ponts et axes surveillés. Chaque caméra est rattachée à un site.",
          "Monitored intersections, bridges, and corridors. Every camera is linked to a site."
        )}
      >
        {createButton}
      </PageHeader>

      <DataTable
        rows={rows}
        error={sites.error}
        onRetry={() => void sites.refetch()}
        columns={columns}
        rowKey={(site) => site.id}
        rowLabel={(site) => site.name}
        searchText={(site) =>
          `${site.name} ${site.code} ${site.region_name} ${site.circonscription_name ?? ""} ${site.locality_label} ${site.address_label}`
        }
        searchPlaceholder={tr("Rechercher un site", "Search sites")}
        filtered={region !== ALL || type !== ALL || state !== ALL}
        onResetFilters={() => {
          setRegion(ALL);
          setType(ALL);
          setState(ALL);
        }}
        filters={
          <>
            <FilterSelect
              label={tr("Région", "Region")}
              allLabel={tr("Toutes les régions", "All regions")}
              value={region}
              onChange={setRegion}
              options={regionOptions}
            />
            <FilterSelect
              label={tr("Type de site", "Site type")}
              allLabel={tr("Tous les types", "All types")}
              value={type}
              onChange={setType}
              options={siteTypeOptions}
            />
            <FilterSelect
              label={tr("État", "Status")}
              allLabel={tr("Tous les états", "All statuses")}
              value={state}
              onChange={setState}
              options={stateOptions}
            />
          </>
        }
        actions={(site) => [
          { value: "edit", label: tr("Modifier", "Edit"), icon: <Pencil />, onSelect: () => form.show(site) },
          {
            value: "toggle",
            label: site.is_active ? tr("Désactiver", "Disable") : tr("Réactiver", "Reactivate"),
            icon: <Power />,
            onSelect: () => void toggle(site),
          },
          {
            value: "delete",
            label: tr("Supprimer", "Delete"),
            icon: <Trash2 />,
            destructive: true,
            onSelect: () =>
              confirm({
                title: tr("Supprimer ce site ?", "Delete this site?"),
                description: tr(
                  `« ${site.name} » sera supprimé définitivement. Un site qui a des caméras ne peut pas être supprimé.`,
                  `"${site.name}" will be permanently deleted. A site with cameras cannot be deleted.`
                ),
                actionLabel: tr("Supprimer", "Delete"),
                destructive: true,
                run: async () => {
                  await send("DELETE", `/sites/${site.id}/`);
                  toast.success(tr("Site supprimé", "Site deleted"), { description: site.name });
                  void refresh();
                },
              }),
          },
        ]}
        emptyTitle={tr("Aucun site", "No sites")}
        emptyDescription={tr(
          "Placez un premier site sur la carte, puis rattachez-lui des caméras.",
          "Place the first site on the map, then attach cameras to it."
        )}
        emptyAction={createButton}
      />

      <FormDialog<SiteForm>
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing ? editing.name : tr("Nouveau site", "New site")}
        submitLabel={editing ? tr("Enregistrer", "Save") : tr("Créer le site", "Create site")}
        width={640}
        fields={["code", "name", "site_type", "lat", "lon", "circonscription", "locality_label", "address_label"]}
        initial={{
          code: editing?.code ?? "",
          name: editing?.name ?? "",
          site_type: editing?.site_type ?? "CARREFOUR_FEUX",
          lat: editing ? String(editing.latitude) : "",
          lon: editing ? String(editing.longitude) : "",
          circonscription: editing?.circonscription ? String(editing.circonscription) : "",
          locality_label: editing?.locality_label ?? "",
          address_label: editing?.address_label ?? "",
        }}
        onSubmit={async ({ lat: latText, lon: lonText, circonscription, ...rest }) => {
          const lat = parse(latText);
          const lon = parse(lonText);
          const moved = !editing || lat !== editing.latitude || lon !== editing.longitude;
          const body = {
            ...rest,
            circonscription: circonscription ? Number(circonscription) : null,
            // Sent only when it changes: the API derives the region from the point.
            ...(moved ? { lat: Number.isNaN(lat) ? latText : lat, lon: Number.isNaN(lon) ? lonText : lon } : {}),
          };
          await send(editing ? "PATCH" : "POST", editing ? `/sites/${editing.id}/` : "/sites/", body);
          toast.success(editing ? tr("Site modifié", "Site updated") : tr("Site créé", "Site created"), {
            description: rest.name,
          });
          void refresh();
        }}
      >
        {(api) => <SiteFields {...api} />}
      </FormDialog>
      {confirmDialog}
    </>
  );
}
