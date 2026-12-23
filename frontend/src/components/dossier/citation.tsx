"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, Send } from "lucide-react";
import { Status } from "@/components/admin/status";
import { Notice, Panel } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { send } from "@/lib/admin";
import { Citation, DossierDetail, getStoredUser, hasPermission } from "@/lib/api";
import { formatDate } from "@/lib/utils";

/** What happened to the notice, in one sentence. */
export function citationOutcome(citation: Citation): string {
  return citation.sent_at && !citation.send_error
    ? `Avis ${citation.number} envoyé au propriétaire.`
    : `Avis ${citation.number} créé, pas encore envoyé.`;
}

/** The notice of infringement of a validated dossier: read it, send it, or see why there is none. */
export function CitationPanel({ dossier }: { dossier: DossierDetail }) {
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const { citation, citation_blocker: blocker } = dossier;
  const canDecide = hasPermission(getStoredUser(), "dossiers:decide");

  async function run() {
    setWorking(true);
    try {
      const updated = await send<DossierDetail>("POST", `/dossiers/${dossier.id}/citation/`);
      queryClient.setQueryData(["dossier", dossier.id], updated);
      if (updated.citation?.send_error) toast.error("Avis non envoyé", { description: updated.citation.send_error });
      else if (updated.citation) toast.success("Avis envoyé", { description: updated.citation.sent_to });
    } catch (error) {
      toast.error("Avis impossible", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setWorking(false);
    }
  }

  if (!citation) {
    return (
      <Panel title="Avis de contravention">
        <Notice tone="warning">{blocker ?? "L'avis n'a pas encore été créé."}</Notice>
        {canDecide && !dossier.evidence_purged_at ? (
          <Button className="mt-3 w-full" disabled={working} onClick={() => void run()}>
            <FileText />
            {working ? "Création…" : blocker ? "Vérifier à nouveau" : "Créer l'avis"}
          </Button>
        ) : null}
      </Panel>
    );
  }

  return (
    <Panel
      title="Avis de contravention"
      action={
        <span className="text-[13px]">
          <Status tone={citation.sent_at ? "ok" : "warning"}>{citation.sent_at ? "Envoyé" : "À envoyer"}</Status>
        </span>
      }
    >
      <dl className="grid gap-2 text-[13px]">
        {[
          ["Numéro", citation.number],
          ["Destinataire", citation.recipient_name],
          ["Montant", citation.amount_fcfa === null ? "À fixer" : `${citation.amount_fcfa.toLocaleString("fr-FR")} FCFA`],
          ...(citation.sent_at
            ? [
                ["Envoyé le", formatDate(citation.sent_at)],
                ["Envoyé à", citation.sent_to],
              ]
            : []),
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {citation.send_error ? (
        <Notice tone="warning" className="mt-3">
          {citation.send_error}
        </Notice>
      ) : null}
      {citation.pdf_url ? (
        <div className="mt-4 grid gap-2">
          <Button variant="primary" onClick={() => window.open(citation.pdf_url!, "_blank", "noopener")}>
            <FileText />
            Ouvrir le PDF
          </Button>
          {canDecide ? (
            <Button disabled={working} onClick={() => void run()}>
              <Send />
              {working ? "Envoi…" : citation.sent_at ? "Renvoyer au propriétaire" : "Envoyer au propriétaire"}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-muted-foreground">Le PDF a été supprimé à la fin de sa durée de conservation.</p>
      )}
    </Panel>
  );
}
