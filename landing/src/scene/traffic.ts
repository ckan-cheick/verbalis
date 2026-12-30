import { createRandom } from "./kit";
import { STOP_LINE_Z } from "./state";
import type { Fleet, Rider, Vehicle } from "./vehicles";

interface Car {
  vehicle: Vehicle;
  /** Distance driven along the lane, at the middle of the vehicle. */
  s: number;
  speed: number;
  wish: number;
  side: number;
}

interface Lane {
  axis: "x" | "z";
  offset: number;
  dir: 1 | -1;
  start: number;
  length: number;
  stopAt: number;
  signal: "main" | "cross";
  cars: Car[];
}

export interface Obstacle {
  lane: number;
  /** World coordinate along the lane. */
  at: number;
  /** Free distance kept behind and in front. */
  behind: number;
  ahead: number;
}

type Light = "red" | "amber" | "green";

const MIX = ["moto", "taxi", "moto", "sotrama", "moto", "sedan", "moto", "moto", "suv", "moto", "taxi", "moto"] as const;

/** Few combinations: each one is drawn once for all its copies. */
const MOTORCYCLES: [string, Rider, string][] = [
  ["#a51d24", "white", "#4d72a8"],
  ["#a51d24", "blue", "#d8d3c4"],
  ["#23272b", "red", "#3f6b52"],
  ["#23272b", "white", "#7a3d32"],
  ["#1f4e8c", "white", "#d8d3c4"],
  ["#1f4e8c", "red", "#4d72a8"],
];

/** Small car-following simulation: vehicles keep their distance and stop at the red light. */
export function createTraffic(fleet: Fleet, density: number) {
  const random = createRandom(11);
  const lane = (axis: "x" | "z", offset: number, dir: 1 | -1, start: number, length: number, stop: number, signal: Lane["signal"]): Lane => ({
    axis,
    offset,
    dir,
    start,
    length,
    stopAt: (stop - start) * dir,
    signal,
    cars: [],
  });
  const lanes: Lane[] = [
    lane("z", 2.85, -1, 98, 400, STOP_LINE_Z + 0.5, "main"),
    lane("z", 6.35, -1, 98, 400, STOP_LINE_Z + 0.5, "main"),
    lane("z", -2.85, 1, -302, 400, -STOP_LINE_Z - 0.5, "main"),
    lane("z", -6.35, 1, -302, 400, -STOP_LINE_Z - 0.5, "main"),
    lane("x", 2.9, 1, -88, 190, -13.2, "cross"),
    lane("x", -2.9, -1, 102, 190, 13.2, "cross"),
  ];

  lanes.forEach((l, index) => {
    const main = l.signal === "main";
    const n = Math.round((main ? 12 : 5) * density);
    for (let i = 0; i < n; i++) {
      const kind = MIX[(i + index * 5) % MIX.length];
      const vehicle =
        kind === "moto"
          ? fleet.motorcycle(...random.pick(MOTORCYCLES))
          : kind === "sotrama"
            ? fleet.sotrama()
            : kind === "taxi"
              ? fleet.car("taxi", "#e8b21c")
              : fleet.car(kind, random.pick(kind === "suv" ? ["#d9dbd8", "#7c2a26"] : ["#8f979b", "#2d3439", "#3b5876"]));
      l.cars.push({
        vehicle,
        s: ((i + random.range(0.15, 0.85)) / n) * l.length,
        speed: 9,
        wish: (kind === "sotrama" ? 8.4 : 10.5) + random.range(-1, 1.6),
        side: kind === "moto" ? random.range(-0.55, 0.55) : random.range(-0.12, 0.12),
      });
    }
    l.cars.sort((a, b) => b.s - a.s);
  });

  function follow(car: Car, gap: number, leaderSpeed: number) {
    const wanted = 1.8 + Math.max(0, car.speed * 1.05 + (car.speed * (car.speed - leaderSpeed)) / 5.2);
    return 2.4 * (1 - Math.pow(car.speed / car.wish, 4) - Math.pow(wanted / Math.max(0.4, gap), 2));
  }

  return {
    vehicles: lanes.flatMap((l) => l.cars.map((car) => car.vehicle)),
    update(dt: number, lights: Record<Lane["signal"], Light>, obstacles: Obstacle[]) {
      // Long frames are cut so that nobody drives through the vehicle in front.
      const steps = Math.max(1, Math.ceil(dt / 0.05));
      const h = dt / steps;
      lanes.forEach((l, index) => {
        const blocks = obstacles.filter((o) => o.lane === index).map((o) => ({ ...o, s: (o.at - l.start) * l.dir }));
        for (let step = 0; step < steps; step++) {
          l.cars.forEach((car, i) => {
            const half = car.vehicle.size[2] / 2;
            const leader = l.cars[i - 1];
            let a = leader ? follow(car, leader.s - leader.vehicle.size[2] / 2 - car.s - half, leader.speed) : follow(car, 1e4, car.wish);
            const toLine = l.stopAt - car.s - half;
            if (lights[l.signal] !== "green" && toLine > -0.4 && toLine > (car.speed * car.speed) / 15) a = Math.min(a, follow(car, toLine + 1.2, 0));
            for (const o of blocks) if (o.s > car.s) a = Math.min(a, follow(car, o.s - o.behind - car.s - half + 1.8, 0));
            car.speed = Math.max(0, car.speed + Math.max(-9, a) * h);
            car.s += car.speed * h;
          });
        }
        // The scripted motorcycles follow the scroll and can jump: the others make room.
        for (const o of blocks) {
          for (const car of l.cars) {
            if (car.s <= o.s && car.s > o.s - o.behind) car.s = o.s - o.behind;
            else if (car.s > o.s && car.s < o.s + o.ahead) car.s = o.s + o.ahead;
          }
        }
        for (let i = 1; i < l.cars.length; i++) {
          const limit = l.cars[i - 1].s - (l.cars[i - 1].vehicle.size[2] + l.cars[i].vehicle.size[2]) / 2 - 0.7;
          if (l.cars[i].s > limit) l.cars[i].s = limit;
        }
        while (l.cars.length && l.cars[0].s > l.length) {
          const first = l.cars.shift()!;
          const last = l.cars[l.cars.length - 1];
          first.s = Math.min(0, last ? last.s - 16 : 0);
          l.cars.push(first);
        }
        for (const car of l.cars) {
          const { group, wheelRadius } = car.vehicle;
          group.visible = car.s >= 0;
          const along = l.start + car.s * l.dir;
          const across = l.offset + car.side;
          if (l.axis === "z") group.position.set(across, 0.02, along);
          else group.position.set(along, 0.02, across);
          group.rotation.y = l.axis === "z" ? (l.dir < 0 ? 0 : Math.PI) : l.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
          car.vehicle.spin = -car.s / wheelRadius;
        }
      });
    },
  };
}
