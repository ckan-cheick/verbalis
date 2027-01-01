"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, Maximize2, Minimize2, Play, Radio, Square } from "lucide-react";
import { TextField } from "@/components/admin/fields";
import { Status } from "@/components/admin/status";
import { Notice } from "@/components/display";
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
import { toast } from "@/components/keyframery/toast";
import { useI18n } from "@/components/i18n-provider";
import { send } from "@/lib/admin";
import { CameraInfo, getStoredUser, hasAnyPermission } from "@/lib/api";
import { translateStreamStatus } from "@/lib/i18n";

export const DEMO_LOOP_URL = "loop://01_bamako_sans_casque_nominal.mp4";

export function streamStatusTone(status: CameraInfo["stream_status"]): "ok" | "warning" | "danger" | "off" {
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

export function CameraLivePlayer({
  camera,
  onRefresh,
  compact = false,
}: {
  camera: CameraInfo;
  onRefresh: () => void;
  compact?: boolean;
}) {
  const { locale, tr } = useI18n();
  const user = getStoredUser();
  const isAdmin = hasAnyPermission(user, ["cameras:stream", "cameras:manage"]);
  const viewerRef = useRef<HTMLDivElement>(null);

  const [streamUrl, setStreamUrl] = useState(camera.stream_url ?? "");
  const [busy, setBusy] = useState(false);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [frameCount, setFrameCount] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const liveStatus = camera.stream_status ?? "IDLE";
  const isEnabled = Boolean(camera.live_monitoring_enabled);
  const canPollFrame =
    isEnabled &&
    Boolean(camera.live_frame_url) &&
    (liveStatus === "ONLINE" || Boolean(camera.last_frame_at));

  useEffect(() => {
    setStreamUrl(camera.stream_url ?? "");
    setFrameSrc(null);
    setFrameCount(0);
  }, [camera.id]);

  useEffect(() => {
    if (!isEnabled) {
      setFrameSrc(null);
      return;
    }
    const id = window.setInterval(() => {
      onRefresh();
    }, 2500);
    return () => window.clearInterval(id);
  }, [isEnabled, onRefresh]);

  useEffect(() => {
    const baseUrl = camera.live_frame_url;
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
  }, [camera.id, camera.live_frame_url, canPollFrame]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === viewerRef.current);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  async function toggleFullscreen() {
    const el = viewerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen API unavailable or denied
    }
  }

  async function toggleLive(enable: boolean, overrideUrl?: string) {
    const targetUrl = (overrideUrl ?? streamUrl).trim();
    if (enable && !targetUrl) {
      toast.error(tr("Adresse du flux manquante", "Missing stream URL"), {
        description: tr(
          "Saisissez une URL RTSP / HTTP MJPEG ou cliquez sur « Tester le flux démo ».",
          'Enter an RTSP / HTTP MJPEG URL or click "Test demo stream".'
        ),
      });
      return;
    }
    setBusy(true);
    try {
      await send("PATCH", `/cameras/${camera.id}/`, {
        stream_url: targetUrl,
        live_monitoring_enabled: enable,
      });
      if (overrideUrl !== undefined) {
        setStreamUrl(overrideUrl);
      }
      if (!enable) {
        setFrameSrc(null);
      }
      toast.success(enable ? tr("Flux direct activé", "Live stream enabled") : tr("Flux direct arrêté", "Live stream stopped"), {
        description: enable
          ? tr(`${camera.code} — connexion du worker IA en cours.`, `${camera.code} — AI worker connecting.`)
          : tr(`${camera.code} — surveillance directe mise en pause.`, `${camera.code} — live monitoring paused.`),
      });
      onRefresh();
    } catch (err) {
      toast.error(tr("Action refusée", "Action failed"), {
        description: err instanceof Error ? err.message : tr("Impossible de mettre à jour le flux.", "Unable to update the stream."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div ref={viewerRef} className="overflow-hidden rounded-lg border bg-slate-950">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-4 py-2.5 text-xs text-slate-100">
          <div className="flex items-center gap-2 font-medium">
            <Radio
              className={
                isEnabled && liveStatus === "ONLINE"
                  ? "size-3.5 animate-pulse text-emerald-400"
                  : "size-3.5 text-slate-400"
              }
            />
            <span>
              {camera.code} — {camera.name}
            </span>
          </div>
          <div className="flex items-center gap-3 text-slate-200">
            <Status tone={streamStatusTone(liveStatus)}>
              {translateStreamStatus(liveStatus, camera.stream_status_display || liveStatus, locale)}
              {liveStatus === "ONLINE" && camera.live_fps > 0
                ? ` · ${camera.live_fps.toFixed(1)} ${tr("ips", "fps")}`
                : ""}
            </Status>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? tr("Quitter le plein écran", "Exit fullscreen") : tr("Plein écran", "Fullscreen")}
              title={isFullscreen ? tr("Quitter le plein écran", "Exit fullscreen") : tr("Plein écran", "Fullscreen")}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-slate-200 transition-colors hover:bg-slate-700 hover:text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>
          </div>
        </div>

        <div
          className={
            isFullscreen
              ? "relative flex h-[calc(100vh-5.5rem)] w-full items-center justify-center bg-black"
              : compact
              ? "relative flex aspect-video max-h-[56vh] w-full items-center justify-center bg-black"
              : "relative flex aspect-video w-full items-center justify-center bg-black"
          }
        >
          {frameSrc ? (
            <img
              src={frameSrc}
              alt={tr(`Flux en direct ${camera.code}`, `Live stream ${camera.code}`)}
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
                {isEnabled && camera.last_stream_error
                  ? camera.last_stream_error
                  : tr(
                      "Démarrez un flux caméra (RTSP, smartphone Wi-Fi) ou lancez le flux démo en boucle pour visualiser les détections en temps réel.",
                      "Start a camera stream (RTSP, Wi-Fi smartphone) or launch the looping demo stream to view detections in real time."
                    )}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-300">
          <span>
            {frameCount > 0 ? tr(`Images reçues : ${frameCount} · `, `Frames received: ${frameCount} · `) : ""}
            {tr("Dossiers créés en direct :", "Cases created live:")}{" "}
            <strong className="text-white">{camera.live_dossiers_count ?? 0}</strong>
          </span>
          <Link href="/" className="font-medium text-emerald-400 hover:underline">
            {tr("Voir la file « À examiner » →", 'Open "To review" queue →')}
          </Link>
        </div>
      </div>

      {isAdmin ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3.5 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <TextField
              name={`stream_url_${camera.id}`}
              label={tr("Adresse du flux (RTSP / HTTP MJPEG / démo)", "Stream URL (RTSP / HTTP MJPEG / demo)")}
              placeholder="http://192.168.1.25:8080/video"
              spellCheck={false}
              value={streamUrl}
              onChange={setStreamUrl}
              hint={tr("Schémas autorisés : rtsp://, http://, https:// ou loop://.", "Allowed schemes: rtsp://, http://, https://, or loop://.")}
            />
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 sm:pb-6">
            {isEnabled ? (
              <Button variant="destructive" disabled={busy} onClick={() => void toggleLive(false)}>
                <Square />
                {tr("Arrêter le direct", "Stop live stream")}
              </Button>
            ) : (
              <>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => void toggleLive(true)}
                >
                  <Play />
                  {tr("Démarrer le direct IA", "Start AI live stream")}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void toggleLive(true, DEMO_LOOP_URL)}
                >
                  {tr("Tester le flux démo", "Test demo stream")}
                </Button>
              </>
            )}
          </div>
        </div>
      ) : (
        <Notice>
          {tr(
            "Lecture seule : un administrateur peut démarrer ou modifier le flux vidéo. L'IA signale uniquement, aucune sanction automatique.",
            "Read-only: an administrator can start or edit the video stream. AI flags only; no automated sanctions."
          )}
        </Notice>
      )}
    </div>
  );
}

export function CameraLiveModal({
  open,
  onOpenChange,
  camera,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  camera: CameraInfo | null;
  onRefresh: () => void;
}) {
  const { tr } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent style={{ "--dialog-width": "920px" } as React.CSSProperties}>
        <DialogHeader>
          <DialogTitle>
            {camera ? tr(`Flux en direct — ${camera.code}`, `Live stream — ${camera.code}`) : tr("Flux en direct", "Live stream")}
          </DialogTitle>
          <DialogDescription>
            {camera
              ? [camera.name, camera.site_name, camera.region_name].filter(Boolean).join(" · ")
              : tr(
                  "Surveillance vidéo assistée par IA (aucune sanction automatique).",
                  "AI-assisted video monitoring (no automated sanctions)."
                )}
          </DialogDescription>
        </DialogHeader>
        <div className="mt-4">
          {open && camera ? <CameraLivePlayer camera={camera} onRefresh={onRefresh} compact /> : null}
        </div>
        <DialogFooter>
          {camera ? (
            <Button
              variant="primary"
              render={<Link href={`/cameras/${camera.id}`} />}
              onClick={() => onOpenChange(false)}
            >
              <ExternalLink />
              {tr("Ouvrir la page caméra", "Open camera page")}
            </Button>
          ) : null}
          <DialogClose>{tr("Fermer", "Close")}</DialogClose>
        </DialogFooter>
        <DialogClose variant="icon" aria-label={tr("Fermer", "Close")} />
      </DialogContent>
    </Dialog>
  );
}
