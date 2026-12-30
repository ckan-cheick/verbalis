"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Maximize2, Minimize2, Play, Radio, Settings2, Square } from "lucide-react";
import { ALL, FilterSelect, SelectField, TextField } from "@/components/admin/fields";
import { useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { CameraLiveModal } from "@/components/camera-live-modal";
import { DossierStatus, Notice, Plate, Thumbnail } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/keyframery/dialog";
import { SegmentedControl, SegmentedControlItem } from "@/components/keyframery/segmented-control";
import { toast } from "@/components/keyframery/toast";
import { CameraWallTile, DEMO_MULTI_URLS } from "@/components/video-wall";
import { send, useRegions } from "@/lib/admin";
import { API_URL, apiFetch, CameraInfo, DossierListItem, getStoredUser, hasAnyPermission } from "@/lib/api";
import { cn, formatDate } from "@/lib/utils";

type GridLayout = "2x2" | "3x2" | "4x2";

const GRID_CLASSES: Record<GridLayout, string> = {
  "2x2": "grid-cols-1 md:grid-cols-2",
  "3x2": "grid-cols-1 md:grid-cols-2 xl:grid-cols-3",
  "4x2": "grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4",
};

export default function VideoWallPage() {
  const queryClient = useQueryClient();
  const user = getStoredUser();
  const isAdmin = hasAnyPermission(user, ["cameras:stream", "cameras:manage"]);
  const wallRef = useRef<HTMLDivElement>(null);

  const [grid, setGrid] = useState<GridLayout>("3x2");
  const [region, setRegion] = useState(ALL);
  const [liveOnly, setLiveOnly] = useState(false);
  const [showFeed, setShowFeed] = useState(true);
  const [isProjection, setIsProjection] = useState(false);
  const [clock, setClock] = useState("");
  const [busyIds, setBusyIds] = useState<Record<number, boolean>>({});
  const [bulkBusy, setBulkBusy] = useState(false);
  const [sseState, setSseState] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [liveEventsCount, setLiveEventsCount] = useState(0);
  const [configOpen, setConfigOpen] = useState(false);
  const [configCamId, setConfigCamId] = useState("");
  const [configUrl, setConfigUrl] = useState(DEMO_MULTI_URLS[0]);
  const [configBusy, setConfigBusy] = useState(false);
  const modal = useDialogTarget<CameraInfo>();

  const regions = useRegions();
  const camerasQuery = useQuery<CameraInfo[], Error>({
    queryKey: ["cameras", "all"],
    queryFn: () => apiFetch("/cameras/"),
    refetchInterval: (query) =>
      query.state.data?.some((cam) => cam.live_monitoring_enabled) ? 2500 : 10_000,
  });

  const cameras = camerasQuery.data ?? [];
  const anyLive = cameras.some((cam) => cam.live_monitoring_enabled);

  const dossiersQuery = useQuery<{ results: DossierListItem[] }, Error>({
    queryKey: ["dossiers", "latest"],
    queryFn: () => apiFetch("/dossiers/?page_size=8"),
    refetchInterval: anyLive ? 5000 : 15_000,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["cameras"] });
    void queryClient.invalidateQueries({ queryKey: ["dossiers"] });
  };

  useEffect(() => {
    const updateClock = () => {
      setClock(
        new Intl.DateTimeFormat("fr-FR", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(new Date())
      );
    };
    updateClock();
    const id = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (document.fullscreenElement === wallRef.current) {
        setIsProjection(true);
      } else if (!document.fullscreenElement) {
        setIsProjection(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Real-time Server-Sent Events (SSE) subscription for camera status & live dossiers
  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let retryTimer: number | undefined;
    let lastSince = new Date().toISOString();

    const connect = async () => {
      if (closed) return;
      try {
        const { ticket } = await apiFetch<{ ticket: string }>("/live/stream-token/", { method: "POST" });
        if (closed) return;
        const url = `${API_URL}/live/events/?ticket=${encodeURIComponent(ticket)}&since=${encodeURIComponent(lastSince)}`;
        source = new EventSource(url);

        source.addEventListener("connected", () => {
          if (!closed) setSseState("connected");
        });
        source.addEventListener("camera_update", () => {
          if (!closed) void queryClient.invalidateQueries({ queryKey: ["cameras"] });
        });
        source.addEventListener("new_dossier", (ev) => {
          if (closed) return;
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as {
              reference: string;
              display_plate: string;
              camera_code: string;
              created_at?: string;
            };
            if (payload.created_at) lastSince = payload.created_at;
            setLiveEventsCount((c) => c + 1);
            toast.success("Nouveau signalement en direct", {
              description: `${payload.reference} · ${payload.display_plate} (${payload.camera_code})`,
            });
          } catch {
            // ignore malformed event payload
          }
          void queryClient.invalidateQueries({ queryKey: ["dossiers"] });
        });
        source.addEventListener("reconnect", (ev) => {
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as { since?: string };
            if (payload.since) lastSince = payload.since;
          } catch {
            // keep lastSince
          }
          source?.close();
          if (!closed) {
            setSseState("reconnecting");
            retryTimer = window.setTimeout(() => void connect(), 800);
          }
        });
        source.onerror = () => {
          source?.close();
          if (!closed) {
            setSseState("reconnecting");
            retryTimer = window.setTimeout(() => void connect(), 4000);
          }
        };
      } catch {
        if (!closed) {
          setSseState("reconnecting");
          retryTimer = window.setTimeout(() => void connect(), 6000);
        }
      }
    };

    void connect();
    return () => {
      closed = true;
      source?.close();
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [queryClient]);

  async function saveStreamConfig(event: React.FormEvent) {
    event.preventDefault();
    const camId = Number(configCamId || cameras[0]?.id);
    if (!camId || !configUrl.trim()) return;
    setConfigBusy(true);
    try {
      await send("PATCH", `/cameras/${camId}/`, {
        stream_url: configUrl.trim(),
        live_monitoring_enabled: true,
      });
      toast.success("Flux configuré et démarré", { description: configUrl.trim() });
      setConfigOpen(false);
      refresh();
    } catch (err) {
      toast.error("Configuration refusée", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setConfigBusy(false);
    }
  }

  async function toggleProjection() {
    const el = wallRef.current;
    if (isProjection) {
      if (document.fullscreenElement === el) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
      setIsProjection(false);
      return;
    }
    setIsProjection(true);
    if (el?.requestFullscreen) {
      try {
        await el.requestFullscreen();
      } catch {
        // Fallback: stay in CSS theater overlay mode
      }
    }
  }

  async function toggleCameraLive(camera: CameraInfo, enable: boolean) {
    setBusyIds((prev) => ({ ...prev, [camera.id]: true }));
    try {
      const idx = Math.max(0, cameras.findIndex((c) => c.id === camera.id));
      const fallbackUrl = DEMO_MULTI_URLS[idx % DEMO_MULTI_URLS.length];
      const payload = enable
        ? {
            stream_url: camera.stream_url || fallbackUrl,
            live_monitoring_enabled: true,
          }
        : { live_monitoring_enabled: false };
      await send("PATCH", `/cameras/${camera.id}/`, payload);
      toast.success(enable ? "Flux direct démarré" : "Flux direct arrêté", {
        description: camera.code,
      });
      refresh();
    } catch (err) {
      toast.error("Action refusée", {
        description: err instanceof Error ? err.message : "Erreur lors de la mise à jour du flux.",
      });
    } finally {
      setBusyIds((prev) => ({ ...prev, [camera.id]: false }));
    }
  }

  async function startMultiDemo() {
    const targets = cameras.filter((cam) => cam.is_active).slice(0, 4);
    if (targets.length === 0) {
      toast.error("Aucune caméra active", {
        description: "Activez d'abord des caméras dans Administration.",
      });
      return;
    }
    setBulkBusy(true);
    try {
      for (const [idx, cam] of targets.entries()) {
        await send("PATCH", `/cameras/${cam.id}/`, {
          stream_url: cam.stream_url || DEMO_MULTI_URLS[idx % DEMO_MULTI_URLS.length],
          live_monitoring_enabled: true,
        });
      }
      toast.success("Démo multi-caméras lancée", {
        description: `${targets.length} flux activés — connexion IA en cours.`,
      });
      refresh();
    } catch (err) {
      toast.error("Démarrage incomplet", {
        description: err instanceof Error ? err.message : "Certains flux n'ont pas pu démarrer.",
      });
    } finally {
      setBulkBusy(false);
    }
  }

  async function stopAllStreams() {
    const active = cameras.filter((cam) => cam.live_monitoring_enabled);
    if (active.length === 0) return;
    setBulkBusy(true);
    try {
      for (const cam of active) {
        await send("PATCH", `/cameras/${cam.id}/`, {
          live_monitoring_enabled: false,
        });
      }
      toast.success("Tous les flux ont été arrêtés", {
        description: `${active.length} caméra(s) mise(s) en veille.`,
      });
      refresh();
    } catch (err) {
      toast.error("Arrêt incomplet", {
        description: err instanceof Error ? err.message : "Erreur réseau.",
      });
    } finally {
      setBulkBusy(false);
    }
  }

  const visibleCameras = useMemo(
    () =>
      cameras.filter(
        (cam) =>
          (region === ALL || cam.region_pcode === region) &&
          (!liveOnly || cam.live_monitoring_enabled || cam.stream_status === "ONLINE")
      ),
    [cameras, liveOnly, region]
  );

  const onlineCount = cameras.filter((cam) => cam.stream_status === "ONLINE").length;
  const enabledCount = cameras.filter((cam) => cam.live_monitoring_enabled).length;
  const latestDossiers = dossiersQuery.data?.results ?? [];
  const regionOptions = (regions.data?.geojson.features ?? []).map(({ properties }) => ({
    value: properties.pcode,
    label: properties.name,
  }));
  const liveModalCamera = modal.target.record
    ? cameras.find((cam) => cam.id === modal.target.record?.id) ?? modal.target.record
    : null;

  const gridSwitcher = (
    <SegmentedControl
      aria-label="Disposition de la mosaïque"
      value={grid}
      onValueChange={(next) => next && setGrid(next as GridLayout)}
    >
      <SegmentedControlItem value="2x2">2×2</SegmentedControlItem>
      <SegmentedControlItem value="3x2">3×2</SegmentedControlItem>
      <SegmentedControlItem value="4x2">4×2</SegmentedControlItem>
    </SegmentedControl>
  );

  return (
    <>
      {!isProjection ? (
        <PageHeader
          title="Mur vidéo"
          description="Tous les flux caméras en direct côte à côte. L'IA signale uniquement : aucune sanction automatique."
        >
          {isAdmin ? (
            <>
              <Button
                onClick={() => {
                  if (!configCamId && cameras[0]) setConfigCamId(String(cameras[0].id));
                  setConfigOpen(true);
                }}
              >
                <Settings2 />
                Configurer un flux
              </Button>
              <Button disabled={bulkBusy} onClick={() => void startMultiDemo()}>
                <Play />
                Démo multi-caméras
              </Button>
              {enabledCount > 0 ? (
                <Button variant="destructive" disabled={bulkBusy} onClick={() => void stopAllStreams()}>
                  <Square />
                  Tout arrêter ({enabledCount})
                </Button>
              ) : null}
            </>
          ) : null}
          <Button variant="primary" onClick={() => void toggleProjection()}>
            <Maximize2 />
            Mode écran géant
          </Button>
        </PageHeader>
      ) : null}

      <div
        ref={wallRef}
        className={cn(
          isProjection
            ? "fixed inset-0 z-50 flex h-dvh flex-col overflow-hidden bg-slate-950 p-4 text-slate-100"
            : "space-y-4"
        )}
      >
        {isProjection ? (
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold tracking-wide text-white">
                <Radio className={cn("size-4", onlineCount > 0 ? "animate-pulse text-emerald-400" : "text-slate-400")} />
                VERBALIS · MUR VIDÉO EN DIRECT
              </div>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs tabular-nums text-emerald-300">
                {onlineCount} / {visibleCameras.length} en ligne
              </span>
              <span className="text-xs tabular-nums text-slate-400">{clock}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {gridSwitcher}
              <Button size="sm" onClick={() => setShowFeed((prev) => !prev)}>
                <Bell />
                {showFeed ? "Masquer alertes" : "Alertes"}
              </Button>
              <Button size="sm" variant="primary" onClick={() => void toggleProjection()}>
                <Minimize2 />
                Quitter l&apos;écran géant
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {gridSwitcher}
              <FilterSelect
                label="Région"
                allLabel="Toutes les régions"
                value={region}
                onChange={setRegion}
                options={regionOptions}
              />
              <Button
                size="sm"
                variant={liveOnly ? "primary" : "default"}
                onClick={() => setLiveOnly((prev) => !prev)}
              >
                <Radio />
                En ligne uniquement
              </Button>
              <Button
                size="sm"
                variant={showFeed ? "default" : "ghost"}
                onClick={() => setShowFeed((prev) => !prev)}
              >
                <Bell />
                Fil d&apos;alertes
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <Status tone={sseState === "connected" ? "ok" : "warning"}>
                {sseState === "connected"
                  ? liveEventsCount > 0
                    ? `Temps réel SSE (+${liveEventsCount})`
                    : "Temps réel SSE"
                  : "Reconnexion…"}
              </Status>
              <Status tone={onlineCount > 0 ? "ok" : enabledCount > 0 ? "warning" : "off"}>
                <span className="tabular-nums">
                  {onlineCount} en ligne · {enabledCount} {enabledCount > 1 ? "activées" : "activée"}
                </span>
              </Status>
              <span className="hidden tabular-nums sm:inline">{clock}</span>
            </div>
          </div>
        )}

        <div
          className={cn(
            "grid items-start gap-4",
            isProjection && "min-h-0 flex-1 overflow-y-auto",
            showFeed ? "lg:grid-cols-[minmax(0,1fr)_19rem]" : "grid-cols-1"
          )}
        >
          {visibleCameras.length === 0 ? (
            <Notice className={isProjection ? "bg-slate-900 text-slate-200" : undefined}>
              {liveOnly
                ? "Aucune caméra en ligne pour le moment. Désactivez le filtre « En ligne uniquement » ou démarrez un flux."
                : "Aucune caméra disponible pour ce filtre."}
            </Notice>
          ) : (
            <div className={cn("grid gap-3", GRID_CLASSES[grid])}>
              {visibleCameras.map((camera) => (
                <CameraWallTile
                  key={camera.id}
                  camera={camera}
                  isAdmin={isAdmin}
                  busy={Boolean(busyIds[camera.id] || bulkBusy)}
                  onExpand={(cam) => modal.show(cam)}
                  onToggleLive={(cam, enable) => void toggleCameraLive(cam, enable)}
                />
              ))}
            </div>
          )}

          {showFeed ? (
            <aside
              className={cn(
                "overflow-hidden rounded-lg border",
                isProjection
                  ? "border-slate-800 bg-slate-900 text-slate-100"
                  : "bg-background text-foreground"
              )}
            >
              <div
                className={cn(
                  "flex items-center justify-between border-b px-3.5 py-2.5",
                  isProjection ? "border-slate-800" : ""
                )}
              >
                <h2 className="text-[13px] font-semibold">Fil d&apos;alertes en direct</h2>
                <Link
                  href="/"
                  className={cn(
                    "text-xs hover:underline",
                    isProjection ? "text-emerald-400" : "text-primary"
                  )}
                >
                  Tout voir
                </Link>
              </div>
              {latestDossiers.length === 0 ? (
                <p className="p-4 text-xs text-muted-foreground">Aucun signalement récent.</p>
              ) : (
                <ul className={cn("max-h-[70vh] divide-y overflow-y-auto text-xs", isProjection && "divide-slate-800")}>
                  {latestDossiers.map((dossier) => (
                    <li
                      key={dossier.id}
                      className={cn(
                        "flex items-start gap-2.5 px-3 py-2.5",
                        isProjection ? "hover:bg-slate-800/60" : "hover:bg-muted/40"
                      )}
                    >
                      <Thumbnail src={dossier.thumbnail_url} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <Link
                            href={`/dossiers/${dossier.id}`}
                            className="truncate font-medium hover:underline"
                          >
                            {dossier.reference}
                          </Link>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {dossier.camera_code}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Plate>{dossier.display_plate}</Plate>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                          <DossierStatus status={dossier.status} label={dossier.status_display} />
                          <span className="tabular-nums">{formatDate(dossier.event_timestamp)}</span>
                        </div>
                        {dossier.plate_match_status === "EXACT" && dossier.document_alerts?.length > 0 ? (
                          <div className="text-[11px]">
                            <Status tone="danger">
                              {dossier.document_alerts.length} doc non conforme
                            </Status>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </aside>
          ) : null}
        </div>
      </div>

      <CameraLiveModal
        open={modal.target.open}
        onOpenChange={modal.setOpen}
        camera={liveModalCamera}
        onRefresh={refresh}
      />

      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogBackdrop />
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Configurer un flux en direct</DialogTitle>
            <DialogDescription>
              Branchez un flux RTSP, une caméra IP HTTP/MJPEG ou une vidéo de démonstration en boucle sur une caméra.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void saveStreamConfig(e)} className="mt-4 space-y-4">
            <SelectField
              name="camera_id"
              label="Caméra"
              value={configCamId || String(cameras[0]?.id ?? "")}
              onChange={setConfigCamId}
              options={cameras.map((c) => ({ value: String(c.id), label: `${c.code} — ${c.name}` }))}
            />
            <TextField
              name="stream_url"
              label="URL du flux (rtsp://, http://, loop://)"
              required
              value={configUrl}
              onChange={setConfigUrl}
              placeholder="rtsp://192.168.1.25:554/stream1"
              hint="Exemple téléphone IP Webcam : http://192.168.1.40:8080/video"
            />
            <div className="flex flex-wrap gap-1.5">
              {DEMO_MULTI_URLS.slice(0, 3).map((url) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setConfigUrl(url)}
                  className="cursor-pointer rounded-md border border-border bg-muted/60 px-2 py-1 text-[11px] hover:bg-accent"
                >
                  {url.replace("loop://", "Démo : ")}
                </button>
              ))}
            </div>
            <DialogFooter>
              <DialogClose render={<Button />}>Annuler</DialogClose>
              <Button type="submit" variant="primary" disabled={configBusy}>
                {configBusy ? "Démarrage…" : "Enregistrer et démarrer"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
