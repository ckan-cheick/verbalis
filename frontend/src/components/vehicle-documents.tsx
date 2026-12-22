"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Status } from "@/components/admin/status";
import { SelectField, TextareaField, TextField } from "@/components/admin/fields";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import {
  createVehicleDocument,
  deleteVehicleDocument,
  DOC_ADMIN_STATUS_OPTIONS,
  DOC_TYPE_OPTIONS,
  updateVehicleDocument,
} from "@/lib/admin";
import {
  ApiError,
  DocumentComplianceStatus,
  DossierDetail,
  SyntheticVehicle,
  VehicleComplianceSummary,
  VehicleDocAdminStatus,
  VehicleDocType,
  VehicleDocument,
  VehicleOverallCompliance,
} from "@/lib/api";
import { formatDate, formatDateOnly } from "@/lib/utils";

const OVERALL_META: Record<
  VehicleOverallCompliance,
  { tone: "ok" | "warning" | "danger" | "off"; label: string }
> = {
  COMPLIANT: { tone: "ok", label: "En règle" },
  WARNING: { tone: "warning", label: "À surveiller" },
  NON_COMPLIANT: { tone: "danger", label: "Expiré" },
  ALERT: { tone: "danger", label: "Alerte" },
};

const DOC_STATUS_META: Record<
  DocumentComplianceStatus,
  { tone: "ok" | "warning" | "danger" | "off"; label: string }
> = {
  VALID: { tone: "ok", label: "Valide" },
  EXPIRING_SOON: { tone: "warning", label: "Expire bientôt" },
  GRACE_PERIOD: { tone: "warning", label: "Délai de grâce" },
  EXPIRED: { tone: "danger", label: "Expiré" },
  ALERT: { tone: "danger", label: "Alerte" },
  NOT_APPLICABLE: { tone: "off", label: "Non applicable" },
  MISSING: { tone: "off", label: "Manquant" },
};

const SHORT_DOC_LABELS: Record<VehicleDocType, string> = {
  INSURANCE: "Assurance",
  TECHNICAL_INSPECTION: "Visite tech.",
  VIGNETTE: "Vignette",
  REGISTRATION_CARD: "Carte grise",
};

const FULL_DOC_LABELS: Record<VehicleDocType, string> = {
  INSURANCE: "Assurance RC (CIMA)",
  TECHNICAL_INSPECTION: "Visite technique",
  VIGNETTE: "Vignette fiscale",
  REGISTRATION_CARD: "Carte grise",
};

const DEFAULT_ISSUERS: Record<VehicleDocType, string> = {
  INSURANCE: "[FICTIF] CNAR Assurances",
  TECHNICAL_INSPECTION: "[FICTIF] CNT Bamako",
  VIGNETTE: "[FICTIF] DGI Mali",
  REGISTRATION_CARD: "[FICTIF] DNR",
};

const DEFAULT_SOURCES: Record<VehicleDocType, string> = {
  INSURANCE: "FVA-MALI-SIMULE",
  TECHNICAL_INSPECTION: "CNT-MALI-SIMULE",
  VIGNETTE: "DGI-MALI-SIMULE",
  REGISTRATION_CARD: "DNR-MALI-SIMULE",
};

function formatDaysHint(days: number | null, status: DocumentComplianceStatus): string {
  if (days === null || status === "NOT_APPLICABLE") return "";
  if (days < 0) {
    const abs = Math.abs(days);
    return `depuis ${abs} j`;
  }
  if (days === 0) return "expire aujourd'hui";
  return `dans ${days} j`;
}

export function ComplianceBadge({
  summary,
  showDetails = false,
}: {
  summary?: VehicleComplianceSummary | null;
  showDetails?: boolean;
}) {
  if (!summary) {
    return <Status tone="off">Non renseigné</Status>;
  }
  const meta = OVERALL_META[summary.overall_status] ?? { tone: "off" as const, label: summary.overall_status };
  const details: string[] = [];
  if (showDetails) {
    if (summary.alert_count > 0) details.push(`${summary.alert_count} alerte${summary.alert_count > 1 ? "s" : ""}`);
    if (summary.expired_count > 0) details.push(`${summary.expired_count} expiré${summary.expired_count > 1 ? "s" : ""}`);
    if (summary.warning_count > 0) details.push(`${summary.warning_count} à suivre`);
    if (summary.missing_types.length > 0) details.push(`${summary.missing_types.length} manquant${summary.missing_types.length > 1 ? "s" : ""}`);
  }
  return (
    <div>
      <Status tone={meta.tone}>{meta.label}</Status>
      {details.length > 0 ? (
        <span className="mt-0.5 block text-xs whitespace-nowrap text-muted-foreground">
          {details.join(" · ")}
        </span>
      ) : null}
    </div>
  );
}

export function DocumentComplianceBadge({
  status,
  label,
}: {
  status: DocumentComplianceStatus;
  label?: string;
}) {
  const meta = DOC_STATUS_META[status] ?? { tone: "off" as const, label: label ?? status };
  return <Status tone={meta.tone}>{label || meta.label}</Status>;
}

/** Compact read-only strip of the 4 documents for table cells (e.g. /cameras). */
export function VehicleDocumentsStrip({ vehicle }: { vehicle: SyntheticVehicle }) {
  const byType = new Map(vehicle.documents.map((doc) => [doc.doc_type, doc]));
  return (
    <div className="space-y-1">
      <ComplianceBadge summary={vehicle.compliance_summary} />
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {DOC_TYPE_OPTIONS.map((opt) => {
          const doc = byType.get(opt.value);
          const status: DocumentComplianceStatus = doc?.compliance_status ?? "MISSING";
          const dotColor =
            status === "VALID"
              ? "bg-emerald-600"
              : status === "EXPIRING_SOON" || status === "GRACE_PERIOD"
              ? "bg-amber-500"
              : status === "EXPIRED" || status === "ALERT"
              ? "bg-red-600"
              : "bg-slate-400";
          return (
            <span
              key={opt.value}
              className="inline-flex items-center gap-1 whitespace-nowrap"
              title={`${opt.label} : ${doc?.compliance_label ?? "Manquant"}${doc?.expires_at ? ` (${formatDateOnly(doc.expires_at)})` : ""}`}
            >
              <span aria-hidden className={`size-1.5 rounded-full ${dotColor}`} />
              {SHORT_DOC_LABELS[opt.value]}
            </span>
          );
        })}
      </div>
    </div>
  );
}

interface DocFormState {
  doc_type: VehicleDocType;
  reference_number: string;
  issuer: string;
  issued_at: string;
  expires_at: string;
  admin_status: VehicleDocAdminStatus;
  grace_days: string;
  source_system: string;
  notes: string;
}

function makeInitialForm(doc: VehicleDocument | null, docType: VehicleDocType): DocFormState {
  if (doc) {
    return {
      doc_type: doc.doc_type,
      reference_number: doc.reference_number ?? "",
      issuer: doc.issuer ?? "",
      issued_at: doc.issued_at ?? "",
      expires_at: doc.expires_at ?? "",
      admin_status: doc.admin_status,
      grace_days: String(doc.grace_days ?? 7),
      source_system: doc.source_system ?? "FVA-MALI-SIMULE",
      notes: doc.notes ?? "",
    };
  }
  return {
    doc_type: docType,
    reference_number: "",
    issuer: DEFAULT_ISSUERS[docType],
    issued_at: "",
    expires_at: "",
    admin_status: docType === "TECHNICAL_INSPECTION" ? "NOT_APPLICABLE" : "ACTIVE",
    grace_days: "7",
    source_system: DEFAULT_SOURCES[docType],
    notes: "[FICTIF] Donnée synthétique de démonstration.",
  };
}

function extractErrors(data: unknown): Record<string, string> {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string") result[key] = value;
    else if (Array.isArray(value)) result[key] = value.join(" ");
  }
  return result;
}

/** Inline admin CRUD panel for the 4 mandatory documents of a synthetic vehicle. */
export function VehicleDocumentsManager({
  vehicle,
  readOnly = false,
}: {
  vehicle: SyntheticVehicle;
  readOnly?: boolean;
}) {
  const queryClient = useQueryClient();
  const [editingKey, setEditingKey] = useState<VehicleDocType | null>(null);
  const [editingDoc, setEditingDoc] = useState<VehicleDocument | null>(null);
  const [form, setForm] = useState<DocFormState | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const byType = new Map(vehicle.documents.map((doc) => [doc.doc_type, doc]));

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["registry"] });
    void queryClient.invalidateQueries({ queryKey: ["dossiers"] });
    void queryClient.invalidateQueries({ queryKey: ["dossier"] });
  };

  function openForm(docType: VehicleDocType, doc: VehicleDocument | null) {
    setEditingKey(docType);
    setEditingDoc(doc);
    setForm(makeInitialForm(doc, docType));
    setErrors({});
    setFormError("");
    setConfirmDeleteId(null);
  }

  function closeForm() {
    setEditingKey(null);
    setEditingDoc(null);
    setForm(null);
    setErrors({});
    setFormError("");
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!form) return;
    setSaving(true);
    setErrors({});
    setFormError("");
    const payload = {
      doc_type: form.doc_type,
      reference_number: form.reference_number.trim(),
      issuer: form.issuer.trim(),
      issued_at: form.issued_at || null,
      expires_at: form.expires_at || null,
      admin_status: form.admin_status,
      grace_days: Number(form.grace_days || 0),
      source_system: form.source_system.trim() || "FVA-MALI-SIMULE",
      notes: form.notes.trim(),
    };
    try {
      if (editingDoc) {
        await updateVehicleDocument(vehicle.id, editingDoc.id, payload);
        toast.success("Document modifié", { description: `${FULL_DOC_LABELS[form.doc_type]} — ${vehicle.plate_number}` });
      } else {
        await createVehicleDocument(vehicle.id, payload);
        toast.success("Document ajouté", { description: `${FULL_DOC_LABELS[form.doc_type]} — ${vehicle.plate_number}` });
      }
      refresh();
      closeForm();
    } catch (err) {
      if (err instanceof ApiError) {
        const fieldErrs = extractErrors(err.data);
        setErrors(fieldErrs);
        if (Object.keys(fieldErrs).length === 0 || fieldErrs.detail) {
          setFormError(err.message);
        }
      } else {
        setFormError("Le serveur ne répond pas. Vérifiez la connexion, puis réessayez.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(doc: VehicleDocument) {
    setSaving(true);
    try {
      await deleteVehicleDocument(vehicle.id, doc.id);
      toast.success("Document supprimé", { description: `${doc.doc_type_display} — ${vehicle.plate_number}` });
      setConfirmDeleteId(null);
      if (editingDoc?.id === doc.id) closeForm();
      refresh();
    } catch (err) {
      toast.error("Suppression impossible", {
        description: err instanceof ApiError ? err.message : "Erreur réseau.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-[13px]">
        <div>
          <span className="text-muted-foreground">Synthèse conformité : </span>
          <span className="ml-1 inline-flex">
            <ComplianceBadge summary={vehicle.compliance_summary} />
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          Données fictives uniquement — aucune sanction automatique
        </span>
      </div>

      <ul className="divide-y rounded-lg border text-[13px]">
        {DOC_TYPE_OPTIONS.map((opt) => {
          const doc = byType.get(opt.value) ?? null;
          const isEditingThis = editingKey === opt.value;
          const expiryRequired =
            form &&
            form.doc_type !== "REGISTRATION_CARD" &&
            !["NOT_APPLICABLE", "OPPOSITION", "STOLEN", "SUSPENDED"].includes(form.admin_status);

          return (
            <li key={opt.value} className="p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium">{opt.label}</span>
                    {doc ? (
                      <DocumentComplianceBadge status={doc.compliance_status} label={doc.compliance_label} />
                    ) : (
                      <DocumentComplianceBadge status="MISSING" />
                    )}
                  </div>
                  {doc ? (
                    <div className="grid gap-x-4 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
                      <span>
                        Échéance :{" "}
                        {doc.expires_at ? (
                          <span className="text-foreground tabular-nums">
                            {formatDateOnly(doc.expires_at)}
                            {formatDaysHint(doc.days_remaining, doc.compliance_status)
                              ? ` (${formatDaysHint(doc.days_remaining, doc.compliance_status)})`
                              : ""}
                          </span>
                        ) : doc.doc_type === "REGISTRATION_CARD" && doc.admin_status !== "NOT_APPLICABLE" ? (
                          <span className="text-foreground">Permanente</span>
                        ) : (
                          "—"
                        )}
                      </span>
                      <span>
                        Statut admin. : <span className="text-foreground">{doc.admin_status_display}</span>
                      </span>
                      <span>
                        Émetteur : <span className="text-foreground">{doc.issuer || "—"}</span>
                      </span>
                      <span>
                        N° réf. : <span className="font-mono text-foreground">{doc.reference_number || "—"}</span>
                      </span>
                      <span>
                        Grâce : <span className="text-foreground tabular-nums">{doc.grace_days} j</span>
                      </span>
                      <span>
                        Synchro :{" "}
                        <span className="text-foreground tabular-nums">
                          {doc.source_system} · {formatDate(doc.synced_at)}
                        </span>
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Aucune fiche enregistrée pour ce document.</p>
                  )}
                </div>

                {readOnly ? null : (
                <div className="flex shrink-0 items-center gap-1.5">
                  {doc && confirmDeleteId === doc.id ? (
                    <>
                      <Button size="sm" variant="destructive" disabled={saving} onClick={() => void handleDelete(doc)}>
                        Confirmer
                      </Button>
                      <Button size="sm" disabled={saving} onClick={() => setConfirmDeleteId(null)}>
                        Annuler
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" disabled={saving} onClick={() => openForm(opt.value, doc)}>
                        {doc ? <Pencil /> : <Plus />}
                        {doc ? "Modifier" : "Ajouter"}
                      </Button>
                      {doc ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Supprimer ${opt.label}`}
                          disabled={saving}
                          onClick={() => setConfirmDeleteId(doc.id)}
                        >
                          <Trash2 className="text-destructive" />
                        </Button>
                      ) : null}
                    </>
                  )}
                </div>
                )}
              </div>

              {isEditingThis && form ? (
                <form onSubmit={(e) => void handleSave(e)} className="mt-3 rounded-lg border bg-muted/30 p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <SelectField
                      name={`admin_status_${opt.value}`}
                      label="Statut administratif"
                      required
                      value={form.admin_status}
                      onChange={(value) => setForm({ ...form, admin_status: value as VehicleDocAdminStatus })}
                      options={DOC_ADMIN_STATUS_OPTIONS}
                      error={errors.admin_status}
                    />
                    <TextField
                      name={`reference_number_${opt.value}`}
                      label="N° de référence / police"
                      maxLength={80}
                      value={form.reference_number}
                      onChange={(value) => setForm({ ...form, reference_number: value })}
                      placeholder="Ex. POL-FVA-2026-0001"
                      error={errors.reference_number}
                    />
                    <TextField
                      name={`issuer_${opt.value}`}
                      label="Émetteur"
                      maxLength={120}
                      value={form.issuer}
                      onChange={(value) => setForm({ ...form, issuer: value })}
                      hint="La mention [FICTIF] est ajoutée automatiquement."
                      error={errors.issuer}
                    />
                    <TextField
                      name={`source_system_${opt.value}`}
                      label="Source simulée"
                      maxLength={80}
                      value={form.source_system}
                      onChange={(value) => setForm({ ...form, source_system: value })}
                      error={errors.source_system}
                    />
                    <TextField
                      name={`issued_at_${opt.value}`}
                      label="Date d'émission"
                      type="date"
                      value={form.issued_at}
                      onChange={(value) => setForm({ ...form, issued_at: value })}
                      error={errors.issued_at}
                    />
                    <TextField
                      name={`expires_at_${opt.value}`}
                      label="Date d'expiration"
                      type="date"
                      required={Boolean(expiryRequired)}
                      value={form.expires_at}
                      onChange={(value) => setForm({ ...form, expires_at: value })}
                      hint={
                        form.doc_type === "REGISTRATION_CARD"
                          ? "Laisser vide pour une carte grise permanente."
                          : undefined
                      }
                      error={errors.expires_at}
                    />
                    <TextField
                      name={`grace_days_${opt.value}`}
                      label="Délai de grâce (jours)"
                      type="number"
                      min={0}
                      max={90}
                      value={form.grace_days}
                      onChange={(value) => setForm({ ...form, grace_days: value })}
                      error={errors.grace_days}
                    />
                    <TextareaField
                      name={`notes_${opt.value}`}
                      label="Notes"
                      className="sm:col-span-2"
                      value={form.notes}
                      onChange={(value) => setForm({ ...form, notes: value })}
                      error={errors.notes}
                    />
                  </div>
                  {formError ? (
                    <Notice tone="danger" className="mt-3">
                      {formError}
                    </Notice>
                  ) : null}
                  <div className="mt-3 flex justify-end gap-2">
                    <Button size="sm" type="button" disabled={saving} onClick={closeForm}>
                      Annuler
                    </Button>
                    <Button size="sm" type="submit" variant="primary" disabled={saving}>
                      {editingDoc ? "Enregistrer le document" : "Créer le document"}
                    </Button>
                  </div>
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Read-only document compliance block inside the dossier detail page (/dossiers/[id]). */
export function DossierDocumentsSection({ dossier }: { dossier: DossierDetail }) {
  const vehicle = dossier.matched_vehicle_detail;
  const isFuzzy = dossier.plate_match_status === "FUZZY" || dossier.document_check_unverified;
  const isExact = dossier.plate_match_status === "EXACT" && Boolean(vehicle);
  const alerts = dossier.document_alerts ?? [];

  return (
    <section className="mt-6 border-t pt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold">Documents obligatoires du véhicule (Base fictive)</h3>
        {isExact && vehicle ? <ComplianceBadge summary={vehicle.compliance_summary} /> : null}
      </div>

      {isFuzzy ? (
        <Notice tone="warning">
          {dossier.document_check_message ||
            "Correspondance plaque approximative (OCR) : vérification des documents suspendue jusqu'à confirmation manuelle de la plaque."}
        </Notice>
      ) : null}

      {isExact && alerts.length > 0 ? (
        <Notice tone="danger" className="mb-3">
          Document(s) non conforme(s) détecté(s) ({alerts.map((a) => `${a.doc_type_display} : ${a.compliance_label}`).join(" · ")}) — à vérifier par l&apos;agent, aucune sanction automatique.
        </Notice>
      ) : null}

      {isExact && vehicle ? (
        <ul className="grid gap-2.5 sm:grid-cols-2">
          {DOC_TYPE_OPTIONS.map((opt) => {
            const doc = vehicle.documents.find((item) => item.doc_type === opt.value);
            const hint = doc ? formatDaysHint(doc.days_remaining, doc.compliance_status) : "";
            return (
              <li key={opt.value} className="rounded-lg border p-3 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{opt.label}</span>
                  {doc ? (
                    <DocumentComplianceBadge status={doc.compliance_status} label={doc.compliance_label} />
                  ) : (
                    <DocumentComplianceBadge status="MISSING" />
                  )}
                </div>
                {doc ? (
                  <dl className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                    <div className="flex justify-between gap-2">
                      <dt>Expiration</dt>
                      <dd className="text-right text-foreground tabular-nums">
                        {doc.expires_at
                          ? `${formatDateOnly(doc.expires_at)}${hint ? ` (${hint})` : ""}`
                          : doc.doc_type === "REGISTRATION_CARD" && doc.admin_status !== "NOT_APPLICABLE"
                          ? "Permanente"
                          : "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Émetteur</dt>
                      <dd className="text-right text-foreground">{doc.issuer || "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Référence</dt>
                      <dd className="text-right font-mono text-foreground">{doc.reference_number || "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Synchronisé</dt>
                      <dd className="text-right text-foreground tabular-nums">
                        {doc.source_system} · {formatDate(doc.synced_at)}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">Fiche absente de la base fictive.</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : !isFuzzy ? (
        <Notice>Contrôle documentaire non disponible sans correspondance exacte dans le registre fictif.</Notice>
      ) : null}
    </section>
  );
}
