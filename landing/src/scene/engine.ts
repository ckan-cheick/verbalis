import * as THREE from "three";
import { COPY, type OverlayLabels } from "@/lib/i18n";
import { createCity, WATCHED_LIGHT } from "./city";
import { drawOverlay, type Box, type Line } from "./overlay";
import { ONE_WAY_LINE_X, PLATE_TEXT, RIDER_START, RUNNER_START, STOP_LINE_Z, TAXI_START, type SceneState } from "./state";
import { plateTexture } from "./textures";
import type { View } from "./swarm";
import { createTraffic, type Obstacle } from "./traffic";
import { createFleet, type Vehicle } from "./vehicles";

interface Mood {
  top: THREE.Color;
  middle: THREE.Color;
  low: THREE.Color;
  near: number;
  far: number;
  sun: THREE.Color;
  power: number;
  direction: THREE.Vector3;
  above: THREE.Color;
  below: THREE.Color;
  ambient: number;
  lamps: number;
}

const mood = (
  top: string, middle: string, low: string, near: number, far: number,
  sun: string, power: number, direction: [number, number, number],
  above: string, below: string, ambient: number, lamps: number,
): Mood => ({
  top: new THREE.Color(top),
  middle: new THREE.Color(middle),
  low: new THREE.Color(low),
  near,
  far,
  sun: new THREE.Color(sun),
  power,
  direction: new THREE.Vector3(...direction).normalize(),
  above: new THREE.Color(above),
  below: new THREE.Color(below),
  ambient,
  lamps,
});

/** The conditions of the test videos: day, Harmattan dust, night, then a clear morning. */
const MOODS = [
  mood("#9dbccb", "#c6d5da", "#dfe2dc", 85, 520, "#fff0d8", 2.9, [0.55, 0.82, 0.42], "#e4ecef", "#b98a6a", 2.25, 0),
  mood("#c89a68", "#dcb482", "#e6c79c", 14, 190, "#ffcf94", 2.3, [-0.72, 0.42, -0.25], "#f0d3a8", "#a86a44", 1.65, 0.12),
  mood("#070d15", "#101b27", "#1f2c37", 24, 230, "#8fb0d6", 0.55, [-0.4, 0.8, 0.5], "#34495f", "#2a2320", 1.0, 1),
  mood("#86aec6", "#bcd0d8", "#dfe2dc", 80, 460, "#fff1dc", 3.1, [0.5, 0.78, 0.5], "#e0eaef", "#b98566", 2.15, 0),
];

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  overlay: HTMLCanvasElement;
  state: SceneState;
  /** Reduced motion: nothing moves by itself. */
  still: boolean;
  /** Fewer vehicles and pixels on small screens. */
  light: boolean;
  signFont: string;
  dataFont: string;
  labels?: OverlayLabels;
}

/** Below this, the image is visibly soft. */
const MIN_RATIO = 0.85;

const breathe = () => new Promise((resolve) => setTimeout(resolve));

/** Built in several steps, so that the page still answers in between. */
export async function createEngine({ canvas, overlay, state: S, still, light, signFont, dataFont, labels = COPY.fr.story.overlay }: EngineOptions) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);

  const scene = new THREE.Scene();
  const fog = new THREE.Fog("#dde0db", 60, 380);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.12, 900);

  const sky = createSky();
  scene.add(sky.mesh);
  const hemisphere = new THREE.HemisphereLight("#ffffff", "#a5785a", 1.6);
  const sun = new THREE.DirectionalLight("#fff0d8", 3);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(light ? 1536 : 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 3;
  scene.add(hemisphere, sun, sun.target);

  await breathe();
  const city = createCity(signFont);
  await breathe();
  const fleet = createFleet();
  const traffic = createTraffic(fleet, light ? 0.62 : 1);
  await breathe();
  scene.add(city.group, fleet.group);

  // Night lamps near the one-way street: three real lights are enough, the rest is painted.
  const nightLamps = [[14, 6.6, -53], [32, 6.6, -53], [2, 8, -58]].map(([x, y, z]) => {
    const lamp = new THREE.PointLight("#ffbe78", 0, 34, 1.7);
    lamp.position.set(x, y, z);
    scene.add(lamp);
    return lamp;
  });

  // Vehicles driven by the scroll
  const runner = fleet.motorcycle("#23272b", "red", "#d8d3c4");
  const taxi = fleet.car("taxi", "#e8b21c");
  const rider = fleet.motorcycle("#a51d24", "bare", "#4d72a8");
  const companion = fleet.motorcycle("#1f4e8c", "white", "#d8d3c4");
  const plate = createPlate(signFont);
  rider.group.add(plate);
  taxi.group.rotation.y = -Math.PI / 2;
  const waiting: [Vehicle, number, number][] = [
    [fleet.car("sedan", "#8f979b"), 15.6, -53.1],
    [fleet.motorcycle("#a51d24", "white", "#3f6b52"), 19.6, -53.6],
    [fleet.sotrama(), 24.2, -53.1],
    [fleet.car("suv", "#d9dbd8"), 31.5, -53.1],
    [fleet.motorcycle("#23272b", "blue", "#7a3d32"), 36, -52.6],
  ];
  for (const [vehicle, x, z] of waiting) {
    vehicle.group.position.set(x, 0.02, z);
    vehicle.group.rotation.y = Math.PI / 2;
  }
  fleet.finish();
  // In the scene for its plate, which is not shared with the others.
  scene.add(rider.group);
  const oneWay = [...waiting.map(([vehicle]) => vehicle)];

  const current = mood("#fff", "#fff", "#fff", 1, 2, "#fff", 1, [0, 1, 0], "#fff", "#fff", 1, 0);
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const lightState = { main: "green" as "red" | "amber" | "green", cross: "red" as "red" | "amber" | "green", since: 0 };
  let width = 1;
  let height = 1;
  let titleEnd = 0;
  let riderDrift = 0;
  let runnerDrift = 0;
  let frameRequest = 0;
  let last = 0;
  let running = false;
  let disposed = false;
  let spent = 0;
  let measured = -50;
  let settled = false;
  let before: { ratio: number; average: number } | null = null;

  function applyMood() {
    const at = Math.min(MOODS.length - 1.0001, Math.max(0, S.light));
    const from = MOODS[Math.floor(at)];
    const to = MOODS[Math.floor(at) + 1];
    const k = at - Math.floor(at);
    const mix = (a: number, b: number) => a + (b - a) * k;
    for (const name of ["top", "middle", "low", "sun", "above", "below"] as const) current[name].lerpColors(from[name], to[name], k);
    current.direction.lerpVectors(from.direction, to.direction, k).normalize();
    current.lamps = mix(from.lamps, to.lamps);
    fog.color.copy(current.low);
    fog.near = mix(from.near, to.near);
    fog.far = mix(from.far, to.far);
    sun.color.copy(current.sun);
    sun.intensity = mix(from.power, to.power);
    hemisphere.color.copy(current.above);
    hemisphere.groundColor.copy(current.below);
    hemisphere.intensity = mix(from.ambient, to.ambient);
    sky.set(current.top, current.middle, current.low, current.sun, current.direction, 1 - current.lamps);
    // Lamps come on late in the dusk, not gradually all evening.
    const lamps = THREE.MathUtils.smoothstep(current.lamps, 0.4, 0.95);
    city.setLamps(lamps);
    fleet.setLamps(Math.max(lamps, THREE.MathUtils.smoothstep(current.lamps, 0.08, 0.4) * 0.35));
    nightLamps.forEach((lamp) => (lamp.intensity = lamps * 130));
  }

  function applySignals(dt: number) {
    const wantsRed = S.red > 0.5;
    lightState.since += dt;
    if (wantsRed && lightState.main === "green") Object.assign(lightState, { main: "amber", since: 0 });
    else if (wantsRed && lightState.main === "amber" && lightState.since > 0.7) Object.assign(lightState, { main: "red", since: 0 });
    else if (wantsRed && lightState.main === "red" && lightState.since > 1.4) lightState.cross = "green";
    else if (!wantsRed && lightState.main !== "green") Object.assign(lightState, { main: "green", cross: "red", since: 0 });
    if (still && wantsRed) Object.assign(lightState, { main: "red", cross: "green" });
    city.lights.main(lightState.main);
    city.lights.cross(lightState.cross);
  }

  function moveOffenders(dt: number) {
    const alive = still ? 0 : S.pace;
    const obstacles: Obstacle[] = [];

    runnerDrift = S.runner > 1 ? runnerDrift + dt * alive * 2.4 * Math.max(0, 1 - runnerDrift / 9) : 0;
    const runnerZ = RUNNER_START.z - S.runner - runnerDrift;
    runner.group.visible = S.runner > 0.5 && runnerZ > -70;
    drive(runner, RUNNER_START.x, runnerZ, S.runner + runnerDrift);
    if (runner.group.visible && runnerZ < 12 && runnerZ > -9) {
      obstacles.push({ lane: 4, at: 4.6, behind: 4, ahead: 3 }, { lane: 5, at: 4.6, behind: 4, ahead: 3 });
    }

    taxi.group.visible = S.taxi > 0.2 && S.taxi < 74;
    taxi.group.position.set(TAXI_START.x + S.taxi, 0.02, TAXI_START.z);
    taxi.spin = -S.taxi / taxi.wheelRadius;

    riderDrift = S.follow > 0.02 ? riderDrift + dt * alive * 2.6 * Math.max(0, 1 - riderDrift / 60) : 0;
    const driven = S.rider + riderDrift;
    const riderZ = RIDER_START.z - driven;
    rider.group.visible = companion.group.visible = S.follow > 0.02;
    drive(rider, RIDER_START.x, riderZ, driven);
    drive(companion, 2.7, riderZ - 6.4 - Math.sin(driven * 0.06) * 0.8, driven);
    if (rider.group.visible) {
      obstacles.push({ lane: 0, at: riderZ, behind: 26, ahead: 24 }, { lane: 1, at: riderZ, behind: 26, ahead: 20 });
    }
    return obstacles;
  }

  function drive(vehicle: Vehicle, x: number, z: number, driven: number) {
    vehicle.group.position.set(x + Math.sin(driven * 0.12) * 0.06, 0.02, z);
    vehicle.group.rotation.z = Math.sin(driven * 0.12 + 1) * 0.018;
    vehicle.spin = -driven / vehicle.wheelRadius;
  }

  const target = new THREE.Vector3();
  function moveCamera(dt: number) {
    const ease = 1 - Math.exp(-dt * 3.2);
    pointer.x += (pointer.tx - pointer.x) * ease;
    pointer.y += (pointer.ty - pointer.y) * ease;
    const shift = S.follow * (rider.group.position.z - RIDER_START.z);
    target.set(S.tx, S.ty, S.tz + shift);
    const reach = Math.min(1, Math.hypot(S.cx - S.tx, S.cy - S.ty, S.cz - S.tz) / 24);
    camera.position.set(S.cx + pointer.x * 1.1 * reach, S.cy - pointer.y * 0.6 * reach, S.cz + shift);
    camera.lookAt(target);
    // On a tall screen the view opens up, otherwise only a strip of road would remain.
    const aspect = width / height;
    const widen = aspect < 1.45 ? Math.pow(1.45 / aspect, 0.62) : 1;
    camera.fov = Math.min(74, 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(S.fov / 2)) * widen)));
    // Roofs rise about a tenth of the screen above the horizon, which is near the middle.
    const lower = Math.max(0, titleEnd + 0.11 - 0.47) * S.opening;
    if (lower > 0.001) camera.setViewOffset(width, height, 0, -lower * height, width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    sky.mesh.position.copy(camera.position);

    // The shadow map only covers what the camera looks at.
    const distance = camera.position.distanceTo(target);
    const extent = THREE.MathUtils.clamp(distance * 0.95, 9, 52);
    const focus = target.clone().lerp(camera.position, 0.34).setY(0);
    const texel = (extent * 2) / sun.shadow.mapSize.x;
    focus.set(Math.round(focus.x / texel) * texel, 0, Math.round(focus.z / texel) * texel);
    sun.target.position.copy(focus);
    sun.target.updateMatrixWorld();
    sun.position.copy(focus).addScaledVector(current.direction, 90);
    const box = sun.shadow.camera;
    if (Math.abs(box.right - extent) > 0.02) {
      box.left = box.bottom = -extent;
      box.right = box.top = extent;
      box.near = 1;
      box.far = 190;
      box.updateProjectionMatrix();
    }
  }

  const ALERT = "#ff3b30";
  const NEUTRAL = "#5f6f80";
  const SAFE = "#15803d";
  const YELLOW = "#facc15";

  /** On the crossing street, behind the first buildings of the avenue: a detector would not see them either. */
  function hidden({ x, z }: THREE.Vector3) {
    const corner = 9.5;
    if (camera.position.z < corner || z > corner) return false;
    const at = (camera.position.z - corner) / (camera.position.z - z);
    return Math.abs(camera.position.x + (x - camera.position.x) * at) > 17.5;
  }

  function overlayItems() {
    const boxes: Box[] = [];
    const lines: Line[] = [];
    const around = (vehicle: Vehicle, color: string, label: string, alpha: number, strong = false) => {
      if (vehicle.group.visible && alpha > 0.01) boxes.push({ object: vehicle.group, size: vehicle.size, color, label, alpha, strong });
    };
    if (S.boxes > 0.01) {
      for (const vehicle of traffic.vehicles) {
        if (hidden(vehicle.group.position)) continue;
        // Each box comes in at its own moment, as detections do.
        const turn = ((vehicle.id * 37) % 100) / 100;
        const alpha = THREE.MathUtils.clamp(S.boxes * 1.8 - turn * 0.8, 0, 1);
        around(vehicle, vehicle.helmet ? SAFE : NEUTRAL, vehicle.helmet ? `#${vehicle.id} ${labels.helmetOk}` : `#${vehicle.id} ${labels.vehicles[vehicle.label] ?? vehicle.label}`, alpha);
      }
    }
    if (S.stopLine > 0.01) {
      const crossed = runner.group.position.z + 0.9 < STOP_LINE_Z && lightState.main === "red";
      around(runner, crossed ? ALERT : NEUTRAL, crossed ? `#10 ${labels.redLight} 0.99` : `#10 ${labels.vehicles.moto}`, S.stopLine, crossed);
      const red = lightState.main === "red";
      lines.push({
        from: new THREE.Vector3(1.1, 0.05, STOP_LINE_Z),
        to: new THREE.Vector3(8.3, 0.05, STOP_LINE_Z),
        color: red ? ALERT : YELLOW,
        label: red ? labels.stopLineRed : labels.stopLine,
        alpha: S.stopLine,
      });
      boxes.push({ center: WATCHED_LIGHT.center, size: [WATCHED_LIGHT.size.x, WATCHED_LIGHT.size.y, WATCHED_LIGHT.size.z], color: red ? ALERT : YELLOW, label: red ? labels.lightRed : labels.light, alpha: S.stopLine });
    }
    if (S.oneWayLine > 0.01) {
      const crossed = taxi.group.position.x - 1 > ONE_WAY_LINE_X;
      around(taxi, crossed ? ALERT : NEUTRAL, crossed ? `#4 ${labels.wrongWay} 0.81` : `#4 ${labels.vehicles.voiture}`, S.oneWayLine, crossed);
      for (const vehicle of oneWay) around(vehicle, vehicle.helmet ? SAFE : NEUTRAL, vehicle.helmet ? labels.helmetOk : (labels.vehicles[vehicle.label] ?? vehicle.label), S.oneWayLine * 0.75);
      lines.push({
        from: new THREE.Vector3(ONE_WAY_LINE_X, 0.05, -58.9),
        to: new THREE.Vector3(ONE_WAY_LINE_X, 0.05, -51.3),
        arrow: new THREE.Vector3(ONE_WAY_LINE_X - 3.2, 0.05, -55.1),
        color: YELLOW,
        label: labels.allowedDirection,
        alpha: S.oneWayLine,
      });
    }
    if (rider.group.visible) {
      const alpha = Math.min(1, S.follow * 1.4 - 0.4) * (1 - S.plateBox * 0.999);
      const found = S.helmet > 0.5;
      const read = S.plateRead >= 1 ? ` | ${PLATE_TEXT}` : "";
      around(rider, found ? ALERT : NEUTRAL, found ? `#2 ${labels.noHelmet} 0.99${read}` : `#2 ${labels.vehicles.moto}`, alpha, found);
      around(companion, found ? SAFE : NEUTRAL, found ? `#3 ${labels.helmetOk}` : `#3 ${labels.vehicles.moto}`, alpha);
      if (S.plateBox > 0.01) {
        plate.getWorldPosition(target);
        boxes.push({ center: target.clone(), size: [0.31, 0.24, 0.1], color: "#ffd700", label: labels.plate, alpha: S.plateBox });
      }
    }
    return { boxes, lines };
  }

  // The traffic settles before the first image, which is also the still picture shown while loading.
  for (let i = 0; i < 160; i++) traffic.update(0.05, lightState, []);

  const view: View = { frustum: new THREE.Frustum(), eye: new THREE.Vector3() };
  const projection = new THREE.Matrix4();
  let warm = false;
  let turn = 0;

  function frame(dt: number) {
    applyMood();
    applySignals(dt);
    const obstacles = moveOffenders(dt);
    if (!still) traffic.update(dt * S.pace, lightState, obstacles);
    // Fixed views: everyone has already stopped at the light, or stands where the first image shows them.
    else for (let i = 0; i < (S.red > 0.5 ? 240 : 1); i++) traffic.update(S.red > 0.5 ? 0.05 : 0, lightState, obstacles);
    moveCamera(dt);
    view.frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    view.eye.copy(camera.position);
    fleet.place(view);
    city.place(view);
    // Shadows every other image: they cost as much as the image itself and nobody sees the difference.
    if (still || turn++ % 2 === 0) renderer.shadowMap.needsUpdate = true;
    if (warm) renderer.render(scene, camera);
    drawOverlay(overlay, camera, overlayItems(), { width, height, pixelRatio: Math.min(2, window.devicePixelRatio || 1), font: dataFont });
  }

  function loop(now: number) {
    if (!running) return;
    frameRequest = requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    frame(dt);
    // Slow computer: fewer pixels rather than fewer images.
    measured++;
    if (measured > 0) spent += dt;
    if (measured === 24) {
      const average = spent / measured;
      if (!settled && average > 0.024) {
        // When fewer pixels changed nothing, the processor is the limit: back to the sharper image.
        const useless = before && average > before.average * 0.9;
        if (useless || pixelRatio <= MIN_RATIO) settled = true;
        const next = useless ? before!.ratio : Math.max(MIN_RATIO, pixelRatio * 0.8);
        before = { ratio: pixelRatio, average };
        if (next !== pixelRatio) {
          pixelRatio = next;
          renderer.setPixelRatio(pixelRatio);
          renderer.setSize(width, height, false);
        }
      }
      measured = -4;
      spent = 0;
    }
  }

  // Shaders are compiled beside the page; the first image then comes without a freeze.
  frame(0);
  await renderer.compileAsync(scene, camera);
  warm = true;

  return {
    /** `end`: where the text of the first screen stops, as a fraction of the height. */
    resize(w: number, h: number, end: number) {
      titleEnd = Math.min(0.75, end);
      width = Math.max(1, w);
      height = Math.max(1, h);
      camera.aspect = width / height;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      if (!running && !disposed) frame(0);
    },
    start() {
      if (running || disposed) return;
      running = true;
      last = performance.now();
      frameRequest = requestAnimationFrame(loop);
    },
    stop() {
      running = false;
      cancelAnimationFrame(frameRequest);
    },
    /** Draws one image on demand, for reduced motion and tests. */
    draw: (dt = 0) => frame(dt),
    point(x: number, y: number) {
      pointer.tx = x;
      pointer.ty = y;
    },
    dispose() {
      this.stop();
      disposed = true;
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (object instanceof THREE.InstancedMesh) object.dispose();
        mesh.geometry?.dispose();
        const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const material of materials) {
          (material as THREE.MeshBasicMaterial).map?.dispose();
          material.dispose();
        }
      });
      renderer.dispose();
    },
  };
}

export type Engine = Awaited<ReturnType<typeof createEngine>>;

function createPlate(font: string) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.27, 0.194),
    new THREE.MeshLambertMaterial({ map: plateTexture(font), transparent: true }),
  );
  mesh.position.set(0, 0.565, 1.012);
  mesh.rotation.x = -0.22;
  return mesh;
}

function createSky() {
  const uniforms = {
    top: { value: new THREE.Color() },
    middle: { value: new THREE.Color() },
    low: { value: new THREE.Color() },
    sun: { value: new THREE.Color() },
    direction: { value: new THREE.Vector3(0, 1, 0) },
    glow: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 top, middle, low, sun, direction;
      uniform float glow;
      varying vec3 vDirection;
      void main() {
        vec3 d = normalize(vDirection);
        float h = max(0.0, d.y);
        vec3 color = mix(low, middle, smoothstep(0.0, 0.16, h));
        color = mix(color, top, smoothstep(0.1, 0.62, h));
        float s = max(0.0, dot(d, direction));
        color += sun * glow * (pow(s, 7.0) * 0.12 + pow(s, 90.0) * 0.3);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        // Breaks the bands that a slow gradient shows on 8-bit screens.
        gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 200.0;
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 20), material);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return {
    mesh,
    set(top: THREE.Color, middle: THREE.Color, low: THREE.Color, sun: THREE.Color, direction: THREE.Vector3, glow: number) {
      uniforms.top.value.copy(top);
      uniforms.middle.value.copy(middle);
      uniforms.low.value.copy(low);
      uniforms.sun.value.copy(sun);
      uniforms.direction.value.copy(direction);
      uniforms.glow.value = glow;
    },
  };
}
