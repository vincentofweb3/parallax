#!/usr/bin/env bash
# Shared helpers for the Parallax scripts. Source this file; do not run it.
#
# Every write goes through `stellar` (the Stellar CLI). Keys live in the
# CLI's own key store, never in this repository.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NETWORK="${PARALLAX_NETWORK:-testnet}"
DEPLOYER="${PARALLAX_DEPLOYER:-parallax-deployer}"
ATTACKER="${PARALLAX_ATTACKER:-parallax-attacker}"
WASM_DIR="$ROOT/wasm"
OUT="$ROOT/deployments/$NETWORK.json"
LOG_DIR="$ROOT/deployments/logs"
mkdir -p "$LOG_DIR"

if [ -t 1 ]; then BOLD=$'\e[1m'; DIM=$'\e[2m'; TEAL=$'\e[36m'; AMBER=$'\e[33m'; RED=$'\e[31m'; RESET=$'\e[0m'
else BOLD=""; DIM=""; TEAL=""; AMBER=""; RED=""; RESET=""; fi

say()  { printf '%s▸%s %s\n' "$TEAL" "$RESET" "$*" >&2; }
warn() { printf '%s!%s %s\n' "$AMBER" "$RESET" "$*" >&2; }
die()  { printf '%s✗%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required (see README: Prerequisites)"; }

# Create and fund a testnet identity if it does not exist yet.
ensure_identity() {
  local name="$1"
  if ! stellar keys address "$name" >/dev/null 2>&1; then
    say "Creating testnet identity $name"
    stellar keys generate "$name" --network "$NETWORK" --fund >/dev/null
  else
    stellar keys fund "$name" --network "$NETWORK" >/dev/null 2>&1 || true
  fi
  stellar keys address "$name"
}

# The last 64-hex transaction hash in a CLI log file.
tx_hash() { grep -oE '[0-9a-f]{64}' "$1" | tail -1 || true; }

# invoke <log-name> <contract> <source> <fn> [args...]
# Sends a transaction. Prints the return value; the log keeps the hash.
invoke() {
  local name="$1" id="$2" src="$3"; shift 3
  stellar contract invoke --id "$id" --source "$src" --network "$NETWORK" --send=yes --auto-sign \
    -- "$@" 2>"$LOG_DIR/$name.log"
}

# view <contract> <fn> [args...]: simulate only, costs nothing.
view() {
  local id="$1"; shift
  stellar contract invoke --id "$id" --source "$DEPLOYER" --network "$NETWORK" --send=no -- "$@" 2>/dev/null
}

# try_invoke <log-name> <contract> <source> <fn> [args...]
# Like invoke, but a failure is expected and recorded instead of fatal.
# Prints "ok" or the contract error number.
try_invoke() {
  local name="$1"
  if invoke "$@" >/dev/null; then echo ok; else
    grep -oE 'Error\(Contract, #[0-9]+\)' "$LOG_DIR/$name.log" | head -1 | grep -oE '[0-9]+' || echo failed
  fi
}

# prepare <name> <contract> <source> <fn> [args...]
# Build and simulate a call that would be accepted, and keep the unsigned
# transaction for `refused` below. Sends nothing.
prepare() {
  local name="$1" id="$2" src="$3"; shift 3
  stellar contract invoke --id "$id" --source "$src" --network "$NETWORK" --build-only -- "$@" 2>"$LOG_DIR/$name.log" \
    | stellar tx simulate --source-account "$src" --network "$NETWORK" >"$LOG_DIR/$name.xdr" 2>>"$LOG_DIR/$name.log" \
    || die "couldn't prepare $name, see $LOG_DIR/$name.log"
}

# refused <name> <source> <jq filter>
# Put a refusal on the ledger. The CLI won't send a call that fails in
# simulation, so a refused borrow would leave no trace to check. This takes
# the transaction `prepare` made, changes it with a jq filter (for example a
# larger amount), then signs and sends it. Validators run it, the contract
# refuses, and the failed transaction stays on the ledger for anyone to open.
# Succeeds only if the transaction really was recorded as failed.
refused() {
  local name="$1" src="$2" change="$3" signed hash
  signed="$(stellar tx decode <"$LOG_DIR/$name.xdr" | jq -c "$change" | stellar tx encode \
    | stellar tx sign --sign-with-key "$src" --network "$NETWORK" 2>/dev/null)"
  hash="$(stellar tx hash --network "$NETWORK" <<<"$signed")"
  stellar tx send --network "$NETWORK" <<<"$signed" >"$LOG_DIR/$name.log" 2>&1 || true
  stellar tx fetch result --hash "$hash" --network "$NETWORK" 2>/dev/null | jq -e '.result.tx_failed' >/dev/null \
    || die "$name was expected to fail on the ledger and didn't, see $LOG_DIR/$name.log"
  echo "$hash" >>"$LOG_DIR/$name.log" # where tx_hash looks
}

# jq filter: every amount of $1 in the transaction becomes $2.
amount_to() { printf 'walk(if type == "object" and .i128 == "%s" then .i128 = "%s" else . end)' "$1" "$2"; }
# jq filter: call function $2 where the transaction calls $1.
call_instead() { printf 'walk(if type == "object" and .function_name == "%s" then .function_name = "%s" else . end)' "$1" "$2"; }

# Upload a wasm and print its hash.
upload() {
  stellar contract upload --wasm "$WASM_DIR/$1.wasm" --source "$DEPLOYER" --network "$NETWORK" 2>"$LOG_DIR/upload-$1.log"
}

# JSON helpers for CLI arguments.
asset_other()   { printf '{"Other":"%s"}' "$1"; }
asset_stellar() { printf '{"Stellar":"%s"}' "$1"; }
