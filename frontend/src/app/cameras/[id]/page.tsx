"use client";

import React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Settings2, TrafficCone } from "lucide-react";
import { SelectField } from "@/components/admin/fields";
import { Status } from "@/components/admin/status";
import { CameraLivePlayer } from "@/components/camera-live-modal";
import { DetailList, DossierStatus, Notice, Panel, Plate, Tag, Thumbnail } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Skeleton } from "@/components/keyframery/skeleton";
import { useCameras } from "@/lib/admin";
import { apiFetch, CameraInfo, DossierListItem, getStoredUser, hasPermission } from "@/lib/api";
import { formatDate, formatPct } from "@/lib/utils";

export default function CameraDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const user = getStoredUser();
  const isAdmin = hasPermission(user, "cameras:manage");
  const allCameras = useCameras();

  const cameraQuery = useQuery<CameraInfo, Error>({
    queryKey: ["camera", id],
    queryFn: () => apiFetch(`/cameras/${id}/`),
    refetchInterval: (query) => (query.state.data?.live_monitoring_enabled ? 3000 : false),
  });

  const camera = cameraQuery.data;

  const dossiersQuery = useQuery<{ count: number; results: DossierListItem[] }, Error>({
    queryKey: ["dossiers", "camera", id],
    queryFn: () => apiFetch(`/dossiers/?page_size=10&camera=${encodeURIComponent(id)}`),
    refetchInterval: camera?.live_monitoring_enabled ? 5000 : 15_000,
    enabled: Boolean(id),
  });

  const refresh = () => {
    void cameraQuery.refetch();
    void allCameras.refetch();
    void dossiersQuery.refetch();
  };

  const back = (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <Link
        href="/cameras"
        className="inline-flex items-center gap-1.5 rounded text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-3.5" />
        Territoire et caméras
      </Link>
      {isAdmin ? (
        <Link
          href="/admin/cameras"
          className="inline-flex items-center gap-1.5 rounded text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Settings2 className="size-3.5" />
          Administration des caméras
        </Link>
      ) : null}
    </div>
  );

  if (!camera) {
    return (
      <>
        {back}
        {cameraQuery.error ? (
          <div role="alert" className="rounded-lg border p-6 text-sm">
            <p className="font-medium">La caméra n&apos;a pas pu être chargée.</p>
            <p className="mt-1 mb-4 text-muted-foreground">{cameraQuery.error.message}</p>
            <Button onClick={() => void cameraQuery.refetch()}>Réessayer</Button>
          </div>
        ) : (
          <div aria-busy className="space-y-4">
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-96 rounded-lg" />
          </div>
        )}
      </>
    );
  }

  const cameraOptions = (allCameras.data ?? []).map((item) => ({
    value: String(item.id),
    label: `${item.code} — ${item.name}`,
  }));
  const recentDossiers = dossiersQuery.data?.results ?? [];

  return (
    <>
      {back}

      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight">{camera.code}</h1>
            <Status tone={camera.is_active ? "ok" : "off"}>
              {camera.is_active ? "Active" : "Désactivée"}
            </Status>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {camera.name}
            {camera.site_name ? ` · ${camera.site_name}` : ""}
            {camera.region_name ? ` (${camera.region_name})` : ""}
          </p>
        </div>

        <div className="flex w-full flex-wrap items-end gap-3 sm:w-auto">
          {isAdmin ? (
            <Button render={<Link href={`/cameras/${camera.id}/feu-rouge`} />}>
              <TrafficCone />
              Tracer le feu rouge
            </Button>
          ) : null}
          {cameraOptions.length > 1 ? (
            <div className="w-full sm:w-72">
              <SelectField
                name="switch_camera"
                label="Changer de caméra"
                value={String(camera.id)}
                onChange={(nextId) => {
                  if (nextId && nextId !== String(camera.id)) {
                    router.push(`/cameras/${nextId}`);
                  }
                }}
                options={cameraOptions}
              />
            </div>
          ) : null}
        </div>
      </div>

      <CameraLivePlayer camera={camera} onRefresh={refresh} />

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Panel
          title="Dossiers récents de cette caméra"
          description="L'IA signale uniquement : chaque dossier est vérifié manuellement par un agent."
          flush
        >
          {recentDossiers.length === 0 ? (
            <div className="p-4">
              <Notice>Aucun dossier enregistré pour cette caméra pour le moment.</Notice>
            </div>
          ) : (
            <ul className="divide-y text-[13px]">
              {recentDossiers.map((dossier) => (
                <li
                  key={dossier.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-muted/40"
                >
                  <Thumbnail src={dossier.thumbnail_url} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <Link
                        href={`/dossiers/${dossier.id}`}
                        className="font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {dossier.reference}
                      </Link>
                      <DossierStatus status={dossier.status} label={dossier.status_display} />
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {dossier.infraction_type_label || dossier.category_display} ·{" "}
                      {formatDate(dossier.event_timestamp)} · Score IA {formatPct(dossier.helmet_no_helmet_score)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <Plate>{dossier.display_plate}</Plate>
                    {dossier.plate_match_status === "EXACT" && dossier.document_alerts?.length > 0 ? (
                      <span className="mt-1 block text-xs whitespace-nowrap">
                        <Status tone="danger">
                          {dossier.document_alerts.length} doc{dossier.document_alerts.length > 1 ? "s" : ""} non conforme{dossier.document_alerts.length > 1 ? "s" : ""}
                        </Status>
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Informations techniques">
          <DetailList
            items={[
              { label: "Site", value: camera.site_name || "Sans site" },
              {
                label: "Localisation",
                value:
                  [camera.region_name, camera.circonscription_name, camera.locality_label]
                    .filter(Boolean)
                    .join(", ") || "—",
              },
              { label: "Adresse", value: camera.address_label || "—" },
              { label: "Montage", value: camera.camera_role_display },
              { label: "Sens filmé", value: camera.direction || "—" },
              { label: "Cadence nominale", value: `${camera.fps_nominal} images/s` },
              {
                label: "Coordonnées GPS",
                value: `${camera.latitude.toFixed(5)}, ${camera.longitude.toFixed(5)}`,
              },
              {
                label: "Flux configuré",
                value: (
                  <span className="font-mono text-xs break-all">
                    {camera.stream_url || "Non configuré"}
                  </span>
                ),
              },
              {
                label: "Infractions",
                value: camera.infraction_types.length ? (
                  <span className="flex flex-wrap gap-1">
                    {camera.infraction_types.map((inf) => (
                      <Tag key={inf.code}>{inf.short_label}</Tag>
                    ))}
                  </span>
                ) : (
                  "Aucune"
                ),
              },
            ]}
          />
        </Panel>
      </div>
    </>
  );
}
