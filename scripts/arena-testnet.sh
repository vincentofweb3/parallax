#!/usr/bin/env bash
# Deploy the arena, the contract behind the app's "Be the liar" page.
#
#   ./scripts/arena-testnet.sh     (run by deploy-testnet.sh, or on its own
#                                   after it)
#
# The arena deploys a private guard, three feeds and two pools for each
# visitor, from the wasm hashes below, and pays for every round from a
# treasury of DUSTRY and DUSDC, demo tokens with no value. The address goes
# into deployments/testnet.json (.arena).

source "$(dirname "$0")/lib.sh"
need stellar; need jq
[ -f "$OUT" ] || die "run ./scripts/deploy-testnet.sh first"
[ -f "$WASM_DIR/arena.wasm" ] || die "build first: stellar contract build --out-dir wasm"

ADMIN="$(ensure_identity "$DEPLOYER")"
say "Uploading wasm"
PX_HASH="$(upload parallax)"
MOCK_HASH="$(upload mock_oracle)"
LEND_HASH="$(upload mini_lend)"
ARENA_HASH="$(upload arena)"

demo_token() { # code
  stellar contract asset deploy --asset "$1:$ADMIN" --source "$DEPLOYER" --network "$NETWORK" \
    2>"$LOG_DIR/arena-asset-$1.log" || stellar contract id asset --asset "$1:$ADMIN" --network "$NETWORK"
}
DUSTRY="$(demo_token DUSTRY)"; DUSDC="$(demo_token DUSDC)"

say "Deploying the arena"
ARENA="$(stellar contract deploy --wasm-hash "$ARENA_HASH" --source "$DEPLOYER" --network "$NETWORK" \
  --alias parallax-arena 2>"$LOG_DIR/deploy-arena.log" -- \
  --guard "$PX_HASH" --feed "$MOCK_HASH" --pool "$LEND_HASH" --collateral "$DUSTRY" --debt "$DUSDC")"

say "Filling its treasury with demo tokens"
TREASURY=900000000000000000 # 90 billion of each, at 7 decimals
for token in "$DUSTRY" "$DUSDC"; do
  invoke "arena-mint-$token" "$token" "$DEPLOYER" mint --to "$ARENA" --amount "$TREASURY" >/dev/null
done

jq --arg arena "$ARENA" --arg hash "$ARENA_HASH" --arg px "$PX_HASH" \
  --arg ustry "$DUSTRY" --arg usdc "$DUSDC" \
  '.arena = {contract:$arena, wasmHash:$hash, guardWasmHash:$px, collateral:$ustry, debt:$usdc}' \
  "$OUT" >"$OUT.tmp"
mv "$OUT.tmp" "$OUT"
say "Arena: $ARENA"
