"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { citationOutcome } from "@/components/dossier/citation";
import { SelectField, TextareaField, TextField } from "@/components/admin/fields";
import { Notice, Panel } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import { send } from "@/lib/admin";
import { ApiError, DossierDetail, getStoredUser, hasPermission } from "@/lib/api";
import { formatDate } from "@/lib/utils";

type Outcome = "VALIDATED" | "REJECTED" | "ESCALATED";

export function DecisionPanel({ dossier }: { dossier: DossierDetail }) {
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
      reason: reason ? undefined : "Choisissez un motif.",
      detail: needsDetail && detail.trim().length < 5 ? "Expliquez ce choix en quelques mots." : undefined,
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
      toast.success("Décision enregistrée", {
        description: updated.citation ? citationOutcome(updated.citation) : `${updated.reference} : ${updated.status_display}`,
      });
      setReason("");
      setDetail("");
      queryClient.setQueryData(["dossier", dossier.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["dossiers"] });
      void queryClient.invalidateQueries({ queryKey: ["stats-summary"] });
    } catch (error) {
      setErrors({
        form: error instanceof ApiError ? error.message : "La décision n'a pas pu être enregistrée. Vérifiez la connexion, puis réessayez.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (closed || (second && !supervises) || (!second && !canDecide)) {
    return (
      <Panel
        title={
          closed
            ? "Dossier clôturé"
            : second
            ? "En attente d'un superviseur"
            : "Consultation en lecture seule"
        }
      >
        <p className="text-[13px] text-muted-foreground">
          {closed
            ? `${dossier.status_display}. Le dossier est conservé jusqu'au ${formatDate(dossier.expires_at)}.`
            : second
            ? "La seconde validation revient à un compte disposant du droit de supervision."
            : "Votre rôle ne dispose pas de la permission d'examiner ou de trancher ce dossier."}
        </p>
      </Panel>
    );
  }

  return (
    <Panel
      title={second ? "Seconde validation" : "Votre décision"}
      description="Le motif est obligatoire. L'IA ne sanctionne jamais seule."
    >
      <div className="grid gap-4">
        {first ? (
          <Notice>
            <p className="font-medium">Premier avis : {first.outcome_display.toLowerCase()}</p>
            <p>
              {first.decided_by_username}, {first.reason_code_display.toLowerCase()}
            </p>
            {first.reason_detail ? <p className="mt-1 text-muted-foreground">{first.reason_detail}</p> : null}
          </Notice>
        ) : null}
        {ownReview ? (
          <Notice tone="warning">
            Vous avez fait le premier examen. Une autre personne doit faire le second : le serveur refusera votre décision.
          </Notice>
        ) : null}
        {dossier.evidence_purged_at ? (
          <Notice tone="warning">
            Les preuves ont été supprimées le {formatDate(dossier.evidence_purged_at)}, à la fin de leur durée de conservation. Ce dossier
            ne peut plus être que rejeté.
          </Notice>
        ) : null}
        <SelectField
          name="reason_code"
          label="Motif"
          required
          placeholder="Choisir un motif"
          value={reason}
          onChange={(value) => {
            setReason(value);
            setErrors((previous) => ({ ...previous, reason: undefined }));
          }}
          options={dossier.reason_choices}
          error={errors.reason}
        />
        <TextareaField
          name="reason_detail"
          label="Justification"
          hint={second ? "Obligatoire pour rejeter." : "Obligatoire pour rejeter ou demander un second avis."}
          value={detail}
          onChange={(value) => {
            setDetail(value);
            setErrors((previous) => ({ ...previous, detail: undefined }));
          }}
          placeholder="Ce que vous voyez sur l'image ou la vidéo"
          error={errors.detail}
        />
        <TextField
          name="plate_correction"
          label="Plaque retenue"
          hint="Corrigez-la si l'IA l'a mal lue."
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
              ? "Si vous validez, un superviseur devra confirmer avant l'envoi de l'avis de contravention."
              : "Valider crée l'avis de contravention en PDF et l'envoie au propriétaire du véhicule."}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="primary"
            size="lg"
            disabled={saving || Boolean(dossier.evidence_purged_at)}
            onClick={() => decide("VALIDATED")}
          >
            Valider
          </Button>
          <Button variant="destructive" size="lg" disabled={saving} onClick={() => decide("REJECTED")}>
            Rejeter
          </Button>
          {second || dossier.evidence_purged_at ? null : (
            <Button className="col-span-2" disabled={saving} onClick={() => decide("ESCALATED")}>
              Demander un second avis
            </Button>
          )}
        </div>
      </div>
    </Panel>
  );
}
