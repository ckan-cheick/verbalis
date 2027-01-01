"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Status } from "@/components/admin/status";
import { Notice } from "@/components/display";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { send } from "@/lib/admin";
import { DossierDetail, IntegrityResult } from "@/lib/api";
import { translateEvidenceKind } from "@/lib/i18n";
import { formatBytes, formatDate, shortenHash } from "@/lib/utils";

export function Evidence({ dossier }: { dossier: DossierDetail }) {
  const { locale, tr } = useI18n();
  const queryClient = useQueryClient();
  const [result, setResult] = useState<IntegrityResult | null>(null);

  async function verify() {
    try {
      setResult(await send<IntegrityResult>("POST", `/dossiers/${dossier.id}/verify-integrity/`));
      void queryClient.invalidateQueries({ queryKey: ["dossier", dossier.id] });
    } catch (error) {
      toast.error(tr("Vérification impossible", "Verification failed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  }

  if (dossier.evidence_purged_at) {
    return (
      <Notice>
        {tr(
          `Les images et la vidéo ont été supprimées le ${formatDate(dossier.evidence_purged_at, locale)}, à la fin de leur durée de conservation.`,
          `The images and video were deleted on ${formatDate(dossier.evidence_purged_at, locale)}, at the end of their retention period.`
        )}
      </Notice>
    );
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">
          {tr(
            "Fichiers verrouillés, comparés à leur empreinte SHA-256 d'origine.",
            "Locked files, verified against their original SHA-256 digest."
          )}
        </p>
        <Button onClick={verify}>
          <ShieldCheck />
          {tr("Vérifier les fichiers", "Verify files")}
        </Button>
      </div>
      {result ? (
        <Notice tone={!result.all_ok ? "danger" : result.all_locked ? "ok" : "warning"} className="mb-3">
          {!result.all_ok
            ? tr(
                "Au moins un fichier ne correspond plus à son empreinte d'origine.",
                "At least one file no longer matches its original digest."
              )
            : result.all_locked
              ? tr("Tous les fichiers sont intacts et verrouillés.", "All files are intact and locked.")
              : tr(
                  "Tous les fichiers sont intacts, mais un verrou est à contrôler.",
                  "All files are intact, but a retention lock needs attention."
                )}
        </Notice>
      ) : null}
      <ul className="divide-y rounded-lg border text-[13px]">
        {dossier.evidence_files.map((file) => {
          const check = result?.files.find((item) => item.evidence_id === file.id);
          return (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2.5">
              <div className="min-w-0">
                <a
                  href={file.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {translateEvidenceKind(file.kind, file.kind_display, locale)}
                </a>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatBytes(file.size_bytes, locale)}, {tr("empreinte", "digest")}{" "}
                  <span className="font-mono" title={file.sha256}>
                    {shortenHash(file.sha256, 8)}
                  </span>
                </p>
              </div>
              {check ? (
                <Status tone={check.sha256_match ? "ok" : "danger"}>
                  {check.sha256_match ? tr("Intact", "Intact") : tr("Altéré", "Tampered")}
                </Status>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {tr(`Verrou ${file.object_lock_mode.toLowerCase()}`, `${file.object_lock_mode.toLowerCase()} lock`)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
