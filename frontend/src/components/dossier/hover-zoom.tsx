"use client";

import React, { useRef } from "react";
import { useI18n } from "@/components/i18n-provider";

/** Enlarges the spot under the mouse, without a click, for a picture or a playing video. */
export function HoverZoom({ scale = 2.5, children }: { scale?: number; children: React.ReactNode }) {
  const { tr } = useI18n();
  const contentRef = useRef<HTMLDivElement>(null);

  // Written straight to the style: the mouse moves far more often than React should render.
  function follow(event: React.PointerEvent<HTMLDivElement>) {
    const content = contentRef.current;
    if (!content || event.pointerType === "touch") return; // a finger scrolls the page, and pinches to zoom
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 100;
    const y = ((event.clientY - box.top) / box.height) * 100;
    content.style.transformOrigin = `${x}% ${y}%`;
    content.style.transform = `scale(${scale})`;
  }

  function reset() {
    if (contentRef.current) contentRef.current.style.transform = "";
  }

  return (
    <>
      <div
        className="cursor-zoom-in overflow-hidden rounded-lg"
        onPointerEnter={follow}
        onPointerMove={follow}
        onPointerLeave={reset}
        onPointerCancel={reset}
      >
        <div ref={contentRef} className="transition-transform duration-150 ease-out motion-reduce:transition-none">
          {children}
        </div>
      </div>
      <p className="mt-1.5 hidden text-xs text-muted-foreground [@media(hover:hover)]:block">
        {tr("Passez la souris pour zoomer.", "Hover to zoom.")}
      </p>
    </>
  );
}
