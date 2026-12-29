"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";

export type Box = [number, number, number, number];
export type Line = [[number, number], [number, number]];
export type LightState = "RED" | "AMBER" | "GREEN" | "UNKNOWN";
/** Side of the line the vehicles drive to, or both. */
export type Direction = "ANY" | "FORWARD" | "BACKWARD";

export interface Zones {
  box: Box | null;
  line: Line | null;
  direction: Direction;
}

export interface CalibrationResult {
  camera_moves?: boolean;
  seconds?: number;
  vehicles?: number;
  // SUGGEST
  lights?: { box: Box; states: Record<LightState, number> }[];
  line?: { stop_line: Line; crossing_direction: Direction; basis: "stopped" | "traffic" } | null;
  // TEST
  states?: Record<LightState, number>;
  timeline?: string;
  crossed?: number;
  crossed_on_red?: number;
  right_way?: number;
  wrong_way?: number;
}

export interface CalibrationState {
  sources: { value: string; label: string }[];
  image_url: string | null;
  calibration: {
    id: string;
    mode: "SUGGEST" | "TEST";
    status: "PENDING" | "RUNNING" | "DONE" | "FAILED";
    source_label: string;
    result: CalibrationResult;
    error: string;
    created_at: string;
  } | null;
}

export const isBusy = (state: CalibrationState | undefined) =>
  state?.calibration?.status === "PENDING" || state?.calibration?.status === "RUNNING";

export const calibrationKey = (cameraId: number | undefined) => ["camera-calibration", cameraId];

export const useCalibration = (cameraId: number | undefined, enabled: boolean) =>
  useQuery<CalibrationState>({
    queryKey: calibrationKey(cameraId),
    queryFn: () => apiFetch(`/cameras/${cameraId}/calibration/`),
    enabled: enabled && cameraId !== undefined,
    refetchInterval: (query) => (isBusy(query.state.data) ? 1500 : false),
  });

export function readZones(config: Record<string, unknown> | undefined): Zones {
  const box = config?.traffic_light_box;
  const line = config?.stop_line;
  const zones: Zones = {
    box: Array.isArray(box) && box.length === 4 ? (box as Box) : null,
    line: Array.isArray(line) && line.length === 2 ? (line as Line) : null,
    direction: "ANY",
  };
  const direction = config?.crossing_direction;
  if (direction === "FORWARD" || direction === "BACKWARD") {
    zones.direction = direction;
  } else if (zones.line && (direction === "TOP_TO_BOTTOM" || direction === "BOTTOM_TO_TOP")) {
    // Older settings name the direction on the picture instead of the side of the line.
    const down = zones.line[1][0] >= zones.line[0][0];
    zones.direction = (direction === "TOP_TO_BOTTOM") === down ? "FORWARD" : "BACKWARD";
  }
  return zones;
}

export function writeZones({ box, line, direction }: Zones): Record<string, unknown> {
  return {
    crossing_direction: direction,
    ...(box ? { traffic_light_box: box } : {}),
    ...(line ? { stop_line: line } : {}),
  };
}

/** The wrong-way line; its direction is the one vehicles are allowed to follow. */
export function readWrongWay(config: Record<string, unknown> | undefined): Zones {
  const line = config?.wrong_way_line;
  return {
    box: null,
    line: Array.isArray(line) && line.length === 2 ? (line as Line) : null,
    direction: config?.allowed_direction === "FORWARD" ? "FORWARD" : "BACKWARD",
  };
}

export function writeWrongWay({ line, direction }: Zones): Record<string, unknown> {
  return line ? { wrong_way_line: line, allowed_direction: direction } : {};
}

export const hasZones = (config: Record<string, unknown> | undefined) =>
  Boolean(readZones(config).line || readWrongWay(config).line);
