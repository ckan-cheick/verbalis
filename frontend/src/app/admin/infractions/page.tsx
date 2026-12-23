"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { InfractionTypeInfo } from "@/lib/api";
import { send, useInfractionTypes } from "@/lib/admin";
import { useConfirm } from "@/components/admin/confirm-dialog";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField, TextField } from "@/components/admin/fields";
import { FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { DetectionStatus } from "@/components/admin/status";
import { Button } from "@/components/keyframery/button";
import { toast } from "@/components/keyframery/toast";

const GROUP_OPTIONS = [
  { value: "SECURITE_USAGER", label: "Sécurité des usagers" },
  { value: "SIGNALISATION", label: "Signalisation & feux" },
  { value: "CIRCULATION", label: "Règles de circulation" },
  { value: "VITESSE", label: "Vitesse" },
];
const STATE_OPTIONS = [
  { value: "active", label: "Actives" },
  { value: "inactive", label: "Désactivées" },
];

const percent = (ratio: number) => Math.round(ratio * 1000) / 10;

export default function InfractionsPage() {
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
    toast.success(is_active ? "Infraction réactivée" : "Infraction désactivée", { description: item.label });
    void refresh();
  }

  function toggle(item: InfractionTypeInfo) {
    if (item.is_active) {
      confirm({
        title: "Désactiver cette infraction ?",
        description: `L'IA ne signalera plus « ${item.label} », sur aucune caméra. Les dossiers déjà créés restent.`,
        actionLabel: "Désactiver",
        run: () => setActive(item, false),
      });
      return;
    }
    setActive(item, true).catch((error: Error) =>
      toast.error("L'infraction n'a pas été réactivée", { description: error.message })
    );
  }

  const columns: Column<InfractionTypeInfo>[] = [
    {
      key: "label",
      header: "Infraction",
      sort: (item) => item.label,
      cell: (item) => <RowTitle title={item.label} subtitle={item.target_vehicles} onClick={() => form.show(item)} />,
    },
    {
      key: "group",
      header: "Famille",
      sort: (item) => item.category_group_display,
      cell: (item) => item.category_group_display,
    },
    {
      key: "pipeline",
      header: "Détection par l'IA",
      sort: (item) => (item.is_active ? ["ACTIVE_MVP", "TO_TRAIN", "SCHEMA_READY"].indexOf(item.pipeline_status) : 3),
      cell: (item) => <DetectionStatus infraction={item} />,
    },
    {
      key: "fine",
      header: "Amende",
      sort: (item) => item.fine_amount_fcfa ?? -1,
      className: "text-right tabular-nums",
      cell: (item) =>
        item.fine_amount_fcfa === null ? "À fixer" : `${item.fine_amount_fcfa.toLocaleString("fr-FR")} FCFA`,
    },
    {
      key: "cameras",
      header: "Caméras",
      sort: (item) => item.cameras_count,
      className: "text-right tabular-nums",
      cell: (item) => item.cameras_count,
    },
    {
      key: "dossiers",
      header: "Dossiers",
      sort: (item) => item.dossiers_count,
      className: "text-right tabular-nums",
      cell: (item) => item.dossiers_count,
    },
  ];

  const createButton = (
    <Button variant="primary" onClick={() => form.show(null)}>
      <Plus />
      Nouvelle infraction
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Infractions"
        description="Le montant de l'amende, le texte de loi et l'état de chaque infraction. Une infraction désactivée n'est plus signalée par l'IA."
      >
        {createButton}
      </PageHeader>
      <DataTable
        rows={rows}
        error={infractions.error}
        onRetry={() => void infractions.refetch()}
        columns={columns}
        rowKey={(item) => item.id}
        rowLabel={(item) => item.label}
        searchText={(item) => `${item.label} ${item.short_label} ${item.code} ${item.legal_reference}`}
        searchPlaceholder="Rechercher une infraction"
        filtered={group !== ALL || state !== ALL}
        onResetFilters={() => {
          setGroup(ALL);
          setState(ALL);
        }}
        filters={
          <>
            <FilterSelect label="Famille" allLabel="Toutes les familles" value={group} onChange={setGroup} options={GROUP_OPTIONS} />
            <FilterSelect label="État" allLabel="Tous les états" value={state} onChange={setState} options={STATE_OPTIONS} />
          </>
        }
        actions={(item) => [
          { value: "edit", label: "Modifier", icon: <Pencil />, onSelect: () => form.show(item) },
          {
            value: "toggle",
            label: item.is_active ? "Désactiver" : "Réactiver",
            icon: <Power />,
            onSelect: () => toggle(item),
          },
          // The engine's own infractions come back at every start: they can only be turned off.
          ...(item.is_builtin
            ? []
            : [
                {
                  value: "delete",
                  label: "Supprimer",
                  icon: <Trash2 />,
                  destructive: true,
                  onSelect: () =>
                    confirm({
                      title: "Supprimer cette infraction ?",
                      description: `« ${item.label} » sera supprimée définitivement et retirée des caméras qui l'utilisent.`,
                      actionLabel: "Supprimer",
                      destructive: true,
                      run: async () => {
                        await send("DELETE", `/infraction-types/${item.id}/`);
                        toast.success("Infraction supprimée", { description: item.label });
                        void refresh();
                      },
                    }),
                },
              ]),
        ]}
        emptyTitle="Aucune infraction"
        emptyDescription="Le catalogue est créé au démarrage de l'API."
      />

      <FormDialog
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing?.label ?? "Nouvelle infraction"}
        description={
          editing
            ? undefined
            : "Elle s'ajoute au catalogue. L'IA ne la détecte pas : il faudrait d'abord un modèle entraîné pour elle."
        }
        submitLabel={editing ? "Enregistrer" : "Créer l'infraction"}
        fields={["label", "short_label", "category_group", "target_vehicles", "legal_reference", "fine_amount_fcfa", "default_supervision_threshold"]}
        initial={{
          label: editing?.label ?? "",
          short_label: editing?.short_label ?? "",
          category_group: editing?.category_group ?? "",
          target_vehicles: editing?.target_vehicles ?? "Tous véhicules",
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
          toast.success(editing ? "Infraction modifiée" : "Infraction créée", { description: values.label });
          void refresh();
        }}
      >
        {({ values, errors, set }) => (
          <>
            <TextField className="sm:col-span-2" name="label" label="Intitulé" required maxLength={160} value={values.label} onChange={(v) => set("label", v)} error={errors.label} />
            <TextField name="short_label" label="Intitulé court" required maxLength={60} value={values.short_label} onChange={(v) => set("short_label", v)} error={errors.short_label} />
            <SelectField name="category_group" label="Famille" required value={values.category_group} onChange={(v) => set("category_group", v)} options={GROUP_OPTIONS} error={errors.category_group} />
            <TextField className="sm:col-span-2" name="target_vehicles" label="Véhicules concernés" required maxLength={80} value={values.target_vehicles} onChange={(v) => set("target_vehicles", v)} error={errors.target_vehicles} />
            <TextField className="sm:col-span-2" name="legal_reference" label="Référence légale" maxLength={200} value={values.legal_reference} onChange={(v) => set("legal_reference", v)} error={errors.legal_reference} />
            <TextField
              className="sm:col-span-2"
              name="fine_amount_fcfa"
              label="Montant de l'amende (FCFA)"
              type="number"
              min={0}
              step={1}
              hint="Le montant officiel, imprimé sur les prochains avis. Vide : « À fixer »."
              value={values.fine_amount_fcfa}
              onChange={(v) => set("fine_amount_fcfa", v)}
              error={errors.fine_amount_fcfa}
            />
            {/* Only the AI gives a confidence score. */}
            {editing?.is_builtin ? (
              <TextField
                className="sm:col-span-2"
                name="default_supervision_threshold"
                label="Seuil de supervision (%)"
                required
                type="number"
                min={0}
                max={100}
                step="any"
                hint="Si l'IA est moins sûre que ce seuil, un superviseur vérifie aussi. Plus il est haut, plus de dossiers passent devant un superviseur. Les dossiers existants ne changent pas."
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
