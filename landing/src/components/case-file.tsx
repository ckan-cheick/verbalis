"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { Plate } from "@/components/icons";
import { gsap, MOTION, useGSAP } from "@/lib/gsap";
import { COPY, type Locale } from "@/lib/i18n";

type Outcome = "VALIDATED" | "REJECTED" | "ESCALATED";

/** The case file, as an officer sees it. The visitor takes the decision. */
export function CaseFile({ locale, slotRef }: { locale: Locale; slotRef: React.RefObject<HTMLDivElement | null> }) {
  const root = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const t = COPY[locale].caseFile;

  useGSAP(
    () => {
      if (!outcome || !window.matchMedia(MOTION).matches) return;
      gsap
        .timeline()
        .fromTo("[data-stamp]", { scale: 2.1, rotation: -2, autoAlpha: 0 }, { scale: 1, rotation: -8, autoAlpha: 1, duration: 0.32, ease: "power4.in" })
        .fromTo(slotRef.current, { scale: 1 }, { scale: 0.988, duration: 0.07, yoyo: true, repeat: 1, ease: "power1.out" })
        .from("[data-result] > *", { y: 16, autoAlpha: 0, duration: 0.45, stagger: 0.07, ease: "power3.out" }, "-=0.1");
    },
    { scope: root, dependencies: [outcome] },
  );

  function decide(next: Outcome) {
    setAsking(false);
    setOutcome(next);
    requestAnimationFrame(() => result.current?.focus({ preventScroll: true }));
  }

  const shown = outcome ? t.outcomes[outcome] : null;

  return (
    <div ref={root} className="wrap grid h-full content-center gap-x-14 gap-y-4 pt-[4.5rem] pb-4 lg:grid-cols-[minmax(0,1.62fr)_minmax(19rem,1fr)] lg:gap-y-0 lg:pt-20 lg:pb-8">
      <div data-case className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-4 lg:mb-4">
          <p className="font-sign text-base font-bold tracking-tight whitespace-nowrap sm:text-lg lg:text-xl">DOS-ML-2026-00567</p>
          <Plate className="text-sm lg:text-base">AB412CD</Plate>
        </div>
        <div ref={slotRef} data-slot className="relative aspect-video w-full overflow-hidden rounded-xl">
          <Image
            data-proof
            src="/images/preuve-casque.webp"
            alt={t.imageAlt}
            width={1280}
            height={720}
            sizes="(min-width: 64rem) 60vw, 95vw"
            className="absolute inset-0 size-full object-cover"
          />
          {shown ? (
            <span
              data-stamp
              aria-hidden="true"
              className="absolute top-[14%] left-[7%] rounded-lg border-[5px] bg-white/92 px-5 pt-2.5 pb-1 font-sign text-3xl font-black tracking-tight uppercase lg:text-5xl"
              style={{ color: shown.color, borderColor: shown.color, transform: "rotate(-8deg)" }}
            >
              {shown.stamp}
            </span>
          ) : null}
        </div>
        <p className="mt-3 hidden text-[0.9375rem] text-soft sm:block">{t.caption}</p>
      </div>

      <div className="self-center">
        <h2 data-case className="text-[clamp(1.875rem,3.8vw,3.5rem)] leading-[1.04]">
          {t.heading}
        </h2>
        <div className="mt-3 min-h-[min(16.5rem,34svh)] lg:mt-5 lg:min-h-[19rem]">
          {shown ? (
            <div ref={result} data-result tabIndex={-1} className="outline-none">
              <p className="font-sign text-xl font-bold tracking-tight lg:text-2xl">{shown.title}</p>
              <p className="mt-2 text-[0.9375rem] leading-normal text-soft lg:text-[1.0625rem]">{shown.text}</p>
              <button type="button" onClick={() => setOutcome(null)} className="link mt-3 min-h-11 cursor-pointer font-medium">
                {t.reviewAgain}
              </button>
            </div>
          ) : asking ? (
            <div>
              <p className="font-semibold">{t.rejectQuestion}</p>
              <div className="mt-3 grid gap-2">
                {t.reasons.map((reason, i) => (
                  <button
                    key={reason}
                    type="button"
                    autoFocus={i === 0}
                    onClick={() => decide("REJECTED")}
                    className="min-h-12 cursor-pointer rounded-lg bg-white px-4 text-left text-[0.9375rem] font-medium shadow-[inset_0_0_0_1.5px_rgb(26_34_36/.18)] transition-shadow hover:shadow-[inset_0_0_0_2px_var(--color-ink)]"
                  >
                    {reason}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setAsking(false)} className="link mt-2 min-h-11 cursor-pointer font-medium">
                {t.cancel}
              </button>
            </div>
          ) : (
            <>
              <p data-case className="text-[0.9375rem] leading-normal text-soft lg:text-lead">
                {t.lead}
              </p>
              <div data-case className="mt-4 grid grid-cols-2 gap-3 lg:mt-7">
                <button type="button" onClick={() => decide("VALIDATED")} className="button button-main">
                  {t.validate}
                </button>
                <button type="button" onClick={() => setAsking(true)} className="button bg-white text-alert shadow-[inset_0_0_0_2px_var(--color-alert)] hover:bg-alert hover:text-white">
                  {t.reject}
                </button>
                <button
                  type="button"
                  onClick={() => decide("ESCALATED")}
                  className="button col-span-2 bg-white shadow-[inset_0_0_0_1.5px_rgb(26_34_36/.22)] hover:shadow-[inset_0_0_0_2px_var(--color-ink)]"
                >
                  {t.escalate}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
