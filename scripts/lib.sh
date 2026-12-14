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

# Upload a wasm and print its hash.
upload() {
  stellar contract upload --wasm "$WASM_DIR/$1.wasm" --source "$DEPLOYER" --network "$NETWORK" 2>"$LOG_DIR/upload-$1.log"
}

# JSON helpers for CLI arguments.
asset_other()   { printf '{"Other":"%s"}' "$1"; }
asset_stellar() { printf '{"Stellar":"%s"}' "$1"; }
