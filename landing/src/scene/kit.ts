import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export type V3 = [number, number, number];

const UP = new THREE.Vector3(0, 1, 0);

/** Same seed, same city: the camera shots depend on it. */
export function createRandom(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min: number, max: number) => min + (max - min) * next(),
    pick: <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
  };
}

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const templates = new Map<string, THREE.BufferGeometry>();
const template = (key: string, make: () => THREE.BufferGeometry) => {
  let g = templates.get(key);
  if (!g) templates.set(key, (g = make()));
  return g;
};
const world = new THREE.Matrix4();
const normals = new THREE.Matrix3();
const size = new THREE.Vector3();

/**
 * Collects simple shapes, paints them with vertex colours and merges them into one geometry,
 * so that a whole building or vehicle costs a single draw call. Shapes are written straight into
 * shared arrays: the city has thousands of them.
 */
export class Builder {
  private position = new Float32Array(3072);
  private normal = new Float32Array(3072);
  private color = new Float32Array(3072);
  private index = new Uint32Array(2048);
  private vertices = 0;
  private corners = 0;
  /** First vertex, first index and depth of each shape, to cut the result into chunks. */
  private parts: { vertex: number; corner: number; z: number }[] = [];
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  /** `fine` is false for the copies seen from far away: same shapes, fewer triangles. */
  constructor(readonly fine = true) {}

  /** Runs `build` in a frame moved and turned around Y. */
  at(x: number, y: number, z: number, ry: number, build: () => void) {
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(m));
    build();
    this.stack.pop();
  }

  add(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, matrix?: THREE.Matrix4) {
    const top = this.stack[this.stack.length - 1];
    if (matrix) world.multiplyMatrices(top, matrix);
    else world.copy(top);
    normals.getNormalMatrix(world);
    const p = geometry.attributes.position.array;
    const n = geometry.attributes.normal.array;
    const count = geometry.attributes.position.count;
    const order = geometry.index?.array;
    const corners = order ? order.length : count;
    this.reserve(count, corners);
    const [e, q] = [world.elements, normals.elements];
    const c = new THREE.Color(color);
    const first = this.vertices;
    for (let i = 0, at = first * 3; i < count * 3; i += 3, at += 3) {
      const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
      this.position[at] = e[0] * x + e[4] * y + e[8] * z + e[12];
      this.position[at + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      this.position[at + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const [u, v, w] = [n[i], n[i + 1], n[i + 2]];
      const nx = q[0] * u + q[3] * v + q[6] * w;
      const ny = q[1] * u + q[4] * v + q[7] * w;
      const nz = q[2] * u + q[5] * v + q[8] * w;
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      this.normal[at] = nx / length;
      this.normal[at + 1] = ny / length;
      this.normal[at + 2] = nz / length;
      this.color[at] = c.r;
      this.color[at + 1] = c.g;
      this.color[at + 2] = c.b;
    }
    for (let i = 0; i < corners; i++) this.index[this.corners + i] = first + (order ? order[i] : i);
    this.parts.push({ vertex: first, corner: this.corners, z: world.elements[14] });
    this.vertices += count;
    this.corners += corners;
    return this;
  }

  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, rot: V3 = [0, 0, 0]) {
    return this.add(unitBox, color, place(x, y, z, rot).scale(size.set(w, h, d)));
  }

  round(w: number, h: number, d: number, r: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, rot: V3 = [0, 0, 0]) {
    if (!this.fine) return this.box(w, h, d, color, x, y, z, rot);
    return this.add(template(`round ${w} ${h} ${d} ${r}`, () => new RoundedBoxGeometry(w, h, d, 2, r)), color, place(x, y, z, rot));
  }

  ball(r: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, scale: V3 = [1, 1, 1], detail = 16) {
    const around = this.fine ? detail : 6;
    const down = this.fine ? Math.max(8, detail - 4) : 5;
    const m = place(x, y, z).scale(size.set(...scale).multiplyScalar(r));
    return this.add(template(`ball ${around} ${down}`, () => new THREE.SphereGeometry(1, around, down)), color, m);
  }

  /** Tapered rod between two points. */
  rod(a: V3, b: V3, r1: number, r2: number, color: THREE.ColorRepresentation, sides = 10) {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const dir = to.clone().sub(from);
    const length = dir.length();
    const m = new THREE.Matrix4().compose(
      from.add(to).multiplyScalar(0.5),
      new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()),
      new THREE.Vector3(1, 1, 1),
    );
    return this.add(new THREE.CylinderGeometry(r2, r1, length, this.fine ? sides : 4), color, m);
  }

  /** Rod with rounded ends, for arms and legs. */
  limb(a: V3, b: V3, r1: number, r2: number, color: THREE.ColorRepresentation) {
    this.rod(a, b, r1, r2, color, 12);
    if (!this.fine) return this;
    this.ball(r1, color, ...a, [1, 1, 1], 12);
    return this.ball(r2, color, ...b, [1, 1, 1], 12);
  }

  /** Side profile given as [z, y] points, pushed along X and centred on it. */
  profile(points: [number, number][] | THREE.Shape, width: number, bevel: number, color: THREE.ColorRepresentation, x = 0) {
    const shape = points instanceof THREE.Shape ? points : new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
    const depth = Math.max(0.001, width - bevel * 2);
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: this.fine ? 3 : 1,
      curveSegments: this.fine ? 10 : 3,
    });
    // Shape X becomes world Z, the extrusion runs along world X.
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, -depth / 2 + x, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1));
    // That change of axes mirrors the shape: turn the triangles back.
    flip(g);
    return this.add(g, color);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "color"] as const) g.setAttribute(name, new THREE.BufferAttribute(this[name].slice(0, this.vertices * 3), 3));
    const order = this.index.subarray(0, this.corners);
    g.setIndex(new THREE.BufferAttribute(this.vertices < 65536 ? new Uint16Array(order) : order.slice(), 1));
    return g;
  }

  /** Same content in several pieces along the avenue, so that those out of view are not drawn. */
  chunks(limits: number[]): THREE.BufferGeometry[] {
    const lists = limits.map(() => [] as number[]);
    this.parts.forEach(({ z }, i) => lists[Math.max(0, limits.findIndex((limit) => z >= limit))].push(i));
    return lists
      .filter((list) => list.length)
      .map((list) => {
        const piece = new Builder();
        for (const i of list) {
          const from = this.parts[i];
          const to = this.parts[i + 1] ?? { vertex: this.vertices, corner: this.corners };
          piece.reserve(to.vertex - from.vertex, to.corner - from.corner);
          for (const name of ["position", "normal", "color"] as const) {
            piece[name].set(this[name].subarray(from.vertex * 3, to.vertex * 3), piece.vertices * 3);
          }
          for (let k = from.corner; k < to.corner; k++) piece.index[piece.corners++] = this.index[k] - from.vertex + piece.vertices;
          piece.vertices += to.vertex - from.vertex;
        }
        return piece.build();
      });
  }

  private reserve(vertices: number, corners: number) {
    const needed = (this.vertices + vertices) * 3;
    if (needed > this.position.length) {
      for (const name of ["position", "normal", "color"] as const) {
        const larger = new Float32Array(Math.max(needed, this[name].length * 2));
        larger.set(this[name]);
        this[name] = larger;
      }
    }
    if (this.corners + corners > this.index.length) {
      const larger = new Uint32Array(Math.max(this.corners + corners, this.index.length * 2));
      larger.set(this.index);
      this.index = larger;
    }
  }
}

function flip(g: THREE.BufferGeometry) {
  const flat = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(flat.attributes)) {
    const a = flat.attributes[name] as THREE.BufferAttribute;
    const n = a.itemSize;
    for (let i = 0; i < a.count; i += 3) {
      for (let k = 0; k < n; k++) {
        const second = a.array[(i + 1) * n + k];
        a.array[(i + 1) * n + k] = a.array[(i + 2) * n + k];
        a.array[(i + 2) * n + k] = second;
      }
    }
  }
}

export function place(x: number, y: number, z: number, rot: V3 = [0, 0, 0]) {
  return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)).setPosition(x, y, z);
}
