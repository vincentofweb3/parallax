#!/usr/bin/env bash
# Re-create the 22 February 2026 oracle attack on Stellar testnet.
#
#   ./scripts/replay-testnet.sh     (run by deploy-testnet.sh, or on its own
#                                    after it to replay again)
#
# The cast, all on testnet and all labelled as demo:
#   - three settable SEP-40 feeds at 14, 8 and 18 decimals. "thin_dex"
#     plays the feed built on a thin market, the other two play independent
#     feeds that keep reporting the real price;
#   - two demo tokens issued by the deployer: DUSTRY (collateral, really
#     worth $1.06) and DUSDC (borrowed, worth $1.00);
#   - a naive pool that trusts thin_dex alone, as the attacked pool did, and
#     a guarded pool that reads Parallax;
#   - an attacker account holding 12,500 DUSTRY (about $13,250).
#
# Every step's transaction hash goes into deployments/testnet.json.

source "$(dirname "$0")/lib.sh"
need stellar; need jq
[ -f "$OUT" ] || die "run ./scripts/deploy-testnet.sh first"

ADMIN="$(ensure_identity "$DEPLOYER")"
EVIL="$(ensure_identity "$ATTACKER")"
MOCK_HASH="$(jq -r .wasmHashes.mock_oracle "$OUT")"
PX_HASH="$(jq -r .wasmHashes.parallax "$OUT")"
LEND_HASH="$(jq -r .wasmHashes.mini_lend "$OUT")"

STEPS='[]'
record() { # step, log name, ok(true/false), note
  local hash; hash="$(tx_hash "$LOG_DIR/$2.log")"
  STEPS="$(jq -c --arg s "$1" --arg h "$hash" --argjson ok "$3" --arg n "$4" \
    '. + [{step:$s, hash:$h, ok:$ok, note:$n}]' <<<"$STEPS")"
  if [ "$3" = true ]; then say "$1"; else warn "$1: $4"; fi
}

deploy() { # alias, wasm hash, constructor args...
  local alias="$1" hash="$2"; shift 2
  stellar contract deploy --wasm-hash "$hash" --source "$DEPLOYER" --network "$NETWORK" \
    --alias "$alias" 2>"$LOG_DIR/deploy-$alias.log" -- "$@"
}

USD="$(asset_other USD)"
say "Deploying three demo feeds"
DEX="$(deploy thin-dex "$MOCK_HASH" --admin "$ADMIN" --base "$USD" --decimals 14 --resolution 300)"
FEED_B="$(deploy feed-b "$MOCK_HASH" --admin "$ADMIN" --base "$USD" --decimals 8 --resolution 300)"
FEED_C="$(deploy feed-c "$MOCK_HASH" --admin "$ADMIN" --base "$USD" --decimals 18 --resolution 300)"

say "Issuing demo tokens"
DUSTRY="$(stellar contract asset deploy --asset "DUSTRY:$ADMIN" --source "$DEPLOYER" --network "$NETWORK" \
  --alias dustry 2>"$LOG_DIR/asset-dustry.log" || stellar contract id asset --asset "DUSTRY:$ADMIN" --network "$NETWORK")"
DUSDC="$(stellar contract asset deploy --asset "DUSDC:$ADMIN" --source "$DEPLOYER" --network "$NETWORK" \
  --alias dusdc 2>"$LOG_DIR/asset-dusdc.log" || stellar contract id asset --asset "DUSDC:$ADMIN" --network "$NETWORK")"
for code in DUSTRY DUSDC; do
  stellar tx new change-trust --source "$ATTACKER" --line "$code:$ADMIN" --network "$NETWORK" \
    >/dev/null 2>"$LOG_DIR/trust-$code.log" || true
done

# Prices, by feed decimals.
p14() { echo "$1" | awk '{printf "%.0f", $1 * 1e14}'; }
p8()  { echo "$1" | awk '{printf "%.0f", $1 * 1e8}'; }
p18() { python3 -c "from decimal import Decimal as D; print(int(D('$1') * 10**18))"; }
set_price() { # feed contract, decimals fn, token, dollars, log
  invoke "$5" "$1" "$DEPLOYER" set_price_now --asset "$(asset_stellar "$3")" --price "$($2 "$4")" >/dev/null
}
set_all() { # ustry dex, ustry b, ustry c, tag
  set_price "$DEX" p14 "$DUSTRY" "$1" "price-dex-$4"
  set_price "$FEED_B" p8 "$DUSTRY" "$2" "price-b-$4"
  set_price "$FEED_C" p18 "$DUSTRY" "$3" "price-c-$4"
  set_price "$DEX" p14 "$DUSDC" 1 "usdc-dex-$4"
  set_price "$FEED_B" p8 "$DUSDC" 1 "usdc-b-$4"
  set_price "$FEED_C" p18 "$DUSDC" 1 "usdc-c-$4"
}

say "Pricing DUSTRY at its real \$1.06 on all three feeds"
set_all 1.06 1.06 1.06 normal
record "All three feeds report DUSTRY at \$1.06" price-dex-normal true "Starting point"

say "Deploying the replay Parallax"
CONFIG='{"max_age":600,"max_spread_bps":200,"min_quorum":2,"outlier_policy":0,"max_jump_bps":2000,"baseline_max_age":86400}'
PX="$(deploy parallax-replay "$PX_HASH" --admin "$ADMIN" --base "$USD" --decimals 7 --resolution 300 \
  --timelock 86400 --config "$CONFIG")"
sources_for() { # token
  jq -nc --arg d "$DEX" --arg b "$FEED_B" --arg c "$FEED_C" --arg t "$1" '[
    {label:"thin_dex", feed:{Sep40:[$d,{Stellar:$t}]}, decimals:14, max_age:0},
    {label:"feed_b",   feed:{Sep40:[$b,{Stellar:$t}]}, decimals:8, max_age:0},
    {label:"feed_c",   feed:{Sep40:[$c,{Stellar:$t}]}, decimals:18, max_age:0}]'
}
for t in "$DUSTRY" "$DUSDC"; do
  invoke "replay-add-$t" "$PX" "$DEPLOYER" add_asset --asset "$(asset_stellar "$t")" --sources "$(sources_for "$t")" >/dev/null
done
invoke replay-checkpoint "$PX" "$DEPLOYER" checkpoint --asset "$(asset_stellar "$DUSTRY")" >/dev/null
record "Parallax stores a \$1.06 baseline for DUSTRY" replay-checkpoint true "Anyone can call checkpoint"

say "Deploying the two pools"
NAIVE="$(deploy pool-naive "$LEND_HASH" --oracle "$DEX" --collateral "$DUSTRY" --debt "$DUSDC" --collateral_factor_bps 7500)"
GUARDED="$(deploy pool-guarded "$LEND_HASH" --oracle "$PX" --collateral "$DUSTRY" --debt "$DUSDC" --collateral_factor_bps 7500)"

ONE=10000000 # 7 decimals
for pool in "$NAIVE" "$GUARDED"; do
  invoke "supply-$pool" "$pool" "$DEPLOYER" supply --from "$ADMIN" --amount $((1000000 * ONE)) >/dev/null
done
record "Lenders put 1,000,000 DUSDC in each pool" "supply-$GUARDED" true "Same liquidity in both"

invoke mint-attacker "$DUSTRY" "$DEPLOYER" mint --to "$EVIL" --amount $((25000 * ONE)) >/dev/null
for pool in "$NAIVE" "$GUARDED"; do
  invoke "deposit-$pool" "$pool" "$ATTACKER" deposit --user "$EVIL" --amount $((12500 * ONE)) >/dev/null
done
record "The attacker locks 12,500 DUSTRY (about \$13,250) in each pool" "deposit-$NAIVE" true "Honest borrowing limit: \$9,937"

say "The thin market is pushed: thin_dex now says \$107"
set_price "$DEX" p14 "$DUSTRY" 107 pump
record "thin_dex reports DUSTRY at \$107" pump true "The other two feeds still say \$1.06"

R="$(try_invoke naive-borrow "$NAIVE" "$ATTACKER" borrow --user "$EVIL" --amount $((1000000 * ONE)))"
if [ "$R" = ok ]; then
  record "Naive pool: attacker borrows all 1,000,000 DUSDC" naive-borrow true "The pool is empty"
else
  record "Naive pool: borrow failed" naive-borrow false "Unexpected: error $R"
fi

invoke guarded-read "$PX" "$DEPLOYER" lastprice --asset "$(asset_stellar "$DUSTRY")" >/dev/null
record "Parallax drops thin_dex as an outlier and answers \$1.06" guarded-read true "Outlier event on chain"

R="$(try_invoke guarded-borrow "$GUARDED" "$ATTACKER" borrow --user "$EVIL" --amount $((1000000 * ONE)))"
[ "$R" = 2 ] || die "Guarded pool: expected InsufficientCollateral (2), got $R"
prepare guarded-borrow "$GUARDED" "$ATTACKER" borrow --user "$EVIL" --amount $((5000 * ONE))
refused guarded-borrow "$ATTACKER" "$(amount_to $((5000 * ONE)) $((1000000 * ONE)))"
record "Guarded pool: the same borrow is refused" guarded-borrow false "The transaction fails: InsufficientCollateral"

# Prepared now, while there is a price; sent once there is none.
prepare guarded-borrow-2 "$GUARDED" "$ATTACKER" borrow --user "$EVIL" --amount $((1000 * ONE))

say "Two liars: feed_b is pushed to \$107 too"
set_price "$FEED_B" p8 "$DUSTRY" 107 pump-b
record "Two of three feeds now say \$107" pump-b true "They agree with each other"
invoke guarded-refuse "$PX" "$DEPLOYER" lastprice --asset "$(asset_stellar "$DUSTRY")" >/dev/null
record "Parallax refuses: a 100x jump from the \$1.06 baseline" guarded-refuse true "Refused event on chain, no price"
refused guarded-borrow-2 "$ATTACKER" .
record "Guarded pool pauses borrowing" guarded-borrow-2 false "The transaction fails: OraclePriceUnavailable"

say "Restoring real prices"
set_all 1.06 1.06 1.06 restore

jq --argjson steps "$STEPS" \
  --arg px "$PX" --arg dex "$DEX" --arg b "$FEED_B" --arg c "$FEED_C" \
  --arg ustry "$DUSTRY" --arg usdc "$DUSDC" --arg naive "$NAIVE" --arg guarded "$GUARDED" --arg evil "$EVIL" \
  '.replay = {parallax:$px,
     feeds:[{label:"thin_dex",contract:$dex},{label:"feed_b",contract:$b},{label:"feed_c",contract:$c}],
     collateral:{code:"DUSTRY",contract:$ustry}, debt:{code:"DUSDC",contract:$usdc},
     naivePool:$naive, guardedPool:$guarded, attacker:$evil, transactions:$steps}' "$OUT" >"$OUT.tmp"
mv "$OUT.tmp" "$OUT"
say "Replay recorded in deployments/$NETWORK.json"
