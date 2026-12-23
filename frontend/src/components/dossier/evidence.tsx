"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Status } from "@/components/admin/status";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { send } from "@/lib/admin";
import { DossierDetail, IntegrityResult } from "@/lib/api";
import { formatBytes, formatDate, shortenHash } from "@/lib/utils";

export function Evidence({ dossier }: { dossier: DossierDetail }) {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<IntegrityResult | null>(null);

  async function verify() {
    try {
      setResult(await send<IntegrityResult>("POST", `/dossiers/${dossier.id}/verify-integrity/`));
      void queryClient.invalidateQueries({ queryKey: ["dossier", dossier.id] });
    } catch (error) {
      toast.error("Vérification impossible", { description: error instanceof Error ? error.message : undefined });
    }
  }

  if (dossier.evidence_purged_at) {
    return (
      <Notice>
        Les images et la vidéo ont été supprimées le {formatDate(dossier.evidence_purged_at)}, à la fin de leur durée de
        conservation.
      </Notice>
    );
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">Fichiers verrouillés, comparés à leur empreinte SHA-256 d&apos;origine.</p>
        <Button onClick={verify}>
          <ShieldCheck />
          Vérifier les fichiers
        </Button>
      </div>
      {result ? (
        <Notice tone={!result.all_ok ? "danger" : result.all_locked ? "ok" : "warning"} className="mb-3">
          {!result.all_ok
            ? "Au moins un fichier ne correspond plus à son empreinte d'origine."
            : result.all_locked
              ? "Tous les fichiers sont intacts et verrouillés."
              : "Tous les fichiers sont intacts, mais un verrou est à contrôler."}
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
                  {file.kind_display}
                </a>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatBytes(file.size_bytes)}, empreinte{" "}
                  <span className="font-mono" title={file.sha256}>
                    {shortenHash(file.sha256, 8)}
                  </span>
                </p>
              </div>
              {check ? (
                <Status tone={check.sha256_match ? "ok" : "danger"}>{check.sha256_match ? "Intact" : "Altéré"}</Status>
              ) : (
                <span className="text-xs text-muted-foreground">Verrou {file.object_lock_mode.toLowerCase()}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
