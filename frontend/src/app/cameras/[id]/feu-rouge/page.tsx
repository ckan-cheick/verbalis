"use client";

import React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Skeleton } from "@/components/keyframery/skeleton";
import { RoiEditorPanel } from "@/components/roi-editor-panel";
import { useCameras } from "@/lib/admin";

export default function CameraZonesPage() {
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
        Page de la caméra
      </Link>
      <PageHeader
        title="Tracer les zones"
        description="Montrez à l'IA où sont le feu, la ligne d'arrêt et le sens autorisé sur l'image de la caméra."
      />
      {camera ? (
        <RoiEditorPanel
          cameras={cameras.data ?? []}
          selectedCameraId={id}
          onSelectCamera={(next) => router.replace(`/cameras/${next}/feu-rouge`)}
          onRefresh={() => void cameras.refetch()}
        />
      ) : cameras.data ? (
        <Notice>Cette caméra n&apos;existe pas ou plus.</Notice>
      ) : cameras.error ? (
        <div role="alert" className="rounded-lg border p-6 text-sm">
          <p className="mb-4 font-medium">Les caméras n&apos;ont pas pu être chargées.</p>
          <Button onClick={() => void cameras.refetch()}>Réessayer</Button>
        </div>
      ) : (
        <Skeleton className="h-96 rounded-lg" />
      )}
    </>
  );
}
