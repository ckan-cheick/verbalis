import type { SVGProps } from "react";

export function GitHubIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
    </svg>
  );
}

export type SignName = "feu" | "sens" | "casque" | "plaque";

/** Pictograms drawn like road signs. */
export function RoadSign({ name, ...props }: { name: SignName } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true" {...props}>
      {name === "sens" ? (
        <>
          <circle cx="32" cy="32" r="31" fill="#fff" />
          <circle cx="32" cy="32" r="28" fill="#c8102e" />
          <rect x="12" y="26" width="40" height="12" fill="#fff" />
        </>
      ) : null}
      {name === "feu" ? (
        <>
          <path d="M32 3 62 57H2Z" fill="#fff" stroke="#c8102e" strokeWidth="5" strokeLinejoin="round" />
          <circle cx="32" cy="25" r="5" fill="#c8102e" />
          <circle cx="32" cy="37" r="5" fill="#eeb211" />
          <circle cx="32" cy="49" r="5" fill="#168a45" />
        </>
      ) : null}
      {name === "casque" ? (
        <>
          <circle cx="32" cy="32" r="31" fill="#fff" />
          <circle cx="32" cy="32" r="28" fill="#0d5ba8" />
          <path d="M15 36c0-11 7.5-19 17.500-19S50 24 50 34c0 3-.4 5.500-1 8H31.500l-4 5H21c-4 0-6-5-6-11Z" fill="#fff" />
          <path d="M31 30h18.600c.6 3 .5 6-.2 8.500H34.500C32 38.500 31 35 31 30Z" fill="#0d5ba8" />
        </>
      ) : null}
      {name === "plaque" ? (
        <>
          <rect x="2" y="14" width="60" height="36" rx="5" fill="#fff" />
          <rect x="5" y="17" width="54" height="30" rx="3" fill="none" stroke="#1a2224" strokeWidth="2" />
          <text x="32" y="37.500" textAnchor="middle" fontFamily="var(--font-overpass-mono)" fontWeight="700" fontSize="12.5" fill="#1a2224">
            AB 412
          </text>
        </>
      ) : null}
    </svg>
  );
}

/** Same plate as in the application. */
export function Plate({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-stretch overflow-hidden rounded-md border border-black/20 bg-white font-data font-bold text-ink ${className}`}>
      <span className="grid place-items-center bg-sign px-1.5 pt-0.5 text-[0.68em] text-white">ML</span>
      <span className="px-2 pt-[0.2em] pb-[0.05em] tracking-wide">{children}</span>
    </span>
  );
}
