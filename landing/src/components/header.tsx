"use client";

import { useRef } from "react";
import { GitHubIcon } from "@/components/icons";
import { ScrollTrigger, useGSAP } from "@/lib/gsap";
import { REPOSITORY } from "@/lib/site";

const LINKS = [
  { href: "#detection", label: "Détection" },
  { href: "#decision", label: "Décision" },
  { href: "#preuves", label: "Preuves" },
  { href: "#etat", label: "État du projet" },
];

export function Header() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      ScrollTrigger.create({
        start: 48,
        end: "max",
        // Not `isActive`: it turns false again at the very bottom of the page.
        onUpdate: ({ progress }) => root.current?.toggleAttribute("data-solid", progress > 0),
        onRefresh: ({ progress }) => root.current?.toggleAttribute("data-solid", progress > 0),
      });
    },
    { scope: root },
  );

  return (
    <header
      ref={root}
      className="group fixed inset-x-0 top-0 z-40 transition-colors duration-300 data-solid:bg-paper data-solid:shadow-[0_1px_0_rgb(26_34_36/.1)]"
    >
      <div className="flag h-[3px]" aria-hidden="true" />
      <nav aria-label="Navigation principale" className="wrap flex h-16 items-center gap-8">
        <a href="#contenu" className="mr-auto pt-1 font-sign text-2xl font-black tracking-[-0.04em]">
          Verbalis
        </a>
        <ul className="hidden items-center gap-7 text-[0.9375rem] font-medium lg:flex">
          {LINKS.map(({ href, label }) => (
            <li key={href}>
              <a href={href} className="py-3 decoration-2 underline-offset-8 hover:underline">
                {label}
              </a>
            </li>
          ))}
        </ul>
        <a href={REPOSITORY} className="flex min-h-11 items-center gap-2.5 text-[0.9375rem] font-semibold decoration-2 underline-offset-8 hover:underline">
          <GitHubIcon />
          GitHub
        </a>
      </nav>
    </header>
  );
}
