import * as THREE from "three";
import type { V3 } from "./kit";

export interface Box {
  /** Either an object that moves, or a fixed centre. */
  object?: THREE.Object3D;
  center?: THREE.Vector3;
  size: V3;
  color: string;
  label: string;
  alpha: number;
  strong?: boolean;
}

export interface Line {
  from: THREE.Vector3;
  to: THREE.Vector3;
  arrow?: THREE.Vector3;
  color: string;
  label: string;
  alpha: number;
}

const point = new THREE.Vector3();

/** Draws the detections flat on the image, with the look of the worker's annotated snapshots. */
export function drawOverlay(
  canvas: HTMLCanvasElement,
  camera: THREE.PerspectiveCamera,
  { boxes, lines }: { boxes: Box[]; lines: Line[] },
  { width, height, pixelRatio, font }: { width: number; height: number; pixelRatio: number; font: string },
) {
  const w = Math.round(width * pixelRatio);
  const h = Math.round(height * pixelRatio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const small = width < 700;
  const fontSize = small ? 10 : 12;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  const project = (v: THREE.Vector3) => {
    point.copy(v).project(camera);
    return { x: (point.x * 0.5 + 0.5) * width, y: (0.5 - point.y * 0.5) * height, behind: point.z > 1 };
  };

  const tags: { label: string; color: string; x: number; y: number; alpha: number }[] = [];
  const lineTags: typeof tags = [];

  for (const line of lines) {
    const a = project(line.from);
    const b = project(line.to);
    if (a.behind || b.behind) continue;
    ctx.globalAlpha = line.alpha;
    ctx.strokeStyle = ctx.fillStyle = line.color;
    ctx.lineWidth = small ? 3 : 4;
    ctx.lineCap = "round";
    // The line is drawn from one kerb to the other as it is switched on.
    const end = { x: a.x + (b.x - a.x) * line.alpha, y: a.y + (b.y - a.y) * line.alpha };
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (line.arrow) {
      const tip = project(line.arrow);
      const angle = Math.atan2(tip.y - middle.y, tip.x - middle.x);
      const head = small ? 12 : 16;
      ctx.beginPath();
      ctx.moveTo(middle.x, middle.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.moveTo(tip.x - Math.cos(angle - 0.6) * head, tip.y - Math.sin(angle - 0.6) * head);
      ctx.lineTo(tip.x, tip.y);
      ctx.lineTo(tip.x - Math.cos(angle + 0.6) * head, tip.y - Math.sin(angle + 0.6) * head);
      ctx.stroke();
    }
    if (line.alpha > 0.9) lineTags.push({ label: line.label, color: line.color, x: a.x, y: a.y + fontSize + 16, alpha: 1 });
  }

  // Far boxes first, so that the closest ones stay readable.
  const placed = boxes
    .map((box) => {
      let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < 8; i++) {
        const corner = new THREE.Vector3((i & 1 ? 0.5 : -0.5) * box.size[0], (i & 2 ? 0.5 : -0.5) * box.size[1], (i & 4 ? 0.5 : -0.5) * box.size[2]);
        if (box.object) {
          corner.y += box.size[1] / 2;
          corner.applyMatrix4(box.object.matrixWorld);
        } else corner.add(box.center!);
        const p = project(corner);
        if (p.behind) return null;
        x1 = Math.min(x1, p.x);
        y1 = Math.min(y1, p.y);
        x2 = Math.max(x2, p.x);
        y2 = Math.max(y2, p.y);
      }
      return { box, x1, y1, x2, y2 };
    })
    .filter((item) => item !== null)
    .filter(({ x1, y1, x2, y2 }) => x2 > 0 && x1 < width && y2 > 0 && y1 < height && y2 - y1 > 13)
    .sort((a, b) => Number(a.box.strong ?? false) - Number(b.box.strong ?? false) || a.y2 - b.y2);

  for (const { box, ...r } of placed) {
    const grow = (1 - box.alpha) * 0.22;
    const x = r.x1 - (r.x2 - r.x1) * grow;
    const y = r.y1 - (r.y2 - r.y1) * grow;
    const bw = (r.x2 - r.x1) * (1 + grow * 2);
    const bh = (r.y2 - r.y1) * (1 + grow * 2);
    ctx.globalAlpha = box.alpha;
    ctx.strokeStyle = box.color;
    ctx.lineWidth = box.strong ? 3 : bh > 60 ? 2 : 1.5;
    ctx.strokeRect(x, y, bw, bh);
    if (bh >= (small ? 34 : 30) || box.strong) tags.push({ label: box.label, color: box.color, x: x - ctx.lineWidth / 2, y: y - ctx.lineWidth / 2, alpha: box.alpha });
  }

  // Lines, then the closest first: a label that would cover another one is left out, its box is enough.
  ctx.font = `600 ${fontSize}px ${font}`;
  const th = fontSize + 8;
  const taken: [number, number, number, number][] = [];
  for (const { label, color, x, y, alpha } of [...lineTags, ...tags.reverse()]) {
    const tw = ctx.measureText(label).width + 12;
    const lx = Math.max(0, Math.min(width - tw, x));
    const ly = Math.max(th, y);
    if (taken.some(([x1, y1, x2, y2]) => lx < x2 && lx + tw > x1 && ly - th < y2 && ly > y1)) continue;
    taken.push([lx, ly - th, lx + tw, ly]);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(lx, ly - th, tw, th);
    ctx.fillStyle = color === "#ffd700" || color === "#facc15" ? "#1d2527" : "#ffffff";
    ctx.fillText(label, lx + 6, ly - th / 2 + 0.5);
  }
  ctx.globalAlpha = 1;
}
