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
import { cn } from "@/lib/utils";

type Kind = "RED_LIGHT" | "WRONG_WAY";

/** What changes between the two infractions that need zones. */
const KINDS = {
  RED_LIGHT: {
    tab: "Feu rouge",
    keys: ["traffic_light_box", "stop_line", "crossing_direction"],
    read: readZones,
    write: writeZones,
    hint: "Glissez le cadre rouge sur le feu et la ligne jaune sur la ligne d'arrêt. La flèche montre où vont les véhicules.",
    lineLabel: "Ligne d'arrêt",
    placeLine: "Placer la ligne d'arrêt",
    toggle: "Signaler les feux rouges franchis sur cette caméra",
    noLine: "Sans ligne d'arrêt, rien ne sera signalé.",
    turnedOff: "L'infraction « feu rouge » est désactivée : réactivez-la dans Administration, Infractions.",
    savedOn: "signale maintenant les feux rouges franchis.",
    savedOff: "ne signale pas les feux rouges.",
  },
  WRONG_WAY: {
    tab: "Sens interdit",
    keys: ["wrong_way_line", "allowed_direction"],
    read: readWrongWay,
    write: writeWrongWay,
    hint: "Placez la ligne en travers des voies qui vont toutes dans le même sens, sans toucher les autres. La flèche montre le sens autorisé.",
    lineLabel: "Ligne du sens interdit",
    placeLine: "Placer la ligne",
    toggle: "Signaler les véhicules en sens interdit sur cette caméra",
    noLine: "Sans ligne, rien ne sera signalé.",
    turnedOff: "L'infraction « sens interdit » est désactivée : réactivez-la dans Administration, Infractions.",
    savedOn: "signale maintenant les véhicules en sens interdit.",
    savedOff: "ne signale pas les véhicules en sens interdit.",
  },
} as const;

const DEFAULT_BOX: Box = [0.46, 0.08, 0.52, 0.28];
const DEFAULT_LINE: Zones["line"] = [
  [0.2, 0.65],
  [0.8, 0.65],
];

const COLOURS: Record<string, { label: string; className: string }> = {
  R: { label: "rouge", className: "bg-red-500" },
  A: { label: "orange", className: "bg-amber-400" },
  G: { label: "vert", className: "bg-green-500" },
  U: { label: "illisible", className: "bg-muted-foreground/30" },
};

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function seenColours(states: Record<LightState, number>): string[] {
  return [states.RED && "rouge", states.AMBER && "orange", states.GREEN && "vert"].filter(Boolean) as string[];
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
  const camera = cameras.find((c) => String(c.id) === selectedCameraId) ?? cameras[0];
  // Open on the infraction this camera already has zones for.
  const [kind, setKind] = useState<Kind>(() =>
    readWrongWay(camera?.roi_config).line && !readZones(camera?.roi_config).line ? "WRONG_WAY" : "RED_LIGHT"
  );
  if (!camera) return <Notice>Aucune caméra disponible pour le réglage.</Notice>;
  return (
    <>
      <Tabs value={kind} onValueChange={(next) => setKind(next as Kind)} className="mb-4">
        <TabsList aria-label="Infraction à régler">
          {(Object.keys(KINDS) as Kind[]).map((value) => (
            <TabsTab key={value} value={value}>
              {KINDS[value].tab}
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
  const text = KINDS[kind];
  const isRedLight = kind === "RED_LIGHT";
  const queryClient = useQueryClient();
  const canEdit = hasPermission(getStoredUser(), "cameras:manage");
  const state = useCalibration(camera.id, canEdit);
  const calibration = state.data?.calibration ?? null;
  const sources = state.data?.sources ?? [];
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
      setFailure(err instanceof Error ? err.message : "La demande n'a pas pu être envoyée.");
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
      toast.success("Réglage enregistré", {
        description: enabled && !turnedOff
          ? `${camera.code} ${text.savedOn}`
          : `${camera.code} ${text.savedOff}`,
      });
      onRefresh();
    } catch (err) {
      toast.error("Enregistrement impossible", {
        description: err instanceof Error ? err.message : "Vérifiez les zones tracées.",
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
              alt={`Vue de la caméra ${camera.code}`}
              zones={zones}
              onChange={setZones}
              otherLights={otherLights}
              lineLabel={text.lineLabel}
              disabled={!canEdit || working}
            />
          ) : (
            <div className="flex aspect-video flex-col items-center justify-center gap-1 px-6 text-center text-[13px]">
              <p className="font-medium">Pas encore d&apos;image de cette caméra</p>
              <p className="max-w-sm text-muted-foreground">
                {canEdit && sources.length === 0 && state.data
                  ? "Ajoutez l'adresse de son flux, analysez une de ses vidéos, ou importez une photo prise par la caméra."
                  : "Lancez la recherche automatique : elle prend une image et place les zones."}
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
          label="Caméra"
          value={String(camera.id)}
          onChange={onSelectCamera}
          options={cameras.map((c) => ({ value: String(c.id), label: `${c.code} — ${c.name}` }))}
        />

        {!canEdit ? (
          <Notice>Seul un administrateur peut modifier ce réglage.</Notice>
        ) : (
          <>
            <Step number={1} title="Trouver les zones">
              {sources.length > 1 ? (
                <SelectField
                  name="roi_source"
                  label="Regarder"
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
                {busy && calibration?.mode === "SUGGEST" ? "Recherche en cours…" : "Trouver automatiquement"}
              </Button>
              {suggestion ? <SuggestionSummary result={suggestion} kind={kind} /> : null}
              <label className="flex w-fit cursor-pointer items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 focus-within:underline hover:underline">
                <Upload className="size-3.5" aria-hidden />
                Importer une photo et placer à la main
                <input type="file" accept="image/*" className="sr-only" onChange={importImage} />
              </label>
            </Step>

            {image ? (
              <Step number={2} title="Vérifier et ajuster">
                <div className="flex flex-wrap gap-2">
                  {zones.box || !isRedLight ? null : (
                    <Button size="sm" disabled={working} onClick={() => setZones({ ...zones, box: DEFAULT_BOX })}>
                      Placer le feu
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
                      Inverser le sens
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
                    Compter les deux sens
                  </label>
                ) : null}
                {zones.line && !zones.box && isRedLight ? (
                  <p className="text-xs text-muted-foreground">
                    Sans cadre, l&apos;IA cherche le feu à chaque image. Le placer est plus sûr.
                  </p>
                ) : null}
              </Step>
            ) : null}

            {zones.line ? (
              <Step number={3} title="Tester">
                <Button className="w-full" disabled={working || sources.length === 0} onClick={() => void ask("TEST")}>
                  <Play />
                  {busy && calibration?.mode === "TEST" ? "Test en cours…" : "Tester ce réglage"}
                </Button>
                {tested ? (
                  isRedLight ? <TestSummary result={tested} /> : <WrongWaySummary result={tested} />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    30 secondes de circulation sont analysées. Aucun dossier n&apos;est créé.
                  </p>
                )}
              </Step>
            ) : null}

            <div aria-live="polite" className="grid gap-2 empty:hidden">
              {slow ? (
                <Notice tone="warning">
                  L&apos;analyse n&apos;a pas encore commencé : une vidéo est en cours d&apos;analyse, ou le service d&apos;analyse est arrêté.
                </Notice>
              ) : null}
              {failure ? <Notice tone="danger">{failure}</Notice> : null}
              {state.error && !state.data ? <Notice tone="danger">Le réglage n&apos;a pas pu être chargé.</Notice> : null}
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
                  {saving ? "Enregistrement…" : changed ? "Enregistrer" : "Enregistré"}
                </Button>
                <Button
                  disabled={saving || working || (!zones.box && !zones.line)}
                  onClick={() => setZones(text.read({}))}
                >
                  Effacer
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

const MOVING = "La caméra bouge : les zones ne resteront pas en place. Fixez-la, puis recommencez.";

function SuggestionSummary({ result, kind }: { result: CalibrationResult; kind: Kind }) {
  if (result.camera_moves) return <Notice tone="danger">{MOVING}</Notice>;
  if (kind === "WRONG_WAY") {
    return result.line ? (
      <Notice tone="warning">
        Ligne placée, avec la flèche dans le sens suivi par la plupart des véhicules. Vérifiez que c&apos;est bien le sens autorisé.
      </Notice>
    ) : (
      <Notice>Pas assez de véhicules pour deviner la ligne. Placez-la à la main.</Notice>
    );
  }
  const lights = result.lights ?? [];
  const colours = lights[0] ? seenColours(lights[0].states) : [];
  return (
    <ul className="grid gap-1.5 rounded-lg bg-muted/60 px-3 py-2.5 leading-5">
      <li>
        <strong className="font-medium">Feu : </strong>
        {lights.length === 0
          ? "introuvable. Placez-le à la main."
          : `trouvé${colours.length ? `, vu au ${colours.join(", au ")}` : ""}.${
              lights.length > 1 ? " D'autres feux sont en pointillés : cliquez pour en choisir un." : ""
            }`}
      </li>
      <li>
        <strong className="font-medium">Ligne : </strong>
        {!result.line
          ? "pas assez de véhicules pour la deviner. Placez-la à la main."
          : result.line.basis === "stopped"
            ? "placée devant les véhicules arrêtés au rouge."
            : "approximative, glissez-la sur la vraie ligne d'arrêt."}
      </li>
    </ul>
  );
}

function TestSummary({ result }: { result: CalibrationResult }) {
  const states = result.states ?? { RED: 0, AMBER: 0, GREEN: 0, UNKNOWN: 0 };
  const total = states.RED + states.AMBER + states.GREEN + states.UNKNOWN || 1;
  const colours = seenColours(states);
  const crossed = result.crossed ?? 0;
  const onRed = result.crossed_on_red ?? 0;

  let tone: "ok" | "warning" | "danger" = "ok";
  let message = `Le réglage fonctionne : ${plural(crossed, "véhicule a franchi", "véhicules ont franchi")} la ligne, dont ${onRed} au rouge.`;
  if (result.camera_moves) {
    tone = "danger";
    message = MOVING;
  } else if (states.UNKNOWN / total > 0.5) {
    tone = "danger";
    message = "Le feu n'est pas lisible. Resserrez le cadre rouge autour des trois lampes.";
  } else if (crossed === 0) {
    tone = "warning";
    message = result.vehicles
      ? `Aucun des ${result.vehicles} véhicules vus n'a franchi la ligne. Vérifiez sa place et le sens de la flèche.`
      : "Aucun véhicule n'est passé pendant le test. Recommencez quand il y a de la circulation.";
  } else if (colours.length === 1) {
    tone = "warning";
    message = `La ligne fonctionne, mais seul le ${colours[0]} a été vu. Refaites le test pour voir le feu changer.`;
  }

  return (
    <div className="grid gap-2">
      <div
        role="img"
        aria-label={`Couleur du feu pendant le test : ${colours.join(", ") || "illisible"}`}
        className="flex h-2.5 overflow-hidden rounded-full"
      >
        {[...(result.timeline ?? "")].map((letter, index) => (
          <span key={index} className={cn("flex-1", COLOURS[letter]?.className)} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Couleur lue sur le feu pendant {result.seconds} s</p>
      <Notice tone={tone}>{message}</Notice>
    </div>
  );
}

function WrongWaySummary({ result }: { result: CalibrationResult }) {
  const right = result.right_way ?? 0;
  const wrong = result.wrong_way ?? 0;
  if (result.camera_moves) return <Notice tone="danger">{MOVING}</Notice>;
  if (right + wrong === 0) {
    return (
      <Notice tone="warning">
        {result.vehicles
          ? `Aucun des ${result.vehicles} véhicules vus n'a franchi la ligne. Vérifiez sa place.`
          : "Aucun véhicule n'est passé pendant le test. Recommencez quand il y a de la circulation."}
      </Notice>
    );
  }
  const counted = `${plural(right, "véhicule", "véhicules")} dans le bon sens, ${wrong} en sens interdit.`;
  return wrong > right ? (
    <Notice tone="danger">
      {counted} La flèche est peut-être à l&apos;envers, ou la ligne touche des voies de sens contraire.
    </Notice>
  ) : (
    <Notice tone="ok">Le réglage fonctionne : {counted}</Notice>
  );
}
