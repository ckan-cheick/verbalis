"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Maximize2, Play, Radio, Square } from "lucide-react";
import { streamStatusTone } from "@/components/camera-live-modal";
import { Status } from "@/components/admin/status";
import { useI18n } from "@/components/i18n-provider";
import { CameraInfo } from "@/lib/api";
import { translateInfractionShort, translateStreamStatus } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const DEMO_MULTI_URLS = [
  "loop://01_bamako_sans_casque_nominal.mp4",
  "loop://05_trafic_reel_cctv_wikimedia.mp4",
  "loop://03_bamako_poussiere_sans_casque.mp4",
  "loop://04_bamako_nuit_cas_limite.mp4",
  "loop://02_bamako_avec_casque_conforme.mp4",
];

function radioColor(status: CameraInfo["stream_status"], enabled: boolean): string {
  if (!enabled) return "text-slate-500";
  switch (status) {
    case "ONLINE":
      return "animate-pulse text-emerald-400";
    case "CONNECTING":
      return "text-amber-400";
    case "ERROR":
      return "text-red-400";
    default:
      return "text-slate-400";
  }
}

export function CameraWallTile({
  camera,
  isAdmin,
  pollMs = 450,
  busy = false,
  onExpand,
  onToggleLive,
}: {
  camera: CameraInfo;
  isAdmin: boolean;
  pollMs?: number;
  busy?: boolean;
  onExpand: (camera: CameraInfo) => void;
  onToggleLive: (camera: CameraInfo, enable: boolean) => void;
}) {
  const { locale, tr } = useI18n();
  const [frameSrc, setFrameSrc] = useState<string | null>(null);

  const liveStatus = camera.stream_status ?? "IDLE";
  const isEnabled = Boolean(camera.live_monitoring_enabled);
  const canPollFrame =
    isEnabled &&
    Boolean(camera.live_frame_url) &&
    (liveStatus === "ONLINE" || Boolean(camera.last_frame_at));

  useEffect(() => {
    if (!isEnabled) {
      setFrameSrc(null);
      return;
    }
    if (!canPollFrame || !camera.live_frame_url) {
      return;
    }
    const baseUrl = camera.live_frame_url;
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
        timer = window.setTimeout(loadNext, pollMs);
      };
      img.onerror = () => {
        if (cancelled) return;
        timer = window.setTimeout(loadNext, 1000);
      };
      img.src = nextUrl;
    };

    loadNext();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [camera.id, camera.live_frame_url, canPollFrame, isEnabled, pollMs]);

  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-lg border bg-slate-950 text-slate-100",
        isEnabled && liveStatus === "ONLINE"
          ? "border-emerald-700/70"
          : isEnabled && liveStatus === "ERROR"
          ? "border-red-700/70"
          : "border-slate-800"
      )}
    >
      {/* Header bar */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Radio className={cn("size-3.5 shrink-0", radioColor(liveStatus, isEnabled))} />
          <div className="min-w-0 truncate">
            <span className="font-mono font-semibold text-white">{camera.code}</span>
            <span className="ml-2 text-slate-400">{camera.site_name ?? camera.name}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="mr-1.5 hidden items-center text-[11px] text-slate-200 sm:inline-flex">
            <Status tone={streamStatusTone(liveStatus)}>
              {liveStatus === "ONLINE" && camera.live_fps > 0
                ? `${camera.live_fps.toFixed(1)} ${tr("ips", "fps")}`
                : translateStreamStatus(liveStatus, camera.stream_status_display || liveStatus, locale)}
            </Status>
          </span>
          {isAdmin ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onToggleLive(camera, !isEnabled)}
              title={isEnabled ? tr("Arrêter le direct", "Stop live stream") : tr("Démarrer le direct", "Start live stream")}
              aria-label={isEnabled ? tr(`Arrêter ${camera.code}`, `Stop ${camera.code}`) : tr(`Démarrer ${camera.code}`, `Start ${camera.code}`)}
              className={cn(
                "inline-flex size-6 cursor-pointer items-center justify-center rounded border border-slate-700 bg-slate-800 text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-50",
                isEnabled && "border-red-800/80 bg-red-950/60 text-red-200 hover:bg-red-900/70"
              )}
            >
              {isEnabled ? <Square className="size-3" /> : <Play className="size-3" />}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onExpand(camera)}
            title={tr("Agrandir", "Expand")}
            aria-label={tr(`Agrandir ${camera.code}`, `Expand ${camera.code}`)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded border border-slate-700 bg-slate-800 text-slate-200 transition-colors hover:bg-slate-700 hover:text-white"
          >
            <Maximize2 className="size-3" />
          </button>
          <Link
            href={`/cameras/${camera.id}`}
            title={tr("Ouvrir la page caméra", "Open camera page")}
            aria-label={tr(`Ouvrir la page ${camera.code}`, `Open page for ${camera.code}`)}
            className="inline-flex size-6 items-center justify-center rounded border border-slate-700 bg-slate-800 text-slate-200 transition-colors hover:bg-slate-700 hover:text-white"
          >
            <ExternalLink className="size-3" />
          </Link>
        </div>
      </div>

      {/* Video viewport */}
      <div
        onDoubleClick={() => onExpand(camera)}
        className="relative flex aspect-video w-full cursor-pointer items-center justify-center overflow-hidden bg-black"
        title={tr("Double-cliquez pour agrandir", "Double-click to expand")}
      >
        {frameSrc ? (
          <img
            src={frameSrc}
            alt={tr(`Flux en direct ${camera.code}`, `Live stream ${camera.code}`)}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 px-4 text-center">
            <Radio className="size-6 text-slate-600" />
            <p className="text-xs font-medium text-slate-300">
              {isEnabled
                ? camera.health_state === "STALE"
                  ? tr("Signal perdu", "Signal lost")
                  : liveStatus === "ERROR"
                  ? tr("Flux indisponible", "Stream unavailable")
                  : tr("Connexion au flux…", "Connecting to stream…")
                : tr("En veille", "Standby")}
            </p>
            {isEnabled && camera.last_stream_error ? (
              <p className="max-w-xs text-[11px] text-red-300">{camera.last_stream_error}</p>
            ) : isAdmin && !isEnabled ? (
              <button
                type="button"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLive(camera, true);
                }}
                className="mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50"
              >
                <Play className="size-3" />
                {tr("Démarrer", "Start")}
              </button>
            ) : null}
          </div>
        )}
      </div>

      {/* Footer metadata bar */}
      <div className="flex items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/90 px-3 py-1 text-[11px] text-slate-400">
        <span className="truncate">
          {[camera.region_name, camera.direction].filter(Boolean).join(" · ") || camera.address_label || "—"}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {camera.infraction_types.slice(0, 2).map((inf) => (
            <span
              key={inf.code}
              className="hidden rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 sm:inline"
            >
              {translateInfractionShort(inf.code, inf.short_label, locale)}
            </span>
          ))}
          <span className="tabular-nums text-slate-300">
            {tr("Dossiers :", "Cases:")} <strong className="text-white">{camera.live_dossiers_count ?? 0}</strong>
          </span>
        </div>
      </div>
    </article>
  );
}
