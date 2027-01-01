"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { gsap, MOTION, useGSAP } from "@/lib/gsap";
import { COPY, type Locale } from "@/lib/i18n";

export function Product({ locale }: { locale: Locale }) {
  const root = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const t = COPY[locale].product;
  const screens = t.screens;

  useGSAP(
    () => {
      const media = gsap.matchMedia();
      media.add(MOTION, () => {
        gsap.from("[data-screen]", {
          y: 90,
          scale: 0.94,
          ease: "none",
          scrollTrigger: { trigger: "[data-screen]", start: "top bottom", end: "top 35%", scrub: 0.6 },
        });
      });
    },
    { scope: root },
  );

  function onKeyDown(event: React.KeyboardEvent) {
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = (active + move + screens.length) % screens.length;
    setActive(next);
    root.current?.querySelector<HTMLElement>(`#onglet-${screens[next].id}`)?.focus();
  }

  return (
    <section ref={root} className="overflow-clip pt-24 lg:pt-36">
      <div className="wrap">
        <h2 data-title className="max-w-[16ch] text-title">
          {t.heading}
        </h2>
        <div role="tablist" aria-label={t.tablistLabel} onKeyDown={onKeyDown} className="mt-10 flex gap-7 sm:gap-10">
          {screens.map((screen, i) => (
            <button
              key={screen.id}
              id={`onglet-${screen.id}`}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-controls={`ecran-${screen.id}`}
              tabIndex={i === active ? 0 : -1}
              onClick={() => setActive(i)}
              className="min-h-12 cursor-pointer border-b-[3px] border-transparent pt-1 font-sign text-lg font-bold text-soft transition-colors hover:text-ink aria-selected:border-sign aria-selected:text-ink sm:text-xl"
            >
              {screen.tab}
            </button>
          ))}
        </div>
        <div className="mt-6 grid">
          {screens.map((screen, i) => (
            <p key={screen.id} aria-hidden={i !== active} className={`col-start-1 row-start-1 max-w-[38rem] text-lead text-soft transition-opacity duration-300 ${i === active ? "" : "opacity-0"}`}>
              {screen.text}
            </p>
          ))}
        </div>
        <div data-screen className="mt-10 grid overflow-hidden rounded-t-2xl bg-white shadow-[0_30px_80px_-20px_rgb(26_34_36/.35)] lg:mt-14">
          {screens.map((screen, i) => (
            <div
              key={screen.id}
              id={`ecran-${screen.id}`}
              role="tabpanel"
              aria-labelledby={`onglet-${screen.id}`}
              aria-hidden={i !== active}
              className={`col-start-1 row-start-1 transition-opacity duration-500 ${i === active ? "z-10" : "opacity-0"}`}
            >
              <Image src={screen.image} alt={screen.alt} width={1600} height={1000} sizes="(min-width: 88rem) 84rem, (min-width: 40rem) 95vw, 185vw" className="block h-auto w-full max-sm:aspect-4/5 max-sm:object-cover" style={{ objectPosition: screen.focus }} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
