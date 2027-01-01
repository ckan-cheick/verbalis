"use client";

import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileCheck2, Pencil, Plus, Trash2 } from "lucide-react";
import { downloadAuthenticatedFile, getStoredUser, hasPermission, SyntheticVehicle } from "@/lib/api";
import { getComplianceFilterOptions, send, useVehicles } from "@/lib/admin";
import { useI18n } from "@/components/i18n-provider";
import { useConfirm } from "@/components/admin/confirm-dialog";
import { Column, DataTable, RowTitle } from "@/components/admin/data-table";
import { ALL, FilterSelect, SelectField, TextField } from "@/components/admin/fields";
import { FormDialog, useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { ComplianceBadge, VehicleDocumentsManager } from "@/components/vehicle-documents";
import { Button } from "@/components/keyframery/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/keyframery/dialog";
import { toast } from "@/components/keyframery/toast";

const TYPE_LABELS_FR: Record<string, string> = {
  MOTO: "Moto",
  TRICYCLE: "Tricycle",
  VOITURE: "Voiture",
  CAMION: "Camion",
  BUS: "Bus",
};
const TYPE_LABELS_EN: Record<string, string> = {
  MOTO: "Motorcycle",
  TRICYCLE: "Tricycle",
  VOITURE: "Car",
  CAMION: "Truck",
  BUS: "Bus",
};
/** The API adds this mark to every owner; the form need not show it. */
const plainName = (name: string) => name.replace(/^\[FICTIF\]\s*/, "");

export default function VehiclesPage() {
  const { locale, tr } = useI18n();
  const typeLabels = locale === "en" ? TYPE_LABELS_EN : TYPE_LABELS_FR;
  const typeLabel = (value: string) => typeLabels[value] ?? value;
  const plateFormats = [
    { value: "MALI_NEW", label: tr("Nouveau (LL CCC LL)", "New (LL CCC LL)") },
    { value: "MALI_CLASSIC", label: tr("Classique (LL CCCC MD)", "Classic (LL CCCC MD)") },
  ];
  const complianceFilterOptions = getComplianceFilterOptions(locale);
  const queryClient = useQueryClient();
  const [user] = useState(getStoredUser);
  const canManageVehicles = hasPermission(user, "vehicles:manage");
  const canManageDocs = hasPermission(user, "vehicle_docs:manage");
  const vehicles = useVehicles();
  const [type, setType] = useState(ALL);
  const [compliance, setCompliance] = useState(ALL);
  const [exporting, setExporting] = useState(false);
  const form = useDialogTarget<SyntheticVehicle>();
  const docsDialog = useDialogTarget<SyntheticVehicle>();
  const [confirmDialog, confirm] = useConfirm();
  const editing = form.target.record;
  const refresh = () => queryClient.invalidateQueries();

  const all = vehicles.data?.results;
  const liveDocsVehicle = docsDialog.target.record
    ? all?.find((v) => v.id === docsDialog.target.record?.id) ?? docsDialog.target.record
    : null;
  const used = [...new Set(all?.map((vehicle) => vehicle.vehicle_type))];
  const typeOptions = [...new Set([...Object.keys(TYPE_LABELS_FR), ...used])].map((value) => ({
    value,
    label: typeLabel(value),
  }));

  const complianceRank: Record<string, number> = {
    ALERT: 0,
    NON_COMPLIANT: 1,
    WARNING: 2,
    COMPLIANT: 3,
  };

  const columns: Column<SyntheticVehicle>[] = [
    {
      key: "plate",
      header: tr("Plaque", "Plate"),
      sort: (vehicle) => vehicle.plate_number,
      cell: (vehicle) => (
        <RowTitle title={vehicle.plate_number} subtitle={vehicle.registration_region} onClick={() => form.show(vehicle)} />
      ),
    },
    {
      key: "vehicle",
      header: tr("Véhicule", "Vehicle"),
      sort: (vehicle) => vehicle.brand_model,
      cell: (vehicle) => (
        <div className="min-w-0 max-w-52">
          <span className="block truncate">{vehicle.brand_model}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {typeLabel(vehicle.vehicle_type)}, {vehicle.color.toLowerCase()} · {vehicle.year}
          </span>
        </div>
      ),
    },
    {
      key: "owner",
      header: tr("Propriétaire", "Owner"),
      sort: (vehicle) => plainName(vehicle.owner.full_name),
      cell: (vehicle) => (
        <div className="min-w-0 max-w-56">
          <span className="block truncate">{vehicle.owner.full_name}</span>
          <span className="block truncate text-xs text-muted-foreground">{vehicle.owner.commune}</span>
        </div>
      ),
    },
    {
      key: "compliance",
      header: tr("Conformité docs", "Document compliance"),
      sort: (vehicle) => complianceRank[vehicle.compliance_summary?.overall_status ?? "COMPLIANT"] ?? 4,
      cell: (vehicle) => (
        <button
          type="button"
          onClick={() => docsDialog.show(vehicle)}
          className="cursor-pointer rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ComplianceBadge summary={vehicle.compliance_summary} showDetails />
        </button>
      ),
    },
  ];

  const createButton = canManageVehicles ? (
    <Button variant="primary" onClick={() => form.show(null)}>
      <Plus />
      {tr("Nouveau véhicule", "New vehicle")}
    </Button>
  ) : null;

  async function exportCsv() {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (compliance !== ALL) params.set("compliance", compliance);
      await downloadAuthenticatedFile(
        `/registry/vehicles/export/csv/?${params.toString()}`,
        tr("verbalis-vehicules-fictifs.csv", "verbalis-fictional-vehicles.csv")
      );
      toast.success(tr("Export CSV téléchargé", "CSV export downloaded"));
    } catch (error) {
      toast.error(tr("Export CSV impossible", "CSV export failed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title={tr("Véhicules", "Vehicles")}
        description={tr(
          "Le registre fictif auquel les plaques lues sont comparées. N'y saisissez jamais de vraie personne ni de vraie plaque.",
          "The fictional registry used to match detected plates. Never enter a real person or a real license plate."
        )}
      >
        <Button disabled={exporting} onClick={() => void exportCsv()}>
          <Download />
          {exporting ? tr("Export…", "Exporting…") : tr("Exporter CSV", "Export CSV")}
        </Button>
        {createButton}
      </PageHeader>

      <DataTable
        rows={all?.filter(
          (vehicle) =>
            (type === ALL || vehicle.vehicle_type === type) &&
            (compliance === ALL || vehicle.compliance_summary?.overall_status === compliance)
        )}
        error={vehicles.error}
        onRetry={() => void vehicles.refetch()}
        columns={columns}
        rowKey={(vehicle) => vehicle.id}
        rowLabel={(vehicle) => vehicle.plate_number}
        searchText={(vehicle) =>
          `${vehicle.plate_number} ${vehicle.plate_normalized} ${vehicle.brand_model} ${vehicle.owner.full_name} ${vehicle.owner.commune}`
        }
        searchPlaceholder={tr("Rechercher une plaque ou un nom", "Search plate or owner name")}
        filtered={type !== ALL || compliance !== ALL}
        onResetFilters={() => {
          setType(ALL);
          setCompliance(ALL);
        }}
        filters={
          <>
            <FilterSelect
              label={tr("Type de véhicule", "Vehicle type")}
              allLabel={tr("Tous les types", "All types")}
              value={type}
              onChange={setType}
              options={typeOptions.filter((option) => used.includes(option.value))}
            />
            <FilterSelect
              label={tr("Conformité des documents", "Document compliance")}
              allLabel={tr("Toutes conformités", "All statuses")}
              value={compliance}
              onChange={setCompliance}
              options={complianceFilterOptions}
            />
          </>
        }
        actions={(vehicle) => [
          ...(canManageVehicles
            ? [{ value: "edit", label: tr("Modifier", "Edit"), icon: <Pencil />, onSelect: () => form.show(vehicle) }]
            : []),
          { value: "docs", label: tr("Documents", "Documents"), icon: <FileCheck2 />, onSelect: () => docsDialog.show(vehicle) },
          ...(canManageVehicles
            ? [
                {
                  value: "delete",
                  label: tr("Supprimer", "Delete"),
                  icon: <Trash2 />,
                  destructive: true,
                  onSelect: () =>
                    confirm({
                      title: tr("Supprimer ce véhicule ?", "Delete this vehicle?"),
                      description: tr(
                        `${vehicle.plate_number} sera supprimé définitivement du registre fictif. Un véhicule lié à un dossier ne peut pas être supprimé.`,
                        `${vehicle.plate_number} will be permanently deleted from the fictional registry. A vehicle linked to a case cannot be deleted.`
                      ),
                      actionLabel: tr("Supprimer", "Delete"),
                      destructive: true,
                      run: async () => {
                        await send("DELETE", `/registry/vehicles/${vehicle.id}/`);
                        toast.success(tr("Véhicule supprimé", "Vehicle deleted"), { description: vehicle.plate_number });
                        void refresh();
                      },
                    }),
                },
              ]
            : []),
        ]}
        emptyTitle={tr("Aucun véhicule", "No vehicles")}
        emptyDescription={tr(
          "Ajoutez un véhicule fictif pour que sa plaque soit reconnue.",
          "Add a fictional vehicle so its plate can be matched."
        )}
        emptyAction={createButton}
      />

      <FormDialog
        open={form.target.open}
        visit={form.target.visit}
        onOpenChange={form.setOpen}
        title={editing ? editing.plate_number : tr("Nouveau véhicule", "New vehicle")}
        description={tr("Données fictives uniquement.", "Fictional data only.")}
        submitLabel={editing ? tr("Enregistrer", "Save") : tr("Ajouter le véhicule", "Add vehicle")}
        width={600}
        fields={[
          "plate_number",
          "plate_format",
          "vehicle_type",
          "brand_model",
          "color",
          "year",
          "registration_region",
          "owner.full_name",
          "owner.address",
          "owner.commune",
          "owner.phone_synthetic",
          "owner.email",
        ]}
        initial={{
          plate_number: editing?.plate_number ?? "",
          plate_format: editing?.plate_format ?? "MALI_NEW",
          vehicle_type: editing?.vehicle_type ?? "MOTO",
          brand_model: editing?.brand_model ?? "",
          color: editing?.color ?? "",
          year: String(editing?.year ?? new Date().getFullYear()),
          registration_region: editing?.registration_region ?? "BKO A1",
          "owner.full_name": plainName(editing?.owner.full_name ?? ""),
          "owner.address": editing?.owner.address ?? "",
          "owner.commune": editing?.owner.commune ?? "",
          "owner.phone_synthetic": editing?.owner.phone_synthetic ?? "",
          "owner.email": editing?.owner.email ?? "",
        }}
        onSubmit={async (values) => {
          await send(editing ? "PATCH" : "POST", editing ? `/registry/vehicles/${editing.id}/` : "/registry/vehicles/", {
            plate_number: values.plate_number,
            plate_format: values.plate_format,
            vehicle_type: values.vehicle_type,
            brand_model: values.brand_model,
            color: values.color,
            year: Number(values.year),
            registration_region: values.registration_region,
            owner: {
              full_name: values["owner.full_name"],
              address: values["owner.address"],
              commune: values["owner.commune"],
              phone_synthetic: values["owner.phone_synthetic"],
              email: values["owner.email"].trim(),
            },
          });
          toast.success(
            editing ? tr("Véhicule modifié", "Vehicle updated") : tr("Véhicule ajouté", "Vehicle added"),
            { description: values.plate_number }
          );
          void refresh();
        }}
      >
        {({ values, errors, set }) => {
          const text = (key: keyof typeof values, label: string, maxLength: number, extra?: object) => (
            <TextField name={key} label={label} required maxLength={maxLength} value={values[key]} onChange={(v) => set(key, v)} error={errors[key]} {...extra} />
          );
          return (
            <>
              {text("plate_number", tr("Plaque", "Plate"), 32, { placeholder: "AB 123 CD", spellCheck: false })}
              <SelectField name="plate_format" label={tr("Format de plaque", "Plate format")} required value={values.plate_format} onChange={(v) => set("plate_format", v)} options={plateFormats} error={errors.plate_format} />
              <SelectField name="vehicle_type" label={tr("Type", "Type")} required value={values.vehicle_type} onChange={(v) => set("vehicle_type", v)} options={typeOptions} error={errors.vehicle_type} />
              {text("brand_model", tr("Marque et modèle", "Make and model"), 120)}
              {text("color", tr("Couleur", "Color"), 60)}
              {text("year", tr("Année", "Year"), 4, { type: "number", min: 1950, max: 2100 })}
              {text("registration_region", tr("Zone d'immatriculation", "Registration area"), 32)}
              <h3 className="border-t pt-4 text-[13px] font-semibold sm:col-span-2">
                {tr("Propriétaire fictif", "Fictional owner")}
              </h3>
              {text("owner.full_name", tr("Nom complet", "Full name"), 120, {
                autoComplete: "off",
                hint: tr("La mention [FICTIF] est ajoutée automatiquement.", "The [FICTIF] tag is added automatically."),
              })}
              {text("owner.phone_synthetic", tr("Téléphone", "Phone"), 40, { autoComplete: "off" })}
              {text("owner.address", tr("Adresse", "Address"), 200, { autoComplete: "off" })}
              {text("owner.commune", tr("Commune", "Commune / District"), 80, { autoComplete: "off" })}
              {text("owner.email", tr("E-mail", "Email"), 254, {
                type: "email",
                required: false,
                autoComplete: "off",
                className: "sm:col-span-2",
                hint: tr(
                  "Les avis de contravention sont envoyés à cette adresse.",
                  "Citation notices are sent to this address."
                ),
              })}
            </>
          );
        }}
      </FormDialog>
      <Dialog open={docsDialog.target.open} onOpenChange={docsDialog.setOpen}>
        <DialogBackdrop />
        <DialogContent style={{ "--dialog-width": "720px" } as React.CSSProperties}>
          <DialogHeader>
            <DialogTitle>
              {tr("Documents", "Documents")} — {liveDocsVehicle?.plate_number ?? ""}
            </DialogTitle>
            <DialogDescription>
              {liveDocsVehicle
                ? `${liveDocsVehicle.brand_model} · ${liveDocsVehicle.owner.full_name}`
                : tr("Données fictives uniquement.", "Fictional data only.")}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4">
            {liveDocsVehicle ? (
              <VehicleDocumentsManager vehicle={liveDocsVehicle} readOnly={!canManageDocs} />
            ) : null}
          </div>
          <DialogFooter>
            <DialogClose>{tr("Fermer", "Close")}</DialogClose>
          </DialogFooter>
          <DialogClose variant="icon" aria-label={tr("Fermer", "Close")} />
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </>
  );
}
