"use client";

import React from "react";
import { useI18n } from "@/components/i18n-provider";
import { InfractionTypeInfo } from "@/lib/api";
import { cn } from "@/lib/utils";

const TONES = {
  ok: "bg-emerald-600 dark:bg-emerald-400",
  warning: "bg-amber-500 dark:bg-amber-400",
  danger: "bg-red-600 dark:bg-red-400",
  off: "bg-slate-400 dark:bg-slate-500",
};

const DETECTION = {
  ACTIVE_MVP: { tone: "ok", fr: "En service", en: "Active" },
  TO_TRAIN: { tone: "off", fr: "À venir", en: "Coming soon" },
  SCHEMA_READY: { tone: "off", fr: "À venir", en: "Coming soon" },
} as const;

/** In the catalogue, but the AI does not detect it yet. */
export const isComing = (infraction: InfractionTypeInfo) =>
  infraction.is_builtin && infraction.pipeline_status !== "ACTIVE_MVP";

/** Whether the AI really checks an infraction today. */
export function DetectionStatus({ infraction }: { infraction: InfractionTypeInfo }) {
  const { tr } = useI18n();
  if (!infraction.is_active) return <Status tone="danger">{tr("Désactivée", "Disabled")}</Status>;
  if (!infraction.is_builtin) return <Status tone="off">{tr("Non détectée", "Not detected")}</Status>;
  const { tone, fr, en } = DETECTION[infraction.pipeline_status];
  return <Status tone={tone}>{tr(fr, en)}</Status>;
}

/** A state in words; the dot only repeats it. */
export function Status({ tone, children }: { tone: keyof typeof TONES; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", TONES[tone])} />
      {children}
    </span>
  );
}
