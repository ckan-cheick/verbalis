"use client";

import { useRef } from "react";
import { CaseFile } from "@/components/case-file";
import { RoadSign, type SignName } from "@/components/icons";
import { gsap, MOTION, ScrollTrigger, SplitText, STILL, useGSAP } from "@/lib/gsap";
import type { Engine } from "@/scene/engine";
import { createSceneState } from "@/scene/state";
import { buildSceneTimeline, FREEZE, middleOf, STORY_LENGTH, ZONES } from "@/scene/timeline";
import { REPOSITORY } from "@/lib/site";

const STEPS: { zone: "feu" | "sens" | "casque" | "plaque"; sign: SignName; title: string; text: string; place: string }[] = [
  {
    zone: "feu",
    sign: "feu",
    title: "Il passe au rouge.",
    text: "Verbalis lit la couleur du feu et surveille la ligne d'arrêt. Motos, vélos, voitures, bus et camions sont suivis un par un.",
    place: "lg:mr-auto",
  },
  {
    zone: "sens",
    sign: "sens",
    title: "Il roule à l'envers.",
    text: "Le sens autorisé se trace une fois. Un véhicule qui franchit la ligne dans l'autre sens est signalé, une seule fois.",
    place: "lg:ml-auto",
  },
  {
    zone: "casque",
    sign: "casque",
    title: "Un casque, une tête nue.",
    text: "Chaque moto est suivie, puis l'IA regarde qui est dessus. Casque : rien à signaler. Tête nue : un dossier s'ouvre.",
    place: "lg:ml-auto",
  },
  {
    zone: "plaque",
    sign: "plaque",
    title: "La plaque est lue.",
    text: "Elle est repérée, recadrée, puis lue lettre par lettre. Si l'IA se trompe, l'agent corrige.",
    place: "lg:mr-auto",
  },
];

const PLATE = [..."AB412CD"];

export function Story() {
  const root = useRef<HTMLElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const slot = useRef<HTMLDivElement>(null);

  useGSAP(
    (_, contextSafe) => {
      const section = root.current!;
      const stage = section.querySelector<HTMLElement>("[data-stage]")!;
      const caseFile = section.querySelector<HTMLElement>("[data-case-file]")!;
      const S = createSceneState();
      const still = window.matchMedia(STILL).matches;
      let engine: Engine | null = null;
      let gone = false;
      let onScreen = true;
      let covered = false;

      const refreshLoop = () => {
        if (!engine) return;
        if (!still && onScreen && !covered && !document.hidden) engine.start();
        else engine.stop();
      };

      const opening = section.querySelector<HTMLElement>("[data-opening]")!;
      const resize = () => engine?.resize(stage.clientWidth, stage.clientHeight, (opening.offsetTop + opening.offsetHeight) / stage.clientHeight);

      // --- Scene -----------------------------------------------------------------------------
      const styles = getComputedStyle(document.documentElement);
      const signFont = styles.getPropertyValue("--font-overpass");
      const dataFont = styles.getPropertyValue("--font-overpass-mono");
      const showEngine = contextSafe!(() => {
        gsap.to(view.current, { autoAlpha: 1, duration: still ? 0 : 0.9, ease: "power2.out" });
        if (!still) gsap.to(S, { boxes: 1, duration: 1.6, delay: 0.7, ease: "power1.out" });
      });
      // The title comes in first, on its own: building the city takes the processor for a moment.
      const entrance = new Promise((resolve) => setTimeout(resolve, still ? 0 : 1100));
      // Fonts too: the plate and the word on the road are painted with them.
      Promise.all([import("@/scene/engine"), document.fonts.load(`800 100px ${signFont}`), document.fonts.load(`600 12px ${dataFont}`)])
        .then(async ([{ createEngine }]) => {
          await entrance;
          if (gone) return;
          const created = await createEngine({
            canvas: canvas.current!,
            overlay: overlay.current!,
            state: S,
            still,
            light: window.innerWidth < 768,
            signFont,
            dataFont,
          });
          if (gone) return created.dispose();
          engine = created;
          if (still) S.boxes = 1;
          resize();
          if (process.env.NODE_ENV === "development") Object.assign(window, { verbalis: { S, engine } });
          section.dataset.scene = "on";
          showEngine();
          refreshLoop();
        })
        // No WebGL: the still image behind the canvas remains, and the page keeps working.
        .catch((error) => console.warn("Scène 3D indisponible", error));

      const sizes = new ResizeObserver(resize);
      sizes.observe(stage);
      const presence = new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        refreshLoop();
      });
      presence.observe(stage);
      document.addEventListener("visibilitychange", refreshLoop);
      const onPointer = (event: PointerEvent) => {
        if (event.pointerType === "mouse") engine?.point((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1);
      };
      window.addEventListener("pointermove", onPointer, { passive: true });

      // --- Scroll ----------------------------------------------------------------------------
      const counter = section.querySelector("[data-frame]")!;
      const letters = section.querySelectorAll<HTMLElement>("[data-letter]");
      const sceneTimeline = buildSceneTimeline(S);

      /** Where the full-screen image has to land to fill the frame of the case file. */
      const landing = () => {
        const w = stage.clientWidth;
        const h = stage.clientHeight;
        const box = slot.current!.getBoundingClientRect();
        const origin = stage.getBoundingClientRect();
        const scale = Math.max(box.width / w, box.height / h);
        const cx = box.left - origin.left + box.width / 2;
        const cy = box.top - origin.top + box.height / 2;
        const ix = (w - box.width / scale) / 2;
        const iy = (h - box.height / scale) / 2;
        return { x: cx - (w * scale) / 2, y: cy - (h * scale) / 2, scale, clip: `inset(${iy}px ${ix}px ${iy}px ${ix}px round ${12 / scale}px)` };
      };

      const page = gsap.timeline({ defaults: { ease: "none" } });
      page
        .fromTo("[data-hud]", { autoAlpha: 0 }, { autoAlpha: 1, duration: 14 }, 46)
        .to("[data-hud]", { autoAlpha: 0, duration: 8 }, FREEZE.from - 8)
        .fromTo(caseFile, { autoAlpha: 0 }, { autoAlpha: 1, duration: 16 }, FREEZE.from)
        .set({}, {}, STORY_LENGTH);
      // Reduced motion: the real picture simply replaces the scene.
      if (still) page.to(view.current, { opacity: 0, duration: 14 }, FREEZE.from + 8);
      else {
        page.fromTo("[data-proof]", { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.01 }, FREEZE.to);
        page.fromTo(
          view.current,
          { x: 0, y: 0, scale: 1, clipPath: "inset(0px 0px 0px 0px round 0px)" },
          { x: () => landing().x, y: () => landing().y, scale: () => landing().scale, clipPath: () => landing().clip, duration: FREEZE.to - FREEZE.from, ease: "power2.inOut" },
          FREEZE.from,
        );
        page.to(canvas.current, { opacity: 0, duration: 12 }, FREEZE.to).to(overlay.current, { opacity: 0, duration: 6 }, FREEZE.to);
        page.from("[data-case]", { y: 36, opacity: 0, duration: 18, stagger: 3, ease: "power2.out" }, FREEZE.from + 32);
      }

      const sync = (scroll: number) => {
        counter.textContent = String(Math.round(S.frame)).padStart(3, "0");
        const read = Math.round(S.plateRead * PLATE.length);
        letters.forEach((letter, i) => letter.toggleAttribute("data-read", i < read));
        const now = scroll > FREEZE.to + 13;
        if (now !== covered) {
          covered = now;
          refreshLoop();
        }
        caseFile.inert = scroll < FREEZE.to - 12;
      };

      ScrollTrigger.create({
        trigger: section,
        start: "top top",
        end: "bottom bottom",
        invalidateOnRefresh: true,
        animation: page,
        // A short catch-up smooths mouse wheels; the native scroll itself is never touched.
        scrub: still ? true : 0.7,
      });
      const boxes = { value: 1 };
      ScrollTrigger.create({
        trigger: section,
        start: "top top",
        end: "bottom bottom",
        onUpdate: ({ progress }) => {
          const at = progress * STORY_LENGTH;
          if (still) {
            // One fixed view per part, without any movement in between.
            const stops = [0, middleOf("feu"), middleOf("sens"), middleOf("casque"), middleOf("plaque") + 24, FREEZE.from + 6];
            const limits = [55, middleOf("feu") + 85, middleOf("sens") + 85, middleOf("casque") + 70, FREEZE.from - 6, Infinity];
            sceneTimeline.time(stops[limits.findIndex((limit) => at < limit)]);
            engine?.draw();
            sync(at);
          } else gsap.to(boxes, { value: at, duration: 0.7, ease: "power3.out", overwrite: true, onUpdate: () => (sceneTimeline.time(boxes.value), sync(boxes.value)) });
        },
      });
      sceneTimeline.pause(0);
      sync(0);

      // --- Entrance of the hero ----------------------------------------------------------------
      const media = gsap.matchMedia();
      media.add(MOTION, () => {
        const title = SplitText.create("[data-hero-title]", { type: "words", mask: "words" });
        title.masks.forEach((mask) => mask.classList.add("line-mask"));
        gsap
          .timeline({ defaults: { ease: "power4.out" } })
          .set("[data-intro]", { visibility: "visible" })
          .from(title.words, { yPercent: 118, duration: 0.95, stagger: 0.07 }, 0.05)
          .from("[data-hero-after]", { y: 22, autoAlpha: 0, duration: 0.8, stagger: 0.1, ease: "power3.out" }, 0.45);
        gsap.utils.toArray<HTMLElement>("[data-sign]").forEach((sign) => {
          gsap.from(sign, {
            rotationX: -26,
            transformOrigin: "50% 0%",
            transformPerspective: 900,
            ease: "none",
            scrollTrigger: { trigger: sign, start: "top 100%", end: "top 74%", scrub: 0.5 },
          });
        });
      });

      return () => {
        gone = true;
        sizes.disconnect();
        presence.disconnect();
        document.removeEventListener("visibilitychange", refreshLoop);
        window.removeEventListener("pointermove", onPointer);
        engine?.dispose();
      };
    },
    { scope: root },
  );

  return (
    <section ref={root} id="detection" aria-label="Comment Verbalis détecte une infraction" className="relative grid grid-cols-[minmax(0,1fr)]">
      {/* Texts come first for keyboards and screen readers; the stage shares their grid cell and stays behind them. */}
      <div className="pointer-events-none relative z-10 col-start-1 row-start-1 min-w-0">
        <div className="wrap pt-[clamp(6.25rem,13svh,8.5rem)]" style={{ height: `${ZONES.hero}svh` }}>
          <h1 data-hero-title data-intro className="text-hero font-black tracking-[-0.045em]">
            L&apos;IA signale.{" "}
            <br className="lg:hidden" />
            L&apos;agent décide.
          </h1>
          <div data-intro data-opening className="pointer-events-auto mt-5 flex flex-wrap items-center justify-between gap-x-12 gap-y-6 lg:mt-7">
            <p data-hero-after className="max-w-[37rem] text-lead">
              Verbalis repère les infractions dans les vidéos de circulation, lit la plaque et prépare le dossier. Aucune sanction n&apos;est
              automatique.
            </p>
            <div data-hero-after className="flex flex-wrap items-center gap-x-7 gap-y-2 xl:flex-row-reverse">
              <a href="#installer" className="button button-main">
                Installer la démo
              </a>
              <a href={REPOSITORY} className="link py-3 font-semibold">
                Voir le code
              </a>
            </div>
          </div>
        </div>

        {STEPS.map(({ zone, sign, title, text, place }) => (
          <div key={zone} className="wrap flex items-end pb-[12svh] lg:items-center lg:pb-0" style={{ height: `${ZONES[zone]}svh` }}>
            <div data-sign className={`sign pointer-events-auto w-full max-w-[27rem] px-7 lg:max-w-[23rem] xl:max-w-[27rem] py-7 sm:px-9 sm:py-9 ${place}`}>
              <div className="flex items-start justify-between gap-5">
                <h2 className="text-panel">{title}</h2>
                <RoadSign name={sign} className="shrink-0" />
              </div>
              <p className="mt-3 text-base leading-[1.55] text-white/90">{text}</p>
              {zone === "plaque" ? (
                <p className="mt-5 flex w-fit items-stretch overflow-hidden rounded-md bg-white font-data text-3xl font-bold text-ink">
                  <span className="sr-only">Plaque lue : AB 412 CD</span>
                  <span aria-hidden="true" className="grid place-items-center bg-sign-deep px-2.5 pt-1 text-base text-white">
                    ML
                  </span>
                  <span aria-hidden="true" className="flex px-3 pt-2 pb-0.5">
                    {PLATE.map((letter, i) => (
                      <span key={i} data-letter className={`group/letter relative w-[0.72em] text-center ${i === 2 || i === 5 ? "ml-2" : ""}`}>
                        <span className="opacity-0 transition-opacity duration-150 group-data-read/letter:opacity-100">{letter}</span>
                        <span className="absolute inset-x-0.5 bottom-2 h-[3px] bg-ink/25 transition-opacity group-data-read/letter:opacity-0" />
                      </span>
                    ))}
                  </span>
                </p>
              ) : null}
            </div>
          </div>
        ))}

        <div style={{ height: `${ZONES.dossier}svh` }}>
          <div style={{ height: `${FREEZE.to + 26 - (STORY_LENGTH + 100 - ZONES.dossier)}svh` }} />
          <span id="decision" className="block" />
        </div>
      </div>

      <div data-stage className="sticky top-0 col-start-1 row-start-1 h-svh self-start overflow-hidden bg-[#dde0db]">
        {/* First image of the scene: seen while the 3D is being built, and instead of it without WebGL. */}
        <picture className="transition-[visibility] delay-1000 in-data-[scene=on]:invisible">
          <source media="(max-width: 47.99rem)" srcSet="/images/route-small.webp" />
          <img src="/images/route-large.webp" alt="" fetchPriority="high" className="absolute inset-0 size-full object-cover max-md:object-top" />
        </picture>
        <div data-case-file className="absolute inset-0 bg-paper opacity-0">
          <CaseFile slotRef={slot} />
        </div>
        <div ref={view} aria-hidden="true" className="pointer-events-none invisible absolute inset-0 origin-top-left overflow-hidden opacity-0">
          <canvas ref={canvas} className="absolute inset-0 size-full" />
          <canvas ref={overlay} className="absolute inset-0 size-full" />
        </div>
        <p
          data-hud
          aria-hidden="true"
          className="invisible absolute inset-x-0 bottom-0 z-10 flex justify-between gap-6 bg-tar/85 px-5 pt-2.5 pb-2 font-data text-xs text-chalk sm:text-[0.8125rem] lg:px-12"
        >
          <span>
            Image <span data-frame>000</span>
          </span>
          <span className="hidden sm:inline">IA : indicatif, validation humaine requise</span>
          <span>Reconstitution 3D, données fictives</span>
        </p>
      </div>
    </section>
  );
}
