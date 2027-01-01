"use client";

import React, { useState } from "react";
import { useI18n } from "@/components/i18n-provider";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/keyframery/alert-dialog";

export interface ConfirmRequest {
  title: string;
  description: string;
  actionLabel: string;
  destructive?: boolean;
  run: () => Promise<unknown>;
}

/** Returns the dialog to render and the function that opens it. */
export function useConfirm(): [React.ReactNode, (request: ConfirmRequest) => void] {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [error, setError] = useState("");

  const dialog = (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription>{request?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p role="alert" className="mt-4 rounded-lg bg-destructive/8 px-3 py-2 text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogClose>{tr("Annuler", "Cancel")}</AlertDialogClose>
          <AlertDialogClose
            variant={request?.destructive ? "destructive" : "primary"}
            action={async () => {
              setError("");
              try {
                await request?.run();
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : tr("L'opération a échoué.", "The operation failed."));
                throw reason;
              }
            }}
          >
            {request?.actionLabel}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return [
    dialog,
    (next) => {
      setError("");
      setRequest(next);
      setOpen(true);
    },
  ];
}
