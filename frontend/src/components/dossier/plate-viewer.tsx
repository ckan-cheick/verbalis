"use client";

import React, { useState } from "react";
import { SliderField } from "@/components/admin/fields";
import { HoverZoom } from "@/components/dossier/hover-zoom";

export function PlateViewer({ src }: { src: string }) {
  const [zoom, setZoom] = useState(2);
  const [contrast, setContrast] = useState(110);
  const [brightness, setBrightness] = useState(100);

  return (
    <div>
      <HoverZoom scale={2}>
        <div className="grid h-72 place-items-center overflow-hidden bg-muted p-4">
          <img
            src={src}
            alt="Plaque recadrée"
            className="rounded"
            style={{ transform: `scale(${zoom})`, filter: `contrast(${contrast}%) brightness(${brightness}%)` }}
          />
        </div>
      </HoverZoom>
      <div className="mt-4 grid gap-5 sm:grid-cols-3">
        <SliderField label="Zoom" text={`${zoom.toFixed(1).replace(".", ",")}×`} value={zoom} onChange={setZoom} min={1} max={4} step={0.1} />
        <SliderField label="Contraste" text={`${contrast} %`} value={contrast} onChange={setContrast} min={60} max={200} step={5} />
        <SliderField label="Luminosité" text={`${brightness} %`} value={brightness} onChange={setBrightness} min={60} max={180} step={5} />
      </div>
    </div>
  );
}
