"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { InfractionTypeInfo } from "@/lib/api";
import { send, useInfractionTypes } from "@/lib/admin";
import { intlLocale, translateCategoryGroup, translateInfraction } from "@/lib/i18n";
import { useI18n } from "@/components/i18n-provider";
import { useConfirm } from "@/components/admin/confirm-dialog";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField, TextField } from "@/components/admin/fields";
import { FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { DetectionStatus } from "@/components/admin/status";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";

const percent = (ratio: number) => Math.round(ratio * 1000) / 10;

export default function InfractionsPage() {
  const { locale, tr } = useI18n();
  const groupOptions = [
    { value: "SECURITE_USAGER", label: tr("Sécurité des usagers", "Road user safety") },
    { value: "SIGNALISATION", label: tr("Signalisation & feux", "Traffic signals & lights") },
    { value: "CIRCULATION", label: tr("Règles de circulation", "Traffic rules") },
    { value: "VITESSE", label: tr("Vitesse", "Speed") },
  ];
  const stateOptions = [
    { value: "active", label: tr("Actives", "Active") },
    { value: "inactive", label: tr("Désactivées", "Disabled") },
  ];
  const groupLabel = (item: InfractionTypeInfo) =>
    groupOptions.find((opt) => opt.value === item.category_group)?.label ??
    translateCategoryGroup(item.category_group, item.category_group_display, locale);
  const queryClient = useQueryClient();
  const infractions = useInfractionTypes();
  const [group, setGroup] = useState(ALL);
  const [state, setState] = useState(ALL);
  const [confirmDialog, confirm] = useConfirm();
  const form = useDialogTarget<InfractionTypeInfo>();
  const editing = form.target.record;

  const refresh = () => queryClient.invalidateQueries();
  const rows = infractions.data?.filter(
    (item) =>
      (group === ALL || item.category_group === group) && (state === ALL || item.is_active === (state === "active"))
  );

  async function setActive(item: InfractionTypeInfo, is_active: boolean) {
    await send("PATCH", `/infraction-types/${item.id}/`, { is_active });
    toast.success(
      is_active ? tr("Infraction réactivée", "Violation reactivated") : tr("Infraction désactivée", "Violation disabled"),
      { description: translateInfraction(item.code, item.label, locale) }
    );
    void refresh();
  }

  function toggle(item: InfractionTypeInfo) {
    const label = translateInfraction(item.code, item.label, locale);
    if (item.is_active) {
      confirm({
        title: tr("Désactiver cette infraction ?", "Disable this violation?"),
        description: tr(
          `L'IA ne signalera plus « ${label} », sur aucune caméra. Les dossiers déjà créés restent.`,
          `The AI will no longer flag "${label}" on any camera. Existing cases remain.`
        ),
        actionLabel: tr("Désactiver", "Disable"),
        run: () => setActive(item, false),
      });
      return;
    }
    setActive(item, true).catch((error: Error) =>
      toast.error(tr("L'infraction n'a pas été réactivée", "Could not reactivate violation"), {
        description: error.message,
      })
    );
  }

  const columns: Column<InfractionTypeInfo>[] = [
    {
      key: "label",
      header: tr("Infraction", "Violation"),
      sort: (item) => translateInfraction(item.code, item.label, locale),
      cell: (item) => (
        <RowTitle
          title={translateInfraction(item.code, item.label, locale)}
          subtitle={item.target_vehicles}
          onClick={() => form.show(item)}
        />
      ),
    },
    {
      key: "group",
      header: tr("Famille", "Category"),
      sort: groupLabel,
      cell: groupLabel,
    },
    {
      key: "pipeline",
      header: tr("Détection par l'IA", "AI detection"),
      sort: (item) => (item.is_active ? ["ACTIVE_MVP", "TO_TRAIN", "SCHEMA_READY"].indexOf(item.pipeline_status) : 3),
      cell: (item) => <DetectionStatus infraction={item} />,
    },
    {
      key: "fine",
      header: tr("Amende", "Fine"),
      sort: (item) => item.fine_amount_fcfa ?? -1,
      className: "text-right tabular-nums",
      cell: (item) =>
        item.fine_amount_fcfa === null
          ? tr("À fixer", "TBD")
          : `${item.fine_amount_fcfa.toLocaleString(intlLocale(locale))} FCFA`,
    },
    {
      key: "cameras",
      header: tr("Caméras", "Cameras"),
      sort: (item) => item.cameras_count,
      className: "text-right tabular-nums",
      cell: (item) => item.cameras_count,
    },
    {
      key: "dossiers",
      header: tr("Dossiers", "Cases"),
      sort: (item) => item.dossiers_count,
      className: "text-right tabular-nums",
      cell: (item) => item.dossiers_count,
    },
  ];

  const createButton = (
    <Button variant="primary" onClick={() => form.show(null)}>
      <Plus />
      {tr("Nouvelle infraction", "New violation")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={tr("Infractions", "Violations")}
        description={tr(
          "Le montant de l'amende, le texte de loi et l'état de chaque infraction. Une infraction désactivée n'est plus signalée par l'IA.",
          "Fine amount, legal reference, and status for each violation. A disabled violation is no longer flagged by the AI."
        )}
      >
        {createButton}
      </PageHeader>
      <DataTable
        rows={rows}
        error={infractions.error}
        onRetry={() => void infractions.refetch()}
        columns={columns}
        rowKey={(item) => item.id}
        rowLabel={(item) => translateInfraction(item.code, item.label, locale)}
        searchText={(item) =>
          `${item.label} ${translateInfraction(item.code, item.label, locale)} ${item.short_label} ${item.code} ${item.legal_reference}`
        }
        searchPlaceholder={tr("Rechercher une infraction", "Search violations")}
        filtered={group !== ALL || state !== ALL}
        onResetFilters={() => {
          setGroup(ALL);
          setState(ALL);
        }}
        filters={
          <>
            <FilterSelect
              label={tr("Famille", "Category")}
              allLabel={tr("Toutes les familles", "All categories")}
              value={group}
              onChange={setGroup}
              options={groupOptions}
            />
            <FilterSelect
              label={tr("État", "Status")}
              allLabel={tr("Tous les états", "All statuses")}
              value={state}
              onChange={setState}
              options={stateOptions}
            />
          </>
        }
        actions={(item) => [
          { value: "edit", label: tr("Modifier", "Edit"), icon: <Pencil />, onSelect: () => form.show(item) },
          {
            value: "toggle",
            label: item.is_active ? tr("Désactiver", "Disable") : tr("Réactiver", "Reactivate"),
            icon: <Power />,
            onSelect: () => toggle(item),
          },
          // The engine's own infractions come back at every start: they can only be turned off.
          ...(item.is_builtin
            ? []
            : [
                {
                  value: "delete",
                  label: tr("Supprimer", "Delete"),
                  icon: <Trash2 />,
                  destructive: true,
                  onSelect: () => {
                    const label = translateInfraction(item.code, item.label, locale);
                    confirm({
                      title: tr("Supprimer cette infraction ?", "Delete this violation?"),
                      description: tr(
                        `« ${label} » sera supprimée définitivement et retirée des caméras qui l'utilisent.`,
                        `"${label}" will be permanently deleted and removed from cameras using it.`
                      ),
                      actionLabel: tr("Supprimer", "Delete"),
                      destructive: true,
                      run: async () => {
                        await send("DELETE", `/infraction-types/${item.id}/`);
                        toast.success(tr("Infraction supprimée", "Violation deleted"), { description: label });
                        void refresh();
                      },
                    });
                  },
                },
              ]),
        ]}
        emptyTitle={tr("Aucune infraction", "No violations")}
        emptyDescription={tr("Le catalogue est créé au démarrage de l'API.", "The catalog is seeded when the API starts.")}
      />

      <FormDialog
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing ? translateInfraction(editing.code, editing.label, locale) : tr("Nouvelle infraction", "New violation")}
        description={
          editing
            ? undefined
            : tr(
                "Elle s'ajoute au catalogue. L'IA ne la détecte pas : il faudrait d'abord un modèle entraîné pour elle.",
                "Added to the catalog. The AI does not detect it yet: a trained model would be required first."
              )
        }
        submitLabel={editing ? tr("Enregistrer", "Save") : tr("Créer l'infraction", "Create violation")}
        fields={["label", "short_label", "category_group", "target_vehicles", "legal_reference", "fine_amount_fcfa", "default_supervision_threshold"]}
        initial={{
          label: editing?.label ?? "",
          short_label: editing?.short_label ?? "",
          category_group: editing?.category_group ?? "",
          target_vehicles: editing?.target_vehicles ?? tr("Tous véhicules", "All vehicles"),
          legal_reference: editing?.legal_reference ?? "",
          fine_amount_fcfa: String(editing?.fine_amount_fcfa ?? ""),
          default_supervision_threshold: String(percent(editing?.default_supervision_threshold ?? 0.75)),
        }}
        onSubmit={async (values) => {
          await send(editing ? "PATCH" : "POST", editing ? `/infraction-types/${editing.id}/` : "/infraction-types/", {
            ...values,
            fine_amount_fcfa: values.fine_amount_fcfa === "" ? null : Number(values.fine_amount_fcfa),
            default_supervision_threshold: Number(values.default_supervision_threshold) / 100,
          });
          toast.success(
            editing ? tr("Infraction modifiée", "Violation updated") : tr("Infraction créée", "Violation created"),
            { description: values.label }
          );
          void refresh();
        }}
      >
        {({ values, errors, set }) => (
          <>
            <TextField className="sm:col-span-2" name="label" label={tr("Intitulé", "Label")} required maxLength={160} value={values.label} onChange={(v) => set("label", v)} error={errors.label} />
            <TextField name="short_label" label={tr("Intitulé court", "Short label")} required maxLength={60} value={values.short_label} onChange={(v) => set("short_label", v)} error={errors.short_label} />
            <SelectField name="category_group" label={tr("Famille", "Category")} required value={values.category_group} onChange={(v) => set("category_group", v)} options={groupOptions} error={errors.category_group} />
            <TextField className="sm:col-span-2" name="target_vehicles" label={tr("Véhicules concernés", "Target vehicles")} required maxLength={80} value={values.target_vehicles} onChange={(v) => set("target_vehicles", v)} error={errors.target_vehicles} />
            <TextField className="sm:col-span-2" name="legal_reference" label={tr("Référence légale", "Legal reference")} maxLength={200} value={values.legal_reference} onChange={(v) => set("legal_reference", v)} error={errors.legal_reference} />
            <TextField
              className="sm:col-span-2"
              name="fine_amount_fcfa"
              label={tr("Montant de l'amende (FCFA)", "Fine amount (FCFA)")}
              type="number"
              min={0}
              step={1}
              hint={tr(
                "Le montant officiel, imprimé sur les prochains avis. Vide : « À fixer ».",
                'Official amount printed on future citation notices. Leave empty for "TBD".'
              )}
              value={values.fine_amount_fcfa}
              onChange={(v) => set("fine_amount_fcfa", v)}
              error={errors.fine_amount_fcfa}
            />
            {/* Only the AI gives a confidence score. */}
            {editing?.is_builtin ? (
              <TextField
                className="sm:col-span-2"
                name="default_supervision_threshold"
                label={tr("Seuil de supervision (%)", "Supervision threshold (%)")}
                required
                type="number"
                min={0}
                max={100}
                step="any"
                hint={tr(
                  "Si l'IA est moins sûre que ce seuil, un superviseur vérifie aussi. Plus il est haut, plus de dossiers passent devant un superviseur. Les dossiers existants ne changent pas.",
                  "If AI confidence falls below this threshold, a supervisor also reviews the case. Higher values route more cases to supervision. Existing cases are unaffected."
                )}
                value={values.default_supervision_threshold}
                onChange={(v) => set("default_supervision_threshold", v)}
                error={errors.default_supervision_threshold}
              />
            ) : null}
          </>
        )}
      </FormDialog>
      {confirmDialog}
    </>
  );
}
