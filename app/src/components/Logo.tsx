export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" className="logo-mark">
      <circle cx="11" cy="14" r="8" stroke="var(--accent)" strokeWidth="1.6" />
      <circle cx="17" cy="14" r="8" stroke="var(--accent)" strokeOpacity=".45" strokeWidth="1.6" />
      <circle cx="14" cy="14" r="2.4" fill="var(--ink)" />
    </svg>
  );
}

export function Logo() {
  return (
    <a href="#/" className="logo" aria-label="Parallax home">
      <LogoMark />
      <span>Parallax</span>
    </a>
  );
}
