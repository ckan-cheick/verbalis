"use client";

import React, { useRef, useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import { Box, Line, Zones } from "@/lib/calibration";

const W = 1000;
const MIN_SIZE = 0.012;
const STEP = 0.005;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const round = (value: number) => Number(clamp(value).toFixed(4));

type Point = [number, number];
type Part = "box" | "box-start" | "box-end" | "line" | "line-0" | "line-1";

/** Moves a part of the zones by (dx, dy), in fractions of the picture. */
function move(zones: Zones, part: Part, dx: number, dy: number): Zones {
  if (part.startsWith("box") && zones.box) {
    let [x1, y1, x2, y2] = zones.box;
    if (part === "box") {
      const mx = Math.min(1 - x2, Math.max(-x1, dx));
      const my = Math.min(1 - y2, Math.max(-y1, dy));
      [x1, y1, x2, y2] = [x1 + mx, y1 + my, x2 + mx, y2 + my];
    } else if (part === "box-start") {
      [x1, y1] = [Math.min(x1 + dx, x2 - MIN_SIZE), Math.min(y1 + dy, y2 - MIN_SIZE)];
    } else {
      [x2, y2] = [Math.max(x2 + dx, x1 + MIN_SIZE), Math.max(y2 + dy, y1 + MIN_SIZE)];
    }
    return { ...zones, box: [round(x1), round(y1), round(x2), round(y2)] };
  }
  if (part.startsWith("line") && zones.line) {
    const [a, b] = zones.line;
    if (part === "line") {
      const mx = Math.min(1 - Math.max(a[0], b[0]), Math.max(-Math.min(a[0], b[0]), dx));
      const my = Math.min(1 - Math.max(a[1], b[1]), Math.max(-Math.min(a[1], b[1]), dy));
      return { ...zones, line: [a, b].map(([x, y]) => [round(x + mx), round(y + my)]) as Line };
    }
    const next: Line = [[...a], [...b]];
    const end = part === "line-0" ? 0 : 1;
    next[end] = [round(next[end][0] + dx), round(next[end][1] + dy)];
    return { ...zones, line: next };
  }
  return zones;
}

const KEYS: Record<string, Point> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
};

export function RoiCanvas({
  image,
  alt,
  zones,
  onChange,
  otherLights,
  lineLabel,
  disabled,
}: {
  image: string;
  alt: string;
  zones: Zones;
  onChange: (zones: Zones) => void;
  /** Lights the analysis also found: a click picks one. */
  otherLights: Box[];
  lineLabel: string;
  disabled: boolean;
}) {
  const { tr } = useI18n();
  const svg = useRef<SVGSVGElement | null>(null);
  const drag = useRef<{ part: Part; from: Point; zones: Zones } | null>(null);
  const [ratio, setRatio] = useState(16 / 9);
  const H = W / ratio;

  function at(event: React.PointerEvent): Point {
    const rect = svg.current!.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  }

  const grip = (part: Part, label: string) =>
    disabled
      ? {}
      : {
          role: "button",
          "aria-label": tr(`${label}. Flèches du clavier pour déplacer.`, `${label}. Use arrow keys to move.`),
          tabIndex: 0,
          onPointerDown: (event: React.PointerEvent) => {
            event.preventDefault();
            svg.current?.setPointerCapture(event.pointerId);
            drag.current = { part, from: at(event), zones };
          },
          onKeyDown: (event: React.KeyboardEvent) => {
            const by = KEYS[event.key];
            if (!by) return;
            event.preventDefault();
            onChange(move(zones, part, by[0], by[1]));
          },
          className: "cursor-move outline-none focus-visible:[stroke:white]",
        };

  function onPointerMove(event: React.PointerEvent) {
    const current = drag.current;
    if (!current) return;
    const [x, y] = at(event);
    onChange(move(current.zones, current.part, x - current.from[0], y - current.from[1]));
  }

  const { box, line, direction } = zones;
  const a: Point | null = line ? [line[0][0] * W, line[0][1] * H] : null;
  const b: Point | null = line ? [line[1][0] * W, line[1][1] * H] : null;

  return (
    <div className="relative w-full overflow-hidden select-none" style={{ aspectRatio: ratio }}>
      <img
        src={image}
        alt={alt}
        draggable={false}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight);
        }}
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="absolute inset-0 h-full w-full touch-none"
        onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        {otherLights.map((other) => (
          <rect
            key={other.join()}
            x={other[0] * W}
            y={other[1] * H}
            width={(other[2] - other[0]) * W}
            height={(other[3] - other[1]) * H}
            fill="rgb(255 255 255 / 0.15)"
            stroke="white"
            strokeWidth={2}
            strokeDasharray="6 4"
            {...(disabled
              ? {}
              : {
                  role: "button",
                  tabIndex: 0,
                  "aria-label": tr("Choisir ce feu", "Select this traffic light"),
                  className: "cursor-pointer outline-none focus-visible:[stroke-width:5]",
                  onClick: () => onChange({ ...zones, box: other }),
                  onKeyDown: (event: React.KeyboardEvent) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onChange({ ...zones, box: other });
                    }
                  },
                })}
          />
        ))}

        {box ? (
          <g>
            <rect
              x={box[0] * W}
              y={box[1] * H}
              width={(box[2] - box[0]) * W}
              height={(box[3] - box[1]) * H}
              fill="rgb(239 68 68 / 0.15)"
              stroke="#ef4444"
              strokeWidth={3}
              {...grip("box", tr("Cadre du feu", "Traffic light box"))}
            />
            <Label x={((box[0] + box[2]) / 2) * W} y={box[1] * H < 34 ? box[3] * H + 24 : box[1] * H - 12} width={W}>
              {tr("Feu", "Light")}
            </Label>
            {disabled ? null : (
              <>
                <Handle
                  x={box[0] * W}
                  y={box[1] * H}
                  color="#ef4444"
                  {...grip("box-start", tr("Coin haut du cadre du feu", "Top corner of traffic light box"))}
                />
                <Handle
                  x={box[2] * W}
                  y={box[3] * H}
                  color="#ef4444"
                  {...grip("box-end", tr("Coin bas du cadre du feu", "Bottom corner of traffic light box"))}
                />
              </>
            )}
          </g>
        ) : null}

        {a && b ? (
          <g>
            <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="rgb(0 0 0 / 0.5)" strokeWidth={8} />
            <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#facc15" strokeWidth={4} />
            {/* Wide invisible stroke: a thin line is hard to catch. */}
            <line
              x1={a[0]}
              y1={a[1]}
              x2={b[0]}
              y2={b[1]}
              stroke="transparent"
              strokeWidth={26}
              {...grip("line", lineLabel)}
            />
            {direction !== "BACKWARD" ? <Arrow a={a} b={b} side={1} /> : null}
            {direction !== "FORWARD" ? <Arrow a={a} b={b} side={-1} /> : null}
            {disabled ? null : (
              <>
                <Handle
                  x={a[0]}
                  y={a[1]}
                  color="#facc15"
                  {...grip("line-0", tr("Première extrémité de la ligne", "First endpoint of the line"))}
                />
                <Handle
                  x={b[0]}
                  y={b[1]}
                  color="#facc15"
                  {...grip("line-1", tr("Seconde extrémité de la ligne", "Second endpoint of the line"))}
                />
              </>
            )}
          </g>
        ) : null}
      </svg>
    </div>
  );
}

function Handle({ x, y, color, ...props }: { x: number; y: number; color: string } & React.SVGProps<SVGCircleElement>) {
  return <circle cx={x} cy={y} r={10} fill={color} stroke="black" strokeOpacity={0.6} strokeWidth={3} {...props} />;
}

function Label({ x, y, width, children }: { x: number; y: number; width: number; children: string }) {
  return (
    <text
      x={Math.min(width - 30, Math.max(30, x))}
      y={y}
      textAnchor="middle"
      fontSize={20}
      fontWeight={600}
      fill="white"
      stroke="black"
      strokeWidth={4}
      paintOrder="stroke"
      className="pointer-events-none"
    >
      {children}
    </text>
  );
}

/** Shows where the vehicles go once past the line. */
function Arrow({ a, b, side }: { a: Point; b: Point; side: 1 | -1 }) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = (-(b[1] - a[1]) / length) * side;
  const ny = ((b[0] - a[0]) / length) * side;
  const [cx, cy] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const point = (along: number, across: number) =>
    `${cx + nx * along - ny * across},${cy + ny * along + nx * across}`;
  return (
    <polygon
      points={[point(6, -6), point(34, -6), point(34, -17), point(60, 0), point(34, 17), point(34, 6), point(6, 6)].join(" ")}
      fill="#facc15"
      stroke="black"
      strokeOpacity={0.6}
      strokeWidth={2}
      strokeLinejoin="round"
      className="pointer-events-none"
    />
  );
}
