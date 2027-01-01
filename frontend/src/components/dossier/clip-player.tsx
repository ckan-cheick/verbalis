"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { HoverZoom } from "@/components/dossier/hover-zoom";
import { useI18n } from "@/components/i18n-provider";
import { Button } from "@/components/keyframery/button";
import { SegmentedControl, SegmentedControlItem } from "@/components/keyframery/segmented-control";
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@/components/keyframery/slider";
import type { Locale } from "@/lib/i18n";

const seconds = (value: number, locale: Locale) =>
  locale === "en" ? `${value.toFixed(2)}s` : `${value.toFixed(2).replace(".", ",")} s`;

/** The clip around the event, read image by image. */
export function ClipPlayer({ src, fps, before, after }: { src: string; fps: number; before: number; after: number }) {
  const { locale, tr } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState("1");
  const frame = 1 / fps;

  function seek(target: number) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(video.duration || 0, target));
    setTime(video.currentTime);
  }

  function step(images: number) {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    seek(video.currentTime + images * frame);
  }

  function toggle() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      // These controls already use the same keys.
      const busy = 'input, textarea, select, [role="tab"], [role="radio"], [role="slider"], [role="combobox"], [role="listbox"], [role="menu"], [role="dialog"]';
      if (event.ctrlKey || event.metaKey || event.altKey || target.closest?.(busy)) return;
      if (event.code === "Space" && !target.closest?.("button, a")) {
        event.preventDefault();
        toggle();
      } else if (event.code === "ArrowRight" || event.code === "ArrowLeft") {
        event.preventDefault();
        step(event.code === "ArrowRight" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div>
      <HoverZoom>
        <video
          ref={videoRef}
          src={src}
          className="aspect-video max-h-[460px] w-full bg-black"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => {
            setDuration(event.currentTarget.duration || 0);
            event.currentTarget.playbackRate = Number(rate);
          }}
          playsInline
          preload="auto"
        />
      </HoverZoom>

      <div className="mt-3">
        <Slider value={Math.min(time, duration || 1)} onValueChange={(next) => seek(Number(next))} min={0} max={duration || 1} step={0.01}>
          <SliderControl>
            <SliderTrack>
              <SliderIndicator />
              <SliderThumb aria-label={tr("Position dans l'extrait", "Position in clip")} />
            </SliderTrack>
          </SliderControl>
        </Slider>
        <div className="mt-1 flex justify-between px-2 text-xs text-muted-foreground tabular-nums">
          <span>{tr(`${seconds(before, locale)} avant`, `${seconds(before, locale)} before`)}</span>
          <span className="text-foreground">
            {tr(
              `Image ${Math.round(time * fps)}, ${seconds(time, locale)} sur ${seconds(duration, locale)}`,
              `Frame ${Math.round(time * fps)}, ${seconds(time, locale)} of ${seconds(duration, locale)}`
            )}
          </span>
          <span>{tr(`${seconds(after, locale)} après`, `${seconds(after, locale)} after`)}</span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <Button size="icon" aria-label={tr("Image précédente", "Previous frame")} onClick={() => step(-1)}>
            <ChevronLeft />
          </Button>
          <Button onClick={toggle} className="min-w-24">
            {playing ? <Pause /> : <Play />}
            {playing ? tr("Pause", "Pause") : tr("Lecture", "Play")}
          </Button>
          <Button size="icon" aria-label={tr("Image suivante", "Next frame")} onClick={() => step(1)}>
            <ChevronRight />
          </Button>
          <span className="ml-2 text-xs text-muted-foreground max-md:hidden">
            {tr("Clavier : espace, ← et →", "Keyboard: Space, ← and →")}
          </span>
        </div>
        <SegmentedControl
          aria-label={tr("Vitesse de lecture", "Playback speed")}
          value={rate}
          onValueChange={(next) => {
            if (!next) return;
            setRate(next);
            if (videoRef.current) videoRef.current.playbackRate = Number(next);
          }}
        >
          <SegmentedControlItem value="0.25">{locale === "en" ? "0.25×" : "0,25×"}</SegmentedControlItem>
          <SegmentedControlItem value="0.5">{locale === "en" ? "0.5×" : "0,5×"}</SegmentedControlItem>
          <SegmentedControlItem value="1">1×</SegmentedControlItem>
        </SegmentedControl>
      </div>
    </div>
  );
}
