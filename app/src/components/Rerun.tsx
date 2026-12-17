import { deployment, explorer, short } from "../lib/network";
import { href } from "../lib/router";
import { Ext } from "./Ext";

/** What to show, matched to the recorded Blend replay by the start of each step's name. */
const ROWS: { step: string; did: string; got: string }[] = [
  {
    step: "Blend pool on one feed: the attacker borrows",
    did: "One feed lies to a pool that trusts it",
    got: "950,000 DUSDC handed over, against about $13,250 of collateral",
  },
  {
    step: "Blend pool on Parallax: the same borrow",
    did: "The same loan from a pool on Parallax",
    got: "Refused. The liar was dropped and the price stayed at $1.06",
  },
  {
    step: "Blend pool on Parallax: an honest",
    did: "An honest loan of 9,000 DUSDC",
    got: "Paid out, while the feed was still lying",
  },
  {
    step: "Blend pool on Parallax stops borrowing",
    did: "Two feeds lie together",
    got: "Nothing lent, because there was no price",
  },
  {
    step: "Parallax won't store $1.25",
    did: "Two feeds settle for a smaller lie, $1.25",
    got: "Not remembered. The third feed disagreed",
  },
];

/** The attack rerun on testnet, each row with the transaction that proves it. */
export function Rerun() {
  const steps = deployment?.blend?.transactions ?? [];
  const rows = ROWS.flatMap((row) => {
    const found = steps.find((s) => s.step.startsWith(row.step));
    return found?.hash ? [{ ...row, hash: found.hash, ok: found.ok }] : [];
  });
  if (rows.length === 0) return null;
  const total = steps.length + (deployment?.replay?.transactions.length ?? 0);

  return (
    <div className="rerun">
      <div className="rerun__intro">
        <h3>We ran it again on Stellar testnet</h3>
        <p>
          Same attack, against the pool code Blend deploys, with demo tokens that have no value. A failed transaction here is
          the pool saying no.
        </p>
      </div>
      <table>
        <thead className="visually-hidden">
          <tr>
            <th scope="col">What we did</th>
            <th scope="col">What happened</th>
            <th scope="col">Transaction</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.step}>
              <th scope="row">{r.did}</th>
              <td>{r.got}</td>
              <td>
                <Ext to={explorer.tx(r.hash)} className="link mono">
                  {short(r.hash, 4, 4)}
                </Ext>
                <span>{r.ok ? "went through" : "failed"}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="rerun__more">
        <a className="link" href={href("replay")}>
          Step through all {total} recorded steps
        </a>
      </p>
    </div>
  );
}
