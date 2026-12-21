import assert from "node:assert/strict";
import { test } from "node:test";

import { compare, fromClient, fromDocs, fromEnum, fromTest } from "./check-errors.mjs";

const RUST = `
pub enum Error {
    NotInitialized = 1,
    /// A comment.
    InvalidConfig = 2,
}`;
const TEST = `const ALL: [Error; 2] = [Error::NotInitialized, Error::InvalidConfig];`;
const TS = `export const PARALLAX_ERRORS: Record<number, string> = {\n  1: "NotInitialized",\n  2: "InvalidConfig",\n};`;
const DOCS = `| Code | Name |\n|---:|---|\n| 1 | \`NotInitialized\` | x |\n| 2 | \`InvalidConfig\` | y |\n`;

const lists = (docs = DOCS, ts = TS) => ({
  contract: fromEnum(RUST),
  test: fromTest(TEST),
  client: fromClient(ts),
  docs: fromDocs(docs),
});

test("reads each list", () => {
  const want = [
    [1, "NotInitialized"],
    [2, "InvalidConfig"],
  ];
  for (const pairs of Object.values(lists())) assert.deepEqual(pairs, want);
});

test("passes when every list matches", () => {
  assert.deepEqual(compare(lists()), []);
});

test("fails when the docs miss a code", () => {
  const problems = compare(lists(DOCS.replace(/^\| 2 .*\n/m, "")));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^docs lists \[1 NotInitialized\]/);
});

test("fails when the client renames a code", () => {
  const problems = compare(lists(DOCS, TS.replace('"InvalidConfig"', '"BadConfig"')));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^client lists/);
});

test("fails when nothing is found in the contract", () => {
  assert.deepEqual(compare({ contract: [], docs: fromDocs(DOCS) }), ["found no error codes in the contract"]);
});
