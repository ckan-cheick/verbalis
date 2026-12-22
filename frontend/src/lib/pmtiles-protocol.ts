"use client";

import maplibregl from "maplibre-gl";
import { Protocol } from "pmtiles";

let pmtilesProtocolRegistered = false;

export function ensurePmtilesProtocol() {
  if (pmtilesProtocolRegistered || typeof window === "undefined") return;
  const protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile);
  pmtilesProtocolRegistered = true;
}
