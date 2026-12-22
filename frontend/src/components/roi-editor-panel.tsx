"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, Save, Upload } from "lucide-react";
import { SelectField } from "@/components/admin/fields";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { send } from "@/lib/admin";
import { CameraInfo, getStoredUser, hasPermission } from "@/lib/api";

type Tool = "traffic_light" | "stop_line";
type Direction = "ANY" | "TOP_TO_BOTTOM" | "BOTTOM_TO_TOP";

interface RoiConfig {
  traffic_light_box?: [number, number, number, number];
  stop_line?: [[number, number], [number, number]];
  crossing_direction?: Direction;
}

const DIRECTION_OPTIONS = [
  { value: "ANY", label: "Tous sens" },
  { value: "TOP_TO_BOTTOM", label: "Haut vers bas" },
  { value: "BOTTOM_TO_TOP", label: "Bas vers haut" },
];

export function RoiEditorPanel({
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
  const user = getStoredUser();
  const isAdmin = hasPermission(user, "cameras:manage");

  const activeCamera = useMemo(
    () => cameras.find((c) => String(c.id) === selectedCameraId) ?? cameras[0] ?? null,
    [cameras, selectedCameraId]
  );

  const [tool, setTool] = useState<Tool>("traffic_light");
  const [lightBox, setLightBox] = useState<[number, number, number, number] | null>(null);
  const [stopLine, setStopLine] = useState<[[number, number], [number, number]] | null>(null);
  const [direction, setDirection] = useState<Direction>("ANY");
  const [dragStart, setDragStart] = useState<[number, number] | null>(null);
  const [lineFirst, setLineFirst] = useState<[number, number] | null>(null);
  const [cursorPt, setCursorPt] = useState<[number, number] | null>(null);
  const [customImage, setCustomImage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const cfg = (activeCamera?.roi_config ?? {}) as RoiConfig;
    setLightBox(Array.isArray(cfg.traffic_light_box) && cfg.traffic_light_box.length === 4 ? cfg.traffic_light_box : null);
    setStopLine(Array.isArray(cfg.stop_line) && cfg.stop_line.length === 2 ? cfg.stop_line : null);
    setDirection(cfg.crossing_direction || "ANY");
    setDragStart(null);
    setLineFirst(null);
    setCustomImage(null);
  }, [activeCamera?.id]);

  function getNormPoint(e: React.MouseEvent<SVGSVGElement>): [number, number] {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return [0, 0];
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  }

  function handleMouseDown(e: React.MouseEvent<SVGSVGElement>) {
    if (!isAdmin) return;
    const pt = getNormPoint(e);
    if (tool === "traffic_light") {
      setDragStart(pt);
      setCursorPt(pt);
    } else {
      if (!lineFirst) {
        setLineFirst(pt);
        setCursorPt(pt);
      } else {
        setStopLine([lineFirst, pt]);
        setLineFirst(null);
      }
    }
  }

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!dragStart && !lineFirst) return;
    setCursorPt(getNormPoint(e));
  }

  function handleMouseUp(e: React.MouseEvent<SVGSVGElement>) {
    if (tool === "traffic_light" && dragStart) {
      const end = getNormPoint(e);
      const x1 = Math.min(dragStart[0], end[0]);
      const y1 = Math.min(dragStart[1], end[1]);
      const x2 = Math.max(dragStart[0], end[0]);
      const y2 = Math.max(dragStart[1], end[1]);
      if (x2 - x1 >= 0.01 && y2 - y1 >= 0.01) {
        setLightBox([x1, y1, x2, y2]);
      }
      setDragStart(null);
    }
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCustomImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function saveRoi() {
    if (!activeCamera) return;
    setSaving(true);
    try {
      const nextConfig: RoiConfig = {
        crossing_direction: direction,
      };
      if (lightBox) nextConfig.traffic_light_box = lightBox;
      if (stopLine) nextConfig.stop_line = stopLine;
      await send("PATCH", `/cameras/${activeCamera.id}/`, { roi_config: nextConfig });
      toast.success("Calibrage ROI enregistré", { description: `${activeCamera.code} mis à jour.` });
      onRefresh();
    } catch (err) {
      toast.error("Enregistrement impossible", {
        description: err instanceof Error ? err.message : "Vérifiez les zones tracées.",
      });
    } finally {
      setSaving(false);
    }
  }

  function resetAll() {
    setLightBox(null);
    setStopLine(null);
    setDirection("ANY");
    setDragStart(null);
    setLineFirst(null);
  }

  if (!activeCamera) {
    return <Notice>Aucune caméra disponible pour le calibrage.</Notice>;
  }

  const refImageUrl = customImage || activeCamera.live_frame_url || null;
  const draftBox =
    tool === "traffic_light" && dragStart && cursorPt
      ? ([
          Math.min(dragStart[0], cursorPt[0]),
          Math.min(dragStart[1], cursorPt[1]),
          Math.max(dragStart[0], cursorPt[0]),
          Math.max(dragStart[1], cursorPt[1]),
        ] as [number, number, number, number])
      : lightBox;

  const cameraOptions = cameras.map((c) => ({
    value: String(c.id),
    label: `${c.code} — ${c.name}`,
  }));

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      {/* Left: Interactive Canvas */}
      <div className="overflow-hidden rounded-lg border bg-slate-950">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-4 py-2.5 text-xs text-slate-200">
          <span className="font-medium">
            Calibrage visuel — {activeCamera.code}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant={tool === "traffic_light" ? "primary" : "default"}
              onClick={() => {
                setTool("traffic_light");
                setLineFirst(null);
              }}
              disabled={!isAdmin}
            >
              Tracer le feu tricolore
            </Button>
            <Button
              size="sm"
              variant={tool === "stop_line" ? "primary" : "default"}
              onClick={() => {
                setTool("stop_line");
                setDragStart(null);
              }}
              disabled={!isAdmin}
            >
              Tracer la ligne d&apos;effet
            </Button>
          </div>
        </div>

        <div className="relative aspect-video w-full select-none bg-slate-950">
          {refImageUrl ? (
            <img
              src={refImageUrl}
              alt={`Image de référence ${activeCamera.code}`}
              className="pointer-events-none h-full w-full object-fill"
            />
          ) : (
            <div className="pointer-events-none flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-slate-800 to-slate-900 text-xs text-slate-400">
              {/* Road guide schematic when no snapshot is loaded yet */}
              <svg viewBox="0 0 100 100" className="h-full w-full opacity-35" preserveAspectRatio="none">
                <polygon points="35,20 65,20 95,100 5,100" fill="#334155" />
                <line x1="50" y1="20" x2="50" y2="100" stroke="#e2e8f0" strokeWidth="0.6" strokeDasharray="3 3" />
                <line x1="18" y1="68" x2="82" y2="68" stroke="#f8fafc" strokeWidth="1.2" />
                <rect x="74" y="14" width="5" height="14" rx="1" fill="#1e293b" stroke="#94a3b8" strokeWidth="0.5" />
                <circle cx="76.5" cy="17.5" r="1.4" fill="#ef4444" />
                <circle cx="76.5" cy="21" r="1.4" fill="#f59e0b" />
                <circle cx="76.5" cy="24.5" r="1.4" fill="#22c55e" />
              </svg>
              <p className="absolute bottom-3 rounded bg-slate-900/90 px-3 py-1 text-[11px] text-slate-300">
                Gabarit carrefour — importez une capture de la caméra pour un calibrage précis.
              </p>
            </div>
          )}

          {/* Normalized SVG Overlay */}
          <svg
            ref={svgRef}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full"
            style={{ cursor: isAdmin ? "crosshair" : "default" }}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
          >
            {/* Traffic light box */}
            {draftBox ? (
              <g>
                <rect
                  x={draftBox[0] * 100}
                  y={draftBox[1] * 100}
                  width={(draftBox[2] - draftBox[0]) * 100}
                  height={(draftBox[3] - draftBox[1]) * 100}
                  fill="rgba(239, 68, 68, 0.22)"
                  stroke="#ef4444"
                  strokeWidth="0.7"
                />
                <text
                  x={draftBox[0] * 100}
                  y={Math.max(4, draftBox[1] * 100 - 1.5)}
                  fill="#fca5a5"
                  fontSize="3.2"
                  fontWeight="700"
                >
                  FEU TRICOLORE
                </text>
              </g>
            ) : null}

            {/* Saved stop line */}
            {stopLine && !lineFirst ? (
              <g>
                <line
                  x1={stopLine[0][0] * 100}
                  y1={stopLine[0][1] * 100}
                  x2={stopLine[1][0] * 100}
                  y2={stopLine[1][1] * 100}
                  stroke="#22c55e"
                  strokeWidth="1.2"
                />
                <circle cx={stopLine[0][0] * 100} cy={stopLine[0][1] * 100} r="1.4" fill="#22c55e" />
                <circle cx={stopLine[1][0] * 100} cy={stopLine[1][1] * 100} r="1.4" fill="#22c55e" />
                <text
                  x={((stopLine[0][0] + stopLine[1][0]) / 2) * 100}
                  y={Math.max(5, ((stopLine[0][1] + stopLine[1][1]) / 2) * 100 - 2.2)}
                  fill="#86efac"
                  fontSize="3.2"
                  fontWeight="700"
                  textAnchor="middle"
                >
                  LIGNE D&apos;EFFET
                </text>
              </g>
            ) : null}

            {/* Draft stop line while clicking second point */}
            {lineFirst && cursorPt ? (
              <line
                x1={lineFirst[0] * 100}
                y1={lineFirst[1] * 100}
                x2={cursorPt[0] * 100}
                y2={cursorPt[1] * 100}
                stroke="#fde047"
                strokeWidth="1"
                strokeDasharray="2 1"
              />
            ) : null}
          </svg>
        </div>
      </div>

      {/* Right: Controls */}
      <div className="space-y-4 rounded-lg border p-4">
        <SelectField
          name="roi_camera"
          label="Caméra à calibrer"
          value={String(activeCamera.id)}
          onChange={onSelectCamera}
          options={cameraOptions}
        />

        <SelectField
          name="crossing_direction"
          label="Sens de franchissement"
          value={direction}
          onChange={(v) => setDirection(v as Direction)}
          options={DIRECTION_OPTIONS}
          disabled={!isAdmin}
        />

        <div className="space-y-1.5 text-xs text-muted-foreground">
          <p>
            <strong className="text-foreground">Feu tricolore :</strong>{" "}
            {lightBox ? `calibré [${lightBox.map((n) => n.toFixed(2)).join(", ")}]` : "détection auto YOLOX (ou glissez un rectangle)."}
          </p>
          <p>
            <strong className="text-foreground">Ligne d&apos;effet :</strong>{" "}
            {stopLine ? `calibrée (${stopLine[0].map((n) => n.toFixed(2)).join(",")} → ${stopLine[1].map((n) => n.toFixed(2)).join(",")})` : "non tracée (2 clics requis)."}
          </p>
        </div>

        <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs font-medium hover:bg-muted/60">
          <Upload className="size-3.5" />
          Importer une image de référence
          <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
        </label>

        {isAdmin ? (
          <div className="flex gap-2">
            <Button variant="primary" className="flex-1" disabled={saving} onClick={() => void saveRoi()}>
              <Save />
              {saving ? "Enregistrement…" : "Enregistrer"}
            </Button>
            <Button variant="default" disabled={saving} onClick={resetAll}>
              <RotateCcw />
              Effacer
            </Button>
          </div>
        ) : (
          <Notice>Seul un administrateur peut modifier les zones ROI.</Notice>
        )}

        <Notice>
          Astuce : sans ligne d&apos;effet tracée, aucun signalement <code className="text-[11px]">RED_LIGHT</code> ne sera déclenché par erreur.
        </Notice>
      </div>
    </div>
  );
}
