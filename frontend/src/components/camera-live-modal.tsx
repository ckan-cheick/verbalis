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
import { send } from "@/lib/admin";
import { CameraInfo, getStoredUser, hasAnyPermission } from "@/lib/api";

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
      toast.error("Adresse du flux manquante", {
        description: "Saisissez une URL RTSP / HTTP MJPEG ou cliquez sur « Tester le flux démo ».",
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
      toast.success(enable ? "Flux direct activé" : "Flux direct arrêté", {
        description: enable
          ? `${camera.code} — connexion du worker IA en cours.`
          : `${camera.code} — surveillance directe mise en pause.`,
      });
      onRefresh();
    } catch (err) {
      toast.error("Action refusée", {
        description: err instanceof Error ? err.message : "Impossible de mettre à jour le flux.",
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
              {camera.stream_status_display || liveStatus}
              {liveStatus === "ONLINE" && camera.live_fps > 0
                ? ` · ${camera.live_fps.toFixed(1)} ips`
                : ""}
            </Status>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? "Quitter le plein écran" : "Plein écran"}
              title={isFullscreen ? "Quitter le plein écran" : "Plein écran"}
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
              alt={`Flux en direct ${camera.code}`}
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="max-w-md space-y-2 px-6 text-center text-sm text-slate-400">
              <Radio className="mx-auto size-8 text-slate-600" />
              <p className="font-medium text-slate-200">
                {isEnabled
                  ? liveStatus === "ERROR"
                    ? "Impossible de joindre le flux vidéo"
                    : "Connexion au flux et chargement des détections IA…"
                  : "Aucun flux en direct actif pour cette caméra"}
              </p>
              <p className="text-xs text-slate-400">
                {isEnabled && camera.last_stream_error
                  ? camera.last_stream_error
                  : "Démarrez un flux caméra (RTSP, smartphone Wi-Fi) ou lancez le flux démo en boucle pour visualiser les détections en temps réel."}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-300">
          <span>
            {frameCount > 0 ? `Images reçues : ${frameCount} · ` : ""}
            Dossiers créés en direct :{" "}
            <strong className="text-white">{camera.live_dossiers_count ?? 0}</strong>
          </span>
          <Link href="/" className="font-medium text-emerald-400 hover:underline">
            Voir la file « À examiner » →
          </Link>
        </div>
      </div>

      {isAdmin ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3.5 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <TextField
              name={`stream_url_${camera.id}`}
              label="Adresse du flux (RTSP / HTTP MJPEG / démo)"
              placeholder="http://192.168.1.25:8080/video"
              spellCheck={false}
              value={streamUrl}
              onChange={setStreamUrl}
              hint="Schémas autorisés : rtsp://, http://, https:// ou loop://."
            />
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 sm:pb-6">
            {isEnabled ? (
              <Button variant="destructive" disabled={busy} onClick={() => void toggleLive(false)}>
                <Square />
                Arrêter le direct
              </Button>
            ) : (
              <>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => void toggleLive(true)}
                >
                  <Play />
                  Démarrer le direct IA
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void toggleLive(true, DEMO_LOOP_URL)}
                >
                  Tester le flux démo
                </Button>
              </>
            )}
          </div>
        </div>
      ) : (
        <Notice>
          Lecture seule : un administrateur peut démarrer ou modifier le flux vidéo. L&apos;IA signale uniquement, aucune sanction automatique.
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent style={{ "--dialog-width": "920px" } as React.CSSProperties}>
        <DialogHeader>
          <DialogTitle>
            {camera ? `Flux en direct — ${camera.code}` : "Flux en direct"}
          </DialogTitle>
          <DialogDescription>
            {camera
              ? [camera.name, camera.site_name, camera.region_name].filter(Boolean).join(" · ")
              : "Surveillance vidéo assistée par IA (aucune sanction automatique)."}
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
              Ouvrir la page caméra
            </Button>
          ) : null}
          <DialogClose>Fermer</DialogClose>
        </DialogFooter>
        <DialogClose variant="icon" aria-label="Fermer" />
      </DialogContent>
    </Dialog>
  );
}
