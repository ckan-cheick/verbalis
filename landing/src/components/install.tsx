"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GitHubIcon } from "@/components/icons";
import { COMMANDS, REPOSITORY } from "@/lib/site";

export function Install() {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    let result: "yes" | "no" = "yes";
    try {
      await navigator.clipboard.writeText(COMMANDS.join("\n"));
    } catch {
      result = "no";
    }
    setCopied(result);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 2500);
  }

  return (
    <section id="installer" className="on-dark bg-paper-2 px-3 pb-3 sm:px-5 sm:pb-5">
      <div className="sign rounded-3xl after:inset-3 after:rounded-[0.875rem] after:border-[3px]">
        <div className="wrap grid gap-12 py-20 lg:grid-cols-2 lg:items-center lg:gap-20 lg:py-32">
          <div>
            <h2 data-title className="max-w-[13ch] text-title">
              Chez vous, en quatre commandes.
            </h2>
            <p className="mt-6 max-w-[32rem] text-lead text-white/85">
              Il faut Docker, Git et environ 10 Go libres. Tout tourne sur le processeur, sans carte graphique, et vos vidéos restent sur votre
              ordinateur.
            </p>
            <a href={REPOSITORY} className="button button-light mt-9">
              <GitHubIcon className="-mt-1" />
              Voir le code sur GitHub
            </a>
          </div>
          <div className="min-w-0 rounded-xl bg-sign-deep p-5 sm:p-7">
            <pre tabIndex={0} aria-label="Commandes d'installation" className="overflow-x-auto pb-2 font-data text-[0.9375rem] leading-[2.1]">
              <code>{COMMANDS.join("\n")}</code>
            </pre>
            <button
              type="button"
              onClick={copy}
              className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-white/12 px-4 text-[0.9375rem] font-semibold transition-colors hover:bg-white/22 active:bg-white/8"
            >
              {copied === "yes" ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
              <span role="status">{copied === "yes" ? "Commandes copiées" : copied === "no" ? "Copie impossible, sélectionnez le texte" : "Copier les commandes"}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
