"use client";

import React, { useRef, useState } from "react";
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
import { useI18n } from "@/components/i18n-provider";
import { ApiError } from "@/lib/api";

export interface DialogTarget<T> {
  open: boolean;
  /** Grows at each opening, so the form starts afresh. */
  visit: number;
  record: T | null;
}

/** Keeps the record while the dialog closes, so its text does not vanish mid-animation. */
export function useDialogTarget<T>() {
  const [target, setTarget] = useState<DialogTarget<T>>({ open: false, visit: 0, record: null });
  return {
    target,
    show: (record: T | null) => setTarget((previous) => ({ open: true, visit: previous.visit + 1, record })),
    setOpen: (open: boolean) => setTarget((previous) => ({ ...previous, open })),
  };
}

export type FieldErrors = Record<string, string>;

/** {"owner": {"full_name": ["…"]}} becomes {"owner.full_name": "…"}. */
function fieldErrors(data: unknown, prefix = ""): FieldErrors {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
  return Object.entries(data).reduce<FieldErrors>((errors, [key, value]) => {
    const path = prefix + key;
    if (typeof value === "string") errors[path] = value;
    else if (Array.isArray(value)) errors[path] = value.join(" ");
    else Object.assign(errors, fieldErrors(value, `${path}.`));
    return errors;
  }, {});
}

export interface FormApi<V> {
  values: V;
  errors: FieldErrors;
  set: <K extends keyof V>(key: K, value: V[K]) => void;
  patch: (values: Partial<V>) => void;
}

interface FormDialogProps<V> {
  open: boolean;
  visit: number;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submitLabel: string;
  initial: V;
  /** Names of the fields the form shows; any other server message goes above the buttons. */
  fields: string[];
  width?: number;
  onSubmit: (values: V) => Promise<void>;
  children: (form: FormApi<V>) => React.ReactNode;
}

export function FormDialog<V extends object>({
  open,
  visit,
  onOpenChange,
  title,
  description,
  submitLabel,
  initial,
  fields,
  width = 520,
  onSubmit,
  children,
}: FormDialogProps<V>) {
  const { tr } = useI18n();
  const formRef = useRef<HTMLFormElement>(null);
  const [seen, setSeen] = useState(visit);
  const [values, setValues] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState("");

  if (seen !== visit) {
    setSeen(visit);
    setValues(initial);
    setDirty(false);
    setErrors({});
    setMessage("");
  }

  function patch(next: Partial<V>) {
    setValues((previous) => ({ ...previous, ...next }));
    setDirty(true);
    setErrors((previous) => {
      const rest = { ...previous };
      for (const key of Object.keys(next)) delete rest[key];
      return rest;
    });
  }

  async function save() {
    setSaving(true);
    setMessage("");
    setErrors({});
    try {
      await onSubmit(values);
      onOpenChange(false);
    } catch (error) {
      const found = error instanceof ApiError ? fieldErrors(error.data) : {};
      const known = Object.fromEntries(Object.entries(found).filter(([key]) => fields.includes(key)));
      const others = Object.entries(found)
        .filter(([key]) => !fields.includes(key))
        .map(([, text]) => text);
      setErrors(known);
      if (others.length > 0) setMessage(others.join(" "));
      else if (Object.keys(known).length === 0) {
        setMessage(
          error instanceof ApiError
            ? error.message
            : tr(
                "Le serveur ne répond pas. Vérifiez la connexion, puis réessayez.",
                "The server is not responding. Check your connection and try again."
              )
        );
      }
      requestAnimationFrame(() =>
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    // A stray click outside must not throw away what was typed.
    <Dialog open={open} onOpenChange={onOpenChange} dismissible={!dirty && !saving}>
      <DialogBackdrop />
      <DialogContent style={{ "--dialog-width": `${width}px` } as React.CSSProperties}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form key={visit} ref={formRef} className="mt-5" onSubmit={(event) => event.preventDefault()}>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {children({ values, errors, patch, set: (key, value) => patch({ [key]: value } as unknown as Partial<V>) })}
          </div>
          {message ? (
            <p role="alert" className="mt-4 rounded-lg bg-destructive/8 px-3 py-2 text-[13px] text-destructive">
              {message}
            </p>
          ) : null}
          <DialogFooter>
            <DialogClose disabled={saving}>{tr("Annuler", "Cancel")}</DialogClose>
            <Button
              type="submit"
              variant="primary"
              pendingAnnouncement={tr("Enregistrement en cours", "Saving")}
              onClick={(event) => {
                event.preventDefault();
                if (!formRef.current?.reportValidity()) return;
                return save();
              }}
            >
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
        <DialogClose variant="icon" aria-label={tr("Fermer", "Close")} disabled={saving} />
      </DialogContent>
    </Dialog>
  );
}
