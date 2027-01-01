"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileVideo, Play } from "lucide-react";
import { Column, DataTable } from "@/components/admin/data-table";
import { SelectField, TextField } from "@/components/admin/fields";
import { useDialogTarget } from "@/components/admin/form-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { Status } from "@/components/admin/status";
import { DetailList, Notice, Panel, Tag } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/keyframery/dialog";
import {
  FileInput,
  FileInputDropzone,
  FileInputDropzoneIcon,
  FileInputItem,
  FileInputItemRemove,
  FileInputList,
  FileInputTrigger,
} from "@/components/keyframery/file-input";
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from "@/components/keyframery/progress";
import { Tabs, TabsList, TabsPanel, TabsPanels, TabsTab } from "@/components/keyframery/tabs";
import { toast } from "@/components/keyframery/toast";
import { useI18n } from "@/components/i18n-provider";
import { useCameras } from "@/lib/admin";
import { apiFetch, VideoJobItem } from "@/lib/api";
import { translateJobStatus } from "@/lib/i18n";
import { formatBytes, formatDate, shortenHash } from "@/lib/utils";

interface PreloadedVideo {
  filename: string;
  size_bytes: number;
  condition: string;
  label: string;
  expected_violation: boolean | null;
  expected_plate: string | null;
  description: string;
}

const running = (job: VideoJobItem) => job.status === "PENDING" || job.status === "PROCESSING";

function VideosScreen() {
  const { locale, tr } = useI18n();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState(searchParams.get("onglet") === "nouvelle" ? "new" : "jobs");
  const [chosenCamera, setCamera] = useState("");
  const [before, setBefore] = useState("2.5");
  const [after, setAfter] = useState("2.5");
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  const player = useDialogTarget<VideoJobItem>();

  const cameras = useCameras();
  const active = (cameras.data ?? []).filter((item) => item.is_active);
  const camera = chosenCamera || active[0]?.code || "";
  const samples = useQuery<{ results: PreloadedVideo[]; max_upload_mb: number }, Error>({
    queryKey: ["videos-preloaded"],
    queryFn: () => apiFetch("/videos/preloaded/"),
  });
  const jobs = useQuery<VideoJobItem[], Error>({
    queryKey: ["video-jobs"],
    queryFn: () => apiFetch("/videos/jobs/"),
    refetchInterval: (query) => (query.state.data?.some(running) ? 4_000 : false),
  });

  const maxMb = samples.data?.max_upload_mb;
  const tooBig = maxMb !== undefined && files.length > 0 && files[0].size > maxMb * 1024 * 1024;

  const inRange = (value: string) => Number(value) >= 0.5 && Number(value) <= 10;
  const rangeError = (value: string) => (inRange(value) ? undefined : tr("Entre 0,5 et 10 secondes.", "Between 0.5 and 10 seconds."));
  const ready = Boolean(camera) && inRange(before) && inRange(after);

  async function submit(body: BodyInit) {
    try {
      const job = await apiFetch<VideoJobItem>("/videos/jobs/", { method: "POST", body });
      toast.success(tr("Analyse lancée", "Analysis started"), { description: job.source_filename });
      setFiles([]);
      setTab("jobs");
      void queryClient.invalidateQueries({ queryKey: ["video-jobs"] });
    } catch (error) {
      toast.error(tr("L'analyse n'a pas pu être lancée", "Analysis could not be started"), {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  }

  const analyseSample = (video: PreloadedVideo) =>
    submit(
      JSON.stringify({
        camera_id: camera,
        preloaded_filename: video.filename,
        condition_tag: video.condition,
        pre_event_seconds: Number(before),
        post_event_seconds: Number(after),
      })
    );

  function analyseFile() {
    const form = new FormData();
    form.append("file", files[0]);
    form.append("camera_id", camera);
    form.append("pre_event_seconds", before);
    form.append("post_event_seconds", after);
    return submit(form);
  }

  const columns: Column<VideoJobItem>[] = [
    {
      key: "video",
      header: tr("Vidéo", "Video"),
      sort: (job) => job.source_filename,
      cell: (job) => (
        <div className="min-w-48">
          <span className="font-medium">{job.source_filename}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {job.camera_code}, {formatDate(job.created_at, locale)}
          </span>
        </div>
      ),
    },
    {
      key: "status",
      header: tr("État", "Status"),
      sort: (job) => translateJobStatus(job.status, job.status_display, locale),
      className: "min-w-40",
      cell: (job) => {
        const statusLabel = translateJobStatus(job.status, job.status_display, locale);
        return running(job) ? (
          <Progress value={job.progress_pct} className="w-36">
            <ProgressLabel className="font-normal">{statusLabel}</ProgressLabel>
            <ProgressValue />
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
        ) : (
          <>
            <Status tone={job.status === "COMPLETED" ? "ok" : "danger"}>{statusLabel}</Status>
            {job.error_message ? (
              <span className="mt-0.5 block max-w-64 text-xs text-destructive">{job.error_message}</span>
            ) : null}
          </>
        );
      },
    },
    {
      key: "vehicles",
      header: tr("Véhicules", "Vehicles"),
      sort: (job) => job.vehicles_detected,
      className: "text-right tabular-nums",
      cell: (job) => job.vehicles_detected,
    },
    {
      key: "motorcycles",
      header: tr("Motos suivies", "Motorcycles tracked"),
      sort: (job) => job.motorcycles_tracked,
      className: "text-right tabular-nums",
      cell: (job) => job.motorcycles_tracked,
    },
    {
      key: "dossiers",
      header: tr("Dossiers créés", "Cases created"),
      sort: (job) => job.dossiers_summary.length,
      cell: (job) =>
        job.dossiers_summary.length === 0 ? (
          <span className="text-muted-foreground">{tr("Aucun", "None")}</span>
        ) : (
          <ul className="grid gap-0.5">
            {job.dossiers_summary.map((dossier) => (
              <li key={dossier.id} className="whitespace-nowrap">
                <Link
                  href={`/dossiers/${dossier.id}`}
                  className="rounded font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {dossier.reference}
                </Link>
                <span className="text-muted-foreground">, {dossier.display_plate}</span>
              </li>
            ))}
          </ul>
        ),
    },
    {
      key: "play",
      header: tr("Résultat", "Result"),
      cell: (job) =>
        job.annotated_video_url ? (
          <Button size="sm" onClick={() => player.show(job)}>
            <Play />
            {tr("Voir", "View")}
          </Button>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ];

  const shown = player.target.record;

  return (
    <>
      <PageHeader
        title={tr("Vidéos", "Videos")}
        description={tr(
          "Envoyez une vidéo à l'IA : elle repère les motos, les casques et les plaques, puis crée les dossiers.",
          "Send a video to the AI: it detects motorcycles, helmets, and license plates, then creates review cases."
        )}
      />

      <Tabs value={tab} onValueChange={(next) => setTab(String(next))}>
        <TabsList aria-label={tr("Vidéos", "Videos")}>
          <TabsTab value="jobs">{tr("Analyses", "Analyses")}</TabsTab>
          <TabsTab value="new">{tr("Nouvelle analyse", "New analysis")}</TabsTab>
        </TabsList>
        <TabsPanels className="mt-4">
          <TabsPanel value="jobs">
            <DataTable
              rows={jobs.data}
              error={jobs.data ? null : jobs.error}
              onRetry={() => void jobs.refetch()}
              columns={columns}
              rowKey={(job) => job.id}
              rowLabel={(job) => job.source_filename}
              searchText={(job) =>
                [
                  job.source_filename,
                  job.camera_code,
                  job.status_display,
                  translateJobStatus(job.status, job.status_display, locale),
                  ...job.dossiers_summary.flatMap((d) => [d.reference, d.display_plate]),
                ].join(" ")
              }
              searchPlaceholder={tr("Rechercher une vidéo ou un dossier", "Search a video or case")}
              noun={[tr("analyse", "analysis"), tr("analyses", "analyses")]}
              emptyTitle={tr("Aucune analyse", "No analyses yet")}
              emptyDescription={tr("Envoyez une vidéo ou choisissez une vidéo de test.", "Upload a video or pick a sample video.")}
              emptyAction={
                <Button variant="primary" onClick={() => setTab("new")}>
                  {tr("Nouvelle analyse", "New analysis")}
                </Button>
              }
            />
          </TabsPanel>

          <TabsPanel value="new">
            <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
              <Panel
                title={tr("Réglages", "Settings")}
                description={tr("Ils valent pour le fichier et pour les vidéos de test.", "Applies to both uploaded files and sample videos.")}
              >
                <div className="grid grid-cols-2 gap-4">
                  <SelectField
                    name="camera"
                    label={tr("Caméra", "Camera")}
                    className="col-span-2"
                    value={camera}
                    onChange={setCamera}
                    placeholder={tr("Aucune caméra active", "No active camera")}
                    options={active.map((item) => ({ value: item.code, label: `${item.code}, ${item.name}` }))}
                  />
                  <TextField name="before" label={tr("Avant (s)", "Before (s)")} type="number" min={0.5} max={10} step={0.5} value={before} onChange={setBefore} error={rangeError(before)} />
                  <TextField name="after" label={tr("Après (s)", "After (s)")} type="number" min={0.5} max={10} step={0.5} value={after} onChange={setAfter} error={rangeError(after)} />
                  <p className="col-span-2 text-xs text-muted-foreground">
                    {tr("Durée gardée de part et d'autre de l'événement.", "Clip duration kept before and after the event.")}
                  </p>
                </div>
              </Panel>

              <div className="grid min-w-0 gap-4">
                <Panel title={tr("Votre fichier", "Your file")}>
                  <FileInput
                    value={files}
                    onValueChange={(next) => {
                      setFiles([...next]);
                      setFileError("");
                    }}
                    onReject={() =>
                      setFileError(
                        tr("Ce fichier n'est pas une vidéo MP4, WebM ou MOV.", "This file is not an MP4, WebM, or MOV video.")
                      )
                    }
                    accept={["video/mp4", "video/webm", "video/quicktime"]}
                  >
                    <FileInputDropzone>
                      <FileInputDropzoneIcon />
                      <p className="font-medium">{tr("Déposez une vidéo ici", "Drop a video here")}</p>
                      <p className="mb-3 text-muted-foreground">
                        {tr("MP4, WebM ou MOV", "MP4, WebM, or MOV")}
                        {maxMb ? tr(`, ${maxMb} Mo maximum`, `, ${maxMb} MB max`) : ""}
                      </p>
                      <FileInputTrigger>{tr("Choisir un fichier", "Choose a file")}</FileInputTrigger>
                    </FileInputDropzone>
                    <FileInputList aria-label={tr("Fichier choisi", "Selected file")}>
                      <FileInputItem>
                        {({ file }) => (
                          <>
                            <FileVideo aria-hidden className="ml-1.5 size-4 shrink-0 text-muted-foreground" />
                            <span className="min-w-0 truncate">{file.name}</span>
                            <span className="shrink-0 text-muted-foreground">{formatBytes(file.size, locale)}</span>
                            <FileInputItemRemove aria-label={tr(`Retirer ${file.name}`, `Remove ${file.name}`)} />
                          </>
                        )}
                      </FileInputItem>
                    </FileInputList>
                  </FileInput>
                  {fileError ? <Notice tone="danger" className="mt-3">{fileError}</Notice> : null}
                  {tooBig ? (
                    <Notice tone="danger" className="mt-3">
                      {tr(`Cette vidéo dépasse ${maxMb} Mo.`, `This video exceeds ${maxMb} MB.`)}
                    </Notice>
                  ) : null}
                  {files.length > 0 ? (
                    <Button variant="primary" className="mt-4" disabled={!ready || tooBig} onClick={analyseFile}>
                      {tr("Lancer l'analyse", "Start analysis")}
                    </Button>
                  ) : null}
                </Panel>

                <Panel title={tr("Vidéos de test", "Sample videos")} flush>
                  {samples.error ? (
                    <p className="p-4 text-[13px] text-destructive">{samples.error.message}</p>
                  ) : samples.data?.results.length === 0 ? (
                    <p className="p-4 text-[13px] text-muted-foreground">
                      {tr("Aucune vidéo dans le dossier data/videos.", "No videos found in data/videos.")}
                    </p>
                  ) : (
                    <ul className="divide-y">
                      {(samples.data?.results ?? []).map((video) => (
                        <li key={video.filename} className="flex items-center justify-between gap-4 px-4 py-3 text-[13px]">
                          <div className="min-w-0">
                            <p className="font-medium">{video.label}</p>
                            <p className="mt-0.5 text-muted-foreground">{video.description}</p>
                            <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              {video.expected_violation === null ? null : (
                                <Tag>
                                  {video.expected_violation
                                    ? tr("Attendu : sans casque", "Expected: no helmet")
                                    : tr("Attendu : conforme", "Expected: compliant")}
                                </Tag>
                              )}
                              {video.expected_plate ? <Tag>{video.expected_plate}</Tag> : null}
                              <Tag>{formatBytes(video.size_bytes, locale)}</Tag>
                            </p>
                          </div>
                          <Button disabled={!ready} aria-label={tr(`Analyser ${video.label}`, `Analyze ${video.label}`)} onClick={() => analyseSample(video)}>
                            {tr("Analyser", "Analyze")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>
            </div>
          </TabsPanel>
        </TabsPanels>
      </Tabs>

      <Dialog open={player.target.open} onOpenChange={player.setOpen}>
        <DialogBackdrop />
        <DialogContent style={{ "--dialog-width": "820px" } as React.CSSProperties}>
          <DialogHeader>
            <DialogTitle>{shown?.source_filename ?? tr("Vidéo annotée", "Annotated video")}</DialogTitle>
            <DialogDescription>{tr("Ce que l'IA a repéré, image par image.", "What the AI detected, frame by frame.")}</DialogDescription>
          </DialogHeader>
          {shown?.annotated_video_url ? (
            <>
              <video
                key={shown.id}
                src={shown.annotated_video_url}
                controls
                playsInline
                controlsList="nodownload"
                className="mt-4 aspect-video max-h-[55dvh] w-full rounded-lg bg-black"
              />
              <DetailList
                className="mt-4"
                items={[
                  { label: tr("Caméra", "Camera"), value: `${shown.camera_code}, ${shown.camera_name}` },
                  {
                    label: tr("Résultat", "Result"),
                    value: tr(
                      `Véhicules : ${shown.vehicles_detected}. Motos suivies : ${shown.motorcycles_tracked}. Signalements : ${shown.infractions_detected}.`,
                      `Vehicles: ${shown.vehicles_detected}. Motorcycles tracked: ${shown.motorcycles_tracked}. Alerts: ${shown.infractions_detected}.`
                    ),
                  },
                  {
                    label: tr("Empreinte SHA-256", "SHA-256 hash"),
                    value: (
                      <span className="font-mono text-xs" title={shown.annotated_video_sha256}>
                        {shortenHash(shown.annotated_video_sha256, 12)}
                      </span>
                    ),
                  },
                ]}
              />
            </>
          ) : null}
          <DialogClose variant="icon" aria-label={tr("Fermer", "Close")} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function VideosPage() {
  return (
    <Suspense>
      <VideosScreen />
    </Suspense>
  );
}
