import { gsap } from "@/lib/gsap";
import type { SceneState } from "./state";

/** Height of each part of the story, in hundredths of the screen height. The scroll follows it exactly. */
export const ZONES = { hero: 100, feu: 170, sens: 170, casque: 160, plaque: 140, dossier: 280 } as const;

const starts = (() => {
  let at = 0;
  return Object.fromEntries(Object.entries(ZONES).map(([name, height]) => [name, (at += height) - height])) as Record<keyof typeof ZONES, number>;
})();

/** Scroll position at which the text of a part is in the middle of the screen. */
export const middleOf = (zone: keyof typeof ZONES) => starts[zone] + ZONES[zone] / 2 - 50;
export const STORY_LENGTH = Object.values(ZONES).reduce((a, b) => a + b, 0) - 100;

type Shot = Pick<SceneState, "cx" | "cy" | "cz" | "tx" | "ty" | "tz" | "fov">;
const shot = (cx: number, cy: number, cz: number, tx: number, ty: number, tz: number, fov: number): Shot => ({ cx, cy, cz, tx, ty, tz, fov });

export const SHOTS = {
  hero: shot(2.4, 13.2, 67, 1.4, 11.7, 0, 40),
  heroEnd: shot(2.6, 11.4, 56, 2.4, 7.2, 0, 40),
  feu: shot(0.2, 6.4, 25.5, 4.3, 1.7, 5, 42),
  feuEnd: shot(1.0, 5.4, 21.5, 4.0, 1.5, 1, 42),
  sens: shot(3.5, 5.6, -51.4, 27, 0.6, -55.8, 40),
  sensEnd: shot(7, 5.0, -52.6, 31, 0.6, -56, 40),
  /** Looks up the avenue again before driving off, instead of sweeping along the walls. */
  turn: shot(4.2, 6.4, -66, 5.5, 2.4, -108, 42),
  casque: shot(2.2, 3.3, -96.6, 6.5, 1.15, -106, 40),
  casqueEnd: shot(3.0, 2.9, -98.2, 6.5, 1.15, -105.6, 40),
  plaque: shot(5.0, 0.98, -101.35, 5.44, 0.7, -103.1, 34),
  photo: shot(3.35, 2.7, -100.15, 5.72, 1.08, -104.8, 40),
} satisfies Record<string, Shot>;

/** Fractions of the dossier part: the image shrinks, then the visitor decides. */
export const FREEZE = { from: starts.dossier - 18, to: starts.dossier + 38 };

/** Writes the whole story on the scene state. Positions are scroll distances. */
export function buildSceneTimeline(S: SceneState) {
  const tl = gsap.timeline({ defaults: { ease: "none", overwrite: false } });
  const between = (target: Partial<SceneState>, from: number, to: number, ease = "none") => tl.to(S, { ...target, duration: to - from, ease }, from);
  const [feu, sens, casque, plaque] = (["feu", "sens", "casque", "plaque"] as const).map(middleOf);

  between(SHOTS.heroEnd, 0, 48, "sine.in");
  between({ opening: 0 }, 20, 90, "sine.inOut");
  between({ frame: 573 }, 40, FREEZE.from);

  // Red light, in the dust of the Harmattan
  between(SHOTS.feu, 48, feu - 12, "sine.out");
  between({ light: 1 }, 34, feu - 22);
  between({ red: 1 }, 50, 51);
  between({ runner: 62 }, feu - 52, feu + 62);
  between({ stopLine: 1 }, feu - 40, feu - 26, "power2.out");
  between(SHOTS.feuEnd, feu - 12, feu + 56, "sine.inOut");
  between({ stopLine: 0, boxes: 0 }, feu + 56, feu + 68);
  between({ red: 0 }, feu + 92, feu + 93);

  // One-way street, at night
  between(SHOTS.sens, feu + 56, sens - 26, "sine.inOut");
  between({ light: 2 }, feu + 50, sens - 40);
  between({ taxi: 52 }, sens - 58, sens + 62);
  between({ oneWayLine: 1 }, sens - 42, sens - 26, "power2.out");
  between(SHOTS.sensEnd, sens - 26, sens + 52, "sine.inOut");
  between({ oneWayLine: 0 }, sens + 50, sens + 60);

  // Motorcycle without a helmet, the next morning
  between(SHOTS.turn, sens + 54, sens + 84, "sine.inOut");
  between(SHOTS.casque, sens + 84, casque - 22, "sine.inOut");
  between({ light: 3 }, sens + 52, casque - 34);
  between({ follow: 1 }, sens + 74, sens + 92);
  between({ rider: 96 }, sens + 74, FREEZE.from + 4);
  between(SHOTS.casqueEnd, casque - 22, casque + 34, "sine.inOut");
  between({ helmet: 1 }, casque - 14, casque - 13);

  // Plate
  between(SHOTS.plaque, casque + 34, plaque - 14, "sine.inOut");
  between({ plateBox: 1 }, plaque - 32, plaque - 18, "power2.out");
  between({ plateRead: 1 }, plaque - 12, plaque + 26);
  between({ plateBox: 0 }, plaque + 34, plaque + 44);
  between(SHOTS.photo, plaque + 34, FREEZE.from + 6, "sine.inOut");
  between({ pace: 0 }, FREEZE.from - 8, FREEZE.from + 6);

  tl.set({}, {}, STORY_LENGTH);
  return tl;
}
