import React from "react";
import { cn } from "@/lib/utils";

const TONES = {
  ok: "bg-emerald-600 dark:bg-emerald-400",
  warning: "bg-amber-500 dark:bg-amber-400",
  danger: "bg-red-600 dark:bg-red-400",
  off: "bg-slate-400 dark:bg-slate-500",
};

const DETECTION = {
  ACTIVE_MVP: { tone: "ok", label: "En service" },
  TO_TRAIN: { tone: "warning", label: "À entraîner" },
  SCHEMA_READY: { tone: "off", label: "Prévue" },
} as const;

/** Whether the AI really checks an infraction today. */
export function DetectionStatus({ status }: { status: keyof typeof DETECTION }) {
  return <Status tone={DETECTION[status].tone}>{DETECTION[status].label}</Status>;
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
