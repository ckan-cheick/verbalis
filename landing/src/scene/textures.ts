import * as THREE from "three";
import { createRandom } from "./kit";

function canvas(w: number, h: number) {
  const element = document.createElement("canvas");
  element.width = w;
  element.height = h;
  return { element, ctx: element.getContext("2d")! };
}

function texture(element: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(element);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Fine speckles and larger stains, used for the asphalt and the laterite. */
export function groundTexture(base: string, light: string, dark: string, seed: number) {
  const size = 512;
  const { element, ctx } = canvas(size, size);
  const random = createRandom(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 46; i++) {
    const x = random.range(0, size);
    const y = random.range(0, size);
    const r = random.range(30, 110);
    ctx.globalAlpha = 0.1;
    // Drawn nine times so that the stain continues on the opposite edge.
    for (const dx of [-size, 0, size]) {
      for (const dy of [-size, 0, size]) {
        const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        g.addColorStop(0, i % 2 ? light : dark);
        g.addColorStop(1, "transparent");
        ctx.fillStyle = g;
        ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  }
  for (let i = 0; i < 9000; i++) {
    ctx.globalAlpha = random.range(0.05, 0.28);
    ctx.fillStyle = random.chance(0.5) ? light : dark;
    const s = random.range(0.6, 2);
    ctx.fillRect(random.range(0, size), random.range(0, size), s, s);
  }
  const t = texture(element);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Laterite dust that creeps over the edge of the road. */
export function dustTexture(color: string) {
  const { element, ctx } = canvas(64, 512);
  const random = createRandom(9);
  for (let y = 0; y < 512; y++) {
    const reach = 26 + Math.sin(y * 0.05) * 8 + Math.sin(y * 0.13 + 2) * 6 + random.range(-3, 3);
    const g = ctx.createLinearGradient(0, 0, reach + 14, 0);
    g.addColorStop(0, color);
    g.addColorStop(1, "transparent");
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = g;
    ctx.fillRect(0, y, 64, 1);
  }
  const t = texture(element);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** The name painted on the road, worn by the traffic. */
export function roadWordTexture(word: string, fontFamily: string) {
  const { element, ctx } = canvas(1024, 1024);
  ctx.fillStyle = "#f2f1ea";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.font = `800 200px ${fontFamily}`;
  const box = ctx.measureText(word);
  const width = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
  const height = box.actualBoundingBoxAscent + box.actualBoundingBoxDescent;
  ctx.save();
  // Road letters are stretched so that drivers read them at a normal height.
  ctx.translate(512, 1010);
  ctx.scale(1000 / width, 990 / height);
  ctx.fillText(word, (box.actualBoundingBoxLeft - box.actualBoundingBoxRight) / 2, -box.actualBoundingBoxDescent);
  ctx.restore();
  const random = createRandom(4);
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 5200; i++) {
    ctx.globalAlpha = random.range(0.1, 0.7);
    ctx.fillRect(random.range(0, 1024), random.range(0, 1024), random.range(1, 4), random.range(2, 14));
  }
  for (const x of [250, 760]) {
    const g = ctx.createLinearGradient(x - 90, 0, x + 90, 0);
    g.addColorStop(0, "transparent");
    g.addColorStop(0.5, "rgba(0,0,0,.34)");
    g.addColorStop(1, "transparent");
    ctx.globalAlpha = 1;
    ctx.fillStyle = g;
    ctx.fillRect(x - 90, 0, 180, 1024);
  }
  return texture(element);
}

/** Straight-on arrow painted on the one-way street. */
export function arrowTexture() {
  const { element, ctx } = canvas(128, 512);
  ctx.fillStyle = "#f2f1ea";
  ctx.beginPath();
  ctx.moveTo(64, 8);
  ctx.lineTo(116, 210);
  ctx.lineTo(80, 210);
  ctx.lineTo(80, 504);
  ctx.lineTo(48, 504);
  ctx.lineTo(48, 210);
  ctx.lineTo(12, 210);
  ctx.fill();
  return texture(element);
}

/** Fictional plate, laid out like the one of the demo videos. */
export function plateTexture(fontFamily: string) {
  const { element, ctx } = canvas(512, 368);
  ctx.fillStyle = "#f4f5f1";
  ctx.beginPath();
  ctx.roundRect(4, 4, 504, 360, 26);
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = "#1d2527";
  ctx.beginPath();
  ctx.roundRect(16, 16, 480, 336, 18);
  ctx.stroke();
  ["#14b53a", "#fcd116", "#ce1126"].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(38 + i * 17, 42, 17, 40);
  });
  ctx.fillStyle = "#1d2527";
  ctx.textAlign = "center";
  ctx.font = `700 34px ${fontFamily}`;
  ctx.fillText("ML", 63, 122);
  ctx.font = `800 158px ${fontFamily}`;
  ctx.fillText("AB 412", 284, 184, 372);
  ctx.fillText("CD", 268, 326);
  return texture(element);
}

/** Round "no entry" sign, and the soft discs used for lights and shadows. */
export function noEntryTexture() {
  const { element, ctx } = canvas(256, 256);
  ctx.fillStyle = "#f4f5f1";
  ctx.beginPath();
  ctx.arc(128, 128, 126, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c8102e";
  ctx.beginPath();
  ctx.arc(128, 128, 116, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f4f5f1";
  ctx.fillRect(40, 104, 176, 48);
  return texture(element);
}

export function softDisc(stops: [number, string][]) {
  const { element, ctx } = canvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return texture(element);
}

/** Light thrown on the road by headlights: narrow near the vehicle, wide further away. */
export function beamTexture() {
  const { element, ctx } = canvas(128, 256);
  const image = ctx.createImageData(128, 256);
  for (let y = 0; y < 256; y++) {
    const far = 1 - y / 255;
    const half = 0.16 + far * 0.34;
    for (let x = 0; x < 128; x++) {
      const side = Math.abs(x / 127 - 0.5) / half;
      const alpha = Math.max(0, 1 - side * side) * Math.pow(1 - far, 1.4) * Math.min(1, (1 - (1 - far)) * 12 + 0.15);
      image.data.set([255, 226, 170, alpha * 255], (y * 128 + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return texture(element);
}
