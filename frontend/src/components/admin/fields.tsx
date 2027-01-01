"use client";

import React, { useState } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/keyframery/field";
import { Input } from "@/components/keyframery/input";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/keyframery/select";
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@/components/keyframery/slider";
import { Textarea } from "@/components/keyframery/textarea";
import { useI18n } from "@/components/i18n-provider";
import { cn } from "@/lib/utils";

export interface Option {
  value: string;
  label: string;
}

interface FieldFrame {
  name: string;
  label: string;
  hint?: string;
  error?: string;
  className?: string;
  /** Drops the "(obligatoire)" mark, for a form where every field is needed. */
  plain?: boolean;
}

export function TextField({
  name,
  label,
  hint,
  error,
  className,
  plain,
  value,
  onChange,
  ...input
}: FieldFrame & { value: string; onChange: (value: string) => void } & Omit<
    React.ComponentProps<typeof Input>,
    "value" | "onChange" | "name" | "className"
  >) {
  // A value filled in by the page (a generated password, a point picked on the map) sends no
  // input event, so the browser's own error would stay: start the field afresh instead.
  const { tr } = useI18n();
  const [typed, setTyped] = useState(value);
  const [fill, setFill] = useState(0);
  if (value !== typed) {
    setTyped(value);
    setFill(fill + 1);
  }

  return (
    <Field key={fill} name={name} invalid={error ? true : undefined} className={className}>
      <FieldLabel>
        {label}
        {input.required && !plain ? <span className="text-muted-foreground"> {tr("(obligatoire)", "(required)")}</span> : null}
      </FieldLabel>
      <Input
        {...input}
        value={value}
        onChange={(event) => {
          setTyped(event.target.value);
          onChange(event.target.value);
        }}
      />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      <FieldError>{error}</FieldError>
    </Field>
  );
}

export function SelectField({
  name,
  label,
  hint,
  error,
  className,
  value,
  onChange,
  options,
  placeholder,
  required,
  disabled,
}: FieldFrame & {
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const { tr } = useI18n();
  const resolvedPlaceholder = placeholder ?? tr("Choisir", "Select");
  return (
    <Field name={name} invalid={error ? true : undefined} className={className}>
      <FieldLabel>
        {label}
        {required ? <span className="text-muted-foreground"> {tr("(obligatoire)", "(required)")}</span> : null}
      </FieldLabel>
      <Select
        items={options}
        value={value || null}
        onValueChange={(next) => onChange(next ?? "")}
        required={required}
        disabled={disabled}
      >
        <SelectTrigger>
          <SelectValue placeholder={resolvedPlaceholder} />
        </SelectTrigger>
        <SelectContent />
      </Select>
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      <FieldError>{error}</FieldError>
    </Field>
  );
}

export function TextareaField({
  name,
  label,
  hint,
  error,
  className,
  onChange,
  ...input
}: FieldFrame & { value: string; onChange: (value: string) => void } & Omit<
    React.ComponentProps<typeof Textarea>,
    "value" | "onChange" | "name" | "className"
  >) {
  return (
    <Field name={name} invalid={error ? true : undefined} className={className}>
      <FieldLabel>{label}</FieldLabel>
      <Textarea {...input} onChange={(event) => onChange(event.target.value)} />
      {hint ? <FieldDescription>{hint}</FieldDescription> : null}
      <FieldError>{error}</FieldError>
    </Field>
  );
}

export function SliderField({
  label,
  text,
  value,
  onChange,
  min,
  max,
  step,
}: {
  label: string;
  /** The value in words, such as "2,0 ×". */
  text: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
}) {
  return (
    <div className="text-[13px]">
      <div className="mb-1 flex justify-between gap-3">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">{text}</span>
      </div>
      <Slider value={value} onValueChange={(next) => onChange(Number(next))} min={min} max={max} step={step}>
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb aria-label={label} />
          </SliderTrack>
        </SliderControl>
      </Slider>
    </div>
  );
}

export const ALL = "all";

/** A compact select for a table toolbar. */
export function FilterSelect({
  label,
  allLabel,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  allLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  className?: string;
}) {
  return (
    <Select
      items={[{ value: ALL, label: allLabel }, ...options]}
      value={value}
      onValueChange={(next) => onChange(next ?? ALL)}
    >
      <SelectTrigger aria-label={label} className={cn("w-full min-w-0 sm:w-auto sm:min-w-40 sm:max-w-64", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent />
    </Select>
  );
}
