"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { layers, namedFlavor } from "@protomaps/basemaps";
import { useI18n } from "@/components/i18n-provider";
import { ensurePmtilesProtocol } from "@/lib/pmtiles-protocol";
import { cn } from "@/lib/utils";
import { API_URL, RegionGeoFeature, SiteInfo } from "@/lib/api";
import { type Locale, translateSiteType } from "@/lib/i18n";

interface MaliTerritoryMapProps {
  features: RegionGeoFeature[];
  sites: SiteInfo[];
  selectedRegionPcode: string;
  selectedSiteCode: string | null;
  pickMode?: boolean;
  pickedCoords?: { lat: number; lon: number } | null;
  className?: string;
  onSelectRegion: (pcode: string) => void;
  onSelectSite: (site: SiteInfo) => void;
  onPickCoords?: (coords: { lat: number; lon: number }) => void;
}

type MapFlavor = "light" | "dark";

const MALI_CENTER: [number, number] = [-4.0, 17.0];
const MALI_ZOOM = 4.6;
const BAMAKO_CENTER: [number, number] = [-8.005, 12.634];
const BAMAKO_ZOOM = 11.8;

const REGIONS_SOURCE_ID = "mali-regions";
const REGIONS_FILL_ID = "mali-regions-fill";
const REGIONS_LINE_ID = "mali-regions-line";

/** Names are typed by administrators and end up in popup HTML. */
function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
  );
}

function formatPop(n: number | null, locale: Locale): string {
  if (!n) return "—";
  if (n >= 1_000_000) {
    return locale === "en"
      ? `${(n / 1_000_000).toFixed(2)}M`
      : `${(n / 1_000_000).toFixed(2).replace(".", ",")} M`;
  }
  if (n >= 1_000) return locale === "en" ? `${Math.round(n / 1_000)}k` : `${Math.round(n / 1_000)} k`;
  return String(n);
}

function buildProtomapsStyle(flavor: MapFlavor, locale: Locale): StyleSpecification {
  const pmtilesUrl = `${API_URL}/geo/basemap.pmtiles`;
  return {
    version: 8,
    glyphs: "https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf",
    sprite: `https://protomaps.github.io/basemaps-assets/sprites/v4/${flavor}`,
    sources: {
      protomaps: {
        type: "vector",
        url: `pmtiles://${pmtilesUrl}`,
        attribution:
          '<a href="https://protomaps.com" target="_blank" rel="noreferrer">Protomaps</a> &copy; <a href="https://openstreetmap.org" target="_blank" rel="noreferrer">OpenStreetMap</a>',
      },
    },
    layers: layers("protomaps", namedFlavor(flavor), {
      lang: locale,
    }) as unknown as StyleSpecification["layers"],
  };
}

function extendBoundsRecursive(bounds: maplibregl.LngLatBounds, coords: unknown): boolean {
  if (!Array.isArray(coords) || coords.length === 0) return false;
  if (typeof coords[0] === "number" && typeof coords[1] === "number") {
    if (Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
      bounds.extend([coords[0], coords[1]]);
      return true;
    }
    return false;
  }
  let added = false;
  for (const item of coords) {
    if (extendBoundsRecursive(bounds, item)) added = true;
  }
  return added;
}

function computeFeatureBounds(feature: RegionGeoFeature): maplibregl.LngLatBounds | null {
  const bounds = new maplibregl.LngLatBounds();
  const hasPoint = extendBoundsRecursive(bounds, feature.geometry?.coordinates);
  return hasPoint ? bounds : null;
}

function computeAllBounds(features: RegionGeoFeature[]): maplibregl.LngLatBounds | null {
  const bounds = new maplibregl.LngLatBounds();
  let hasPoint = false;
  for (const feat of features) {
    const fb = computeFeatureBounds(feat);
    if (fb) {
      bounds.extend(fb);
      hasPoint = true;
    }
  }
  return hasPoint ? bounds : null;
}

export function MaliTerritoryMap({
  features,
  sites,
  selectedRegionPcode,
  selectedSiteCode,
  pickMode = false,
  pickedCoords = null,
  className,
  onSelectRegion,
  onSelectSite,
  onPickCoords,
}: MaliTerritoryMapProps) {
  const { locale, tr } = useI18n();
  const [flavor, setFlavor] = useState<MapFlavor>("light");
  const [styleTick, setStyleTick] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hoverPopupRef = useRef<maplibregl.Popup | null>(null);
  const siteMarkersRef = useRef<maplibregl.Marker[]>([]);
  const pickMarkerRef = useRef<maplibregl.Marker | null>(null);

  const featuresRef = useRef(features);
  const selectedRegionRef = useRef(selectedRegionPcode);
  const pickModeRef = useRef(pickMode);
  const localeRef = useRef(locale);
  const onPickCoordsRef = useRef(onPickCoords);
  const onSelectRegionRef = useRef(onSelectRegion);
  const onSelectSiteRef = useRef(onSelectSite);

  featuresRef.current = features;
  selectedRegionRef.current = selectedRegionPcode;
  pickModeRef.current = pickMode;
  localeRef.current = locale;
  onPickCoordsRef.current = onPickCoords;
  onSelectRegionRef.current = onSelectRegion;
  onSelectSiteRef.current = onSelectSite;

  const featureCollection = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: features.map((f) => ({
        ...f,
        properties: {
          ...f.properties,
          has_sites: (f.properties.sites_count || 0) > 0,
        },
      })),
    }),
    [features]
  );

  // Sync GeoJSON region layers safely on top of Protomaps land/water, below labels
  const syncRegionLayers = (map: maplibregl.Map) => {
    if (!map.isStyleLoaded()) return;

    const existingSource = map.getSource(REGIONS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (existingSource) {
      existingSource.setData(featureCollection as unknown as GeoJSON.FeatureCollection);
    } else {
      map.addSource(REGIONS_SOURCE_ID, {
        type: "geojson",
        data: featureCollection as unknown as GeoJSON.FeatureCollection,
      });
    }

    const firstSymbolLayer = map
      .getStyle()
      .layers?.find((l) => l.type === "symbol")?.id;

    const sel = selectedRegionRef.current;

    const fillColorExpr: maplibregl.ExpressionSpecification = [
      "case",
      ["==", ["get", "pcode"], sel],
      "#10b981",
      ["==", ["get", "is_district"], true],
      "#f59e0b",
      [">", ["coalesce", ["get", "sites_count"], 0], 0],
      "#34d399",
      "#94a3b8",
    ];

    const fillOpacityExpr: maplibregl.ExpressionSpecification = [
      "case",
      ["==", ["get", "pcode"], sel],
      0.34,
      [">", ["coalesce", ["get", "sites_count"], 0], 0],
      0.22,
      0.1,
    ];

    const lineColorExpr: maplibregl.ExpressionSpecification = [
      "case",
      ["==", ["get", "pcode"], sel],
      "#065f46",
      ["==", ["get", "is_district"], true],
      "#b45309",
      [">", ["coalesce", ["get", "sites_count"], 0], 0],
      "#047857",
      flavor === "dark" ? "#94a3b8" : "#475569",
    ];

    const lineWidthExpr: maplibregl.ExpressionSpecification = [
      "case",
      ["==", ["get", "pcode"], sel],
      3,
      [">", ["coalesce", ["get", "sites_count"], 0], 0],
      2,
      1.2,
    ];

    if (!map.getLayer(REGIONS_FILL_ID)) {
      map.addLayer(
        {
          id: REGIONS_FILL_ID,
          type: "fill",
          source: REGIONS_SOURCE_ID,
          paint: {
            "fill-color": fillColorExpr,
            "fill-opacity": fillOpacityExpr,
          },
        },
        firstSymbolLayer
      );
    } else {
      map.setPaintProperty(REGIONS_FILL_ID, "fill-color", fillColorExpr);
      map.setPaintProperty(REGIONS_FILL_ID, "fill-opacity", fillOpacityExpr);
    }

    if (!map.getLayer(REGIONS_LINE_ID)) {
      map.addLayer(
        {
          id: REGIONS_LINE_ID,
          type: "line",
          source: REGIONS_SOURCE_ID,
          paint: {
            "line-color": lineColorExpr,
            "line-width": lineWidthExpr,
          },
        },
        firstSymbolLayer
      );
    } else {
      map.setPaintProperty(REGIONS_LINE_ID, "line-color", lineColorExpr);
      map.setPaintProperty(REGIONS_LINE_ID, "line-width", lineWidthExpr);
    }
  };

  // Initialize MapLibre GL map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    ensurePmtilesProtocol();

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildProtomapsStyle("light", localeRef.current),
      // Editing a placed site: open the map on it.
      center: pickedCoords ? [pickedCoords.lon, pickedCoords.lat] : MALI_CENTER,
      zoom: pickedCoords ? 13 : MALI_ZOOM,
      minZoom: 3.5,
      maxZoom: 18,
      attributionControl: { compact: true },
    });

    // Place zoom controls in bottom-right to avoid overlapping top-left action buttons
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    hoverPopupRef.current = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
      maxWidth: "240px",
    });

    map.on("load", () => {
      setStyleTick((t) => t + 1);
    });

    map.on("mousemove", REGIONS_FILL_ID, (e) => {
      if (pickModeRef.current || !e.features?.length) return;
      map.getCanvas().style.cursor = "pointer";
      const loc = localeRef.current;
      const props = e.features[0].properties as Record<string, string | number | boolean>;
      const isDistrict = props.is_district === true || props.is_district === "true";
      const titlePrefix = isDistrict
        ? loc === "en"
          ? "District of "
          : "District de "
        : loc === "en"
        ? "Region of "
        : "Région de ";
      const pop = Number(props.population_2022 || 0) || null;
      const popLabel = loc === "en" ? "Pop. 2022:" : "Pop. 2022 :";
      const sitesCount = Number(props.sites_count || 0);
      const camsCount = Number(props.cameras_count || 0);
      const divSummary = isDistrict
        ? loc === "en"
          ? `${props.arrondissements_count} arr. • ${props.communes_count} neighborhoods`
          : `${props.arrondissements_count} arr. • ${props.communes_count} quartiers`
        : `${props.cercles_count} cercles • ${props.communes_count} communes`;
      const countsSummary =
        loc === "en"
          ? `<strong>${sitesCount}</strong> ${sitesCount === 1 ? "site" : "sites"} • <strong>${camsCount}</strong> ${camsCount === 1 ? "camera" : "cameras"}`
          : `<strong>${sitesCount}</strong> site(s) • <strong>${camsCount}</strong> caméra(s)`;

      hoverPopupRef.current
        ?.setLngLat(e.lngLat)
        .setHTML(
          `<div style="font-size:11px;line-height:1.35;color:#0f172a">
            <strong>${titlePrefix}${escapeHtml(props.name)}</strong> <span style="color:#64748b">(${escapeHtml(props.pcode)})</span><br/>
            <span>${popLabel} <strong>${formatPop(pop, loc)}</strong></span><br/>
            <span>${divSummary}</span><br/>
            <span style="color:#047857">${countsSummary}</span>
          </div>`
        )
        .addTo(map);
    });

    map.on("mouseleave", REGIONS_FILL_ID, () => {
      if (!pickModeRef.current) {
        map.getCanvas().style.cursor = "";
      }
      hoverPopupRef.current?.remove();
    });

    map.on("click", (e) => {
      if (pickModeRef.current) {
        onPickCoordsRef.current?.({ lat: e.lngLat.lat, lon: e.lngLat.lng });
        return;
      }
      if (!map.getLayer(REGIONS_FILL_ID)) return;
      const hit = map.queryRenderedFeatures(e.point, { layers: [REGIONS_FILL_ID] });
      if (!hit.length) return;
      const pcode = String(hit[0].properties?.pcode || "");
      if (!pcode) return;
      onSelectRegionRef.current(pcode);
      if (pcode === "ML20") {
        map.flyTo({ center: BAMAKO_CENTER, zoom: BAMAKO_ZOOM, duration: 700 });
      } else {
        const feat = featuresRef.current.find((f) => f.properties.pcode === pcode);
        const bounds = feat ? computeFeatureBounds(feat) : null;
        if (bounds) {
          map.fitBounds(bounds, { padding: 28, maxZoom: 8, duration: 700 });
        }
      }
    });

    mapRef.current = map;

    // MapLibre skips the first size change, which is the one the sidebar causes on a phone.
    const sizeObserver = new ResizeObserver(() => map.resize());
    sizeObserver.observe(containerRef.current);

    return () => {
      sizeObserver.disconnect();
      hoverPopupRef.current?.remove();
      siteMarkersRef.current.forEach((m) => m.remove());
      siteMarkersRef.current = [];
      pickMarkerRef.current?.remove();
      pickMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch Protomaps flavor (light / dark) or language cleanly
  const prevStyleRef = useRef<{ flavor: MapFlavor; locale: Locale }>({ flavor, locale });
  useEffect(() => {
    if (prevStyleRef.current.flavor === flavor && prevStyleRef.current.locale === locale) {
      return;
    }
    prevStyleRef.current = { flavor, locale };
    const map = mapRef.current;
    if (!map) return;
    map.once("style.load", () => {
      setStyleTick((t) => t + 1);
    });
    map.setStyle(buildProtomapsStyle(flavor, locale));
  }, [flavor, locale]);

  // Update GeoJSON overlay whenever data, selection, or style changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    syncRegionLayers(map);
  }, [featureCollection, selectedRegionPcode, styleTick, flavor]);

  // Update cursor when pickMode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickMode ? "crosshair" : "";
    if (pickMode) {
      hoverPopupRef.current?.remove();
    }
  }, [pickMode]);

  // Render Site markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    siteMarkersRef.current.forEach((m) => m.remove());
    siteMarkersRef.current = [];

    sites.forEach((site) => {
      const isSelected = site.code === selectedSiteCode;
      const bg = isSelected ? "#b45309" : "#047857";
      const ring = isSelected
        ? "0 0 0 4px rgba(245,158,11,0.38)"
        : "0 2px 6px rgba(15,23,42,0.4)";

      const el = document.createElement("button");
      el.type = "button";
      el.title =
        locale === "en"
          ? `${site.code} — ${site.name} (${site.cameras_count} ${site.cameras_count === 1 ? "cam" : "cams"})`
          : `${site.code} — ${site.name} (${site.cameras_count} cam.)`;
      el.style.cssText = `
        display:flex;align-items:center;justify-content:center;
        width:28px;height:28px;border-radius:9999px;
        background:${bg};color:#fff;font-size:11px;font-weight:700;
        border:2px solid #fff;box-shadow:${ring};cursor:pointer;
      `;
      el.textContent = String(site.cameras_count);

      const siteTypeLabel = translateSiteType(site.site_type, site.site_type_display, locale);
      const camerasCountLabel =
        locale === "en"
          ? `${site.cameras_count} ${site.cameras_count === 1 ? "camera" : "cameras"}`
          : `${site.cameras_count} caméra(s)`;

      const popup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 16,
      }).setHTML(
        `<div style="font-size:11px;line-height:1.3;color:#0f172a">
          <strong>${escapeHtml(site.code)}</strong> — ${escapeHtml(site.name)}<br/>
          <span style="color:#64748b">${escapeHtml(siteTypeLabel)} • ${escapeHtml(site.region_name)}</span><br/>
          <span style="color:#047857">${camerasCountLabel}</span>
        </div>`
      );

      el.addEventListener("mouseenter", () => {
        if (!pickModeRef.current) {
          popup.setLngLat([site.longitude, site.latitude]).addTo(map);
        }
      });
      el.addEventListener("mouseleave", () => popup.remove());
      el.addEventListener("click", (ev) => {
        if (pickModeRef.current) return;
        ev.stopPropagation();
        popup.remove();
        onSelectSiteRef.current(site);
      });

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([site.longitude, site.latitude])
        .addTo(map);
      siteMarkersRef.current.push(marker);
    });
  }, [sites, selectedSiteCode, locale]);

  // Follow a site chosen outside the map; one already in close view stays where it is.
  useEffect(() => {
    const map = mapRef.current;
    const site = sites.find((item) => item.code === selectedSiteCode);
    if (!map || !site) return;
    if (map.getZoom() >= 10 && map.getBounds().contains([site.longitude, site.latitude])) return;
    map.flyTo({ center: [site.longitude, site.latitude], zoom: 12, duration: 700 });
  }, [sites, selectedSiteCode]);

  // Render picked marker in admin creation mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    pickMarkerRef.current?.remove();
    pickMarkerRef.current = null;

    if (pickedCoords) {
      const el = document.createElement("div");
      el.style.cssText = `
        width:20px;height:20px;border-radius:9999px;
        background:#dc2626;border:3px solid #fff;
        box-shadow:0 0 0 4px rgba(220,38,38,0.35);
      `;
      pickMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([pickedCoords.lon, pickedCoords.lat])
        .addTo(map);
    }
  }, [pickedCoords]);

  function zoomNational() {
    const map = mapRef.current;
    if (!map) return;
    const bounds = computeAllBounds(featuresRef.current);
    if (bounds) {
      map.fitBounds(bounds, { padding: 24, duration: 700 });
    } else {
      map.flyTo({ center: MALI_CENTER, zoom: MALI_ZOOM, duration: 700 });
    }
    onSelectRegion("ALL");
  }

  function zoomBamako() {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({ center: BAMAKO_CENTER, zoom: BAMAKO_ZOOM, duration: 700 });
    onSelectRegion("ML20");
  }

  return (
    <div className={cn("relative w-full h-[460px] overflow-hidden bg-muted", className)}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-left quick viewport & flavor controls (zero overlap with bottom-right zoom buttons) */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap gap-1.5 pointer-events-none">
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
        {!pickMode && (
          <button
            type="button"
            onClick={() => setFlavor((f) => (f === "light" ? "dark" : "light"))}
            className="pointer-events-auto h-8 cursor-pointer rounded-lg border border-border bg-card/95 px-3 text-xs font-medium text-foreground shadow-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            {flavor === "light" ? tr("Fond sombre", "Dark basemap") : tr("Fond clair", "Light basemap")}
          </button>
        )}
      </div>

      {/* Pick mode indicator */}
      {pickMode && (
        <div className="absolute bottom-10 sm:bottom-3 left-3 right-12 sm:right-auto z-10 rounded-md bg-slate-900/90 text-white px-2.5 py-1.5 text-xs font-medium shadow-xs">
          {tr("Cliquez sur la carte pour placer le site", "Click on the map to place the site")}
        </div>
      )}

      {/* Legend */}
      {!pickMode && (
        <div className="absolute bottom-10 sm:bottom-3 left-3 right-12 sm:right-auto z-10 flex flex-wrap items-center gap-x-3.5 gap-y-1 rounded-lg border border-border bg-card/95 px-3 py-2 text-xs text-foreground shadow-sm">
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-400 border border-amber-700" />
            Bamako
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-400 border border-emerald-700" />
            {tr("Avec un site", "With a site")}
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-slate-300 border border-slate-500" />
            {tr("Sans site", "No site")}
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-700 text-white text-[9px] font-bold">
              2
            </span>
            {tr("Nombre de caméras", "Camera count")}
          </span>
        </div>
      )}
    </div>
  );
}
