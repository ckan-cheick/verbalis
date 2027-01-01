"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Pencil, Plus, Power, Radio, TrafficCone, Trash2 } from "lucide-react";
import { CameraInfo } from "@/lib/api";
import { hasZones } from "@/lib/calibration";
import { getCameraRoleOptions, send, useCameras, useInfractionTypes, useSites } from "@/lib/admin";
import { translateCameraRole, translateInfractionShort, translateStreamStatus } from "@/lib/i18n";
import { useI18n } from "@/components/i18n-provider";
import { CameraLiveModal, streamStatusTone } from "@/components/camera-live-modal";
import { useConfirm } from "@/components/admin/confirm-dialog";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField, TextField } from "@/components/admin/fields";
import { FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { Status, isComing } from "@/components/admin/status";
import { Button } from "@/components/keyframery/button";
import { Checkbox } from "@/components/keyframery/checkbox";
import { FieldLegend, FieldSet } from "@/components/keyframery/field";
import { toast } from "@/components/keyframery/toast";

const ROLE_DEFAULT_INFRACTIONS: Record<string, string[]> = {
  OVERVIEW_INTERSECTION: ["NO_HELMET_MOTO", "RED_LIGHT"],
  REAR_PLATE: ["NO_HELMET_MOTO", "RED_LIGHT"],
  FRONT_WINDSHIELD: ["NO_SEATBELT", "PHONE_DRIVING"],
  RADAR_COUPLED: ["NO_HELMET_MOTO", "EXCESS_SPEED"],
};

export default function CamerasAdminPage() {
  const { locale, tr } = useI18n();
  const cameraRoleOptions = getCameraRoleOptions(locale);
  const stateOptions = [
    { value: "active", label: tr("Actives", "Active") },
    { value: "inactive", label: tr("Inactives", "Inactive") },
  ];
  const router = useRouter();
  const queryClient = useQueryClient();
  const cameras = useCameras();
  const sites = useSites();
  const infractions = useInfractionTypes();
  const [site, setSite] = useState(ALL);
  const [role, setRole] = useState(ALL);
  const [state, setState] = useState(ALL);
  const form = useDialogTarget<CameraInfo>();
  const liveModal = useDialogTarget<CameraInfo>();
  const [confirmDialog, confirm] = useConfirm();
  const editing = form.target.record;
  const liveCamera = liveModal.target.record
    ? cameras.data?.find((c) => c.id === liveModal.target.record?.id) ?? liveModal.target.record
    : null;
  const refresh = () => queryClient.invalidateQueries();

  const siteOptions = (sites.data ?? []).map((item) => ({ value: String(item.id), label: `${item.code}, ${item.name}` }));
  const rows = cameras.data?.filter(
    (camera) =>
      (site === ALL || String(camera.site) === site) &&
      (role === ALL || camera.camera_role === role) &&
      (state === ALL || camera.is_active === (state === "active"))
  );

  async function setActive(camera: CameraInfo, active: boolean) {
    await send("PATCH", `/cameras/${camera.id}/`, { is_active: active });
    toast.success(
      active ? tr("Caméra réactivée", "Camera reactivated") : tr("Caméra désactivée", "Camera disabled"),
      { description: camera.name }
    );
    void refresh();
  }

  const columns: Column<CameraInfo>[] = [
    {
      key: "name",
      header: tr("Caméra", "Camera"),
      sort: (camera) => camera.name,
      cell: (camera) => (
        <RowTitle
          title={camera.name}
          subtitle={`${camera.code} · ${translateCameraRole(camera.camera_role, camera.camera_role_display, locale)}`}
          onClick={() => form.show(camera)}
        />
      ),
    },
    {
      key: "site",
      header: tr("Site", "Site"),
      sort: (camera) => camera.site_name ?? "",
      cell: (camera) =>
        camera.site_name ? (
          <div className="min-w-0 max-w-44">
            <span className="block truncate">{camera.site_name}</span>
            <span className="block truncate text-xs text-muted-foreground">{camera.region_name}</span>
          </div>
        ) : (
          tr("Sans site", "No site")
        ),
    },
    {
      key: "infractions",
      header: tr("Infractions", "Violations"),
      cell: (camera) => (
        <span className="block max-w-44 text-xs text-muted-foreground">
          {camera.infraction_types.length
            ? camera.infraction_types
                .map((item) => translateInfractionShort(item.code, item.short_label, locale))
                .join(", ")
            : tr("Aucune", "None")}
        </span>
      ),
    },
    {
      key: "light",
      header: tr("Zones", "Zones"),
      sort: (camera) => (hasZones(camera.roi_config) ? 0 : 1),
      cell: (camera) => (
        <Button size="sm" render={<Link href={`/cameras/${camera.id}/feu-rouge`} />}>
          <TrafficCone />
          {hasZones(camera.roi_config) ? tr("Modifier", "Edit") : tr("Tracer", "Draw")}
        </Button>
      ),
    },
    {
      key: "state",
      header: tr("État", "Status"),
      sort: (camera) => (camera.is_active ? 0 : 1),
      cell: (camera) =>
        camera.is_active ? (
          <Status tone="ok">{tr("Active", "Active")}</Status>
        ) : (
          <Status tone="off">{tr("Désactivée", "Disabled")}</Status>
        ),
    },
    {
      key: "live",
      header: tr("Direct", "Live"),
      sort: (camera) => (camera.stream_status === "ONLINE" ? 0 : camera.live_monitoring_enabled ? 1 : 2),
      cell: (camera) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {camera.live_monitoring_enabled ? (
            <Status tone={streamStatusTone(camera.stream_status)}>
              {translateStreamStatus(
                camera.stream_status,
                camera.stream_status_display || camera.stream_status,
                locale
              )}
            </Status>
          ) : null}
          <Button size="sm" onClick={() => liveModal.show(camera)}>
            <Radio />
            {tr("Direct", "Live")}
          </Button>
        </div>
      ),
    },
  ];

  const createButton = (
    <Button variant="primary" onClick={() => form.show(null)}>
      <Plus />
      {tr("Nouvelle caméra", "New camera")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={tr("Caméras", "Cameras")}
        description={tr(
          "Une caméra désactivée garde ses dossiers, mais n'accepte plus de nouvelle vidéo à analyser.",
          "A disabled camera keeps its existing cases, but no longer accepts new videos for analysis."
        )}
      >
        {createButton}
      </PageHeader>

      <DataTable
        rows={rows}
        error={cameras.error}
        onRetry={() => void cameras.refetch()}
        columns={columns}
        rowKey={(camera) => camera.id}
        rowLabel={(camera) => camera.name}
        searchText={(camera) =>
          `${camera.name} ${camera.code} ${camera.site_name ?? ""} ${camera.site_code ?? ""} ${camera.region_name ?? ""} ${camera.address_label}`
        }
        searchPlaceholder={tr("Rechercher une caméra", "Search cameras")}
        filtered={site !== ALL || role !== ALL || state !== ALL}
        onResetFilters={() => {
          setSite(ALL);
          setRole(ALL);
          setState(ALL);
        }}
        filters={
          <>
            <FilterSelect
              label={tr("Site", "Site")}
              allLabel={tr("Tous les sites", "All sites")}
              value={site}
              onChange={setSite}
              options={siteOptions}
            />
            <FilterSelect
              label={tr("Orientation / Montage", "Orientation / Mount")}
              allLabel={tr("Tous les montages", "All mounts")}
              value={role}
              onChange={setRole}
              options={cameraRoleOptions}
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
        actions={(camera) => [
          { value: "live", label: tr("Voir le direct", "Watch live"), icon: <Radio />, onSelect: () => liveModal.show(camera) },
          { value: "page", label: tr("Page caméra", "Camera page"), icon: <ExternalLink />, onSelect: () => router.push(`/cameras/${camera.id}`) },
          { value: "light", label: tr("Tracer les zones", "Draw zones"), icon: <TrafficCone />, onSelect: () => router.push(`/cameras/${camera.id}/feu-rouge`) },
          { value: "edit", label: tr("Modifier", "Edit"), icon: <Pencil />, onSelect: () => form.show(camera) },
          {
            value: "toggle",
            label: camera.is_active ? tr("Désactiver", "Disable") : tr("Réactiver", "Reactivate"),
            icon: <Power />,
            onSelect: () =>
              camera.is_active
                ? confirm({
                    title: tr("Désactiver cette caméra ?", "Disable this camera?"),
                    description: tr(
                      `« ${camera.name} » n'acceptera plus de nouvelle vidéo. Ses dossiers restent consultables.`,
                      `"${camera.name}" will no longer accept new videos. Existing cases remain accessible.`
                    ),
                    actionLabel: tr("Désactiver", "Disable"),
                    run: () => setActive(camera, false),
                  })
                : void setActive(camera, true).catch((error: Error) =>
                    toast.error(tr("La caméra n'a pas été réactivée", "Could not reactivate camera"), {
                      description: error.message,
                    })
                  ),
          },
          {
            value: "delete",
            label: tr("Supprimer", "Delete"),
            icon: <Trash2 />,
            destructive: true,
            onSelect: () =>
              confirm({
                title: tr("Supprimer cette caméra ?", "Delete this camera?"),
                description: tr(
                  `« ${camera.name} » sera supprimée définitivement. Une caméra qui a des vidéos ou des dossiers ne peut pas être supprimée : désactivez-la.`,
                  `"${camera.name}" will be permanently deleted. A camera with videos or cases cannot be deleted: disable it instead.`
                ),
                actionLabel: tr("Supprimer", "Delete"),
                destructive: true,
                run: async () => {
                  await send("DELETE", `/cameras/${camera.id}/`);
                  toast.success(tr("Caméra supprimée", "Camera deleted"), { description: camera.name });
                  void refresh();
                },
              }),
          },
        ]}
        emptyTitle={tr("Aucune caméra", "No cameras")}
        emptyDescription={tr(
          "Ajoutez une caméra à un site pour pouvoir analyser ses vidéos.",
          "Add a camera to a site to start analyzing its videos."
        )}
        emptyAction={createButton}
      />

      <FormDialog
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing ? editing.name : tr("Nouvelle caméra", "New camera")}
        submitLabel={editing ? tr("Enregistrer", "Save") : tr("Créer la caméra", "Create camera")}
        width={620}
        fields={["code", "name", "site", "camera_role", "direction", "fps_nominal", "address_label", "stream_url"]}
        initial={{
          code: editing?.code ?? "",
          name: editing?.name ?? "",
          site: editing?.site ? String(editing.site) : "",
          camera_role: editing?.camera_role ?? "REAR_PLATE",
          direction: editing?.direction ?? "",
          fps_nominal: String(editing?.fps_nominal ?? 25),
          address_label: editing?.address_label ?? "",
          stream_url: editing?.stream_url ?? "",
          infraction_type_codes: editing?.infraction_types.map((item) => item.code) ?? [],
        }}
        onSubmit={async (values) => {
          const chosen = sites.data?.find((item) => String(item.id) === values.site);
          await send(editing ? "PATCH" : "POST", editing ? `/cameras/${editing.id}/` : "/cameras/", {
            ...values,
            site: Number(values.site),
            fps_nominal: Number(values.fps_nominal),
            address_label: values.address_label.trim() || chosen?.address_label,
          });
          toast.success(
            editing ? tr("Caméra modifiée", "Camera updated") : tr("Caméra créée", "Camera created"),
            { description: values.name }
          );
          void refresh();
        }}
      >
        {({ values, errors, set }) => (
          <>
            <TextField name="code" label={tr("Code", "Code")} required maxLength={32} placeholder="CAM-BKO-07" spellCheck={false} value={values.code} onChange={(v) => set("code", v)} error={errors.code} />
            <SelectField name="site" label={tr("Site", "Site")} required value={values.site} onChange={(v) => set("site", v)} options={siteOptions} error={errors.site} />
            <TextField className="sm:col-span-2" name="name" label={tr("Nom", "Name")} required maxLength={140} value={values.name} onChange={(v) => set("name", v)} error={errors.name} />
            <SelectField
              name="camera_role"
              label={tr("Orientation / Montage", "Orientation / Mount")}
              required
              hint={tr(
                "Pré-sélectionne les infractions compatibles sans limiter le choix.",
                "Pre-selects compatible violations without restricting your choice."
              )}
              value={values.camera_role}
              onChange={(v) => {
                set("camera_role", v);
                if (!editing && ROLE_DEFAULT_INFRACTIONS[v]) {
                  // Never pre-select what the AI does not detect yet.
                  const ready = infractions.data?.filter((item) => !isComing(item)).map((item) => item.code) ?? [];
                  set("infraction_type_codes", ROLE_DEFAULT_INFRACTIONS[v].filter((code) => ready.includes(code)));
                }
              }}
              options={cameraRoleOptions}
              error={errors.camera_role}
            />
            <TextField name="direction" label={tr("Sens filmé", "Direction filmed")} maxLength={100} placeholder={tr("Sud-Nord", "South-North")} value={values.direction} onChange={(v) => set("direction", v)} error={errors.direction} />
            <TextField name="fps_nominal" label={tr("Images par seconde", "Frames per second")} required type="number" min={1} max={120} step="any" value={values.fps_nominal} onChange={(v) => set("fps_nominal", v)} error={errors.fps_nominal} />
            <TextField
              name="stream_url"
              label={tr("Adresse du flux", "Stream URL")}
              maxLength={500}
              placeholder="http://192.168.1.25:8080/video"
              spellCheck={false}
              hint={tr(
                "RTSP, HTTP MJPEG (IP Webcam, DroidCam, iPhone) ou loop://vidéo.mp4 pour tester.",
                "RTSP, HTTP MJPEG (IP Webcam, DroidCam, iPhone), or loop://video.mp4 for testing."
              )}
              value={values.stream_url}
              onChange={(v) => set("stream_url", v)}
              error={errors.stream_url}
            />
            <TextField
              className="sm:col-span-2"
              name="address_label"
              label={tr("Adresse ou repère", "Address or landmark")}
              maxLength={200}
              hint={tr("Laissez vide pour reprendre l'adresse du site.", "Leave empty to use the site's address.")}
              value={values.address_label}
              onChange={(v) => set("address_label", v)}
              error={errors.address_label}
            />
            <FieldSet className="gap-1 sm:col-span-2">
              <FieldLegend className="pb-1 text-[13px] font-medium">
                {tr("Infractions surveillées", "Monitored violations")}
              </FieldLegend>
              <div className="grid w-full gap-x-4 sm:grid-cols-2">
                {infractions.data?.filter((item) => item.is_active || values.infraction_type_codes.includes(item.code)).map((item) => (
                  <label key={item.code} className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[13px]">
                    <Checkbox
                      checked={values.infraction_type_codes.includes(item.code)}
                      onCheckedChange={(checked) =>
                        set(
                          "infraction_type_codes",
                          checked === true
                            ? [...values.infraction_type_codes, item.code]
                            : values.infraction_type_codes.filter((code) => code !== item.code)
                        )
                      }
                    />
                    {translateInfractionShort(item.code, item.short_label, locale)}
                    {!item.is_active ? (
                      <span className="text-muted-foreground">{tr("(désactivée)", "(disabled)")}</span>
                    ) : isComing(item) ? (
                      <span className="text-muted-foreground">{tr("(à venir)", "(coming soon)")}</span>
                    ) : null}
                  </label>
                ))}
              </div>
            </FieldSet>
          </>
        )}
      </FormDialog>
      <CameraLiveModal
        open={liveModal.target.open}
        onOpenChange={liveModal.setOpen}
        camera={liveCamera}
        onRefresh={() => void refresh()}
      />
      {confirmDialog}
    </>
  );
}
