"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { InfractionTypeInfo } from "@/lib/api";
import { send, useInfractionTypes } from "@/lib/admin";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect, TextField } from "@/components/admin/fields";
import { FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { DetectionStatus } from "@/components/admin/status";
import { toast } from "@/components/keyframery/toast";

const percent = (ratio: number) => Math.round(ratio * 1000) / 10;

export default function InfractionsPage() {
  const queryClient = useQueryClient();
  const infractions = useInfractionTypes();
  const [group, setGroup] = useState(ALL);
  const form = useDialogTarget<InfractionTypeInfo>();
  const editing = form.target.record;

  const groups = [
    ...new Map(infractions.data?.map((item) => [item.category_group, item.category_group_display])).entries(),
  ].map(([value, label]) => ({ value, label }));

  const columns: Column<InfractionTypeInfo>[] = [
    {
      key: "label",
      header: "Infraction",
      sort: (item) => item.label,
      cell: (item) => <RowTitle title={item.label} subtitle={item.code} onClick={() => form.show(item)} />,
    },
    {
      key: "group",
      header: "Famille",
      sort: (item) => item.category_group_display,
      cell: (item) => item.category_group_display,
    },
    {
      key: "pipeline",
      header: "Détection",
      sort: (item) => ["ACTIVE_MVP", "TO_TRAIN", "SCHEMA_READY"].indexOf(item.pipeline_status),
      cell: (item) => <DetectionStatus status={item.pipeline_status} />,
    },
    {
      key: "threshold",
      header: "Seuil de supervision",
      sort: (item) => item.default_supervision_threshold,
      className: "text-right tabular-nums",
      cell: (item) => `${percent(item.default_supervision_threshold).toLocaleString("fr-FR")} %`,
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

  return (
    <>
      <PageHeader
        title="Infractions"
        description="Sous le seuil de confiance fixé ici, un nouveau dossier passe aussi devant un superviseur. La liste des infractions est fixée par le moteur de détection."
      />
      <DataTable
        rows={infractions.data?.filter((item) => group === ALL || item.category_group === group)}
        error={infractions.error}
        onRetry={() => void infractions.refetch()}
        columns={columns}
        rowKey={(item) => item.id}
        rowLabel={(item) => item.label}
        searchText={(item) => `${item.label} ${item.short_label} ${item.code} ${item.legal_reference}`}
        searchPlaceholder="Rechercher une infraction"
        filtered={group !== ALL}
        onResetFilters={() => setGroup(ALL)}
        filters={
          <FilterSelect label="Famille" allLabel="Toutes les familles" value={group} onChange={setGroup} options={groups} />
        }
        emptyTitle="Aucune infraction"
        emptyDescription="Le catalogue est créé au démarrage de l'API."
      />

      <FormDialog
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing?.label ?? ""}
        description={editing ? `Code : ${editing.code}` : undefined}
        submitLabel="Enregistrer"
        fields={["label", "short_label", "target_vehicles", "legal_reference", "fine_amount_fcfa", "default_supervision_threshold"]}
        initial={{
          label: editing?.label ?? "",
          short_label: editing?.short_label ?? "",
          target_vehicles: editing?.target_vehicles ?? "",
          legal_reference: editing?.legal_reference ?? "",
          fine_amount_fcfa: String(editing?.fine_amount_fcfa ?? ""),
          default_supervision_threshold: String(percent(editing?.default_supervision_threshold ?? 0.75)),
        }}
        onSubmit={async (values) => {
          if (!editing) return;
          await send("PATCH", `/infraction-types/${editing.id}/`, {
            ...values,
            fine_amount_fcfa: values.fine_amount_fcfa === "" ? null : Number(values.fine_amount_fcfa),
            default_supervision_threshold: Number(values.default_supervision_threshold) / 100,
          });
          toast.success("Infraction modifiée", { description: values.label });
          void queryClient.invalidateQueries();
        }}
      >
        {({ values, errors, set }) => (
          <>
            <TextField className="sm:col-span-2" name="label" label="Intitulé" required maxLength={160} value={values.label} onChange={(v) => set("label", v)} error={errors.label} />
            <TextField name="short_label" label="Intitulé court" required maxLength={60} value={values.short_label} onChange={(v) => set("short_label", v)} error={errors.short_label} />
            <TextField name="target_vehicles" label="Véhicules concernés" required maxLength={80} value={values.target_vehicles} onChange={(v) => set("target_vehicles", v)} error={errors.target_vehicles} />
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
            <TextField
              className="sm:col-span-2"
              name="default_supervision_threshold"
              label="Seuil de supervision (%)"
              required
              type="number"
              min={0}
              max={100}
              step="any"
              hint="Plus il est haut, plus de dossiers passent devant un superviseur. Les dossiers existants ne changent pas."
              value={values.default_supervision_threshold}
              onChange={(v) => set("default_supervision_threshold", v)}
              error={errors.default_supervision_threshold}
            />
          </>
        )}
      </FormDialog>
    </>
  );
}
