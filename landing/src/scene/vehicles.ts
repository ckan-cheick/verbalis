import * as THREE from "three";
import { Builder, type V3 } from "./kit";
import { Swarm, type Kind, type View } from "./swarm";
import { beamTexture, softDisc } from "./textures";

/** Vehicles look towards -Z and stand on y = 0. */
export interface Vehicle {
  group: THREE.Group;
  /** Angle of the wheels. */
  spin: number;
  wheelRadius: number;
  /** Width, height, length: what the detection box surrounds. */
  size: V3;
  label: string;
  helmet?: boolean;
  id: number;
}

export type Rider = "none" | "bare" | "white" | "red" | "blue";

const RUBBER = "#1c1d1f";
const METAL = "#9aa0a3";
const DARK = "#26282b";
const SKIN = "#4a2f22";
/** Metres after which the light version of a vehicle is enough. */
const FAR = 34;

const matrix = new THREE.Matrix4();
const turned = new THREE.Matrix4();
const sphere = new THREE.Sphere();

export function createFleet() {
  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.05 });
  const headlight = new THREE.MeshBasicMaterial({ color: "#f3f1e6", toneMapped: false });
  const taillight = new THREE.MeshBasicMaterial({ color: "#a8171c", toneMapped: false });
  const beam = new THREE.MeshBasicMaterial({
    map: beamTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const contact = new THREE.MeshBasicMaterial({
    map: softDisc([
      [0, "rgba(12,12,14,.72)"],
      [0.55, "rgba(12,12,14,.42)"],
      [1, "rgba(12,12,14,0)"],
    ]),
    transparent: true,
    depthWrite: false,
  });
  const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const swarm = new Swarm();
  const kinds = new Map<string, Kind>();
  const shared = (key: string, make: () => THREE.BufferGeometry, material: THREE.Material, options?: Parameters<Swarm["kind"]>[2]) => {
    let kind = kinds.get(key);
    if (!kind) kinds.set(key, (kind = swarm.kind(make(), material, options)));
    kind.capacity++;
    return kind;
  };
  /** Two versions of a painted shape: the full one, and a light one beyond `FAR`. */
  const painted = (key: string, make: (b: Builder) => void, copies = 1, receive = true) =>
    [true, false].map((fine) => {
      const kind = shared(`${key} ${fine}`, () => {
        const b = new Builder(fine);
        make(b);
        return b.build();
      }, paint, { cast: true, receive });
      kind.capacity += copies - 1;
      return kind;
    }) as [Kind, Kind];
  const lamp = (key: string, material: THREE.Material, make: (b: Builder) => void) =>
    shared(key, () => {
      const b = new Builder(false);
      make(b);
      return b.build();
    }, material);

  interface Parts {
    body: [Kind, Kind];
    wheel: [Kind, Kind];
    wheelsAt: V3[];
    head: Kind;
    tail: Kind;
    shade: Kind;
    beam: Kind;
    shadeAt: THREE.Matrix4;
    beamAt: THREE.Matrix4;
  }
  const fleet: { vehicle: Vehicle; parts: Parts }[] = [];

  function assemble(options: Pick<Parts, "body" | "wheel" | "wheelsAt" | "head" | "tail"> & Pick<Vehicle, "wheelRadius" | "size" | "label" | "helmet">): Vehicle {
    const { size, wheelRadius, label, helmet, ...parts } = options;
    const [w, , l] = size;
    const vehicle: Vehicle = { group: new THREE.Group(), spin: 0, wheelRadius, size, label, helmet, id: fleet.length + 1 };
    fleet.push({
      vehicle,
      parts: {
        ...parts,
        shade: shared("shade", () => flat, contact, { order: 2 }),
        beam: shared("beam", () => flat, beam, { order: 3 }),
        shadeAt: new THREE.Matrix4().makeScale(w * 1.5, 1, l * 1.22).setPosition(0, 0.035, 0),
        beamAt: new THREE.Matrix4().makeScale(w > 1.2 ? 6 : 3.6, 1, 13).setPosition(0, 0.05, -l / 2 - 6.2),
      },
    });
    return vehicle;
  }

  function motorcycle(color = "#a51d24", rider: Rider = "white", shirt = "#4d72a8"): Vehicle {
    return assemble({
      body: painted(`moto-${color}-${rider}-${shirt}`, (b) => motorcycleBody(b, color, rider, shirt)),
      wheel: painted("moto-wheel", motorcycleWheel, 2, false),
      wheelsAt: [
        [0, 0.29, -0.63],
        [0, 0.29, 0.63],
      ],
      wheelRadius: 0.29,
      head: lamp("moto-head", headlight, (b) => b.ball(0.075, "#fff", 0, 0.93, -0.58, [1, 1, 0.5])),
      tail: lamp("moto-tail", taillight, (b) => b.box(0.2, 0.075, 0.06, "#fff", 0, 0.75, 0.93)),
      size: [0.78, rider === "none" ? 1.15 : 1.8, 1.98],
      label: "moto",
      helmet: rider !== "bare" && rider !== "none",
    });
  }

  function car(kind: "taxi" | "sedan" | "suv", color: string): Vehicle {
    const suv = kind === "suv";
    return assemble({
      body: painted(`${kind}-${color}`, (b) => carBody(b, kind, color)),
      wheel: painted(suv ? "suv-wheel" : "car-wheel", (b) => carWheel(b, suv ? 0.39 : 0.32), 4, false),
      wheelsAt: [
        [-0.76, suv ? 0.39 : 0.32, -1.32],
        [0.76, suv ? 0.39 : 0.32, -1.32],
        [-0.76, suv ? 0.39 : 0.32, 1.34],
        [0.76, suv ? 0.39 : 0.32, 1.34],
      ],
      wheelRadius: suv ? 0.39 : 0.32,
      head: lamp(suv ? "suv-head" : "car-head", headlight, (b) => {
        for (const x of [-0.6, 0.6]) b.box(0.36, 0.15, 0.08, "#fff", x, suv ? 0.88 : 0.66, -2.19);
      }),
      tail: lamp(suv ? "suv-tail" : "car-tail", taillight, (b) => {
        for (const x of [-0.62, 0.62]) b.box(0.34, 0.15, 0.08, "#fff", x, suv ? 0.92 : 0.74, 2.2);
      }),
      size: [1.8, suv ? 1.85 : 1.5, 4.5],
      label: "voiture",
    });
  }

  function sotrama(): Vehicle {
    return assemble({
      body: painted("sotrama", sotramaBody),
      wheel: painted("sotrama-wheel", (b) => carWheel(b, 0.36), 4, false),
      wheelsAt: [
        [-0.84, 0.36, -1.55],
        [0.84, 0.36, -1.55],
        [-0.84, 0.36, 1.5],
        [0.84, 0.36, 1.5],
      ],
      wheelRadius: 0.36,
      head: lamp("sotrama-head", headlight, (b) => {
        for (const x of [-0.68, 0.68]) b.ball(0.12, "#fff", x, 0.83, -2.5, [1, 1, 0.35]);
      }),
      tail: lamp("sotrama-tail", taillight, (b) => {
        for (const x of [-0.82, 0.82]) b.box(0.13, 0.3, 0.06, "#fff", x, 0.95, 2.52);
      }),
      size: [2.05, 2.62, 5.1],
      label: "bus",
    });
  }

  return {
    motorcycle,
    car,
    sotrama,
    group: swarm.group,
    /** Once every vehicle exists. */
    finish: () => swarm.finish(),
    /** Puts the vehicles in view on the image. */
    place({ frustum, eye }: View) {
      swarm.begin();
      for (const { vehicle, parts } of fleet) {
        const { group, spin } = vehicle;
        if (!group.visible) continue;
        group.updateMatrixWorld();
        // The margin keeps the shadow of a vehicle that has just left the image.
        sphere.center.copy(group.position);
        sphere.radius = beam.visible ? 14 : 6;
        if (!frustum.intersectsSphere(sphere)) continue;
        const level = eye.distanceTo(group.position) > FAR ? 1 : 0;
        const at = group.matrixWorld;
        swarm.push(parts.body[level], at);
        swarm.push(parts.head, at);
        swarm.push(parts.tail, at);
        swarm.push(parts.shade, matrix.multiplyMatrices(at, parts.shadeAt));
        if (beam.visible) swarm.push(parts.beam, matrix.multiplyMatrices(at, parts.beamAt));
        for (const wheel of parts.wheelsAt) swarm.push(parts.wheel[level], matrix.multiplyMatrices(at, turned.makeRotationX(spin).setPosition(...wheel)));
      }
      swarm.end();
    },
    /** Follows the time of day: 0 lights off, 1 night. */
    setLamps(k: number) {
      headlight.color.setRGB(0.92 + k * 0.4, 0.9 + k * 0.28, 0.82 + k * 0.05);
      taillight.color.setRGB(0.5 + k * 0.75, 0.06 + k * 0.03, 0.07 + k * 0.03);
      beam.opacity = k * 0.62;
      beam.visible = k > 0.02;
      contact.opacity = 1 - k * 0.45;
    },
  };
}

export type Fleet = ReturnType<typeof createFleet>;

function motorcycleWheel(b: Builder) {
  const quarter = new THREE.Matrix4().makeRotationY(Math.PI / 2);
  b.add(b.fine ? new THREE.TorusGeometry(0.242, 0.05, 10, 32) : new THREE.TorusGeometry(0.242, 0.05, 4, 12), RUBBER, quarter);
  if (b.fine) b.add(new THREE.TorusGeometry(0.195, 0.017, 6, 28), METAL, quarter);
  b.add(new THREE.CylinderGeometry(0.062, 0.062, 0.1, b.fine ? 16 : 5), METAL, new THREE.Matrix4().makeRotationZ(Math.PI / 2));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.rod([0, Math.cos(a) * 0.05, Math.sin(a) * 0.05], [0, Math.cos(a) * 0.195, Math.sin(a) * 0.195], 0.015, 0.011, METAL, 6);
  }
}

function motorcycleBody(b: Builder, color: string, rider: Rider, shirt: string) {
  // Fork, handlebar and mirrors
  for (const x of [-0.085, 0.085]) b.rod([x, 0.29, -0.63], [x * 0.9, 0.95, -0.4], 0.024, 0.028, METAL);
  b.rod([-0.34, 1.03, -0.27], [0.34, 1.03, -0.27], 0.014, 0.014, DARK);
  b.rod([-0.37, 1.03, -0.26], [-0.24, 1.03, -0.27], 0.022, 0.022, RUBBER);
  b.rod([0.24, 1.03, -0.27], [0.37, 1.03, -0.26], 0.022, 0.022, RUBBER);
  for (const x of [-1, 1]) {
    b.rod([x * 0.2, 1.03, -0.28], [x * 0.33, 1.24, -0.3], 0.007, 0.007, DARK, 6);
    b.ball(0.062, DARK, x * 0.345, 1.27, -0.3, [1, 0.8, 0.28], 14);
    b.ball(0.052, "#c9d3d8", x * 0.345, 1.27, -0.282, [1, 0.8, 0.12], 14);
  }
  // Headlight housing
  b.round(0.24, 0.24, 0.24, 0.08, color, 0, 0.95, -0.46);
  b.round(0.18, 0.1, 0.12, 0.04, DARK, 0, 1.06, -0.36);
  // Front mudguard
  const guard = new THREE.TorusGeometry(0.315, 0.048, b.fine ? 8 : 4, b.fine ? 20 : 7, Math.PI * 0.86);
  b.add(guard, color, new THREE.Matrix4().makeRotationY(Math.PI / 2).premultiply(new THREE.Matrix4().makeRotationX(0.35)).setPosition(0, 0.29, -0.63));
  // Leg shield and side panels
  b.profile(
    [[-0.42, 1.0], [-0.38, 0.72], [-0.29, 0.46], [-0.12, 0.35], [0.02, 0.38], [-0.06, 0.56], [-0.16, 0.74], [-0.27, 0.98]],
    0.3, 0.035, color,
  );
  b.profile(
    [[-0.16, 0.66], [-0.02, 0.5], [0.26, 0.5], [0.56, 0.6], [0.92, 0.76], [0.9, 0.82], [0.5, 0.8], [0.1, 0.76], [-0.1, 0.8]],
    0.25, 0.035, color,
  );
  b.profile([[0.02, 0.62], [0.3, 0.63], [0.82, 0.79], [0.42, 0.74], [0.1, 0.7]], 0.262, 0.008, "#ece9e0");
  b.profile([[-0.3, 0.9], [-0.27, 0.62], [-0.14, 0.45], [-0.18, 0.62]], 0.312, 0.008, "#ece9e0");
  // Seat
  b.profile(
    [[-0.12, 0.81], [0.12, 0.79], [0.46, 0.82], [0.84, 0.85], [0.86, 0.9], [0.62, 0.93], [0.4, 0.89], [0.1, 0.87], [-0.1, 0.87]],
    0.25, 0.03, RUBBER,
  );
  b.rod([-0.12, 0.88, 0.72], [-0.12, 0.93, 0.95], 0.012, 0.012, METAL);
  b.rod([0.12, 0.88, 0.72], [0.12, 0.93, 0.95], 0.012, 0.012, METAL);
  b.rod([-0.12, 0.93, 0.95], [0.12, 0.93, 0.95], 0.012, 0.012, METAL);
  // Engine, chain guard, exhaust
  b.round(0.24, 0.22, 0.34, 0.05, "#7d8285", 0, 0.36, 0.04);
  b.rod([-0.14, 0.36, 0.06], [0.14, 0.36, 0.06], 0.095, 0.095, METAL, 18);
  b.rod([0, 0.42, -0.02], [0, 0.46, -0.26], 0.075, 0.07, "#6d7275", 12);
  b.round(0.03, 0.09, 0.56, 0.014, DARK, -0.115, 0.36, 0.38);
  b.rod([0.1, 0.3, -0.12], [0.14, 0.22, 0.16], 0.02, 0.024, METAL);
  b.rod([0.14, 0.22, 0.16], [0.17, 0.35, 0.86], 0.034, 0.052, "#3b3e41", 14);
  b.rod([0.165, 0.335, 0.8], [0.172, 0.365, 0.94], 0.055, 0.045, METAL, 14);
  // Swing arm and shock absorbers
  for (const x of [-0.115, 0.115]) {
    b.rod([x, 0.34, 0.1], [x, 0.29, 0.63], 0.022, 0.02, DARK);
    b.rod([x, 0.32, 0.6], [x, 0.72, 0.44], 0.03, 0.03, "#d3d6d6", 12);
    b.rod([x, 0.5, 0.53], [x, 0.74, 0.43], 0.038, 0.038, DARK, 12);
  }
  // Rear mudguard and plate holder
  const rear = new THREE.TorusGeometry(0.33, 0.055, b.fine ? 8 : 4, b.fine ? 18 : 6, Math.PI * 0.62);
  b.add(rear, DARK, new THREE.Matrix4().makeRotationY(Math.PI / 2).premultiply(new THREE.Matrix4().makeRotationX(0.62)).setPosition(0, 0.31, 0.62));
  b.box(0.1, 0.36, 0.03, DARK, 0, 0.58, 0.965, [-0.22, 0, 0]);
  b.round(0.24, 0.11, 0.09, 0.03, DARK, 0, 0.75, 0.89);
  for (const x of [-0.17, 0.17]) b.ball(0.034, "#e58a1f", x, 0.72, 0.9, [1, 1, 1.2], 10);
  // Foot rests
  b.rod([-0.24, 0.31, -0.02], [0.24, 0.31, -0.02], 0.016, 0.016, DARK);
  if (rider !== "none") addRider(b, rider, shirt);
}

function addRider(b: Builder, helmet: Rider, shirt: string) {
  const trousers = "#24262c";
  // Torso, leaning slightly forward
  const torso = new THREE.CylinderGeometry(0.2, 0.17, 0.46, b.fine ? 18 : 6);
  torso.scale(1, 1, 0.66);
  b.add(torso, shirt, new THREE.Matrix4().makeRotationX(-0.16).setPosition(0, 1.17, 0.14));
  b.ball(0.2, shirt, 0, 1.385, 0.1, [1.06, 0.42, 0.68], 18);
  b.ball(0.178, shirt, 0, 0.95, 0.19, [1.06, 0.5, 0.86], 18);
  for (const x of [-1, 1]) {
    b.limb([x * 0.2, 1.37, 0.1], [x * 0.315, 1.15, -0.03], 0.072, 0.056, shirt);
    b.limb([x * 0.315, 1.15, -0.03], [x * 0.3, 1.05, -0.25], 0.043, 0.036, SKIN);
    b.limb([x * 0.1, 0.94, 0.17], [x * 0.2, 0.83, -0.25], 0.094, 0.07, trousers);
    b.limb([x * 0.2, 0.83, -0.25], [x * 0.185, 0.42, -0.03], 0.068, 0.047, trousers);
    b.round(0.09, 0.07, 0.24, 0.03, "#5d4433", x * 0.185, 0.355, -0.08);
  }
  b.rod([0, 1.4, 0.08], [0, 1.52, 0.055], 0.058, 0.052, SKIN);
  b.ball(0.112, SKIN, 0, 1.6, 0.04, [0.9, 1.08, 1], 20);
  if (helmet === "bare") {
    b.ball(0.118, "#141214", 0, 1.625, 0.055, [0.93, 1, 1], 20);
    for (const x of [-1, 1]) b.ball(0.024, SKIN, x * 0.104, 1.59, 0.045, [0.5, 1, 0.8], 8);
  } else {
    const color = { white: "#f2f3ef", red: "#a51d24", blue: "#2b4f8c" }[helmet as "white" | "red" | "blue"];
    b.ball(0.155, color, 0, 1.62, 0.04, [0.95, 1, 1.06], 24);
    b.ball(0.142, "#1b2024", 0, 1.615, -0.012, [0.95, 0.52, 1.06], 20);
  }
}

function carWheel(b: Builder, r: number) {
  const sides = b.fine ? 28 : 10;
  const lie = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
  b.add(new THREE.CylinderGeometry(r, r, 0.2, sides), RUBBER, lie);
  b.add(new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.215, sides), "#a7acae", lie);
  if (b.fine) b.add(new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.23, 12), "#55595c", lie);
}

function carBody(b: Builder, kind: "taxi" | "sedan" | "suv", color: string) {
  const suv = kind === "suv";
  const lift = suv ? 0.13 : 0;
  const r = suv ? 0.45 : 0.375;
  const sill = 0.24 + lift;
  const belt = suv ? 1.12 : 0.86;
  // Lower body with its two wheel arches
  const s = new THREE.Shape();
  s.moveTo(-2.1, sill + 0.06);
  s.lineTo(-1.32 - r, sill);
  s.absarc(-1.32, sill + 0.05, r, Math.PI, 0, true);
  s.lineTo(1.34 - r, sill);
  s.absarc(1.34, sill + 0.05, r, Math.PI, 0, true);
  s.lineTo(2.12, sill + 0.06);
  s.lineTo(2.16, belt - 0.12);
  s.lineTo(2.08, belt);
  s.lineTo(-0.95, belt);
  s.lineTo(-2.02, belt - 0.1);
  s.lineTo(-2.14, belt - 0.24);
  s.closePath();
  b.profile(s, 1.74, 0.06, color);
  const top = suv ? 1.78 : 1.4;
  const cabin: [number, number][] = suv
    ? [[-0.98, belt], [-0.42, top - 0.05], [1.9, top - 0.03], [2.04, belt]]
    : [[-0.98, belt], [-0.28, top - 0.05], [0.98, top - 0.05], [1.62, belt]];
  b.profile(cabin, 1.5, 0.04, "#28343a");
  // Roof and pillars, in the colour of the body
  const [front, frontTop, rearTop, rear] = cabin.map(([z]) => z);
  b.profile([[frontTop - 0.04, top - 0.07], [frontTop + 0.08, top], [rearTop - 0.08, top + 0.01], [rearTop + 0.04, top - 0.07]], 1.5, 0.04, color);
  for (const x of [-0.755, 0.755]) {
    b.profile([[front - 0.03, belt], [frontTop - 0.03, top - 0.05], [frontTop + 0.05, top - 0.05], [front + 0.08, belt]], 0.05, 0.012, color, x);
    b.profile([[rear - 0.16, belt], [rearTop - 0.08, top - 0.05], [rearTop + 0.02, top - 0.05], [rear + 0.03, belt]], 0.05, 0.012, color, x);
    const middle = suv ? 0.72 : 0.42;
    b.box(0.05, top - belt, 0.08, color, x, (top + belt) / 2 - 0.02, middle);
    b.round(0.14, 0.1, 0.16, 0.03, color, x * 1.27, belt + 0.06, front + 0.22);
  }
  // Bumpers, grille, plates
  b.round(1.72, 0.16, 0.14, 0.04, suv ? "#c5c8c8" : DARK, 0, sill + 0.13, -2.17);
  b.round(1.72, 0.16, 0.14, 0.04, suv ? "#c5c8c8" : DARK, 0, sill + 0.13, 2.18);
  b.round(0.74, 0.17, 0.06, 0.02, DARK, 0, belt - 0.2, -2.18);
  b.round(0.46, 0.12, 0.03, 0.01, "#eceee9", 0, sill + 0.13, -2.245);
  b.round(0.46, 0.12, 0.03, 0.01, "#eceee9", 0, belt - 0.27, 2.235);
  if (kind === "taxi") b.round(0.44, 0.15, 0.17, 0.04, "#f4f3ea", 0, top + 0.09, 0.2);
  if (suv) b.round(0.52, 0.52, 0.16, 0.08, DARK, 0.2, 1.08, 2.24);
}

/** The green minibus of Bamako. */
function sotramaBody(b: Builder) {
  const green = "#1d7f49";
  const s = new THREE.Shape();
  s.moveTo(-2.42, 0.4);
  s.lineTo(-1.98, 0.34);
  s.absarc(-1.55, 0.42, 0.43, Math.PI, 0, true);
  s.lineTo(1.07, 0.34);
  s.absarc(1.5, 0.42, 0.43, Math.PI, 0, true);
  s.lineTo(2.46, 0.4);
  s.lineTo(2.46, 2.2);
  s.lineTo(2.36, 2.32);
  s.lineTo(-1.5, 2.32);
  s.lineTo(-1.74, 2.2);
  s.lineTo(-2.2, 1.24);
  s.lineTo(-2.46, 1.1);
  s.closePath();
  b.profile(s, 1.94, 0.07, green);
  b.profile([[-1.79, 2.1], [-2.19, 1.28], [-2.25, 1.26], [-1.84, 2.13]], 1.72, 0.01, "#28343a");
  for (const x of [-1, 1]) {
    b.profile([[-1.98, 1.3], [-1.64, 2.02], [-1.1, 2.02], [-1.1, 1.3]], 0.03, 0.004, "#28343a", x * 0.978);
    for (let i = 0; i < 4; i++) b.box(0.03, 0.62, 0.66, "#28343a", x * 0.978, 1.68, -0.55 + i * 0.78);
    b.box(0.03, 0.1, 4.4, "#f0c419", x * 0.98, 1.1, 0.1);
  }
  b.box(1.2, 0.56, 0.03, "#28343a", 0, 1.72, 2.535);
  b.box(0.52, 0.14, 0.03, "#eceee9", 0, 0.62, 2.54);
  b.round(1.9, 0.17, 0.13, 0.04, DARK, 0, 0.5, -2.5);
  b.round(1.9, 0.17, 0.13, 0.04, DARK, 0, 0.45, 2.54);
  b.round(0.9, 0.2, 0.05, 0.02, DARK, 0, 0.84, -2.5);
  // Roof rack with bags
  for (const x of [-0.72, 0.72]) b.rod([x, 2.5, -1.1], [x, 2.5, 2.2], 0.02, 0.02, METAL, 6);
  for (let i = 0; i < 5; i++) b.rod([-0.72, 2.5, -1.1 + i * 0.82], [0.72, 2.5, -1.1 + i * 0.82], 0.016, 0.016, METAL, 6);
  b.round(0.8, 0.26, 0.6, 0.09, "#b98d57", -0.2, 2.62, 0.3);
  b.round(0.56, 0.22, 0.5, 0.08, "#7a5a8c", 0.36, 2.6, 1.15);
}
