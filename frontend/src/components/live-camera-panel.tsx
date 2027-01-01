"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Play, Radio, Smartphone, Square } from "lucide-react";
import { SelectField, TextField } from "@/components/admin/fields";
import { Status } from "@/components/admin/status";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { useI18n } from "@/components/i18n-provider";
import { send } from "@/lib/admin";
import { CameraInfo, getStoredUser, hasAnyPermission } from "@/lib/api";
import { translateStreamStatus } from "@/lib/i18n";

const DEMO_LOOP_URL = "loop://01_bamako_sans_casque_nominal.mp4";

function statusTone(status: CameraInfo["stream_status"]): "ok" | "warning" | "danger" | "off" {
  switch (status) {
    case "ONLINE":
      return "ok";
    case "CONNECTING":
      return "warning";
    case "ERROR":
      return "danger";
    default:
      return "off";
  }
}

export function LiveCameraPanel({
  cameras,
  selectedCameraId,
  onSelectCamera,
  onRefresh,
}: {
  cameras: CameraInfo[];
  selectedCameraId: string;
  onSelectCamera: (cameraId: string) => void;
  onRefresh: () => void;
}) {
  const { locale, tr } = useI18n();
  const user = getStoredUser();
  const isAdmin = hasAnyPermission(user, ["cameras:stream", "cameras:manage"]);

  const activeCamera = useMemo(
    () => cameras.find((c) => String(c.id) === selectedCameraId) ?? cameras[0] ?? null,
    [cameras, selectedCameraId]
  );

  const [streamUrl, setStreamUrl] = useState(activeCamera?.stream_url ?? "");
  const [busy, setBusy] = useState(false);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [frameCount, setFrameCount] = useState(0);
  const prevUrlRef = useRef<string | null>(null);

  // Sync draft URL when switching camera
  useEffect(() => {
    setStreamUrl(activeCamera?.stream_url ?? "");
    setFrameSrc(null);
    setFrameCount(0);
  }, [activeCamera?.id]);

  // Poll camera status every 3s while live monitoring is enabled
  useEffect(() => {
    if (!activeCamera?.live_monitoring_enabled) return;
    const id = window.setInterval(() => {
      onRefresh();
    }, 3000);
    return () => window.clearInterval(id);
  }, [activeCamera?.live_monitoring_enabled, onRefresh]);

  // Double-buffered live JPEG preview (only once the worker has a frame ready)
  const canPollFrame =
    Boolean(activeCamera?.live_monitoring_enabled) &&
    Boolean(activeCamera?.live_frame_url) &&
    (activeCamera?.stream_status === "ONLINE" || Boolean(activeCamera?.last_frame_at));

  useEffect(() => {
    const baseUrl = activeCamera?.live_frame_url;
    if (!canPollFrame || !baseUrl) {
      return;
    }
    let cancelled = false;
    let timer: number | undefined;

    const loadNext = () => {
      if (cancelled) return;
      const img = new window.Image();
      const sep = baseUrl.includes("?") ? "&" : "?";
      const nextUrl = `${baseUrl}${sep}t=${Date.now()}`;
      img.onload = () => {
        if (cancelled) return;
        setFrameSrc(nextUrl);
        setFrameCount((n) => n + 1);
        prevUrlRef.current = nextUrl;
        timer = window.setTimeout(loadNext, 300);
      };
      img.onerror = () => {
        if (cancelled) return;
        timer = window.setTimeout(loadNext, 800);
      };
      img.src = nextUrl;
    };

    loadNext();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeCamera?.id, activeCamera?.live_frame_url, canPollFrame]);

  async function toggleLive(enable: boolean, overrideUrl?: string) {
    if (!activeCamera) return;
    const targetUrl = (overrideUrl ?? streamUrl).trim();
    if (enable && !targetUrl) {
      toast.error(tr("Adresse du flux manquante", "Missing stream URL"), {
        description: tr(
          "Saisissez l'URL IP Webcam / DroidCam / RTSP ou cliquez sur « Flux démo en boucle ».",
          'Enter an IP Webcam / DroidCam / RTSP URL or click "Looping demo stream".'
        ),
      });
      return;
    }
    setBusy(true);
    try {
      await send("PATCH", `/cameras/${activeCamera.id}/`, {
        stream_url: targetUrl,
        live_monitoring_enabled: enable,
      });
      if (overrideUrl !== undefined) {
        setStreamUrl(overrideUrl);
      }
      toast.success(enable ? tr("Flux direct activé", "Live stream enabled") : tr("Flux direct arrêté", "Live stream stopped"), {
        description: enable
          ? tr(`${activeCamera.code} — connexion du worker IA en cours.`, `${activeCamera.code} — AI worker connecting.`)
          : tr(`${activeCamera.code} — surveillance directe mise en pause.`, `${activeCamera.code} — live monitoring paused.`),
      });
      onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : tr("Impossible de mettre à jour le flux.", "Unable to update the stream.");
      toast.error(tr("Action refusée", "Action failed"), { description: msg });
    } finally {
      setBusy(false);
    }
  }

  const cameraOptions = cameras.map((c) => ({
    value: String(c.id),
    label: `${c.code} — ${c.name}`,
  }));

  if (!activeCamera) {
    return (
      <Notice>
        {tr(
          "Aucune caméra enregistrée. Ajoutez d'abord une caméra depuis Administration.",
          "No cameras registered. Add a camera from Administration first."
        )}
      </Notice>
    );
  }

  const liveStatus = activeCamera.stream_status ?? "IDLE";
  const isEnabled = Boolean(activeCamera.live_monitoring_enabled);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_23rem]">
      {/* Left: Live Video Preview */}
      <div className="overflow-hidden rounded-lg border bg-slate-950">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-4 py-2.5 text-xs text-slate-100">
          <div className="flex items-center gap-2 font-medium">
            <Radio className={isEnabled && liveStatus === "ONLINE" ? "size-3.5 text-emerald-400 animate-pulse" : "size-3.5 text-slate-400"} />
            <span>
              {activeCamera.code} — {activeCamera.name}
            </span>
          </div>
          <div className="flex items-center gap-3 text-slate-200">
            <Status tone={statusTone(liveStatus)}>
              {translateStreamStatus(liveStatus, activeCamera.stream_status_display || liveStatus, locale)}
              {liveStatus === "ONLINE" && activeCamera.live_fps > 0
                ? ` · ${activeCamera.live_fps.toFixed(1)} ${tr("ips", "fps")}`
                : ""}
            </Status>
          </div>
        </div>

        <div className="relative flex aspect-video w-full items-center justify-center bg-black">
          {frameSrc ? (
            <img
              src={frameSrc}
              alt={tr(`Flux en direct ${activeCamera.code}`, `Live stream ${activeCamera.code}`)}
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="max-w-md space-y-2 px-6 text-center text-sm text-slate-400">
              <Radio className="mx-auto size-8 text-slate-600" />
              <p className="font-medium text-slate-200">
                {isEnabled
                  ? liveStatus === "ERROR"
                    ? tr("Impossible de joindre le flux vidéo", "Unable to reach the video stream")
                    : tr("Connexion au flux et chargement des détections IA…", "Connecting to stream and loading AI detections…")
                  : tr("Aucun flux en direct actif pour cette caméra", "No active live stream for this camera")}
              </p>
              <p className="text-xs text-slate-400">
                {isEnabled && activeCamera.last_stream_error
                  ? activeCamera.last_stream_error
                  : tr(
                      "Connectez un téléphone (Wi-Fi) ou lancez le flux démo en boucle pour voir les détections YOLOX, casque et plaque en temps réel.",
                      "Connect a phone (Wi-Fi) or launch the looping demo stream to watch YOLOX, helmet, and license plate detections in real time."
                    )}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-300">
          <span>
            {frameCount > 0 ? tr(`Images reçues : ${frameCount} · `, `Frames received: ${frameCount} · `) : ""}
            {tr("Dossiers créés en direct :", "Cases created live:")}{" "}
            <strong className="text-white">{activeCamera.live_dossiers_count ?? 0}</strong>
          </span>
          <Link href="/" className="font-medium text-emerald-400 hover:underline">
            {tr("Voir la file « À examiner » →", 'Open "To review" queue →')}
          </Link>
        </div>
      </div>

      {/* Right: Controls + Phone Guide */}
      <div className="space-y-4">
        <div className="space-y-3 rounded-lg border p-4">
          <SelectField
            name="live_camera"
            label={tr("Caméra à superviser", "Camera to monitor")}
            value={String(activeCamera.id)}
            onChange={onSelectCamera}
            options={cameraOptions}
          />

          {isAdmin ? (
            <>
              <TextField
                name="live_stream_url"
                label={tr("Adresse du flux (téléphone / RTSP / démo)", "Stream URL (phone / RTSP / demo)")}
                placeholder="http://192.168.1.25:8080/video"
                spellCheck={false}
                value={streamUrl}
                onChange={setStreamUrl}
                hint={tr("Schémas autorisés : rtsp://, http://, https:// ou loop://.", "Allowed schemes: rtsp://, http://, https://, or loop://.")}
              />

              <div className="flex flex-wrap gap-2">
                {isEnabled ? (
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void toggleLive(false)}
                    className="flex-1"
                  >
                    <Square />
                    {tr("Arrêter le direct", "Stop live stream")}
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => void toggleLive(true)}
                    className="flex-1"
                  >
                    <Play />
                    {tr("Démarrer le direct IA", "Start AI live stream")}
                  </Button>
                )}
              </div>

              <Button
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => void setStreamUrl(DEMO_LOOP_URL)}
                className="w-full"
              >
                {tr("Flux démo en boucle", "Looping demo stream")}
              </Button>
            </>
          ) : (
            <Notice>
              {tr(
                "Seul un administrateur peut modifier l'adresse du flux ou démarrer l'analyse en direct.",
                "Only an administrator can change the stream URL or start live analysis."
              )}
            </Notice>
          )}
        </div>

        {/* Phone quick setup guide */}
        <div className="space-y-2.5 rounded-lg border bg-muted/30 p-4 text-xs">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <Smartphone className="size-4 text-emerald-700 dark:text-emerald-400" />
            {tr("Tester avec un téléphone (même Wi-Fi)", "Test with a phone (same Wi-Fi)")}
          </div>
          <ol className="list-decimal space-y-1.5 pl-4 text-muted-foreground">
            <li>
              <strong className="text-foreground">
                {tr("Android — IP Webcam (gratuit)", "Android — IP Webcam (free)")}
              </strong>
              {tr(" : lancez le serveur puis saisissez ", ": start the server, then enter ")}
              <code className="rounded bg-muted px-1 text-[11px] text-foreground">http://IP:8080/video</code>
              {tr(" (ou ", " (or ")}
              <code className="rounded bg-muted px-1 text-[11px] text-foreground">/shot.jpg</code>).
            </li>
            <li>
              <strong className="text-foreground">Android — DroidCam</strong>
              {tr(" : ", ": ")}
              <code className="rounded bg-muted px-1 text-[11px] text-foreground">http://IP:4747/video</code>.
            </li>
            <li>
              <strong className="text-foreground">iPhone — IP Camera Lite</strong>
              {tr(" : ", ": ")}
              <code className="rounded bg-muted px-1 text-[11px] text-foreground">http://IP:8081/video</code>
              {tr(" ou ", " or ")}
              <code className="rounded bg-muted px-1 text-[11px] text-foreground">rtsp://…</code>.
            </li>
          </ol>
          <p className="text-[11px] text-muted-foreground">
            {tr(
              "Anti-spam : un dossier WORM est émis au maximum toutes les 25 s par caméra lorsqu'une moto sans casque est détectée sur au moins 2 images.",
              "Anti-spam: at most one WORM case is created every 25s per camera when a motorcycle without a helmet is detected across at least 2 frames."
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
