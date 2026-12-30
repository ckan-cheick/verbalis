import * as THREE from "three";
import { Builder, createRandom } from "./kit";
import { ONE_WAY_LINE_X, STOP_LINE_Z } from "./state";
import { Swarm, type Kind, type View } from "./swarm";
import { arrowTexture, dustTexture, groundTexture, noEntryTexture, roadWordTexture, softDisc } from "./textures";

const NORTH = -330;
const SOUTH = 100;
/** The one-way street on the right-hand side of the avenue. */
export const SIDE_STREET = { from: -59.2, to: -51 };

const WALLS = ["#b8a690", "#c18e6a", "#cda478", "#c4957f", "#cbc4b6", "#d3c092", "#aab39c", "#b57f5e"] as const;
const DOORS = ["#2f6f8f", "#3c7a59", "#7d5a3c", "#86949b", "#a8543a"] as const;
const AWNINGS = ["#2c7a55", "#b5432f", "#d9a32a", "#3b688f", "#d8d2c3"] as const;
const CLOTHES = ["#d9a32a", "#2f7f9c", "#b5432f", "#f0ede3", "#5b3f7a", "#2c7a55", "#d56f3e"] as const;

export function createCity(fontFamily: string) {
  const group = new THREE.Group();
  const random = createRandom(23);
  const solid = new Builder();
  const lit = new Builder();
  const lampHeads = new Builder();
  const paint = new Builder();
  const pools: [number, number, number][] = [];

  ground(group, fontFamily);
  markings(paint);
  median(solid);
  trafficLights(solid);
  streetLamps(solid, lampHeads, pools);
  avenueBuildings();
  sideStreets();
  skyline(solid);
  shoulders();
  oneWaySigns(group, solid);
  wires(group, solid);

  function avenueBuildings() {
    for (const side of [1, -1]) {
      let z = 84;
      while (z > NORTH + 10) {
        const w = random.range(8, 15);
        const middle = z - w / 2;
        const crossesStreet = middle + w / 2 > -9 && middle - w / 2 < 9;
        const crossesSide = side > 0 && middle + w / 2 > SIDE_STREET.from - 3 && middle - w / 2 < SIDE_STREET.to + 3;
        if (crossesStreet) {
          z = -9.5;
          continue;
        }
        if (crossesSide) {
          z = SIDE_STREET.from - 3.2;
          continue;
        }
        const setback = 18.5 + random.range(0, 2.5);
        // Along the part of the avenue filmed for the helmet, low walls and trees as in the demo video.
        const low = side > 0 && middle < -92 && middle > -190;
        if (low && random.chance(0.6)) brickWall(side * (setback - 1), middle, w, side);
        else building(side * setback, middle, w, random.range(8, 12), low ? 1 : random.pick([1, 2, 2, 3, 3, 4]), -side * Math.PI * 0.5);
        z -= w + random.range(0.4, 2.6);
      }
      // Second row, only there to thicken the horizon
      for (let k = 0; k < 24; k++) {
        const h = random.range(6, 13);
        const at = 70 - k * 17 + random.range(-4, 4);
        if (Math.abs(at) < 16 || (side > 0 && Math.abs(at + 55) < 14)) continue;
        solid.box(random.range(9, 16), h, random.range(8, 13), random.pick(WALLS), side * random.range(38, 62), h / 2, at);
      }
    }
  }

  function sideStreets() {
    for (const side of [1, -1]) {
      for (const [z, turn] of [[9.8, 0], [-9.8, Math.PI]] as const) {
        for (let x = 34; x < 110; x += random.range(12, 16)) {
          building(side * x, z, 11, 9, random.pick([1, 2, 2, 3]), turn === 0 ? Math.PI : 0);
        }
      }
    }
    for (const [z, turn] of [[SIDE_STREET.to + 2.6, Math.PI], [SIDE_STREET.from - 2.6, 0]] as const) {
      for (let x = 37; x < 118; x += random.range(11, 14)) {
        building(x, z, 10.5, 9, random.pick([2, 2, 3, 3, 4]), turn);
      }
    }
  }

  /** Front face on local +Z, passing through (x, z). */
  function building(x: number, z: number, w: number, d: number, floors: number, turn: number) {
    const wall = random.pick(WALLS);
    const trim = new THREE.Color(wall).offsetHSL(0, -0.04, 0.1);
    const door = random.pick(DOORS);
    const floor = 3.1;
    const h = floors * floor + 0.35;
    solid.at(x, 0, z, turn, () => {
      solid.box(w, h, d, wall, 0, h / 2, -d / 2);
      solid.box(w + 0.16, 0.42, d + 0.16, trim, 0, h + 0.2, -d / 2);
      solid.box(w - 0.3, 0.06, d - 0.3, "#8f8375", 0, h + 0.42, -d / 2);
      // Ground floor: metal doors under an awning
      const bays = Math.max(2, Math.round(w / 3.1));
      const step = w / bays;
      const shop = random.chance(0.6);
      for (let i = 0; i < bays; i++) {
        const cx = -w / 2 + step * (i + 0.5);
        if (shop || i === 1) {
          solid.box(step * 0.62, 2.25, 0.1, i % 2 ? door : random.pick(DOORS), cx, 1.13, 0.03);
          for (const k of [-0.2, 0, 0.2]) solid.box(0.03, 2.1, 0.04, "#4d555a", cx + step * k, 1.12, 0.09);
        } else window(cx, 1.6, 1.1, 1.15);
      }
      if (shop) solid.box(w * random.range(0.5, 0.92), 0.07, 1.5, random.pick(AWNINGS), random.range(-0.4, 0.4), 2.62, 0.72, [0.16, 0, 0]);
      for (let f = 1; f < floors; f++) {
        const y = f * floor;
        solid.box(w + 0.1, 0.16, d + 0.1, trim, 0, y + 0.1, -d / 2);
        const balcony = random.chance(0.45);
        if (balcony) {
          solid.box(w * 0.8, 0.14, 1.1, trim, 0, y + 0.12, 0.55);
          solid.box(w * 0.8, 0.06, 0.06, "#5a5f60", 0, y + 1.05, 1.05);
          for (let i = 0; i <= 12; i++) solid.box(0.035, 0.9, 0.035, "#5a5f60", -w * 0.4 + (w * 0.8 * i) / 12, y + 0.6, 1.05);
        }
        for (let i = 0; i < bays; i++) window(-w / 2 + step * (i + 0.5), y + 1.65, balcony ? 1.05 : 1.2, balcony ? 1.7 : 1.25);
      }
      // Side windows, seen from the crossings
      for (const s of [-1, 1]) {
        for (let f = 0; f < floors; f++) {
          for (const k of [0.3, 0.7]) solid.box(0.05, 1.15, 1, "#38444a", s * (w / 2 + 0.01), f * floor + 1.7, -d * k);
        }
      }
      // Roof
      if (random.chance(0.6)) {
        const tx = random.range(-w * 0.3, w * 0.3);
        const tz = -d * random.range(0.3, 0.7);
        solid.box(1.1, 0.7, 1.1, trim, tx, h + 0.75, tz);
        solid.rod([tx, h + 1.1, tz], [tx, h + 2.3, tz], 0.55, 0.55, random.pick(["#23282b", "#2b5d86"]), 14);
      }
      if (random.chance(0.5)) {
        for (let i = 0; i < 4; i++) solid.rod([-w * 0.42 + i * w * 0.28, h, -0.4], [-w * 0.42 + i * w * 0.28, h + 1.3, -0.4], 0.03, 0.03, "#77604f", 5);
      }

      function window(cx: number, cy: number, ww: number, wh: number) {
        solid.box(ww + 0.18, wh + 0.18, 0.08, trim, cx, cy, 0.02);
        solid.box(ww, wh, 0.08, "#36434a", cx, cy, 0.05);
        solid.box(0.05, wh, 0.05, trim, cx, cy, 0.09);
        if (random.chance(0.42)) {
          const m = new THREE.Matrix4().makeRotationY(turn).setPosition(x, 0, z);
          lit.add(
            new THREE.PlaneGeometry(ww, wh),
            random.pick(["#ffcf87", "#ffdca6", "#ffc06a", "#dfe9ff"]),
            m.multiply(new THREE.Matrix4().setPosition(cx, cy, 0.125)),
          );
        }
      }
    });
  }

  function brickWall(x: number, z: number, length: number, side: number) {
    const h = random.range(2, 2.6);
    solid.box(0.3, h, length, random.pick(["#a9795a", "#b1896c", "#9c8a78"]), x, h / 2, z);
    for (let i = 0; i <= 3; i++) solid.box(0.42, h + 0.18, 0.42, "#b7a28c", x, (h + 0.18) / 2, z - length / 2 + (length * i) / 3);
    if (random.chance(0.6)) solid.box(0.12, h - 0.1, 2.6, random.pick(DOORS), x - side * 0.14, h / 2, z);
  }

  function shoulders() {
    // Kiosks, umbrellas and people on the laterite
    for (const side of [1, -1]) {
      for (let z = 74; z > NORTH + 20; z -= random.range(9, 17)) {
        if (Math.abs(z) < 15 || (side > 0 && Math.abs(z + 55) < 13)) continue;
        const x = side * random.range(14.6, 16.4);
        if (random.chance(0.5)) {
          const color = random.pick(AWNINGS);
          solid.box(1.9, 2.1, 1.9, color, x, 1.1, z);
          solid.box(2.4, 0.1, 2.4, "#c9ccc9", x, 2.22, z, [0, 0, side * 0.06]);
          solid.box(0.08, 0.95, 1.4, "#2a3338", x - side * 0.96, 1.45, z);
          solid.box(0.6, 0.08, 1.5, "#d9d4c6", x - side * 1.2, 0.95, z);
        } else {
          const color = random.pick(AWNINGS);
          solid.rod([x, 0, z], [x, 2.3, z], 0.035, 0.035, "#dcd8cc", 6);
          solid.add(new THREE.ConeGeometry(1.5, 0.6, 9), color, new THREE.Matrix4().setPosition(x, 2.35, z));
          solid.box(1.3, 0.72, 0.8, "#94714e", x, 0.36, z);
          for (let i = 0; i < 6; i++) solid.ball(0.12, random.pick(["#d8792c", "#c9a227", "#7d9a3c"]), x - 0.5 + i * 0.2, 0.8, z + random.range(-0.2, 0.2), [1, 1, 1], 8);
        }
        const crowd = random.pick([1, 2, 2, 3]);
        for (let i = 0; i < crowd; i++) person(x - side * random.range(1.5, 3.4), z + random.range(-3, 3), random.range(0, 6));
      }
    }
  }

  function person(x: number, z: number, turn: number) {
    const cloth = random.pick(CLOTHES);
    solid.at(x, 0, z, turn, () => {
      if (random.chance(0.5)) {
        solid.rod([0, 0.08, 0], [0, 1.4, 0], 0.3, 0.17, cloth, 12);
      } else {
        solid.limb([-0.08, 0.08, 0], [-0.08, 0.84, 0], 0.06, 0.08, "#2a2d34");
        solid.limb([0.08, 0.08, 0.1], [0.08, 0.84, 0], 0.06, 0.08, "#2a2d34");
        solid.rod([0, 0.82, 0], [0, 1.42, 0], 0.17, 0.19, cloth, 12);
      }
      for (const s of [-1, 1]) solid.limb([s * 0.2, 1.36, 0], [s * 0.27, 0.86, -0.06], 0.055, 0.04, cloth);
      solid.ball(0.115, "#46301f", 0, 1.62, 0, [0.92, 1.1, 1], 12);
      solid.ball(0.12, random.chance(0.5) ? "#1a1718" : cloth, 0, 1.655, 0.015, [0.95, 0.95, 1], 12);
    });
  }

  // Everything that never moves becomes one mesh per material.
  const wall = new THREE.MeshLambertMaterial({ vertexColors: true });
  for (const piece of solid.chunks([40, -20, -75, -130, -190, -Infinity])) {
    const mesh = new THREE.Mesh(shadeBase(piece), wall);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  const paintMesh = new THREE.Mesh(paint.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  paintMesh.receiveShadow = true;
  const litMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, toneMapped: false });
  const litMesh = new THREE.Mesh(lit.build(), litMaterial);
  const headMaterial = new THREE.MeshBasicMaterial({ color: "#d9d9d2", toneMapped: false });
  const headMesh = new THREE.Mesh(lampHeads.build(), headMaterial);
  group.add(paintMesh, litMesh, headMesh);

  const poolMaterial = new THREE.MeshBasicMaterial({
    map: softDisc([
      [0, "rgba(255,190,110,.85)"],
      [0.45, "rgba(255,170,90,.32)"],
      [1, "rgba(255,160,80,0)"],
    ]),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const poolMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), poolMaterial, pools.length);
  pools.forEach(([x, z, size], i) => poolMesh.setMatrixAt(i, new THREE.Matrix4().makeScale(size, 1, size).setPosition(x, 0.045, z)));
  poolMesh.frustumCulled = false;
  group.add(poolMesh);

  const forest = trees();
  group.add(forest.group);
  const lights = signalLamps(group);

  return {
    group,
    lights,
    place: forest.place,
    setLamps(k: number) {
      litMaterial.opacity = k;
      litMesh.visible = k > 0.02;
      poolMaterial.opacity = k * 0.62;
      poolMesh.visible = k > 0.02;
      headMaterial.color.setRGB(0.85 + k * 0.6, 0.85 + k * 0.2, 0.82 - k * 0.2);
    },
  };
}

/** Darkens the foot of walls: cheap replacement for ambient occlusion. */
function shadeBase(g: THREE.BufferGeometry) {
  const position = g.attributes.position;
  const color = g.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const k = 0.74 + 0.26 * Math.min(1, Math.max(0, position.getY(i)) / 2.4);
    color.setXYZ(i, color.getX(i) * k, color.getY(i) * k, color.getZ(i) * k);
  }
  return g;
}

function ground(group: THREE.Group, fontFamily: string) {
  const laterite = groundTexture("#b8714a", "#cf8d62", "#99583a", 3);
  laterite.repeat.set(46, 60);
  const plain = new THREE.Mesh(new THREE.PlaneGeometry(620, 800).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: laterite }));
  plain.position.set(0, 0, -130);
  plain.receiveShadow = true;
  group.add(plain);

  const asphalt = groundTexture("#706d6b", "#8b8784", "#57544f", 7);
  const road = (w: number, l: number, x: number, z: number, y: number) => {
    // Same picture on every road, repeated to its own size.
    const map = asphalt.clone();
    map.repeat.set(w / 7, l / 7);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map }));
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  road(16.9, SOUTH - NORTH, 0, (SOUTH + NORTH) / 2, 0.02);
  road(230, 12, 0, 0, 0.024);
  road(112, SIDE_STREET.to - SIDE_STREET.from, 64.3, (SIDE_STREET.to + SIDE_STREET.from) / 2, 0.022);

  // Pavements
  const slab = new Builder();
  for (const side of [1, -1]) {
    const gaps = side > 0 ? [[SOUTH, 8.6], [-8.6, SIDE_STREET.to + 1.6], [SIDE_STREET.from - 1.6, NORTH]] : [[SOUTH, 8.6], [-8.6, NORTH]];
    for (const [a, b] of gaps) {
      slab.box(2.1, 0.16, a - b, "#b58a6c", side * 9.75, 0.08, (a + b) / 2);
      slab.box(0.24, 0.2, a - b, "#cfc6b6", side * 8.62, 0.1, (a + b) / 2);
      for (let z = a; z > b; z -= 2) slab.box(2.1, 0.005, 0.05, "#96705a", side * 9.8, 0.163, z);
    }
  }
  for (const z of [SIDE_STREET.to + 0.9, SIDE_STREET.from - 0.9]) slab.box(100, 0.16, 1.7, "#b58a6c", 60.8, 0.08, z);
  const pavement = new THREE.Mesh(slab.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  pavement.receiveShadow = true;
  group.add(pavement);

  const dust = dustTexture("#b8714a");
  dust.repeat.set(1, (SOUTH - NORTH) / 26);
  const dustMaterial = new THREE.MeshLambertMaterial({ map: dust, transparent: true, depthWrite: false });
  for (const side of [1, -1]) {
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(2.2, SOUTH - NORTH).rotateX(-Math.PI / 2), dustMaterial);
    edge.position.set(side * 7.4, 0.03, (SOUTH + NORTH) / 2);
    if (side > 0) edge.rotation.y = Math.PI;
    edge.receiveShadow = true;
    edge.renderOrder = 1;
    group.add(edge);
  }

  const word = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 15).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ map: roadWordTexture("VERBALIS", fontFamily), transparent: true, depthWrite: false }),
  );
  word.position.set(4.6, 0.036, 24);
  word.receiveShadow = true;
  word.renderOrder = 1;
  group.add(word);

  const arrow = new THREE.MeshLambertMaterial({ map: arrowTexture(), transparent: true, depthWrite: false });
  for (const x of [19, 38, 57]) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 6).rotateX(-Math.PI / 2), arrow);
    // The street only runs towards the avenue.
    mesh.rotation.y = Math.PI / 2;
    mesh.position.set(x, 0.037, -55.1);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    group.add(mesh);
  }
}

function markings(b: Builder) {
  const white = "#e9e7de";
  const dash = (x: number, z: number, w: number, l: number) => b.box(w, 0.006, l, white, x, 0.034, z);
  for (let z = SOUTH; z > NORTH; z -= 8) {
    if (Math.abs(z) < 13) continue;
    if (z < 12 || z > 36) dash(4.6, z, 0.14, 3.2);
    dash(-4.6, z, 0.14, 3.2);
  }
  for (const x of [1.25, 8.05, -1.25, -8.05]) {
    dash(x, (SOUTH + 13) / 2, 0.12, SOUTH - 13);
    dash(x, (NORTH - 13) / 2, 0.12, -NORTH - 13);
  }
  dash(4.65, STOP_LINE_Z, 7, 0.42);
  dash(-4.65, -STOP_LINE_Z, 7, 0.42);
  for (let i = 0; i < 9; i++) {
    for (const s of [1, -1]) {
      dash(s * (1.5 + i * 0.8), 7.7, 0.42, 2.3);
      dash(s * (1.5 + i * 0.8), -7.7, 0.42, 2.3);
      b.box(2.3, 0.006, 0.42, white, s * 10.6, 0.036, -5.2 + i * 1.3);
    }
  }
  for (const s of [1, -1]) {
    b.box(0.42, 0.006, 5.2, white, s * 12.6, 0.036, -s * 2.9);
    for (let x = 17; x < 100; x += 7) b.box(3, 0.006, 0.14, white, s * x, 0.036, 0);
  }
  for (let x = ONE_WAY_LINE_X - 9; x < 110; x += 7) b.box(3, 0.006, 0.12, white, x, 0.034, -55.1);
}

function median(b: Builder) {
  const random = createRandom(5);
  for (const [a, c] of [[SOUTH, 11.4], [-11.4, NORTH]]) {
    b.box(1.5, 0.2, a - c, "#8d6a49", 0, 0.1, (a + c) / 2);
    for (let z = a, i = 0; z > c; z -= 1.2, i++) {
      for (const s of [1, -1]) b.box(0.2, 0.26, 1.2, i % 2 ? "#b3382f" : "#e6e2d6", s * 0.82, 0.13, z - 0.6);
    }
    for (let z = a - 2; z > c + 1; z -= random.range(1.1, 2.2)) {
      const s = random.range(0.28, 0.5);
      b.ball(s, random.pick(["#4f6b38", "#5d7a3e", "#6b7f3f", "#46613a"]), random.range(-0.25, 0.25), 0.22 + s * 0.6, z, [1, 0.85, 1.3], 8);
    }
  }
}

function streetLamps(b: Builder, heads: Builder, pools: [number, number, number][]) {
  for (let z = 78; z > NORTH; z -= 26) {
    // None right in front of the opening view.
    if (Math.abs(z) < 12 || z > 20) continue;
    b.rod([0, 0.2, z], [0, 8.6, z], 0.1, 0.06, "#9ba2a4", 10);
    for (const s of [1, -1]) {
      b.rod([0, 8.3, z], [s * 2.3, 8.9, z], 0.045, 0.035, "#9ba2a4", 8);
      b.round(0.8, 0.12, 0.3, 0.05, "#7e8587", s * 2.5, 8.92, z);
      heads.box(0.6, 0.04, 0.22, "#ffffff", s * 2.52, 8.84, z);
      pools.push([s * 4.4, z, 17]);
    }
  }
  for (let x = 20; x < 110; x += 22) {
    b.rod([x, 0.1, SIDE_STREET.to + 1.1], [x, 7, SIDE_STREET.to + 1.1], 0.09, 0.05, "#9ba2a4", 10);
    b.rod([x, 6.8, SIDE_STREET.to + 1.1], [x, 7.2, SIDE_STREET.to - 1.1], 0.04, 0.035, "#9ba2a4", 8);
    heads.box(0.24, 0.05, 0.6, "#ffffff", x, 7.14, SIDE_STREET.to - 1.3);
    pools.push([x, -54, 16]);
  }
  for (const x of [-34, -62, 34, 62]) pools.push([x, 0, 16]);
}

/** Masts of the crossing; the coloured discs are added by `signalLamps`. */
const HEADS: { x: number; y: number; z: number; turn: number; main: boolean }[] = [
  { x: 9.15, y: 3.3, z: 9.6, turn: 0, main: true },
  { x: 6.5, y: 5.5, z: 9.6, turn: 0, main: true },
  { x: -9.15, y: 3.3, z: -9.6, turn: Math.PI, main: true },
  { x: -6.5, y: 5.5, z: -9.6, turn: Math.PI, main: true },
  { x: -11.6, y: 3.3, z: 6.9, turn: -Math.PI / 2, main: false },
  { x: 11.6, y: 3.3, z: -6.9, turn: Math.PI / 2, main: false },
];

/** Box followed by the detector: the light above the filmed carriageway. */
export const WATCHED_LIGHT = { center: new THREE.Vector3(6.5, 5.5, 9.6), size: new THREE.Vector3(0.5, 1.3, 0.4) };

function trafficLights(b: Builder) {
  const pole = "#4b5356";
  for (const { x, y, z, turn } of HEADS) {
    b.at(x, y, z, turn, () => {
      b.round(0.42, 1.18, 0.26, 0.06, "#1b1f21", 0, 0, 0);
      for (const k of [0.36, 0, -0.36]) b.add(new THREE.CylinderGeometry(0.17, 0.17, 0.2, 14, 1, true, 0, Math.PI), "#101314", new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, k + 0.02, 0.22));
    });
  }
  for (const s of [1, -1]) {
    b.rod([s * 9.15, 0, s * 9.45], [s * 9.15, 6.1, s * 9.45], 0.1, 0.075, pole);
    b.rod([s * 9.15, 5.9, s * 9.45], [s * 6.3, 6.05, s * 9.45], 0.06, 0.05, pole);
    b.rod([s * -11.6, 0, s * 6.9], [s * -11.6, 3.1, s * 6.9], 0.07, 0.07, pole);
  }
}

function signalLamps(group: THREE.Group) {
  const off = { red: "#3a1212", amber: "#3a2a0c", green: "#0e2f1c" };
  const on = { red: "#ff2f2a", amber: "#ffb21f", green: "#3fe07e" };
  const material = () => ({
    red: new THREE.MeshBasicMaterial({ color: off.red, toneMapped: false }),
    amber: new THREE.MeshBasicMaterial({ color: off.amber, toneMapped: false }),
    green: new THREE.MeshBasicMaterial({ color: off.green, toneMapped: false }),
  });
  const main = material();
  const cross = material();
  const disc = new THREE.CircleGeometry(0.135, 20);
  for (const head of HEADS) {
    const set = head.main ? main : cross;
    (["red", "amber", "green"] as const).forEach((name, i) => {
      const lamp = new THREE.Mesh(disc, set[name]);
      lamp.position.set(head.x + Math.sin(head.turn) * 0.137, head.y + 0.36 - i * 0.36, head.z + Math.cos(head.turn) * 0.137);
      lamp.rotation.y = head.turn;
      group.add(lamp);
    });
  }
  const show = (set: ReturnType<typeof material>, state: "red" | "amber" | "green") => {
    for (const name of ["red", "amber", "green"] as const) set[name].color.set(name === state ? on[name] : off[name]);
  };
  return {
    main: (state: "red" | "amber" | "green") => show(main, state),
    cross: (state: "red" | "amber" | "green") => show(cross, state),
  };
}

function oneWaySigns(group: THREE.Group, b: Builder) {
  const face = new THREE.MeshLambertMaterial({ map: noEntryTexture(), transparent: true, emissive: "#ffffff", emissiveIntensity: 0.16 });
  face.emissiveMap = face.map;
  for (const z of [SIDE_STREET.to + 0.5, SIDE_STREET.from - 0.5]) {
    b.rod([12.2, 0, z], [12.2, 3.2, z], 0.05, 0.05, "#a6acad", 8);
    const sign = new THREE.Mesh(new THREE.CircleGeometry(0.52, 32), face);
    sign.position.set(12.12, 2.85, z);
    sign.rotation.y = -Math.PI / 2;
    group.add(sign);
    b.add(new THREE.CylinderGeometry(0.52, 0.52, 0.03, 28), "#8b9192", new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(12.15, 2.85, z));
  }
}

function wires(group: THREE.Group, b: Builder) {
  const points: number[] = [];
  let previous: number | null = null;
  for (let z = 88; z > NORTH; z -= 31) {
    b.rod([12.9, 0, z], [12.9, 9, z], 0.14, 0.1, "#a88b6c", 8);
    b.rod([12.1, 8.5, z], [13.7, 8.5, z], 0.05, 0.05, "#8a7158", 6);
    if (previous !== null) {
      for (const x of [12.2, 12.9, 13.6]) {
        for (let i = 0; i < 10; i++) {
          for (const k of [i / 10, (i + 1) / 10]) points.push(x, 8.6 - Math.sin(k * Math.PI) * 0.9, previous + (z - previous) * k);
        }
      }
    }
    previous = z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: "#3a3c3d", transparent: true, opacity: 0.55 })));
}

function skyline(b: Builder) {
  // Silhouette of the tall Sudano-Sahelian tower that marks the horizon of Bamako
  const tower = "#b58660";
  b.at(66, -20, -290, 0.3, () => {
    b.box(15, 58, 15, tower, 0, 33, 0);
    for (let i = 0; i < 6; i++) {
      for (const s of [-1, 1]) {
        b.box(0.9, 60, 0.9, "#c6976f", -6.6 + i * 2.65, 34, s * 7.8);
        b.box(0.9, 60, 0.9, "#c6976f", s * 7.8, 34, -6.6 + i * 2.65);
      }
    }
    b.box(18.5, 5, 18.5, "#c6976f", 0, 63, 0);
    for (const x of [-7.2, -2.4, 2.4, 7.2]) for (const z of [-7.2, 7.2]) b.rod([x, 65, z], [x, 70, z], 1.3, 0.3, "#c6976f", 6);
    b.box(9, 6, 9, tower, 0, 68, 0);
  });
  // Low hills
  for (const [x, z, w, h] of [[-190, -400, 190, 34], [60, -440, 230, 42], [230, -390, 170, 30], [-40, -460, 160, 26]]) {
    b.ball(1, "#8f7b62", x, -4, z, [w, h, 60], 20);
  }
}

function trees() {
  const random = createRandom(77);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const spots: { x: number; z: number; s: number; r: number; kind: number }[] = [];
  for (const side of [1, -1]) {
    for (let z = 82; z > NORTH; z -= random.range(8, 14)) {
      if (Math.abs(z) < 15.5 || (side > 0 && z < SIDE_STREET.to + 5 && z > SIDE_STREET.from - 5)) continue;
      spots.push({ x: side * random.range(12.2, 14.4), z, s: random.range(0.85, 1.3), r: random.range(0, 6), kind: random.pick([0, 1]) });
    }
  }
  for (let z = 65; z > NORTH; z -= 26) if (Math.abs(z) > 14) spots.push({ x: 0, z, s: random.range(0.8, 1), r: random.range(0, 6), kind: 2 });
  for (let k = 0; k < 40; k++) {
    const side = k % 2 ? 1 : -1;
    spots.push({ x: side * random.range(31, 36), z: 70 - k * 9.5, s: random.range(1.1, 1.7), r: k, kind: random.pick([0, 1]) });
  }
  const swarm = new Swarm();
  const copies: { matrix: THREE.Matrix4; sphere: THREE.Sphere; levels: Kind[] }[] = [];
  [[canopyTree(1, 2), canopyTree(1, 1)], [canopyTree(2, 2), canopyTree(2, 1)], [palmTree()]].forEach((levels, kind) => {
    const list = spots.filter((spot) => spot.kind === kind && !(spot.x > 30 && Math.abs(spot.z + 55) < 10) && Math.abs(spot.z) > 8);
    const kinds = levels.map((geometry) => swarm.kind(geometry, material, { cast: true, receive: true }));
    for (const made of kinds) made.capacity = list.length;
    for (const spot of list) {
      const matrix = new THREE.Matrix4().compose(
        new THREE.Vector3(spot.x, 0, spot.z),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spot.r),
        new THREE.Vector3(spot.s, spot.s, spot.s),
      );
      copies.push({ matrix, sphere: new THREE.Sphere(new THREE.Vector3(spot.x, 3, spot.z), 6.5), levels: kinds });
    }
  });
  swarm.finish();
  return {
    group: swarm.group,
    place({ frustum, eye }: View) {
      swarm.begin();
      for (const { matrix, sphere, levels } of copies) {
        if (!frustum.intersectsSphere(sphere)) continue;
        const far = eye.distanceTo(sphere.center) > 42;
        swarm.push(levels[far ? levels.length - 1 : 0], matrix);
      }
      swarm.end();
    },
  };
}

/** Trees with flat, layered crowns, like those along the avenues of Bamako. */
function canopyTree(seed: number, detail: number) {
  const random = createRandom(seed * 31);
  const b = new Builder();
  b.rod([0, 0, 0], [0.12, 2.5, 0.05], 0.19, 0.13, "#6a4f3a", 8);
  b.rod([0.12, 2.4, 0.05], [0.9, 3.7, 0.3], 0.1, 0.05, "#6a4f3a", 6);
  b.rod([0.1, 2.2, 0], [-0.9, 3.5, -0.5], 0.1, 0.05, "#6a4f3a", 6);
  const greens = ["#3f5f2f", "#4b6d36", "#58793c", "#35532b"];
  const layers = seed === 1 ? [[3.2, 2.5, 8], [4.2, 2, 6], [5.1, 1.2, 4]] : [[3.1, 1.9, 7], [3.9, 2.2, 7], [4.8, 1.5, 5], [5.5, 0.7, 2]];
  for (const [y, reach, n] of layers) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + random.range(-0.3, 0.3);
      const d = reach * random.range(0.45, 0.8);
      const s = random.range(0.85, 1.25);
      const blob = new THREE.IcosahedronGeometry(1, detail);
      const p = blob.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const [x, yy, z] = [p.getX(k), p.getY(k), p.getZ(k)];
        const bump = 1 + 0.16 * Math.sin(x * 9 + i) * Math.cos(z * 8 + yy * 7) + 0.08 * Math.sin(yy * 17 + x * 13);
        p.setXYZ(k, x * bump, yy * bump, z * bump);
      }
      blob.computeVertexNormals();
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(Math.cos(a) * d, y + random.range(-0.15, 0.2), Math.sin(a) * d),
        new THREE.Quaternion(),
        new THREE.Vector3(s * 1.15, s * 0.52, s * 1.15),
      );
      b.add(blob, random.pick(greens), m);
    }
  }
  const g = b.build();
  // Lighter on top, darker inside the crown
  const position = g.attributes.position;
  const color = g.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    if (y < 2.6) continue;
    const k = 0.72 + Math.min(1, (y - 2.6) / 3) * 0.62;
    color.setXYZ(i, color.getX(i) * k, color.getY(i) * k, color.getZ(i) * k);
  }
  return g;
}

function palmTree() {
  const b = new Builder();
  b.rod([0, 0.2, 0], [0.1, 3.6, 0], 0.16, 0.1, "#7c6650", 8);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const lift = i % 2 ? 0.5 : 0.2;
    const root = new THREE.Vector3(0.1, 3.6, 0);
    const elbow = root.clone().add(new THREE.Vector3(Math.cos(a) * 1, lift, Math.sin(a) * 1));
    const tip = root.clone().add(new THREE.Vector3(Math.cos(a) * 1.95, lift - 0.95, Math.sin(a) * 1.95));
    for (const [from, to, w1, w2] of [[root, elbow, 0.1, 0.24], [elbow, tip, 0.24, 0.03]] as const) {
      const dir = to.clone().sub(from);
      const leaf = new THREE.CylinderGeometry(w2, w1, dir.length(), 6);
      leaf.scale(1, 1, 0.16);
      const y = dir.clone().normalize();
      const x = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      const z = x.clone().cross(y);
      b.add(leaf, i % 2 ? "#5b7d3c" : "#4a6b33", new THREE.Matrix4().makeBasis(x, y, z).setPosition(from.clone().add(to).multiplyScalar(0.5)));
    }
  }
  return b.build();
}
