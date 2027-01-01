"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, Send } from "lucide-react";
import { Status } from "@/components/admin/status";
import { Notice, Panel } from "@/components/display";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { send } from "@/lib/admin";
import { Citation, DossierDetail, getStoredUser, hasPermission } from "@/lib/api";
import { intlLocale, type Locale } from "@/lib/i18n";
import { formatDate } from "@/lib/utils";

/** What happened to the notice, in one sentence. */
export function citationOutcome(citation: Citation, locale: Locale = "fr"): string {
  if (locale === "en") {
    return citation.sent_at && !citation.send_error
      ? `Citation ${citation.number} sent to the owner.`
      : `Citation ${citation.number} created, not sent yet.`;
  }
  return citation.sent_at && !citation.send_error
    ? `Avis ${citation.number} envoyé au propriétaire.`
    : `Avis ${citation.number} créé, pas encore envoyé.`;
}

/** The notice of infringement of a validated dossier: read it, send it, or see why there is none. */
export function CitationPanel({ dossier }: { dossier: DossierDetail }) {
  const { locale, tr } = useI18n();
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const { citation, citation_blocker: blocker } = dossier;
  const canDecide = hasPermission(getStoredUser(), "dossiers:decide");

  async function run() {
    setWorking(true);
    try {
      const updated = await send<DossierDetail>("POST", `/dossiers/${dossier.id}/citation/`);
      queryClient.setQueryData(["dossier", dossier.id], updated);
      if (updated.citation?.send_error) {
        toast.error(tr("Avis non envoyé", "Citation not sent"), { description: updated.citation.send_error });
      } else if (updated.citation) {
        toast.success(tr("Avis envoyé", "Citation sent"), { description: updated.citation.sent_to });
      }
    } catch (error) {
      toast.error(tr("Avis impossible", "Could not create citation"), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setWorking(false);
    }
  }

  if (!citation) {
    return (
      <Panel title={tr("Avis de contravention", "Citation notice")}>
        <Notice tone="warning">
          {blocker ?? tr("L'avis n'a pas encore été créé.", "The citation notice has not been created yet.")}
        </Notice>
        {canDecide && !dossier.evidence_purged_at ? (
          <Button className="mt-3 w-full" disabled={working} onClick={() => void run()}>
            <FileText />
            {working
              ? tr("Création…", "Creating…")
              : blocker
              ? tr("Vérifier à nouveau", "Check again")
              : tr("Créer l'avis", "Create citation")}
          </Button>
        ) : null}
      </Panel>
    );
  }

  return (
    <Panel
      title={tr("Avis de contravention", "Citation notice")}
      action={
        <span className="text-[13px]">
          <Status tone={citation.sent_at ? "ok" : "warning"}>
            {citation.sent_at ? tr("Envoyé", "Sent") : tr("À envoyer", "To send")}
          </Status>
        </span>
      }
    >
      <dl className="grid gap-2 text-[13px]">
        {[
          [tr("Numéro", "Number"), citation.number],
          [tr("Destinataire", "Recipient"), citation.recipient_name],
          [
            tr("Montant", "Amount"),
            citation.amount_fcfa === null
              ? tr("À fixer", "To be set")
              : `${citation.amount_fcfa.toLocaleString(intlLocale(locale))} FCFA`,
          ],
          ...(citation.sent_at
            ? [
                [tr("Envoyé le", "Sent on"), formatDate(citation.sent_at, locale)],
                [tr("Envoyé à", "Sent to"), citation.sent_to],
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
            {tr("Ouvrir le PDF", "Open PDF")}
          </Button>
          {canDecide ? (
            <Button disabled={working} onClick={() => void run()}>
              <Send />
              {working
                ? tr("Envoi…", "Sending…")
                : citation.sent_at
                ? tr("Renvoyer au propriétaire", "Resend to owner")
                : tr("Envoyer au propriétaire", "Send to owner")}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-muted-foreground">
          {tr(
            "Le PDF a été supprimé à la fin de sa durée de conservation.",
            "The PDF was deleted at the end of its retention period."
          )}
        </p>
      )}
    </Panel>
  );
}
