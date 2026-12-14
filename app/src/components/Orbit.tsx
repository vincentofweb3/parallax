import type { ReactNode } from "react";

export type OrbitTone = "ok" | "drift" | "muted" | "bad";

export interface OrbitBody {
  label: string;
  /** 0 = closest ring, 1 = widest. Wider means further from the median. */
  distance: number;
  tone: OrbitTone;
  faded?: boolean;
}

/**
 * The orbit motif: each source circles the price. A source that drifts from
 * the median swings out to a wider ring; a stale one fades.
 */
export function Orbit({
  bodies,
  tone,
  children,
  label,
}: {
  bodies: OrbitBody[];
  tone: "ok" | "bad";
  children: ReactNode;
  label: string;
}) {
  return (
    <div className={`orbit orbit--${tone}`} role="img" aria-label={label}>
      {bodies.map((b, i) => {
        const inset = 22 - Math.min(1, Math.max(0, b.distance)) * 22 - i * 3;
        return (
          <div
            key={b.label}
            className={`orbit__ring orbit__ring--${b.tone}${b.faded ? " orbit__ring--faded" : ""}`}
            style={{ inset: `${Math.max(0, inset)}%`, animationDuration: `${22 + i * 8}s`, animationDirection: i % 2 ? "reverse" : "normal" }}
          >
            <span className={`orbit__body orbit__body--${i % 3}`} />
          </div>
        );
      })}
      <div className="orbit__core">
        <div className="orbit__pulse" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}
