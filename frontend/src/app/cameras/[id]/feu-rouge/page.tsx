"use client";

import React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Skeleton } from "@/components/keyframery/skeleton";
import { useI18n } from "@/components/i18n-provider";
import { RoiEditorPanel } from "@/components/roi-editor-panel";
import { useCameras } from "@/lib/admin";

export default function CameraZonesPage() {
  const { tr } = useI18n();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const cameras = useCameras();
  const camera = cameras.data?.find((item) => String(item.id) === id);

  return (
    <>
      <Link
        href={`/cameras/${id}`}
        className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-3.5" />
        {tr("Page de la caméra", "Camera page")}
      </Link>
      <PageHeader
        title={tr("Tracer les zones", "Draw zones")}
        description={tr(
          "Montrez à l'IA où sont le feu, la ligne d'arrêt et le sens autorisé sur l'image de la caméra.",
          "Show the AI where the traffic light, stop line, and allowed direction are on the camera frame."
        )}
      />
      {camera ? (
        <RoiEditorPanel
          cameras={cameras.data ?? []}
          selectedCameraId={id}
          onSelectCamera={(next) => router.replace(`/cameras/${next}/feu-rouge`)}
          onRefresh={() => void cameras.refetch()}
        />
      ) : cameras.data ? (
        <Notice>{tr("Cette caméra n'existe pas ou plus.", "This camera no longer exists.")}</Notice>
      ) : cameras.error ? (
        <div role="alert" className="rounded-lg border p-6 text-sm">
          <p className="mb-4 font-medium">{tr("Les caméras n'ont pas pu être chargées.", "Cameras could not be loaded.")}</p>
          <Button onClick={() => void cameras.refetch()}>{tr("Réessayer", "Retry")}</Button>
        </div>
      ) : (
        <Skeleton className="h-96 rounded-lg" />
      )}
    </>
  );
}
