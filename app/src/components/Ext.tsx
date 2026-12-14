import type { ReactNode } from "react";

import { explorer, short } from "../lib/network";

/** An external link that opens in a new tab. */
export function Ext({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <a href={to} target="_blank" rel="noreferrer" className={className}>
      {children}
      <span aria-hidden="true"> ↗</span>
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}

export function TxLink({ hash }: { hash: string | null | undefined }) {
  if (!hash) return <span className="muted">no transaction</span>;
  return (
    <Ext to={explorer.tx(hash)} className="mono">
      {short(hash, 4, 4)}
    </Ext>
  );
}

export function ContractLink({ id }: { id: string }) {
  return (
    <Ext to={explorer.contract(id)} className="mono">
      {short(id, 6, 4)}
    </Ext>
  );
}
