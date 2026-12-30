"use client";

import { useRef, useState } from "react";
import { gsap, MOTION, useGSAP } from "@/lib/gsap";
import { sha256 } from "@/lib/sha256";

interface Entry {
  seq: number;
  ts: string;
  actor_username: string;
  actor_role: string;
  action: string;
  label: string;
  target_id: string;
  reason: string;
}

const CASE = "DOS-ML-2026-00567";
const START: Entry[] = [
  { seq: 1, ts: "2026-12-23T07:52:41+00:00", actor_username: "worker", actor_role: "SYSTEM", action: "DOSSIER_CREATED", label: "Dossier créé", target_id: CASE, reason: "Casque moto signalé par l'IA" },
  { seq: 2, ts: "2026-12-23T08:14:05+00:00", actor_username: "agent1", actor_role: "AGENT", action: "DOSSIER_VIEWED", label: "Dossier ouvert", target_id: CASE, reason: "Examen de la vidéo" },
  { seq: 3, ts: "2026-12-23T08:16:32+00:00", actor_username: "agent1", actor_role: "AGENT", action: "DOSSIER_VALIDATED", label: "Dossier validé", target_id: CASE, reason: "Absence de casque clairement constatée" },
  { seq: 4, ts: "2026-12-23T08:20:10+00:00", actor_username: "superviseur1", actor_role: "SUPERVISOR", action: "INTEGRITY_VERIFIED", label: "Preuves contrôlées", target_id: CASE, reason: "Contrôle de routine" },
];

/** Same canonical text as `compute_entry_hash` in backend/api/audit/services.py: keys in alphabetical order. */
function entryHash(entry: Entry, previous: string) {
  return sha256(
    JSON.stringify({
      action: entry.action,
      actor_role: entry.actor_role,
      actor_username: entry.actor_username,
      metadata: {},
      prev_hash: previous,
      reason: entry.reason,
      seq: entry.seq,
      target_id: entry.target_id,
      target_type: "Dossier",
      ts: entry.ts,
    }),
  );
}

const GENESIS = "0".repeat(64);
// What the journal recorded, written once and never recomputed.
const RECORDED = START.reduce<string[]>((hashes, entry, i) => [...hashes, entryHash(entry, hashes[i - 1] ?? GENESIS)], []);

export function Journal() {
  const root = useRef<HTMLElement>(null);
  const [reasons, setReasons] = useState(() => START.map((entry) => entry.reason));

  const recomputed = START.map((entry, i) => entryHash({ ...entry, reason: reasons[i] }, RECORDED[i - 1] ?? GENESIS));
  const broken = recomputed.findIndex((hash, i) => hash !== RECORDED[i]);
  const intact = broken === -1;

  useGSAP(
    () => {
      const media = gsap.matchMedia();
      media.add(MOTION, () => {
        gsap.from("[data-road]", {
          scaleY: 0,
          transformOrigin: "top",
          ease: "none",
          scrollTrigger: { trigger: "[data-entries]", start: "top 75%", end: "bottom 60%", scrub: 0.6 },
        });
      });
    },
    { scope: root },
  );

  useGSAP(
    () => {
      if (intact || !window.matchMedia(MOTION).matches) return;
      gsap.fromTo(`[data-entry="${broken}"] [data-found]`, { scrambleText: { text: recomputed[broken].slice(0, 12), chars: "0123456789abcdef" } }, { duration: 0.4, scrambleText: { text: recomputed[broken].slice(0, 12), chars: "0123456789abcdef", speed: 1 } });
    },
    { scope: root, dependencies: [recomputed[broken]] },
  );

  return (
    <section id="preuves" ref={root} className="on-dark bg-tar py-24 text-chalk lg:py-36">
      <div className="wrap grid gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <h2 data-title className="text-title">
            Changez un mot, la chaîne casse.
          </h2>
          <div data-group className="mt-7 max-w-[34rem] space-y-5 text-lead text-chalk-soft">
            <p>
              Chaque geste est écrit dans un journal. Chaque ligne porte l&apos;empreinte SHA-256 de la précédente&nbsp;: on ne peut pas en modifier une
              sans que cela se voie.
            </p>
            <p>
              Essayez&nbsp;: réécrivez un motif. Le calcul est le vrai, fait ici dans votre navigateur avec la même recette que l&apos;application.
            </p>
            <p>
              Les images et les vidéos ont aussi leur empreinte, et leur stockage reste verrouillé pendant toute la durée de
              conservation.
            </p>
          </div>
        </div>

        <div>
          <ol data-entries className="relative">
            <span data-road aria-hidden="true" className="road-line absolute top-3 bottom-8 left-[1.0625rem] w-1 [--road:#eef2f0]" />
            {START.map((entry, i) => {
              const altered = i === broken;
              const doubtful = !intact && i > broken;
              return (
                <li key={entry.seq} data-entry={i} className="relative grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-5 pb-10 last:pb-0">
                  <span
                    className={`z-10 grid size-9 place-items-center rounded-full pt-0.5 font-data text-sm font-bold transition-colors duration-300 ${
                      altered ? "bg-alert text-white" : doubtful ? "bg-tar-2 text-chalk-soft ring-2 ring-chalk-soft" : "bg-chalk text-ink"
                    }`}
                  >
                    {entry.seq}
                  </span>
                  <div>
                    <p className="flex flex-wrap items-baseline gap-x-3 pt-1 font-sign text-xl font-bold tracking-tight">
                      {entry.label}
                      <span className="font-sans text-[0.9375rem] font-normal tracking-normal text-chalk-soft">par {entry.actor_username}</span>
                    </p>
                    <label className="mt-3 block">
                      <span className="sr-only">Motif de l&apos;entrée {entry.seq}</span>
                      <input
                        value={reasons[i]}
                        onChange={(event) => setReasons(reasons.map((reason, k) => (k === i ? event.target.value : reason)))}
                        spellCheck={false}
                        autoComplete="off"
                        className="h-12 w-full rounded-lg bg-tar-2 px-4 text-base text-chalk transition-colors hover:bg-[#2d393b]"
                      />
                    </label>
                    <p className="mt-2.5 font-data text-sm text-chalk-soft">
                      <span>Enregistrée {RECORDED[i].slice(0, 12)}…</span>
                      {altered ? (
                        <span className="mt-1 block font-semibold text-alert-bright">
                          Recalculée <span data-found>{recomputed[i].slice(0, 12)}</span>…
                        </span>
                      ) : null}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="mt-10 flex min-h-14 flex-wrap items-center gap-x-6 gap-y-3 pl-14">
            <p role="status" className={`font-sign text-lg font-bold ${intact ? "text-chalk" : "text-alert-bright"}`}>
              {intact ? "Chaîne intacte sur 4 entrées." : `Altération détectée à l'entrée ${broken + 1}.`}
            </p>
            {intact ? null : (
              <button type="button" onClick={() => setReasons(START.map((entry) => entry.reason))} className="link min-h-11 cursor-pointer font-medium">
                Remettre les textes d&apos;origine
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
