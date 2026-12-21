#!/usr/bin/env node
// Checks that the guard's error codes are listed the same way everywhere:
// the contract's enum, the test that triggers each one, the TypeScript
// client's table and docs/ERRORS.md. Run from the repository root.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The block of `text` that starts at `start` and ends at the next `end`. */
function block(text, start, end) {
  const i = text.indexOf(start);
  if (i < 0) throw new Error(`can't find ${start}`);
  const j = text.indexOf(end, i + start.length);
  if (j < 0) throw new Error(`can't find the end of ${start}`);
  return text.slice(i + start.length, j);
}

export function fromEnum(rust) {
  return [...block(rust, "pub enum Error {", "}").matchAll(/^\s*([A-Z]\w*)\s*=\s*(\d+),/gm)].map((m) => [
    Number(m[2]),
    m[1],
  ]);
}

export function fromTest(rust) {
  return [...block(rust, "const ALL", "];").matchAll(/Error::([A-Z]\w*)/g)].map((m, i) => [i + 1, m[1]]);
}

export function fromClient(ts) {
  return [...block(ts, "PARALLAX_ERRORS", "};").matchAll(/(\d+):\s*"(\w+)"/g)].map((m) => [Number(m[1]), m[2]]);
}

export function fromDocs(md) {
  return [...md.matchAll(/^\|\s*(\d+)\s*\|\s*`(\w+)`\s*\|/gm)].map((m) => [Number(m[1]), m[2]]);
}

/** Every difference between the contract's list and each other list. */
export function compare(lists) {
  const show = (pairs) => pairs.map(([code, name]) => `${code} ${name}`).join(", ");
  const contract = lists.contract;
  if (contract.length === 0) return ["found no error codes in the contract"];
  const problems = [];
  for (const [where, pairs] of Object.entries(lists)) {
    if (where === "contract") continue;
    if (show(pairs) !== show(contract)) {
      problems.push(`${where} lists [${show(pairs)}]\n  but the contract has [${show(contract)}]`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (path) => readFileSync(path, "utf8");
  const problems = compare({
    contract: fromEnum(read("contracts/parallax/src/errors.rs")),
    "the error test's ALL": fromTest(read("contracts/parallax/src/test/errors.rs")),
    "the client's PARALLAX_ERRORS": fromClient(read("packages/parallax-js/src/types.ts")),
    "docs/ERRORS.md": fromDocs(read("docs/ERRORS.md")),
  });
  if (problems.length) {
    console.error(`Error codes are out of step:\n${problems.map((p) => `- ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Error codes match in the contract, its test, the client and docs/ERRORS.md (${fromEnum(read("contracts/parallax/src/errors.rs")).length} codes).`);
}
