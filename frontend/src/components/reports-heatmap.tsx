"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { layers, namedFlavor } from "@protomaps/basemaps";
import { API_URL, HeatmapPoint } from "@/lib/api";
import { ensurePmtilesProtocol } from "@/lib/pmtiles-protocol";
import { useI18n } from "@/components/i18n-provider";
import { useTheme } from "@/components/theme-provider";
import { intlLocale, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type DisplayMode = "both" | "heat" | "points";

const MALI_CENTER: [number, number] = [-4.0, 17.0];
const MALI_ZOOM = 4.6;
const BAMAKO_CENTER: [number, number] = [-8.005, 12.634];
const BAMAKO_ZOOM = 11.7;

const SOURCE_ID = "reports-heat-src";
const HEAT_LAYER_ID = "reports-heat-layer";
const CIRCLE_LAYER_ID = "reports-circle-layer";
const LABEL_LAYER_ID = "reports-label-layer";

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
  );
}

function buildStyle(flavor: "light" | "dark", locale: Locale): StyleSpecification {
  return {
    version: 8,
    glyphs: "https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf",
    sprite: `https://protomaps.github.io/basemaps-assets/sprites/v4/${flavor}`,
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${API_URL}/geo/basemap.pmtiles`,
        attribution:
          '<a href="https://protomaps.com" target="_blank" rel="noreferrer">Protomaps</a> &copy; <a href="https://openstreetmap.org" target="_blank" rel="noreferrer">OpenStreetMap</a>',
      },
    },
    layers: layers("protomaps", namedFlavor(flavor), {
      lang: locale,
    }) as unknown as StyleSpecification["layers"],
  };
}

export function ReportsHeatmap({
  points,
  className,
}: {
  points: HeatmapPoint[];
  className?: string;
}) {
  const { locale, tr } = useI18n();
  const { resolvedTheme } = useTheme();
  const flavor: "light" | "dark" = resolvedTheme === "dark" ? "dark" : "light";
  const [mode, setMode] = useState<DisplayMode>("both");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const modeRef = useRef<DisplayMode>(mode);
  const localeRef = useRef<Locale>(locale);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  modeRef.current = mode;
  localeRef.current = locale;

  const geojson = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: points.map((p) => ({
        type: "Feature" as const,
        properties: {
          site_code: p.site_code,
          site_name: p.site_name,
          region_name: p.region_name,
          count: p.count,
          validated: p.validated,
          rejected: p.rejected,
          to_review: p.to_review,
          pending_supervision: p.pending_supervision,
          weight: p.weight,
        },
        geometry: {
          type: "Point" as const,
          coordinates: [p.lon, p.lat],
        },
      })),
    }),
    [points]
  );

  const geojsonRef = useRef(geojson);
  geojsonRef.current = geojson;

  const applyLayers = (map: maplibregl.Map) => {
    if (!map.isStyleLoaded()) return;

    const existing = map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (existing) {
      existing.setData(geojsonRef.current);
    } else {
      map.addSource(SOURCE_ID, {
        type: "geojson",
        data: geojsonRef.current,
      });
    }

    if (!map.getLayer(HEAT_LAYER_ID)) {
      map.addLayer({
        id: HEAT_LAYER_ID,
        type: "heatmap",
        source: SOURCE_ID,
        paint: {
          "heatmap-weight": ["coalesce", ["get", "weight"], 0.2],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 4, 1.0, 13, 2.2],
          "heatmap-color": [
            "interpolate",
            ["linear"],
            ["heatmap-density"],
            0,
            "rgba(37, 99, 235, 0)",
            0.2,
            "rgba(56, 189, 248, 0.55)",
            0.45,
            "rgba(250, 204, 21, 0.72)",
            0.7,
            "rgba(249, 115, 22, 0.85)",
            1,
            "rgba(220, 38, 38, 0.95)",
          ],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 4, 26, 9, 44, 13, 62],
          "heatmap-opacity": 0.82,
        },
      });
    }

    if (!map.getLayer(CIRCLE_LAYER_ID)) {
      map.addLayer({
        id: CIRCLE_LAYER_ID,
        type: "circle",
        source: SOURCE_ID,
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["get", "weight"],
            0.18,
            10,
            1,
            22,
          ],
          "circle-color": [
            "interpolate",
            ["linear"],
            ["get", "weight"],
            0.18,
            "#0ea5e9",
            0.5,
            "#f59e0b",
            1,
            "#dc2626",
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
          "circle-opacity": 0.92,
        },
      });
    }

    if (!map.getLayer(LABEL_LAYER_ID)) {
      map.addLayer({
        id: LABEL_LAYER_ID,
        type: "symbol",
        source: SOURCE_ID,
        layout: {
          "text-field": ["to-string", ["get", "count"]],
          "text-size": 11,
          "text-font": ["Noto Sans Medium"],
          "text-allow-overlap": true,
        },
        paint: {
          "text-color": "#ffffff",
        },
      });
    }

    const showHeat = modeRef.current === "both" || modeRef.current === "heat";
    const showPoints = modeRef.current === "both" || modeRef.current === "points";
    map.setLayoutProperty(HEAT_LAYER_ID, "visibility", showHeat ? "visible" : "none");
    map.setLayoutProperty(CIRCLE_LAYER_ID, "visibility", showPoints ? "visible" : "none");
    map.setLayoutProperty(LABEL_LAYER_ID, "visibility", showPoints ? "visible" : "none");
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    ensurePmtilesProtocol();

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildStyle(flavor, localeRef.current),
      center: points.length > 0 && points.every((p) => p.region_pcode === "ML20") ? BAMAKO_CENTER : MALI_CENTER,
      zoom: points.length > 0 && points.every((p) => p.region_pcode === "ML20") ? BAMAKO_ZOOM : MALI_ZOOM,
      minZoom: 3.5,
      maxZoom: 17,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    map.on("load", () => {
      applyLayers(map);
    });

    map.on("click", CIRCLE_LAYER_ID, (ev) => {
      const feature = ev.features?.[0];
      if (!feature || feature.geometry.type !== "Point") return;
      const props = feature.properties as Record<string, unknown>;
      const coords = feature.geometry.coordinates as [number, number];
      const siteCode = String(props.site_code || "");
      const loc = localeRef.current;
      const numLocale = intlLocale(loc);
      const isEnglish = loc === "en";
      const totalCount = Number(props.count || 0).toLocaleString(numLocale);
      const validatedCount = Number(props.validated || 0).toLocaleString(numLocale);
      const rejectedCount = Number(props.rejected || 0).toLocaleString(numLocale);
      const inProgressCount = (Number(props.to_review || 0) + Number(props.pending_supervision || 0)).toLocaleString(numLocale);
      const html = `
        <div style="font-family:inherit;font-size:12px;line-height:1.45;color:#0f172a;min-width:190px;">
          <div style="font-weight:700;margin-bottom:2px;">${escapeHtml(props.site_name)}</div>
          <div style="color:#475569;font-size:11px;margin-bottom:6px;">${escapeHtml(props.region_name)} · ${escapeHtml(siteCode)}</div>
          <div style="display:flex;justify-content:space-between;gap:12px;margin-bottom:2px;">
            <span>${isEnglish ? "Total reports" : "Total signalements"}</span><strong>${escapeHtml(totalCount)}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:12px;color:#15803d;">
            <span>${isEnglish ? "Validated" : "Validés"}</span><span>${escapeHtml(validatedCount)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;gap:12px;color:#b91c1c;">
            <span>${isEnglish ? "Rejected" : "Rejetés"}</span><span>${escapeHtml(rejectedCount)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;gap:12px;color:#475569;margin-bottom:6px;">
            <span>${isEnglish ? "In progress" : "En cours"}</span><span>${escapeHtml(inProgressCount)}</span>
          </div>
          <a href="/?site=${encodeURIComponent(siteCode)}" style="display:inline-block;color:#146c43;font-weight:600;text-decoration:underline;">
            ${isEnglish ? "View cases →" : "Voir les dossiers →"}
          </a>
        </div>
      `;
      popupRef.current?.remove();
      popupRef.current = new maplibregl.Popup({ offset: 14, closeButton: true })
        .setLngLat(coords)
        .setHTML(html)
        .addTo(map);
    });

    map.on("mouseenter", CIRCLE_LAYER_ID, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", CIRCLE_LAYER_ID, () => {
      map.getCanvas().style.cursor = "";
    });

    mapRef.current = map;
    return () => {
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync style with app Light/Dark theme and interface language
  const prevFlavorRef = useRef(flavor);
  const prevLocaleRef = useRef(locale);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || (prevFlavorRef.current === flavor && prevLocaleRef.current === locale)) return;
    prevFlavorRef.current = flavor;
    prevLocaleRef.current = locale;
    popupRef.current?.remove();
    map.setStyle(buildStyle(flavor, locale));
    map.once("style.load", () => applyLayers(map));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flavor, locale]);

  // Sync GeoJSON & visibility mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyLayers(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geojson, mode]);

  const zoomNational = () => mapRef.current?.flyTo({ center: MALI_CENTER, zoom: MALI_ZOOM, duration: 700 });
  const zoomBamako = () => mapRef.current?.flyTo({ center: BAMAKO_CENTER, zoom: BAMAKO_ZOOM, duration: 700 });

  const modeBtn = (value: DisplayMode, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setMode(value)}
      className={cn(
        "pointer-events-auto h-8 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        mode === value
          ? "bg-primary text-primary-foreground"
          : "bg-card/95 text-foreground hover:bg-accent"
      )}
    >
      {label}
    </button>
  );

  return (
    <div className={cn("relative h-[400px] w-full overflow-hidden rounded-lg border bg-muted", className)}>
      <div ref={containerRef} className="h-full w-full" />

      {/* Top controls */}
      <div className="pointer-events-none absolute top-3 right-3 left-3 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={zoomNational}
            className="pointer-events-auto h-8 cursor-pointer rounded-lg border border-border bg-card/95 px-3 text-xs font-medium text-foreground shadow-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            {tr("Tout le Mali", "All of Mali")}
          </button>
          <button
            type="button"
            onClick={zoomBamako}
            className="pointer-events-auto h-8 cursor-pointer rounded-lg border border-border bg-card/95 px-3 text-xs font-medium text-foreground shadow-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            Bamako
          </button>
        </div>

        <div className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-border bg-card/95 p-0.5 shadow-sm">
          {modeBtn("both", tr("Chaleur + Points", "Heatmap + Points"))}
          {modeBtn("heat", tr("Chaleur", "Heatmap"))}
          {modeBtn("points", tr("Points", "Points"))}
        </div>
      </div>

      {/* Empty overlay */}
      {points.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
          <div className="rounded-lg border border-border bg-card/95 px-4 py-2 text-xs text-muted-foreground shadow-sm">
            {tr("Aucun signalement géolocalisé sur cette période.", "No geolocated reports during this period.")}
          </div>
        </div>
      ) : null}

      {/* Intensity legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-lg border border-border bg-card/95 px-3 py-1.5 text-xs text-foreground shadow-sm">
        <span className="text-muted-foreground">{tr("Densité :", "Density:")}</span>
        <span>{tr("Faible", "Low")}</span>
        <span
          aria-hidden
          className="h-2 w-24 rounded-full"
          style={{
            background: "linear-gradient(90deg, #38bdf8 0%, #facc15 45%, #f97316 72%, #dc2626 100%)",
          }}
        />
        <span>{tr("Forte", "High")}</span>
      </div>
    </div>
  );
}
