"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileDown } from "lucide-react";
import { Status } from "@/components/admin/status";
import { DetailList, DossierStatus, Notice, Plate, Score } from "@/components/display";
import { CitationPanel } from "@/components/dossier/citation";
import { ClipPlayer } from "@/components/dossier/clip-player";
import { DecisionPanel } from "@/components/dossier/decision-panel";
import { Evidence } from "@/components/dossier/evidence";
import { HoverZoom } from "@/components/dossier/hover-zoom";
import { PlateViewer } from "@/components/dossier/plate-viewer";
import { DossierDocumentsSection } from "@/components/vehicle-documents";
import { Button } from "@/components/keyframery/button";
import { Skeleton } from "@/components/keyframery/skeleton";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { actionLabel } from "@/lib/admin";
import { apiFetch, DossierDetail, downloadAuthenticatedFile, EvidenceFileItem } from "@/lib/api";
import { toast } from "@/components/keyframery/toast";
import { formatDate, formatDateTime, formatPct } from "@/lib/utils";

const PREDICTIONS: Record<string, string> = { no_helmet: "Sans casque", helmet: "Casque", absent: "Personne" };
// The seats of the HELMET dataset, from front to back.
const SEATS: Record<string, string> = {
  P0: "Devant le conducteur",
  D: "Conducteur",
  P1: "1er passager",
  P2: "2e passager",
  P3: "3e passager",
};
const OUTCOME_TONES = { VALIDATED: "ok", REJECTED: "danger", ESCALATED: "warning" } as const;

function Media({ dossier }: { dossier: DossierDetail }) {
  const file = (kind: EvidenceFileItem["kind"]) => dossier.evidence_files.find((item) => item.kind === kind);
  const clip = file("CLIP_MP4");
  const annotated = file("SNAPSHOT_ANNOTATED");
  const raw = file("SNAPSHOT_RAW");
  const plate = file("PLATE_CROP");
  const missing = (
    <Notice>
      {dossier.evidence_purged_at
        ? `Ce média a été supprimé le ${formatDate(dossier.evidence_purged_at)}, à la fin de sa durée de conservation.`
        : "Ce média n'est pas disponible."}
    </Notice>
  );
  const image = (item: EvidenceFileItem | undefined, alt: string) =>
    item ? (
      <HoverZoom>
        <img src={item.url} alt={alt} className="mx-auto max-h-[520px] w-full bg-muted object-contain" />
      </HoverZoom>
    ) : (
      missing
    );

  return (
    <Tabs defaultValue="clip">
      <div className="-mx-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
        <TabsList aria-label="Images et vidéo">
          <TabsTab value="clip">Vidéo</TabsTab>
          <TabsTab value="annotated">Image annotée</TabsTab>
          <TabsTab value="raw">Image brute</TabsTab>
          <TabsTab value="plate">Plaque</TabsTab>
        </TabsList>
      </div>
      <TabsPanels>
        <TabsPanel value="clip">
          {clip ? (
            <ClipPlayer
              src={clip.url}
              fps={dossier.video_fps || 15}
              before={dossier.clip_pre_seconds}
              after={dossier.clip_post_seconds}
            />
          ) : (
            missing
          )}
        </TabsPanel>
        <TabsPanel value="annotated">{image(annotated, "Image annotée par l'IA")}</TabsPanel>
        <TabsPanel value="raw">{image(raw, "Image d'origine")}</TabsPanel>
        <TabsPanel value="plate">{plate ? <PlateViewer src={plate.url} /> : missing}</TabsPanel>
      </TabsPanels>
    </Tabs>
  );
}

function EventDetails({ dossier }: { dossier: DossierDetail }) {
  return (
    <DetailList
      items={[
        { label: "Infraction signalée", value: dossier.infraction_type_label || dossier.category_display },
        { label: "Date et heure", value: formatDateTime(dossier.event_timestamp) },
        {
          label: "Lieu",
          value: [dossier.region_name, dossier.circonscription_name, dossier.site_name].filter(Boolean).join(", ") || "—",
        },
        { label: "Caméra", value: `${dossier.camera_code}, ${dossier.camera_name}` },
        { label: "Adresse", value: dossier.camera_address || "—" },
        { label: "Vidéo d'origine", value: dossier.video_source_filename || "—" },
        {
          label: "Suivi",
          value: `${dossier.category === "NO_HELMET_MOTO" ? "Moto" : "Véhicule"} n° ${dossier.track_id}, image ${dossier.event_frame_index}`,
        },
        ...(dossier.requires_supervision
          ? [{ label: "Second avis requis", value: dossier.supervision_reason || "Oui" }]
          : []),
        { label: "Conservé jusqu'au", value: formatDate(dossier.expires_at) },
      ]}
    />
  );
}

function Vehicle({ dossier }: { dossier: DossierDetail }) {
  const vehicle = dossier.matched_vehicle_detail;
  const isFuzzy = dossier.plate_match_status === "FUZZY" || dossier.document_check_unverified;
  if (!vehicle && !isFuzzy) {
    return <Notice>Aucun véhicule du registre fictif ne porte cette plaque. Corrigez la plaque retenue si elle a été mal lue.</Notice>;
  }
  return (
    <>
      {vehicle ? (
        <>
          <Notice tone="warning" className="mb-4">
            Données fictives. Une plaque identifie un véhicule, pas la personne qui conduit.
          </Notice>
          <DetailList
            items={[
              {
                label: "Plaque",
                value: (
                  <span className="flex flex-wrap items-center gap-3">
                    <Plate>{vehicle.plate_number}</Plate>
                    <Status tone={dossier.plate_match_status === "EXACT" ? "ok" : "warning"}>{dossier.match_status_display}</Status>
                  </span>
                ),
              },
              { label: "Véhicule", value: `${vehicle.brand_model}, ${vehicle.color.toLowerCase()}, ${vehicle.year}` },
              { label: "Immatriculation", value: `${vehicle.registration_region}, ${vehicle.plate_format_display || vehicle.plate_format}` },
              { label: "Titulaire", value: vehicle.owner.full_name },
              { label: "Adresse", value: `${vehicle.owner.address}, ${vehicle.owner.commune}` },
              { label: "Téléphone", value: vehicle.owner.phone_synthetic },
            ]}
          />
        </>
      ) : null}
      <DossierDocumentsSection dossier={dossier} />
    </>
  );
}

function Analysis({ dossier }: { dossier: DossierDetail }) {
  const rider = dossier.evidence_files.find((item) => item.kind === "RIDER_CROP");
  const isHelmet = dossier.category === "NO_HELMET_MOTO";
  const rawPreds = (dossier.rider_predictions ?? {}) as Record<string, unknown>;
  const seatEntries = isHelmet
    ? Object.entries(rawPreds).filter(([, val]) => typeof val === "object" && val !== null && "no_helmet" in val)
    : [];

  const mainScoreLabel = isHelmet
    ? "Absence de casque"
    : dossier.infraction_type_label || dossier.category_display;
  const vehLabel = isHelmet ? "Détection de la moto" : "Détection du véhicule";

  const signalRows: { label: string; value: string }[] = [];
  if (!isHelmet) {
    if (rawPreds.traffic_light_state) {
      signalRows.push({ label: "État du feu", value: String(rawPreds.traffic_light_state) });
    }
    if (typeof rawPreds.red_confidence === "number") {
      signalRows.push({ label: "Confiance feu rouge", value: formatPct(rawPreds.red_confidence) });
    }
    if (rawPreds.stop_line_crossed) {
      signalRows.push({ label: "Ligne d'effet franchie", value: "Oui" });
    }
    if (rawPreds.wrong_way) {
      signalRows.push({ label: "Sens de circulation", value: "Contraire au sens autorisé" });
    }
    if (typeof rawPreds.cabin_visible_score === "number") {
      signalRows.push({ label: "Visibilité habitacle (SigLIP 2)", value: formatPct(rawPreds.cabin_visible_score) });
    }
    if (typeof rawPreds.no_seatbelt_score === "number" && rawPreds.no_seatbelt_score > 0) {
      signalRows.push({ label: "Score sans ceinture (SigLIP 2)", value: formatPct(rawPreds.no_seatbelt_score) });
    }
    if (typeof rawPreds.phone_driving_score === "number" && rawPreds.phone_driving_score > 0) {
      signalRows.push({ label: "Score téléphone fusionné", value: formatPct(rawPreds.phone_driving_score) });
    }
    if (typeof rawPreds.cell_phone_det_score === "number" && rawPreds.cell_phone_det_score > 0) {
      signalRows.push({ label: "Détection téléphone (YOLOX)", value: formatPct(rawPreds.cell_phone_det_score) });
    }
    if (rawPreds.vehicle_class) {
      signalRows.push({ label: "Type de véhicule", value: String(rawPreds.vehicle_class) });
    }
  }

  return (
    <>
      <p className="mb-4 text-[13px] text-muted-foreground">Ces scores sont des indications, pas des preuves.</p>
      <div className="flex flex-col gap-5 sm:flex-row">
        {rider ? (
          <img
            src={rider.url}
            alt={isHelmet ? "Moto recadrée" : "Recadrage de contrôle"}
            className="size-36 shrink-0 rounded-lg bg-muted object-cover"
          />
        ) : null}
        <div className="grid min-w-0 flex-1 content-start gap-3.5">
          <Score label={mainScoreLabel} value={dossier.helmet_no_helmet_score} />
          <Score label={vehLabel} value={dossier.vehicle_det_score} />
          <Score label="Détection de la plaque" value={dossier.plate_det_score} />
          <Score label={`Lecture de la plaque (${dossier.plate_raw_ocr || "rien lu"})`} value={dossier.plate_ocr_score} />
        </div>
      </div>
      {seatEntries.length > 0 ? (
        <table className="mt-6 w-full text-left text-[13px]">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th scope="col" className="py-2 font-medium">Place sur la moto</th>
              <th scope="col" className="py-2 font-medium">Résultat</th>
              <th scope="col" className="py-2 text-right font-medium">Sans casque</th>
            </tr>
          </thead>
          <tbody>
            {seatEntries.map(([position, pred]) => {
              const prediction = pred as { predicted: string; no_helmet: number };
              return (
                <tr key={position} className="border-b last:border-0">
                  <td className="py-2">{SEATS[position] ?? position}</td>
                  <td className="py-2">{PREDICTIONS[prediction.predicted] ?? prediction.predicted}</td>
                  <td className="py-2 text-right tabular-nums">{formatPct(prediction.no_helmet)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      {signalRows.length > 0 ? (
        <table className="mt-6 w-full text-left text-[13px]">
          <thead>
            <tr className="border-b text-muted-foreground">
              <th scope="col" className="py-2 font-medium">Signal analysé</th>
              <th scope="col" className="py-2 text-right font-medium">Valeur</th>
            </tr>
          </thead>
          <tbody>
            {signalRows.map((row) => (
              <tr key={row.label} className="border-b last:border-0">
                <td className="py-2">{row.label}</td>
                <td className="py-2 text-right tabular-nums">{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}

function History({ dossier }: { dossier: DossierDetail }) {
  return (
    <div className="grid gap-6">
      <section>
        <h3 className="mb-2 text-[13px] font-semibold">Décisions</h3>
        {dossier.decisions.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Aucune décision pour le moment.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-[13px]">
            {dossier.decisions.map((decision) => (
              <li key={decision.id} className="px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <span className="font-medium">{decision.reason_code_display}</span>
                  <Status tone={OUTCOME_TONES[decision.outcome]}>{decision.outcome_display}</Status>
                </div>
                {decision.reason_detail ? <p className="mt-1">{decision.reason_detail}</p> : null}
                {decision.plate_correction ? <p className="mt-1">Plaque retenue : {decision.plate_correction}</p> : null}
                <p className="mt-1 text-xs text-muted-foreground">
                  {decision.stage_display}, {decision.decided_by_username}, {formatDate(decision.created_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="mb-2 text-[13px] font-semibold">Journal du dossier</h3>
        <ol className="max-h-80 divide-y overflow-y-auto rounded-lg border text-[13px]">
          {dossier.audit_history.map((entry) => (
            <li key={entry.id} className="flex items-start justify-between gap-4 px-3 py-2">
              <div className="min-w-0">
                <span className="font-medium">{actionLabel(entry.action)}</span>
                <span className="text-muted-foreground">, {entry.actor_username}</span>
                {entry.reason ? <p className="text-xs text-muted-foreground">{entry.reason}</p> : null}
              </div>
              <time className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatDate(entry.timestamp)}</time>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function DossierDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [exportingPdf, setExportingPdf] = useState(false);
  const { data: dossier, error, refetch } = useQuery<DossierDetail, Error>({
    queryKey: ["dossier", id],
    queryFn: () => apiFetch(`/dossiers/${id}/`),
  });

  async function handleExportPdf() {
    if (!dossier) return;
    setExportingPdf(true);
    try {
      await downloadAuthenticatedFile(`/dossiers/${dossier.id}/export/pdf/`, `dossier-${dossier.reference}.pdf`);
      toast.success("PDF probatoire téléchargé", { description: dossier.reference });
    } catch (err) {
      toast.error("Export PDF impossible", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setExportingPdf(false);
    }
  }

  const back = (
    <Link
      href="/"
      className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft className="size-3.5" />
      Tous les dossiers
    </Link>
  );

  if (!dossier) {
    return (
      <>
        {back}
        {error ? (
          <div role="alert" className="rounded-lg border p-6 text-sm">
            <p className="font-medium">Le dossier n&apos;a pas pu être chargé.</p>
            <p className="mt-1 mb-4 text-muted-foreground">{error.message}</p>
            <Button onClick={() => void refetch()}>Réessayer</Button>
          </div>
        ) : (
          <div aria-busy className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Skeleton className="h-96 rounded-lg" />
            <Skeleton className="h-96 rounded-lg" />
          </div>
        )}
      </>
    );
  }

  return (
    <>
      {back}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight">{dossier.reference}</h1>
            <span className="text-[13px]">
              <DossierStatus status={dossier.status} label={dossier.status_display} />
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {dossier.infraction_type_label || dossier.category_display}, {dossier.site_name ?? dossier.camera_name},{" "}
            {formatDate(dossier.event_timestamp)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={exportingPdf} onClick={() => void handleExportPdf()}>
            <FileDown />
            {exportingPdf ? "Génération…" : "Exporter PDF"}
          </Button>
          <Plate large>{dossier.display_plate}</Plate>
        </div>
      </div>

      <div className="grid items-start gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Media dossier={dossier} />
        <div className="grid gap-4 lg:sticky lg:top-4 lg:row-span-2">
          {dossier.status === "VALIDATED" ? <CitationPanel dossier={dossier} /> : null}
          <DecisionPanel key={dossier.id} dossier={dossier} />
        </div>
        <Tabs defaultValue="event" className="min-w-0 border-t pt-5">
          <div className="-mx-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
            <TabsList aria-label="Informations du dossier">
              <TabsTab value="event">Événement</TabsTab>
              <TabsTab value="vehicle">
                <span className="inline-flex items-center gap-1.5">
                  Véhicule
                  {dossier.plate_match_status === "EXACT" && dossier.document_alerts?.length > 0 ? (
                    <span
                      aria-label="Alerte documentaire"
                      className="size-2 rounded-full bg-red-600"
                    />
                  ) : dossier.document_check_unverified ? (
                    <span
                      aria-label="Vérification documentaire en attente"
                      className="size-2 rounded-full bg-amber-500"
                    />
                  ) : null}
                </span>
              </TabsTab>
              <TabsTab value="analysis">Analyse</TabsTab>
              <TabsTab value="evidence">Preuves</TabsTab>
              <TabsTab value="history">Historique</TabsTab>
            </TabsList>
          </div>
          <TabsPanels className="mt-4">
            <TabsPanel value="event"><EventDetails dossier={dossier} /></TabsPanel>
            <TabsPanel value="vehicle"><Vehicle dossier={dossier} /></TabsPanel>
            <TabsPanel value="analysis"><Analysis dossier={dossier} /></TabsPanel>
            <TabsPanel value="evidence"><Evidence dossier={dossier} /></TabsPanel>
            <TabsPanel value="history"><History dossier={dossier} /></TabsPanel>
          </TabsPanels>
        </Tabs>
      </div>
    </>
  );
}
