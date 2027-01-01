"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Status } from "@/components/admin/status";
import { SelectField, TextareaField, TextField } from "@/components/admin/fields";
import { Notice } from "@/components/display";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";
import {
  createVehicleDocument,
  deleteVehicleDocument,
  getDocAdminStatusOptions,
  getDocTypeOptions,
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
import { translateDocAdminStatus, translateDocCompliance, translateDocType, type Locale } from "@/lib/i18n";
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

function formatDaysHint(days: number | null, status: DocumentComplianceStatus, locale: Locale): string {
  if (days === null || status === "NOT_APPLICABLE") return "";
  if (days < 0) {
    const abs = Math.abs(days);
    return locale === "en" ? `${abs}d ago` : `depuis ${abs} j`;
  }
  if (days === 0) return locale === "en" ? "expires today" : "expire aujourd'hui";
  return locale === "en" ? `in ${days}d` : `dans ${days} j`;
}

export function ComplianceBadge({
  summary,
  showDetails = false,
}: {
  summary?: VehicleComplianceSummary | null;
  showDetails?: boolean;
}) {
  const { locale, tr } = useI18n();
  if (!summary) {
    return <Status tone="off">{tr("Non renseigné", "Not provided")}</Status>;
  }
  const meta = OVERALL_META[summary.overall_status] ?? { tone: "off" as const, label: summary.overall_status };
  const details: string[] = [];
  if (showDetails) {
    if (summary.alert_count > 0) {
      details.push(
        tr(
          `${summary.alert_count} alerte${summary.alert_count > 1 ? "s" : ""}`,
          `${summary.alert_count} alert${summary.alert_count > 1 ? "s" : ""}`
        )
      );
    }
    if (summary.expired_count > 0) {
      details.push(
        tr(
          `${summary.expired_count} expiré${summary.expired_count > 1 ? "s" : ""}`,
          `${summary.expired_count} expired`
        )
      );
    }
    if (summary.warning_count > 0) {
      details.push(tr(`${summary.warning_count} à suivre`, `${summary.warning_count} to monitor`));
    }
    if (summary.missing_types.length > 0) {
      details.push(
        tr(
          `${summary.missing_types.length} manquant${summary.missing_types.length > 1 ? "s" : ""}`,
          `${summary.missing_types.length} missing`
        )
      );
    }
  }
  return (
    <div>
      <Status tone={meta.tone}>{translateDocCompliance(summary.overall_status, meta.label, locale)}</Status>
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
  const { locale } = useI18n();
  const meta = DOC_STATUS_META[status] ?? { tone: "off" as const, label: label ?? status };
  return <Status tone={meta.tone}>{translateDocCompliance(status, label || meta.label, locale)}</Status>;
}

/** Compact read-only strip of the 4 documents for table cells (e.g. /cameras). */
export function VehicleDocumentsStrip({ vehicle }: { vehicle: SyntheticVehicle }) {
  const { locale, tr } = useI18n();
  const docTypeOptions = getDocTypeOptions(locale);
  const byType = new Map(vehicle.documents.map((doc) => [doc.doc_type, doc]));
  return (
    <div className="space-y-1">
      <ComplianceBadge summary={vehicle.compliance_summary} />
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        {docTypeOptions.map((opt) => {
          const doc = byType.get(opt.value);
          const status: DocumentComplianceStatus = doc?.compliance_status ?? "MISSING";
          const statusLabel = doc
            ? translateDocCompliance(doc.compliance_status, doc.compliance_label, locale)
            : tr("Manquant", "Missing");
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
              title={`${opt.label}${locale === "en" ? ":" : " :"} ${statusLabel}${doc?.expires_at ? ` (${formatDateOnly(doc.expires_at, locale)})` : ""}`}
            >
              <span aria-hidden className={`size-1.5 rounded-full ${dotColor}`} />
              {opt.shortLabel}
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

function makeInitialForm(doc: VehicleDocument | null, docType: VehicleDocType, locale: Locale): DocFormState {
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
    notes:
      locale === "en"
        ? "[FICTIF] Synthetic demonstration data."
        : "[FICTIF] Donnée synthétique de démonstration.",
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
  const { locale, tr } = useI18n();
  const docTypeOptions = getDocTypeOptions(locale);
  const docAdminStatusOptions = getDocAdminStatusOptions(locale);
  const docTypeLabel = (docType: VehicleDocType) =>
    docTypeOptions.find((item) => item.value === docType)?.label ?? docType;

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
    setForm(makeInitialForm(doc, docType, locale));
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
        toast.success(tr("Document modifié", "Document updated"), {
          description: `${docTypeLabel(form.doc_type)} — ${vehicle.plate_number}`,
        });
      } else {
        await createVehicleDocument(vehicle.id, payload);
        toast.success(tr("Document ajouté", "Document added"), {
          description: `${docTypeLabel(form.doc_type)} — ${vehicle.plate_number}`,
        });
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
        setFormError(
          tr(
            "Le serveur ne répond pas. Vérifiez la connexion, puis réessayez.",
            "The server is not responding. Check your connection and try again."
          )
        );
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(doc: VehicleDocument) {
    setSaving(true);
    try {
      await deleteVehicleDocument(vehicle.id, doc.id);
      toast.success(tr("Document supprimé", "Document deleted"), {
        description: `${translateDocType(doc.doc_type, doc.doc_type_display, locale)} — ${vehicle.plate_number}`,
      });
      setConfirmDeleteId(null);
      if (editingDoc?.id === doc.id) closeForm();
      refresh();
    } catch (err) {
      toast.error(tr("Suppression impossible", "Deletion failed"), {
        description: err instanceof ApiError ? err.message : tr("Erreur réseau.", "Network error."),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-[13px]">
        <div>
          <span className="text-muted-foreground">{tr("Synthèse conformité : ", "Compliance summary: ")}</span>
          <span className="ml-1 inline-flex">
            <ComplianceBadge summary={vehicle.compliance_summary} />
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          {tr("Données fictives uniquement — aucune sanction automatique", "Fictional data only — no automatic sanctions")}
        </span>
      </div>

      <ul className="divide-y rounded-lg border text-[13px]">
        {docTypeOptions.map((opt) => {
          const doc = byType.get(opt.value) ?? null;
          const isEditingThis = editingKey === opt.value;
          const expiryRequired =
            form &&
            form.doc_type !== "REGISTRATION_CARD" &&
            !["NOT_APPLICABLE", "OPPOSITION", "STOLEN", "SUSPENDED"].includes(form.admin_status);
          const daysHint = doc ? formatDaysHint(doc.days_remaining, doc.compliance_status, locale) : "";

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
                        {tr("Échéance :", "Expiry:")}{" "}
                        {doc.expires_at ? (
                          <span className="text-foreground tabular-nums">
                            {formatDateOnly(doc.expires_at, locale)}
                            {daysHint ? ` (${daysHint})` : ""}
                          </span>
                        ) : doc.doc_type === "REGISTRATION_CARD" && doc.admin_status !== "NOT_APPLICABLE" ? (
                          <span className="text-foreground">{tr("Permanente", "Permanent")}</span>
                        ) : (
                          "—"
                        )}
                      </span>
                      <span>
                        {tr("Statut admin. :", "Admin status:")}{" "}
                        <span className="text-foreground">
                          {translateDocAdminStatus(doc.admin_status, doc.admin_status_display, locale)}
                        </span>
                      </span>
                      <span>
                        {tr("Émetteur :", "Issuer:")} <span className="text-foreground">{doc.issuer || "—"}</span>
                      </span>
                      <span>
                        {tr("N° réf. :", "Ref. no.:")}{" "}
                        <span className="font-mono text-foreground">{doc.reference_number || "—"}</span>
                      </span>
                      <span>
                        {tr("Grâce :", "Grace:")}{" "}
                        <span className="text-foreground tabular-nums">
                          {tr(`${doc.grace_days} j`, `${doc.grace_days}d`)}
                        </span>
                      </span>
                      <span>
                        {tr("Synchro :", "Synced:")}{" "}
                        <span className="text-foreground tabular-nums">
                          {doc.source_system} · {formatDate(doc.synced_at, locale)}
                        </span>
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {tr("Aucune fiche enregistrée pour ce document.", "No record saved for this document.")}
                    </p>
                  )}
                </div>

                {readOnly ? null : (
                <div className="flex shrink-0 items-center gap-1.5">
                  {doc && confirmDeleteId === doc.id ? (
                    <>
                      <Button size="sm" variant="destructive" disabled={saving} onClick={() => void handleDelete(doc)}>
                        {tr("Confirmer", "Confirm")}
                      </Button>
                      <Button size="sm" disabled={saving} onClick={() => setConfirmDeleteId(null)}>
                        {tr("Annuler", "Cancel")}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" disabled={saving} onClick={() => openForm(opt.value, doc)}>
                        {doc ? <Pencil /> : <Plus />}
                        {doc ? tr("Modifier", "Edit") : tr("Ajouter", "Add")}
                      </Button>
                      {doc ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={tr(`Supprimer ${opt.label}`, `Delete ${opt.label}`)}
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
                      label={tr("Statut administratif", "Administrative status")}
                      required
                      value={form.admin_status}
                      onChange={(value) => setForm({ ...form, admin_status: value as VehicleDocAdminStatus })}
                      options={docAdminStatusOptions}
                      error={errors.admin_status}
                    />
                    <TextField
                      name={`reference_number_${opt.value}`}
                      label={tr("N° de référence / police", "Reference / policy number")}
                      maxLength={80}
                      value={form.reference_number}
                      onChange={(value) => setForm({ ...form, reference_number: value })}
                      placeholder={tr("Ex. POL-FVA-2026-0001", "e.g. POL-FVA-2026-0001")}
                      error={errors.reference_number}
                    />
                    <TextField
                      name={`issuer_${opt.value}`}
                      label={tr("Émetteur", "Issuer")}
                      maxLength={120}
                      value={form.issuer}
                      onChange={(value) => setForm({ ...form, issuer: value })}
                      hint={tr(
                        "La mention [FICTIF] est ajoutée automatiquement.",
                        "The [FICTIF] tag is added automatically."
                      )}
                      error={errors.issuer}
                    />
                    <TextField
                      name={`source_system_${opt.value}`}
                      label={tr("Source simulée", "Simulated source")}
                      maxLength={80}
                      value={form.source_system}
                      onChange={(value) => setForm({ ...form, source_system: value })}
                      error={errors.source_system}
                    />
                    <TextField
                      name={`issued_at_${opt.value}`}
                      label={tr("Date d'émission", "Issue date")}
                      type="date"
                      value={form.issued_at}
                      onChange={(value) => setForm({ ...form, issued_at: value })}
                      error={errors.issued_at}
                    />
                    <TextField
                      name={`expires_at_${opt.value}`}
                      label={tr("Date d'expiration", "Expiration date")}
                      type="date"
                      required={Boolean(expiryRequired)}
                      value={form.expires_at}
                      onChange={(value) => setForm({ ...form, expires_at: value })}
                      hint={
                        form.doc_type === "REGISTRATION_CARD"
                          ? tr(
                              "Laisser vide pour une carte grise permanente.",
                              "Leave empty for a permanent registration card."
                            )
                          : undefined
                      }
                      error={errors.expires_at}
                    />
                    <TextField
                      name={`grace_days_${opt.value}`}
                      label={tr("Délai de grâce (jours)", "Grace period (days)")}
                      type="number"
                      min={0}
                      max={90}
                      value={form.grace_days}
                      onChange={(value) => setForm({ ...form, grace_days: value })}
                      error={errors.grace_days}
                    />
                    <TextareaField
                      name={`notes_${opt.value}`}
                      label={tr("Notes", "Notes")}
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
                      {tr("Annuler", "Cancel")}
                    </Button>
                    <Button size="sm" type="submit" variant="primary" disabled={saving}>
                      {editingDoc ? tr("Enregistrer le document", "Save document") : tr("Créer le document", "Create document")}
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
  const { locale, isEn, tr } = useI18n();
  const docTypeOptions = getDocTypeOptions(locale);
  const vehicle = dossier.matched_vehicle_detail;
  const isFuzzy = dossier.plate_match_status === "FUZZY" || dossier.document_check_unverified;
  const isExact = dossier.plate_match_status === "EXACT" && Boolean(vehicle);
  const alerts = dossier.document_alerts ?? [];

  return (
    <section className="mt-6 border-t pt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold">
          {tr("Documents obligatoires du véhicule (Base fictive)", "Mandatory vehicle documents (Fictional registry)")}
        </h3>
        {isExact && vehicle ? <ComplianceBadge summary={vehicle.compliance_summary} /> : null}
      </div>

      {isFuzzy ? (
        <Notice tone="warning">
          {isEn
            ? "Approximate plate match (OCR): document verification is paused until the plate is manually confirmed."
            : dossier.document_check_message ||
              "Correspondance plaque approximative (OCR) : vérification des documents suspendue jusqu'à confirmation manuelle de la plaque."}
        </Notice>
      ) : null}

      {isExact && alerts.length > 0 ? (
        <Notice tone="danger" className="mb-3">
          {tr(
            `Document(s) non conforme(s) détecté(s) (${alerts
              .map(
                (a) =>
                  `${translateDocType(a.doc_type, a.doc_type_display, locale)} : ${translateDocCompliance(a.compliance_status, a.compliance_label, locale)}`
              )
              .join(" · ")}) — à vérifier par l'agent, aucune sanction automatique.`,
            `Non-compliant document(s) detected (${alerts
              .map(
                (a) =>
                  `${translateDocType(a.doc_type, a.doc_type_display, locale)}: ${translateDocCompliance(a.compliance_status, a.compliance_label, locale)}`
              )
              .join(" · ")}) — for officer verification, no automatic sanctions.`
          )}
        </Notice>
      ) : null}

      {isExact && vehicle ? (
        <ul className="grid gap-2.5 sm:grid-cols-2">
          {docTypeOptions.map((opt) => {
            const doc = vehicle.documents.find((item) => item.doc_type === opt.value);
            const hint = doc ? formatDaysHint(doc.days_remaining, doc.compliance_status, locale) : "";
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
                      <dt>{tr("Expiration", "Expiration")}</dt>
                      <dd className="text-right text-foreground tabular-nums">
                        {doc.expires_at
                          ? `${formatDateOnly(doc.expires_at, locale)}${hint ? ` (${hint})` : ""}`
                          : doc.doc_type === "REGISTRATION_CARD" && doc.admin_status !== "NOT_APPLICABLE"
                          ? tr("Permanente", "Permanent")
                          : "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>{tr("Émetteur", "Issuer")}</dt>
                      <dd className="text-right text-foreground">{doc.issuer || "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>{tr("Référence", "Reference")}</dt>
                      <dd className="text-right font-mono text-foreground">{doc.reference_number || "—"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>{tr("Synchronisé", "Synced")}</dt>
                      <dd className="text-right text-foreground tabular-nums">
                        {doc.source_system} · {formatDate(doc.synced_at, locale)}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {tr("Fiche absente de la base fictive.", "No record in the fictional registry.")}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      ) : !isFuzzy ? (
        <Notice>
          {tr(
            "Contrôle documentaire non disponible sans correspondance exacte dans le registre fictif.",
            "Document check unavailable without an exact match in the fictional registry."
          )}
        </Notice>
      ) : null}
    </section>
  );
}
