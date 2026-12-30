"use client";

import { gsap, MOTION, SplitText, useGSAP } from "@/lib/gsap";

/**
 * Entrance of the sections below the 3D scene. Titles rise line by line, blocks follow.
 * The text is in the HTML: without JavaScript or with reduced motion, it is simply there.
 */
export function Reveal() {
  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add(MOTION, () => {
      gsap.utils.toArray<HTMLElement>("[data-title]").forEach((title) => {
        SplitText.create(title, {
          type: "lines",
          mask: "lines",
          linesClass: "line",
          autoSplit: true,
          onSplit: (split) => {
            split.masks.forEach((mask) => mask.classList.add("line-mask"));
            return gsap.from(split.lines, {
              yPercent: 115,
              duration: 0.9,
              ease: "power4.out",
              stagger: 0.08,
              scrollTrigger: { trigger: title, start: "top 84%", once: true },
            });
          },
        });
      });
      gsap.utils.toArray<HTMLElement>("[data-group]").forEach((group) => {
        gsap.from(group.children, {
          y: 28,
          autoAlpha: 0,
          duration: 0.7,
          ease: "power3.out",
          stagger: 0.09,
          clearProps: "transform,opacity,visibility",
          scrollTrigger: { trigger: group, start: "top 82%", once: true },
        });
      });
    });
  });
  return null;
}
