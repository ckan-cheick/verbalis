"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { citationOutcome } from "@/components/dossier/citation";
import { SelectField, TextareaField, TextField } from "@/components/admin/fields";
import { Notice, Panel } from "@/components/display";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { send } from "@/lib/admin";
import { ApiError, DossierDetail, getStoredUser, hasPermission } from "@/lib/api";
import { translateDecisionOutcome, translateDossierStatus, translateReasonCode } from "@/lib/i18n";
import { formatDate } from "@/lib/utils";

type Outcome = "VALIDATED" | "REJECTED" | "ESCALATED";

export function DecisionPanel({ dossier }: { dossier: DossierDetail }) {
  const { locale, tr } = useI18n();
  const queryClient = useQueryClient();
  const user = getStoredUser();
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [plate, setPlate] = useState(dossier.plate_corrected || dossier.plate_normalized || "");
  const [errors, setErrors] = useState<{ reason?: string; detail?: string; form?: string }>({});
  const [saving, setSaving] = useState(false);

  const second = dossier.status === "PENDING_SUPERVISION";
  const supervises = hasPermission(user, "dossiers:supervise");
  const canDecide = hasPermission(user, "dossiers:decide");
  const ownReview = second && dossier.initial_decision?.decided_by_id === user?.id;
  const first = second ? dossier.decisions.find((decision) => decision.stage === "AGENT_REVIEW") : undefined;
  const closed = dossier.status === "VALIDATED" || dossier.status === "REJECTED";

  async function decide(outcome: Outcome) {
    const needsDetail = outcome !== "VALIDATED" || reason === "OTHER";
    const found = {
      reason: reason ? undefined : tr("Choisissez un motif.", "Choose a reason."),
      detail:
        needsDetail && detail.trim().length < 5
          ? tr("Expliquez ce choix en quelques mots.", "Explain this decision in a few words.")
          : undefined,
    };
    setErrors(found);
    if (found.reason || found.detail) return;

    setSaving(true);
    try {
      const updated = await send<DossierDetail>("POST", `/dossiers/${dossier.id}/${second ? "supervise" : "decide"}/`, {
        outcome,
        reason_code: reason,
        reason_detail: detail.trim(),
        plate_correction: plate.trim(),
      });
      toast.success(tr("Décision enregistrée", "Decision recorded"), {
        description: updated.citation
          ? citationOutcome(updated.citation, locale)
          : `${updated.reference}${locale === "en" ? ": " : " : "}${translateDossierStatus(updated.status, updated.status_display, locale)}`,
      });
      setReason("");
      setDetail("");
      queryClient.setQueryData(["dossier", dossier.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["dossiers"] });
      void queryClient.invalidateQueries({ queryKey: ["stats-summary"] });
    } catch (error) {
      setErrors({
        form:
          error instanceof ApiError
            ? error.message
            : tr(
                "La décision n'a pas pu être enregistrée. Vérifiez la connexion, puis réessayez.",
                "Could not save the decision. Check your connection and try again."
              ),
      });
    } finally {
      setSaving(false);
    }
  }

  if (closed || (second && !supervises) || (!second && !canDecide)) {
    const statusLabel = translateDossierStatus(dossier.status, dossier.status_display, locale);
    return (
      <Panel
        title={
          closed
            ? tr("Dossier clôturé", "Case closed")
            : second
            ? tr("En attente d'un superviseur", "Waiting for a supervisor")
            : tr("Consultation en lecture seule", "Read-only view")
        }
      >
        <p className="text-[13px] text-muted-foreground">
          {closed
            ? tr(
                `${statusLabel}. Le dossier est conservé jusqu'au ${formatDate(dossier.expires_at, locale)}.`,
                `${statusLabel}. This case is retained until ${formatDate(dossier.expires_at, locale)}.`
              )
            : second
            ? tr(
                "La seconde validation revient à un compte disposant du droit de supervision.",
                "The second review must be completed by an account with supervision permissions."
              )
            : tr(
                "Votre rôle ne dispose pas de la permission d'examiner ou de trancher ce dossier.",
                "Your role does not have permission to review or decide on this case."
              )}
        </p>
      </Panel>
    );
  }

  return (
    <Panel
      title={second ? tr("Seconde validation", "Second review") : tr("Votre décision", "Your decision")}
      description={tr(
        "Le motif est obligatoire. L'IA ne sanctionne jamais seule.",
        "A reason is required. AI never issues penalties on its own."
      )}
    >
      <div className="grid gap-4">
        {first ? (
          <Notice>
            <p className="font-medium">
              {tr(
                `Premier avis : ${translateDecisionOutcome(first.outcome, first.outcome_display, locale).toLowerCase()}`,
                `First review: ${translateDecisionOutcome(first.outcome, first.outcome_display, locale).toLowerCase()}`
              )}
            </p>
            <p>
              {first.decided_by_username},{" "}
              {translateReasonCode(first.reason_code, first.reason_code_display, locale).toLowerCase()}
            </p>
            {first.reason_detail ? <p className="mt-1 text-muted-foreground">{first.reason_detail}</p> : null}
          </Notice>
        ) : null}
        {ownReview ? (
          <Notice tone="warning">
            {tr(
              "Vous avez fait le premier examen. Une autre personne doit faire le second : le serveur refusera votre décision.",
              "You performed the first review. Another person must complete the second review: the server will reject your decision."
            )}
          </Notice>
        ) : null}
        {dossier.evidence_purged_at ? (
          <Notice tone="warning">
            {tr(
              `Les preuves ont été supprimées le ${formatDate(dossier.evidence_purged_at, locale)}, à la fin de leur durée de conservation. Ce dossier ne peut plus être que rejeté.`,
              `The evidence was deleted on ${formatDate(dossier.evidence_purged_at, locale)}, at the end of its retention period. This case can only be rejected.`
            )}
          </Notice>
        ) : null}
        <SelectField
          name="reason_code"
          label={tr("Motif", "Reason")}
          required
          placeholder={tr("Choisir un motif", "Select a reason")}
          value={reason}
          onChange={(value) => {
            setReason(value);
            setErrors((previous) => ({ ...previous, reason: undefined }));
          }}
          options={dossier.reason_choices.map((choice) => ({
            value: choice.value,
            label: translateReasonCode(choice.value, choice.label, locale),
          }))}
          error={errors.reason}
        />
        <TextareaField
          name="reason_detail"
          label={tr("Justification", "Justification")}
          hint={
            second
              ? tr("Obligatoire pour rejeter.", "Required to reject.")
              : tr("Obligatoire pour rejeter ou demander un second avis.", "Required to reject or request a second review.")
          }
          value={detail}
          onChange={(value) => {
            setDetail(value);
            setErrors((previous) => ({ ...previous, detail: undefined }));
          }}
          placeholder={tr("Ce que vous voyez sur l'image ou la vidéo", "What you observe in the image or video")}
          error={errors.detail}
        />
        <TextField
          name="plate_correction"
          label={tr("Plaque retenue", "Recorded plate")}
          hint={tr("Corrigez-la si l'IA l'a mal lue.", "Correct it if the AI misread it.")}
          value={plate}
          onChange={(value) => setPlate(value.toUpperCase())}
          placeholder="AB 412 CD"
          spellCheck={false}
          autoComplete="off"
        />
        {errors.form ? <Notice tone="danger">{errors.form}</Notice> : null}
        {dossier.evidence_purged_at ? null : (
          <p className="text-[13px] text-muted-foreground">
            {!second && dossier.requires_supervision
              ? tr(
                  "Si vous validez, un superviseur devra confirmer avant l'envoi de l'avis de contravention.",
                  "If you validate, a supervisor must confirm before the citation notice is sent."
                )
              : tr(
                  "Valider crée l'avis de contravention en PDF et l'envoie au propriétaire du véhicule.",
                  "Validating generates the PDF citation notice and sends it to the vehicle owner."
                )}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="primary"
            size="lg"
            disabled={saving || Boolean(dossier.evidence_purged_at)}
            onClick={() => decide("VALIDATED")}
          >
            {tr("Valider", "Validate")}
          </Button>
          <Button variant="destructive" size="lg" disabled={saving} onClick={() => decide("REJECTED")}>
            {tr("Rejeter", "Reject")}
          </Button>
          {second || dossier.evidence_purged_at ? null : (
            <Button className="col-span-2" disabled={saving} onClick={() => decide("ESCALATED")}>
              {tr("Demander un second avis", "Request second review")}
            </Button>
          )}
        </div>
      </div>
    </Panel>
  );
}
