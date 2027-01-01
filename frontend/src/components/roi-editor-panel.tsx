"use client";

import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, Play, Save, ScanSearch, Upload } from "lucide-react";
import { SelectField } from "@/components/admin/fields";
import { Notice } from "@/components/display";
import { Button } from "@/components/keyframery/button";
import { Checkbox } from "@/components/keyframery/checkbox";
import { Tabs, TabsList, TabsTab } from "@/components/keyframery/tabs";
import { toast } from "@/components/keyframery/toast";
import { useI18n } from "@/components/i18n-provider";
import { RoiCanvas } from "@/components/roi-canvas";
import { send, useInfractionTypes } from "@/lib/admin";
import { CameraInfo, getStoredUser, hasPermission } from "@/lib/api";
import {
  Box,
  CalibrationResult,
  calibrationKey,
  CalibrationState,
  isBusy,
  LightState,
  readWrongWay,
  readZones,
  useCalibration,
  writeWrongWay,
  writeZones,
  Zones,
} from "@/lib/calibration";
import type { Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Kind = "RED_LIGHT" | "WRONG_WAY";

const KIND_KEYS: Kind[] = ["RED_LIGHT", "WRONG_WAY"];

/** What changes between the two infractions that need zones. */
function getKindConfig(kind: Kind, tr: (fr: string, en: string) => string) {
  if (kind === "RED_LIGHT") {
    return {
      tab: tr("Feu rouge", "Red light"),
      keys: ["traffic_light_box", "stop_line", "crossing_direction"] as const,
      read: readZones,
      write: writeZones,
      hint: tr(
        "Glissez le cadre rouge sur le feu et la ligne jaune sur la ligne d'arrêt. La flèche montre où vont les véhicules.",
        "Drag the red box onto the traffic light and the yellow line onto the stop line. The arrow shows vehicle travel direction."
      ),
      lineLabel: tr("Ligne d'arrêt", "Stop line"),
      placeLine: tr("Placer la ligne d'arrêt", "Place stop line"),
      toggle: tr("Signaler les feux rouges franchis sur cette caméra", "Flag red-light violations on this camera"),
      noLine: tr("Sans ligne d'arrêt, rien ne sera signalé.", "Without a stop line, nothing will be flagged."),
      turnedOff: tr(
        "L'infraction « feu rouge » est désactivée : réactivez-la dans Administration, Infractions.",
        'The "red light" violation is disabled: re-enable it in Administration, Violations.'
      ),
      savedOn: tr("signale maintenant les feux rouges franchis.", "now flags red-light violations."),
      savedOff: tr("ne signale pas les feux rouges.", "does not flag red-light violations."),
    };
  }
  return {
    tab: tr("Sens interdit", "Wrong way"),
    keys: ["wrong_way_line", "allowed_direction"] as const,
    read: readWrongWay,
    write: writeWrongWay,
    hint: tr(
      "Placez la ligne en travers des voies qui vont toutes dans le même sens, sans toucher les autres. La flèche montre le sens autorisé.",
      "Place the line across lanes going in the same direction without touching opposing lanes. The arrow shows the allowed direction."
    ),
    lineLabel: tr("Ligne du sens interdit", "Wrong-way line"),
    placeLine: tr("Placer la ligne", "Place line"),
    toggle: tr("Signaler les véhicules en sens interdit sur cette caméra", "Flag wrong-way vehicles on this camera"),
    noLine: tr("Sans ligne, rien ne sera signalé.", "Without a line, nothing will be flagged."),
    turnedOff: tr(
      "L'infraction « sens interdit » est désactivée : réactivez-la dans Administration, Infractions.",
      'The "wrong way" violation is disabled: re-enable it in Administration, Violations.'
    ),
    savedOn: tr("signale maintenant les véhicules en sens interdit.", "now flags wrong-way vehicles."),
    savedOff: tr("ne signale pas les véhicules en sens interdit.", "does not flag wrong-way vehicles."),
  };
}

const DEFAULT_BOX: Box = [0.46, 0.08, 0.52, 0.28];
const DEFAULT_LINE: Zones["line"] = [
  [0.2, 0.65],
  [0.8, 0.65],
];

const COLOURS: Record<string, { className: string }> = {
  R: { className: "bg-red-500" },
  A: { className: "bg-amber-400" },
  G: { className: "bg-green-500" },
  U: { className: "bg-muted-foreground/30" },
};

const plural = (locale: Locale, n: number, frOne: string, frMany: string, enOne: string, enMany: string) =>
  locale === "en" ? `${n} ${n === 1 ? enOne : enMany}` : `${n} ${n > 1 ? frMany : frOne}`;

function seenColours(states: Record<LightState, number>, locale: Locale): string[] {
  return [
    states.RED && (locale === "en" ? "red" : "rouge"),
    states.AMBER && (locale === "en" ? "amber" : "orange"),
    states.GREEN && (locale === "en" ? "green" : "vert"),
  ].filter(Boolean) as string[];
}

export function RoiEditorPanel({
  cameras,
  selectedCameraId,
  onSelectCamera,
  onRefresh,
}: {
  cameras: CameraInfo[];
  selectedCameraId: string;
  onSelectCamera: (cameraId: string) => void;
  onRefresh: () => void;
}) {
  const { tr } = useI18n();
  const camera = cameras.find((c) => String(c.id) === selectedCameraId) ?? cameras[0];
  // Open on the infraction this camera already has zones for.
  const [kind, setKind] = useState<Kind>(() =>
    readWrongWay(camera?.roi_config).line && !readZones(camera?.roi_config).line ? "WRONG_WAY" : "RED_LIGHT"
  );
  if (!camera) return <Notice>{tr("Aucune caméra disponible pour le réglage.", "No camera available for zone setup.")}</Notice>;
  return (
    <>
      <Tabs value={kind} onValueChange={(next) => setKind(next as Kind)} className="mb-4">
        <TabsList aria-label={tr("Infraction à régler", "Violation to configure")}>
          {KIND_KEYS.map((value) => (
            <TabsTab key={value} value={value}>
              {getKindConfig(value, tr).tab}
            </TabsTab>
          ))}
        </TabsList>
      </Tabs>
      {/* A new camera or infraction starts from its own settings. */}
      <RoiEditor
        key={`${camera.id}-${kind}`}
        kind={kind}
        camera={camera}
        cameras={cameras}
        onSelectCamera={onSelectCamera}
        onRefresh={onRefresh}
      />
    </>
  );
}

function RoiEditor({
  kind,
  camera,
  cameras,
  onSelectCamera,
  onRefresh,
}: {
  kind: Kind;
  camera: CameraInfo;
  cameras: CameraInfo[];
  onSelectCamera: (cameraId: string) => void;
  onRefresh: () => void;
}) {
  const { tr } = useI18n();
  const text = getKindConfig(kind, tr);
  const isRedLight = kind === "RED_LIGHT";
  const queryClient = useQueryClient();
  const canEdit = hasPermission(getStoredUser(), "cameras:manage");
  const state = useCalibration(camera.id, canEdit);
  const calibration = state.data?.calibration ?? null;
  const sources = (state.data?.sources ?? []).map((opt) => ({
    ...opt,
    label: opt.label === "Flux en direct" ? tr("Flux en direct", "Live stream") : opt.label,
  }));
  const busy = isBusy(state.data);
  const turnedOff = useInfractionTypes().data?.some((type) => type.code === kind && !type.is_active) ?? false;

  const [zones, setZones] = useState<Zones>(() => text.read(camera.roi_config));
  const [enabled, setEnabled] = useState(
    () => camera.infraction_types.some((type) => type.code === kind) || !text.read(camera.roi_config).line
  );
  const [source, setSource] = useState("");
  const [ownImage, setOwnImage] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [suggestion, setSuggestion] = useState<CalibrationResult | null>(null);
  const [test, setTest] = useState<{ zones: string; result: CalibrationResult } | null>(null);
  const [failure, setFailure] = useState("");
  // The request made from this screen; an older one must not change the zones.
  const pending = useRef<{ id: string; zones: string } | null>(null);
  const waitingSince = useRef(0);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!calibration || calibration.id !== pending.current?.id) return;
    if (calibration.status === "DONE") {
      const { result } = calibration;
      if (calibration.mode === "SUGGEST") {
        setSuggestion(result);
        setZones((current) => ({
          box: isRedLight ? result.lights?.[0]?.box ?? current.box : null,
          line: result.line?.stop_line ?? current.line,
          direction: result.line?.crossing_direction ?? current.direction,
        }));
      } else {
        setTest({ zones: pending.current.zones, result });
      }
      pending.current = null;
    } else if (calibration.status === "FAILED") {
      setFailure(calibration.error);
      pending.current = null;
    }
  }, [calibration, isRedLight]);

  useEffect(() => {
    if (calibration?.status !== "PENDING") {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), Math.max(0, 15_000 - (Date.now() - waitingSince.current)));
    return () => clearTimeout(timer);
  }, [calibration?.id, calibration?.status]);

  async function ask(mode: "SUGGEST" | "TEST") {
    setAsking(true);
    setFailure("");
    if (mode === "SUGGEST") setSuggestion(null);
    setTest(null);
    try {
      const next = await send<CalibrationState>("POST", `/cameras/${camera.id}/calibration/`, {
        mode,
        source: source || undefined,
        roi_config: text.write(zones),
      });
      pending.current = { id: next.calibration!.id, zones: JSON.stringify(zones) };
      waitingSince.current = Date.now();
      setOwnImage(null);
      queryClient.setQueryData(calibrationKey(camera.id), next);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : tr("La demande n'a pas pu être envoyée.", "The request could not be sent."));
    } finally {
      setAsking(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      const codes = camera.infraction_types.map((type) => type.code).filter((code) => code !== kind);
      // The zones of the other infraction stay as they are.
      const others = Object.entries(camera.roi_config ?? {}).filter(([key]) => !(text.keys as readonly string[]).includes(key));
      await send("PATCH", `/cameras/${camera.id}/`, {
        roi_config: { ...Object.fromEntries(others), ...text.write(zones) },
        infraction_type_codes: enabled ? [...codes, kind] : codes,
      });
      toast.success(tr("Réglage enregistré", "Settings saved"), {
        description: enabled && !turnedOff
          ? `${camera.code} ${text.savedOn}`
          : `${camera.code} ${text.savedOff}`,
      });
      onRefresh();
    } catch (err) {
      toast.error(tr("Enregistrement impossible", "Unable to save"), {
        description: err instanceof Error ? err.message : tr("Vérifiez les zones tracées.", "Check the drawn zones."),
      });
    } finally {
      setSaving(false);
    }
  }

  function importImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setOwnImage(reader.result);
    };
    reader.readAsDataURL(file);
  }

  const image = ownImage ?? state.data?.image_url ?? camera.live_frame_url;
  const saved = text.read(camera.roi_config);
  const changed =
    JSON.stringify(saved) !== JSON.stringify(zones) ||
    enabled !== camera.infraction_types.some((type) => type.code === kind);
  const tested = test && test.zones === JSON.stringify(zones) ? test.result : null;
  const otherLights = (isRedLight ? suggestion?.lights ?? [] : [])
    .map((light) => light.box)
    .filter((box) => JSON.stringify(box) !== JSON.stringify(zones.box));
  const working = busy || asking;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <div className="overflow-hidden rounded-lg border bg-muted/40">
          {image ? (
            <RoiCanvas
              image={image}
              alt={tr(`Vue de la caméra ${camera.code}`, `Camera ${camera.code} view`)}
              zones={zones}
              onChange={setZones}
              otherLights={otherLights}
              lineLabel={text.lineLabel}
              disabled={!canEdit || working}
            />
          ) : (
            <div className="flex aspect-video flex-col items-center justify-center gap-1 px-6 text-center text-[13px]">
              <p className="font-medium">{tr("Pas encore d'image de cette caméra", "No frame from this camera yet")}</p>
              <p className="max-w-sm text-muted-foreground">
                {canEdit && sources.length === 0 && state.data
                  ? tr(
                      "Ajoutez l'adresse de son flux, analysez une de ses vidéos, ou importez une photo prise par la caméra.",
                      "Add its stream URL, analyze one of its videos, or upload a photo captured by the camera."
                    )
                  : tr(
                      "Lancez la recherche automatique : elle prend une image et place les zones.",
                      "Run auto-detection: it grabs a frame and places the zones."
                    )}
              </p>
            </div>
          )}
        </div>
        {image && canEdit ? (
          <p className="mt-2 text-xs text-muted-foreground">{text.hint}</p>
        ) : null}
      </div>

      <div className="grid gap-5 text-[13px]">
        <SelectField
          name="roi_camera"
          label={tr("Caméra", "Camera")}
          value={String(camera.id)}
          onChange={onSelectCamera}
          options={cameras.map((c) => ({ value: String(c.id), label: `${c.code} — ${c.name}` }))}
        />

        {!canEdit ? (
          <Notice>{tr("Seul un administrateur peut modifier ce réglage.", "Only an administrator can modify these settings.")}</Notice>
        ) : (
          <>
            <Step number={1} title={tr("Trouver les zones", "Find zones")}>
              {sources.length > 1 ? (
                <SelectField
                  name="roi_source"
                  label={tr("Regarder", "Source")}
                  value={source || sources[0].value}
                  onChange={setSource}
                  options={sources}
                  disabled={working}
                />
              ) : null}
              <Button
                variant="primary"
                className="w-full"
                disabled={working || sources.length === 0}
                onClick={() => void ask("SUGGEST")}
              >
                <ScanSearch />
                {busy && calibration?.mode === "SUGGEST"
                  ? tr("Recherche en cours…", "Detecting…")
                  : tr("Trouver automatiquement", "Auto-detect")}
              </Button>
              {suggestion ? <SuggestionSummary result={suggestion} kind={kind} /> : null}
              <label className="flex w-fit cursor-pointer items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 focus-within:underline hover:underline">
                <Upload className="size-3.5" aria-hidden />
                {tr("Importer une photo et placer à la main", "Upload a photo and place manually")}
                <input type="file" accept="image/*" className="sr-only" onChange={importImage} />
              </label>
            </Step>

            {image ? (
              <Step number={2} title={tr("Vérifier et ajuster", "Review and adjust")}>
                <div className="flex flex-wrap gap-2">
                  {zones.box || !isRedLight ? null : (
                    <Button size="sm" disabled={working} onClick={() => setZones({ ...zones, box: DEFAULT_BOX })}>
                      {tr("Placer le feu", "Place traffic light")}
                    </Button>
                  )}
                  {zones.line ? (
                    <Button
                      size="sm"
                      disabled={working || zones.direction === "ANY"}
                      onClick={() =>
                        setZones({ ...zones, direction: zones.direction === "FORWARD" ? "BACKWARD" : "FORWARD" })
                      }
                    >
                      <ArrowLeftRight />
                      {tr("Inverser le sens", "Flip direction")}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={working}
                      onClick={() => setZones({ ...zones, line: DEFAULT_LINE, direction: "BACKWARD" })}
                    >
                      {text.placeLine}
                    </Button>
                  )}
                </div>
                {zones.line && isRedLight ? (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={zones.direction === "ANY"}
                      disabled={working}
                      onCheckedChange={(checked) =>
                        setZones({ ...zones, direction: checked === true ? "ANY" : "BACKWARD" })
                      }
                    />
                    {tr("Compter les deux sens", "Count both directions")}
                  </label>
                ) : null}
                {zones.line && !zones.box && isRedLight ? (
                  <p className="text-xs text-muted-foreground">
                    {tr(
                      "Sans cadre, l'IA cherche le feu à chaque image. Le placer est plus sûr.",
                      "Without a box, the AI searches for the traffic light on every frame. Placing it is more reliable."
                    )}
                  </p>
                ) : null}
              </Step>
            ) : null}

            {zones.line ? (
              <Step number={3} title={tr("Tester", "Test")}>
                <Button className="w-full" disabled={working || sources.length === 0} onClick={() => void ask("TEST")}>
                  <Play />
                  {busy && calibration?.mode === "TEST"
                    ? tr("Test en cours…", "Testing…")
                    : tr("Tester ce réglage", "Test these settings")}
                </Button>
                {tested ? (
                  isRedLight ? <TestSummary result={tested} /> : <WrongWaySummary result={tested} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {tr(
                      "30 secondes de circulation sont analysées. Aucun dossier n'est créé.",
                      "30 seconds of traffic are analyzed. No case is created."
                    )}
                  </p>
                )}
              </Step>
            ) : null}

            <div aria-live="polite" className="grid gap-2 empty:hidden">
              {slow ? (
                <Notice tone="warning">
                  {tr(
                    "L'analyse n'a pas encore commencé : une vidéo est en cours d'analyse, ou le service d'analyse est arrêté.",
                    "Analysis has not started yet: another video is being processed, or the analysis service is stopped."
                  )}
                </Notice>
              ) : null}
              {failure ? <Notice tone="danger">{failure}</Notice> : null}
              {state.error && !state.data ? (
                <Notice tone="danger">{tr("Le réglage n'a pas pu être chargé.", "Settings could not be loaded.")}</Notice>
              ) : null}
            </div>

            <div className="grid gap-3 border-t pt-4">
              <label className="flex items-start gap-2">
                <Checkbox
                  checked={enabled}
                  onCheckedChange={(checked) => setEnabled(checked === true)}
                  className="mt-0.5"
                />
                {text.toggle}
              </label>
              {enabled && turnedOff ? (
                <Notice tone="warning">{text.turnedOff}</Notice>
              ) : null}
              {enabled && !zones.line ? (
                <p className="text-xs text-muted-foreground">{text.noLine}</p>
              ) : null}
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  className="flex-1"
                  disabled={saving || working || !changed}
                  onClick={() => void save()}
                >
                  <Save />
                  {saving
                    ? tr("Enregistrement…", "Saving…")
                    : changed
                    ? tr("Enregistrer", "Save")
                    : tr("Enregistré", "Saved")}
                </Button>
                <Button
                  disabled={saving || working || (!zones.box && !zones.line)}
                  onClick={() => setZones(text.read({}))}
                >
                  {tr("Effacer", "Clear")}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-2.5">
      <h3 className="font-semibold">
        {number}. {title}
      </h3>
      {children}
    </section>
  );
}

function movingMessage(tr: (fr: string, en: string) => string) {
  return tr(
    "La caméra bouge : les zones ne resteront pas en place. Fixez-la, puis recommencez.",
    "The camera is moving: zones will not stay aligned. Stabilize it and try again."
  );
}

function SuggestionSummary({ result, kind }: { result: CalibrationResult; kind: Kind }) {
  const { locale, tr } = useI18n();
  if (result.camera_moves) return <Notice tone="danger">{movingMessage(tr)}</Notice>;
  if (kind === "WRONG_WAY") {
    return result.line ? (
      <Notice tone="warning">
        {tr(
          "Ligne placée, avec la flèche dans le sens suivi par la plupart des véhicules. Vérifiez que c'est bien le sens autorisé.",
          "Line placed with the arrow pointing in the direction taken by most vehicles. Verify this is the allowed direction."
        )}
      </Notice>
    ) : (
      <Notice>
        {tr(
          "Pas assez de véhicules pour deviner la ligne. Placez-la à la main.",
          "Not enough vehicles to infer the line. Place it manually."
        )}
      </Notice>
    );
  }
  const lights = result.lights ?? [];
  const colours = lights[0] ? seenColours(lights[0].states, locale) : [];
  return (
    <ul className="grid gap-1.5 rounded-lg bg-muted/60 px-3 py-2.5 leading-5">
      <li>
        <strong className="font-medium">{tr("Feu : ", "Traffic light: ")}</strong>
        {lights.length === 0
          ? tr("introuvable. Placez-le à la main.", "not found. Place it manually.")
          : tr(
              `trouvé${colours.length ? `, vu au ${colours.join(", au ")}` : ""}.${
                lights.length > 1 ? " D'autres feux sont en pointillés : cliquez pour en choisir un." : ""
              }`,
              `found${colours.length ? `, seen ${colours.join(", ")}` : ""}.${
                lights.length > 1 ? " Other lights are shown dashed: click one to select it." : ""
              }`
            )}
      </li>
      <li>
        <strong className="font-medium">{tr("Ligne : ", "Line: ")}</strong>
        {!result.line
          ? tr("pas assez de véhicules pour la deviner. Placez-la à la main.", "not enough vehicles to infer it. Place it manually.")
          : result.line.basis === "stopped"
            ? tr("placée devant les véhicules arrêtés au rouge.", "placed ahead of vehicles stopped at red.")
            : tr("approximative, glissez-la sur la vraie ligne d'arrêt.", "approximate — drag it onto the actual stop line.")}
      </li>
    </ul>
  );
}

function TestSummary({ result }: { result: CalibrationResult }) {
  const { locale, tr } = useI18n();
  const states = result.states ?? { RED: 0, AMBER: 0, GREEN: 0, UNKNOWN: 0 };
  const total = states.RED + states.AMBER + states.GREEN + states.UNKNOWN || 1;
  const colours = seenColours(states, locale);
  const crossed = result.crossed ?? 0;
  const onRed = result.crossed_on_red ?? 0;

  let tone: "ok" | "warning" | "danger" = "ok";
  let message = tr(
    `Le réglage fonctionne : ${plural(locale, crossed, "véhicule a franchi", "véhicules ont franchi", "vehicle crossed", "vehicles crossed")} la ligne, dont ${onRed} au rouge.`,
    `Settings working: ${plural(locale, crossed, "véhicule a franchi", "véhicules ont franchi", "vehicle crossed", "vehicles crossed")} the line, including ${onRed} on red.`
  );
  if (result.camera_moves) {
    tone = "danger";
    message = movingMessage(tr);
  } else if (states.UNKNOWN / total > 0.5) {
    tone = "danger";
    message = tr(
      "Le feu n'est pas lisible. Resserrez le cadre rouge autour des trois lampes.",
      "The traffic light is unreadable. Tighten the red box around the three lamps."
    );
  } else if (crossed === 0) {
    tone = "warning";
    message = result.vehicles
      ? tr(
          `Aucun des ${result.vehicles} véhicules vus n'a franchi la ligne. Vérifiez sa place et le sens de la flèche.`,
          `None of the ${result.vehicles} vehicles seen crossed the line. Check its position and arrow direction.`
        )
      : tr(
          "Aucun véhicule n'est passé pendant le test. Recommencez quand il y a de la circulation.",
          "No vehicles passed during the test. Try again when there is traffic."
        );
  } else if (colours.length === 1) {
    tone = "warning";
    message = tr(
      `La ligne fonctionne, mais seul le ${colours[0]} a été vu. Refaites le test pour voir le feu changer.`,
      `The line works, but only ${colours[0]} was observed. Run the test again to see the light change.`
    );
  }

  return (
    <div className="grid gap-2">
      <div
        role="img"
        aria-label={tr(
          `Couleur du feu pendant le test : ${colours.join(", ") || "illisible"}`,
          `Traffic light color during test: ${colours.join(", ") || "unreadable"}`
        )}
        className="flex h-2.5 overflow-hidden rounded-full"
      >
        {[...(result.timeline ?? "")].map((letter, index) => (
          <span key={index} className={cn("flex-1", COLOURS[letter]?.className)} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {tr(`Couleur lue sur le feu pendant ${result.seconds} s`, `Light color detected over ${result.seconds}s`)}
      </p>
      <Notice tone={tone}>{message}</Notice>
    </div>
  );
}

function WrongWaySummary({ result }: { result: CalibrationResult }) {
  const { locale, tr } = useI18n();
  const right = result.right_way ?? 0;
  const wrong = result.wrong_way ?? 0;
  if (result.camera_moves) return <Notice tone="danger">{movingMessage(tr)}</Notice>;
  if (right + wrong === 0) {
    return (
      <Notice tone="warning">
        {result.vehicles
          ? tr(
              `Aucun des ${result.vehicles} véhicules vus n'a franchi la ligne. Vérifiez sa place.`,
              `None of the ${result.vehicles} vehicles seen crossed the line. Check its position.`
            )
          : tr(
              "Aucun véhicule n'est passé pendant le test. Recommencez quand il y a de la circulation.",
              "No vehicles passed during the test. Try again when there is traffic."
            )}
      </Notice>
    );
  }
  const counted = tr(
    `${plural(locale, right, "véhicule", "véhicules", "vehicle", "vehicles")} dans le bon sens, ${wrong} en sens interdit.`,
    `${plural(locale, right, "véhicule", "véhicules", "vehicle", "vehicles")} going the right way, ${wrong} wrong-way.`
  );
  return wrong > right ? (
    <Notice tone="danger">
      {counted}{" "}
      {tr(
        "La flèche est peut-être à l'envers, ou la ligne touche des voies de sens contraire.",
        "The arrow may be reversed, or the line touches opposing lanes."
      )}
    </Notice>
  ) : (
    <Notice tone="ok">
      {tr("Le réglage fonctionne :", "Settings working:")} {counted}
    </Notice>
  );
}
