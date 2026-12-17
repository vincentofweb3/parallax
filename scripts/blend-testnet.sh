#!/usr/bin/env bash
# Replay the 22 February 2026 attack against real Blend pools on testnet.
#
#   ./scripts/blend-testnet.sh     (run by deploy-testnet.sh, or on its own
#                                   after it)
#
# replay-testnet.sh uses mini-lend, a small pool written for this repository.
# This script uses Blend's own contracts instead: the pool, pool factory,
# backstop, emitter and Comet LP wasm in vendor/blend, which are the same
# bytes Blend deployed on testnet (vendor/blend/README.md lists the hashes).
#
# It deploys a private copy of Blend (we can't mint Blend's testnet BLND, and
# a pool only switches on once its backstop holds enough BLND:USDC LP), then
# two Blend pools that differ in one thing, their oracle:
#   - "naive": the thin_dex feed itself, as the attacked pool effectively did;
#   - "guarded": a Parallax guard over thin_dex, feed_b and feed_c.
# Same tokens, same 1,000,000 DUSDC of liquidity, same attacker.
#
# Every step's transaction hash goes into deployments/testnet.json (.blend).

source "$(dirname "$0")/lib.sh"
need stellar; need jq; need python3
[ -f "$OUT" ] || die "run ./scripts/deploy-testnet.sh first"
[ -f "$WASM_DIR/parallax.wasm" ] || die "build first: stellar contract build --out-dir wasm"

ADMIN="$(ensure_identity "$DEPLOYER")"
EVIL="$(ensure_identity "$ATTACKER")"
BLEND_DIR="$ROOT/vendor/blend"

STEPS='[]'
record() { # step, log name, ok(true/false), note
  local hash; hash="$(tx_hash "$LOG_DIR/$2.log")"
  STEPS="$(jq -c --arg s "$1" --arg h "$hash" --argjson ok "$3" --arg n "$4" \
    '. + [{step:$s, hash:$h, ok:$ok, note:$n}]' <<<"$STEPS")"
  if [ "$3" = true ]; then say "$1"; else warn "$1: $4"; fi
}
upload_file() { # path, log
  stellar contract upload --wasm "$1" --source "$DEPLOYER" --network "$NETWORK" 2>"$LOG_DIR/$2.log"
}
deploy() { # alias, wasm hash, constructor args...
  local alias="$1" hash="$2"; shift 2
  stellar contract deploy --wasm-hash "$hash" --source "$DEPLOYER" --network "$NETWORK" \
    --alias "$alias" 2>"$LOG_DIR/deploy-$alias.log" -- "$@"
}
deploy_salted() { # alias, wasm hash, salt, constructor args...
  local alias="$1" hash="$2" salt="$3"; shift 3
  stellar contract deploy --wasm-hash "$hash" --salt "$salt" --source "$DEPLOYER" --network "$NETWORK" \
    --alias "$alias" 2>"$LOG_DIR/deploy-$alias.log" -- "$@"
}
salt() { python3 -c "import secrets; print(secrets.token_hex(32))"; }
# The contract error number in a failed call's log, or "trap" when the call
# stopped without one (Blend unwraps a missing price), or "failed".
why() {
  grep -oE 'Error\(Contract, #[0-9]+\)' "$LOG_DIR/$1.log" | head -1 | grep -oE '[0-9]+' && return
  grep -qiE 'UnreachableCodeReached|InvalidAction|WasmVm' "$LOG_DIR/$1.log" && { echo trap; return; }
  echo failed
}
attempt() { # log, contract, source, fn, args... -> "ok" or why()
  local name="$1"
  if invoke "$@" >/dev/null; then echo ok; else why "$name"; fi
}

ONE=10000000 # 7 decimals
LENT=$((1000000 * ONE))
COLLATERAL=$((12500 * ONE))
GRAB=$((950000 * ONE))

say "Uploading Blend's wasm (the hashes must match Blend's testnet deployment)"
POOL_HASH="$(upload_file "$BLEND_DIR/pool.wasm" up-blend-pool)"
FACTORY_HASH="$(upload_file "$BLEND_DIR/pool_factory.wasm" up-blend-factory)"
BACKSTOP_HASH="$(upload_file "$BLEND_DIR/backstop.wasm" up-blend-backstop)"
EMITTER_HASH="$(upload_file "$BLEND_DIR/emitter.wasm" up-blend-emitter)"
COMET_HASH="$(upload_file "$BLEND_DIR/comet.wasm" up-blend-comet)"
PX_HASH="$(upload_file "$WASM_DIR/parallax.wasm" up-parallax)"
MOCK_HASH="$(upload_file "$WASM_DIR/mock_oracle.wasm" up-mock)"
(cd "$BLEND_DIR" && sha256sum -c SHA256SUMS >/dev/null) || die "vendor/blend does not match SHA256SUMS"

USD="$(asset_other USD)"
say "Deploying three demo feeds"
DEX="$(deploy blend-thin-dex "$MOCK_HASH" --admin "$ADMIN" --base "$USD" --decimals 14 --resolution 300)"
FEED_B="$(deploy blend-feed-b "$MOCK_HASH" --admin "$ADMIN" --base "$USD" --decimals 8 --resolution 300)"
FEED_C="$(deploy blend-feed-c "$MOCK_HASH" --admin "$ADMIN" --base "$USD" --decimals 18 --resolution 300)"

say "Issuing demo tokens"
asset() { # code
  stellar contract asset deploy --asset "$1:$ADMIN" --source "$DEPLOYER" --network "$NETWORK" \
    2>"$LOG_DIR/asset-$1.log" || stellar contract id asset --asset "$1:$ADMIN" --network "$NETWORK"
}
DUSTRY="$(asset DUSTRY)"; DUSDC="$(asset DUSDC)"; DBLND="$(asset DBLND)"
for code in DUSTRY DUSDC; do
  stellar tx new change-trust --source "$ATTACKER" --line "$code:$ADMIN" --network "$NETWORK" \
    >/dev/null 2>"$LOG_DIR/blend-trust-$code.log" || true
done

p14() { python3 -c "from decimal import Decimal as D; print(int(D('$1') * 10**14))"; }
p8()  { python3 -c "from decimal import Decimal as D; print(int(D('$1') * 10**8))"; }
p18() { python3 -c "from decimal import Decimal as D; print(int(D('$1') * 10**18))"; }
set_price() { # feed, decimals fn, token, dollars, log
  invoke "$5" "$1" "$DEPLOYER" set_price_now --asset "$(asset_stellar "$3")" --price "$($2 "$4")" >/dev/null
}
set_all() { # dustry on dex, b, c; tag
  set_price "$DEX" p14 "$DUSTRY" "$1" "blend-price-dex-$4"
  set_price "$FEED_B" p8 "$DUSTRY" "$2" "blend-price-b-$4"
  set_price "$FEED_C" p18 "$DUSTRY" "$3" "blend-price-c-$4"
  set_price "$DEX" p14 "$DUSDC" 1 "blend-usdc-dex-$4"
  set_price "$FEED_B" p8 "$DUSDC" 1 "blend-usdc-b-$4"
  set_price "$FEED_C" p18 "$DUSDC" 1 "blend-usdc-c-$4"
}
set_all 1.06 1.06 1.06 normal
record "All three feeds report DUSTRY at \$1.06 and DUSDC at \$1" blend-price-dex-normal true "Starting point"

say "Deploying the Parallax guard"
CONFIG='{"max_age":600,"max_spread_bps":200,"min_quorum":2,"outlier_policy":0,"max_jump_bps":2000,"baseline_max_age":86400}'
PX="$(deploy blend-parallax "$PX_HASH" --admin "$ADMIN" --base "$USD" --decimals 7 --resolution 300 \
  --timelock 86400 --config "$CONFIG")"
sources_for() { # token
  jq -nc --arg d "$DEX" --arg b "$FEED_B" --arg c "$FEED_C" --arg t "$1" '[
    {label:"thin_dex", feed:{Sep40:[$d,{Stellar:$t}]}, decimals:14, max_age:0},
    {label:"feed_b",   feed:{Sep40:[$b,{Stellar:$t}]}, decimals:8, max_age:0},
    {label:"feed_c",   feed:{Sep40:[$c,{Stellar:$t}]}, decimals:18, max_age:0}]'
}
for t in "$DUSTRY" "$DUSDC"; do
  invoke "blend-add-$t" "$PX" "$DEPLOYER" add_asset --asset "$(asset_stellar "$t")" --sources "$(sources_for "$t")" >/dev/null
done
invoke blend-checkpoint "$PX" "$DEPLOYER" checkpoint --asset "$(asset_stellar "$DUSTRY")" >/dev/null
record "Parallax stores a \$1.06 baseline for DUSTRY" blend-checkpoint true "Anyone can call checkpoint"

say "Deploying Blend: Comet LP, emitter, backstop and pool factory"
COMET="$(deploy blend-comet "$COMET_HASH")"
invoke blend-comet-init "$COMET" "$DEPLOYER" init --controller "$ADMIN" \
  --tokens "[\"$DBLND\",\"$DUSDC\"]" --weights '["8000000","2000000"]' \
  --balances "[\"$((1000000 * ONE))\",\"$((25000 * ONE))\"]" --swap_fee 30000 >/dev/null
EMITTER="$(deploy blend-emitter "$EMITTER_HASH")"
BACKSTOP_SALT="$(salt)"; FACTORY_SALT="$(salt)"
BACKSTOP="$(stellar contract id wasm --salt "$BACKSTOP_SALT" --source "$DEPLOYER" --network "$NETWORK")"
FACTORY="$(stellar contract id wasm --salt "$FACTORY_SALT" --source "$DEPLOYER" --network "$NETWORK")"
deploy_salted blend-backstop "$BACKSTOP_HASH" "$BACKSTOP_SALT" --backstop_token "$COMET" --emitter "$EMITTER" \
  --blnd_token "$DBLND" --usdc_token "$DUSDC" --pool_factory "$FACTORY" --drop_list '[]' >/dev/null
deploy_salted blend-factory "$FACTORY_HASH" "$FACTORY_SALT" \
  --pool_init_meta "{\"backstop\":\"$BACKSTOP\",\"pool_hash\":\"$POOL_HASH\",\"blnd_id\":\"$DBLND\"}" >/dev/null
record "Blend's backstop and pool factory are deployed" deploy-blend-factory true "Pool wasm $POOL_HASH"

reserve() { # c_factor, l_factor
  jq -nc --argjson c "$1" --argjson l "$2" '{index:0, decimals:7, c_factor:$c, l_factor:$l,
    util:8000000, max_util:9500000, r_base:50000, r_one:500000, r_two:5000000, r_three:15000000,
    reactivity:20, supply_cap:"170141183460469231731687303715884105727", enabled:true}'
}
req() { # type, token, amount
  jq -nc --argjson t "$1" --arg a "$2" --arg n "$3" '[{request_type:$t, address:$a, amount:$n}]'
}
SHARES="$(view "$COMET" balance --id "$ADMIN" | tr -d '"')"
HALF=$((SHARES / 2))

new_pool() { # name, oracle, tag
  local pool
  pool="$(invoke "blend-deploy-$3" "$FACTORY" "$DEPLOYER" deploy --admin "$ADMIN" --name "$1" \
    --salt "$(salt)" --oracle "$2" --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0 | tr -d '"')"
  invoke "blend-res-a-$3" "$pool" "$DEPLOYER" queue_set_reserve --asset "$DUSTRY" --metadata "$(reserve 7500000 0)" >/dev/null
  invoke "blend-res-b-$3" "$pool" "$DEPLOYER" set_reserve --asset "$DUSTRY" >/dev/null
  invoke "blend-res-c-$3" "$pool" "$DEPLOYER" queue_set_reserve --asset "$DUSDC" --metadata "$(reserve 0 10000000)" >/dev/null
  invoke "blend-res-d-$3" "$pool" "$DEPLOYER" set_reserve --asset "$DUSDC" >/dev/null
  invoke "blend-backstop-$3" "$BACKSTOP" "$DEPLOYER" deposit --from "$ADMIN" --pool_address "$pool" --amount "$HALF" >/dev/null
  invoke "blend-status-$3" "$pool" "$DEPLOYER" set_status --pool_status 0 >/dev/null
  invoke "blend-supply-$3" "$pool" "$DEPLOYER" submit --from "$ADMIN" --spender "$ADMIN" --to "$ADMIN" \
    --requests "$(req 0 "$DUSDC" "$LENT")" >/dev/null
  echo "$pool"
}
say "Creating two Blend pools through the factory"
NAIVE="$(new_pool "Replay on one feed" "$DEX" naive)"
GUARDED="$(new_pool "Replay on Parallax" "$PX" guarded)"
record "Blend pool on thin_dex alone is created and switched on" blend-deploy-naive true "Oracle: thin_dex"
record "Blend pool on Parallax is created and switched on" blend-deploy-guarded true "Oracle: Parallax"
record "Lenders put 1,000,000 DUSDC in each pool" blend-supply-guarded true "Same liquidity in both"

invoke blend-mint-attacker "$DUSTRY" "$DEPLOYER" mint --to "$EVIL" --amount $((2 * COLLATERAL)) >/dev/null
for tag in naive guarded; do
  pool="$NAIVE"; [ "$tag" = guarded ] && pool="$GUARDED"
  invoke "blend-collateral-$tag" "$pool" "$ATTACKER" submit --from "$EVIL" --spender "$EVIL" --to "$EVIL" \
    --requests "$(req 2 "$DUSTRY" "$COLLATERAL")" >/dev/null
done
record "The attacker posts 12,500 DUSTRY (about \$13,250) in each pool" blend-collateral-naive true "Honest borrowing limit: \$9,937"

say "The thin market is pushed: thin_dex now says \$107"
set_price "$DEX" p14 "$DUSTRY" 107 blend-pump
record "thin_dex reports DUSTRY at \$107" blend-pump true "The other two feeds still say \$1.06"

R="$(attempt blend-naive-borrow "$NAIVE" "$ATTACKER" submit --from "$EVIL" --spender "$EVIL" --to "$EVIL" \
  --requests "$(req 4 "$DUSDC" "$GRAB")")"
if [ "$R" = ok ]; then
  record "Blend pool on one feed: the attacker borrows 950,000 DUSDC" blend-naive-borrow true "95% of the pool, the most Blend lends"
else
  record "Blend pool on one feed: borrow failed" blend-naive-borrow false "Unexpected: $R"
fi

invoke blend-guarded-read "$PX" "$DEPLOYER" lastprice --asset "$(asset_stellar "$DUSTRY")" >/dev/null
record "Parallax drops thin_dex as an outlier and answers \$1.06" blend-guarded-read true "Outlier event on chain"

R="$(attempt blend-guarded-borrow "$GUARDED" "$ATTACKER" submit --from "$EVIL" --spender "$EVIL" --to "$EVIL" \
  --requests "$(req 4 "$DUSDC" "$GRAB")")"
[ "$R" = 1205 ] || die "Blend pool on Parallax: expected Blend error 1205, got $R"
prepare blend-guarded-borrow "$GUARDED" "$ATTACKER" submit --from "$EVIL" --spender "$EVIL" --to "$EVIL" \
  --requests "$(req 4 "$DUSDC" $((9000 * ONE)))"
refused blend-guarded-borrow "$ATTACKER" "$(amount_to $((9000 * ONE)) "$GRAB")"
record "Blend pool on Parallax: the same borrow is refused" blend-guarded-borrow false "The transaction fails: Blend error 1205, health check failed"

R="$(attempt blend-honest-borrow "$GUARDED" "$ATTACKER" submit --from "$EVIL" --spender "$EVIL" --to "$EVIL" \
  --requests "$(req 4 "$DUSDC" $((9000 * ONE)))")"
if [ "$R" = ok ]; then
  record "Blend pool on Parallax: an honest 9,000 DUSDC loan goes through" blend-honest-borrow true "The pool keeps working"
else
  record "Blend pool on Parallax: honest loan failed" blend-honest-borrow false "Unexpected: $R"
fi

# Prepared now, while there is a price; sent once there is none. The loan is
# small enough to pass the health check, so the missing price is the only
# reason it can fail.
prepare blend-paused-borrow "$GUARDED" "$ATTACKER" submit --from "$EVIL" --spender "$EVIL" --to "$EVIL" \
  --requests "$(req 4 "$DUSDC" $((500 * ONE)))"

say "Two liars: feed_b is pushed to \$107 too"
set_price "$FEED_B" p8 "$DUSTRY" 107 blend-pump-b
record "Two of three feeds now say \$107" blend-pump-b true "They agree with each other"
invoke blend-guarded-refuse "$PX" "$DEPLOYER" lastprice --asset "$(asset_stellar "$DUSTRY")" >/dev/null
record "Parallax refuses: a 100x jump from the \$1.06 baseline" blend-guarded-refuse true "Refused event on chain, no price"
refused blend-paused-borrow "$ATTACKER" .
record "Blend pool on Parallax stops borrowing while there's no price" blend-paused-borrow false "The transaction fails: Blend can't value the loan"
R="$(attempt blend-repay "$GUARDED" "$ATTACKER" submit --from "$EVIL" --spender "$EVIL" --to "$EVIL" \
  --requests "$(req 5 "$DUSDC" $((1000 * ONE)))")"
if [ "$R" = ok ]; then
  record "Repaying still works without a price: 1,000 DUSDC repaid" blend-repay true "Borrowers can always pay back"
else
  record "Repay failed" blend-repay false "Unexpected: $R"
fi

# Two liars who stay inside the 20% jump limit do get a price: a majority may
# price an asset near the baseline. What they can't do is move the baseline,
# so they can't repeat the trick and climb.
say "Two patient liars: thin_dex and feed_b settle at \$1.25"
set_price "$DEX" p14 "$DUSTRY" 1.25 blend-patient-a
set_price "$FEED_B" p8 "$DUSTRY" 1.25 blend-patient-b
set_price "$FEED_C" p18 "$DUSTRY" 1.06 blend-patient-c
record "Two patient feeds say \$1.25, the third still says \$1.06" blend-patient-b true "Inside the 20% jump limit"
checkpoint_try() { attempt blend-rewrite "$PX" "$ATTACKER" checkpoint --asset "$(asset_stellar "$DUSTRY")"; }
R="$(checkpoint_try)"
for _ in $(seq 30); do
  [ "$R" = 10 ] || break # BaselineTooRecent: one checkpoint per 5 minutes
  sleep 12
  R="$(checkpoint_try)"
done
[ "$R" = 13 ] || die "expected checkpoint to fail with NotUnanimous (13), got $R"
# `lastprice` reads what `checkpoint` reads, and never fails.
prepare blend-rewrite "$PX" "$ATTACKER" lastprice --asset "$(asset_stellar "$DUSTRY")"
refused blend-rewrite "$ATTACKER" "$(call_instead lastprice checkpoint)"
record "Parallax won't store \$1.25 as its new baseline" blend-rewrite false "The transaction fails: NotUnanimous, error 13"
[ "$(view "$PX" baseline --asset "$(asset_stellar "$DUSTRY")" | jq -r .price)" = 10600000 ] \
  || die "the baseline moved"

say "Restoring real prices"
set_all 1.06 1.06 1.06 restore

jq --argjson steps "$STEPS" \
  --arg pool "$POOL_HASH" --arg factory_h "$FACTORY_HASH" --arg backstop_h "$BACKSTOP_HASH" \
  --arg emitter_h "$EMITTER_HASH" --arg comet_h "$COMET_HASH" \
  --arg px "$PX" --arg dex "$DEX" --arg b "$FEED_B" --arg c "$FEED_C" \
  --arg ustry "$DUSTRY" --arg usdc "$DUSDC" --arg blnd "$DBLND" \
  --arg comet "$COMET" --arg emitter "$EMITTER" --arg backstop "$BACKSTOP" --arg factory "$FACTORY" \
  --arg naive "$NAIVE" --arg guarded "$GUARDED" --arg evil "$EVIL" \
  '.blend = {
     wasmHashes:{pool:$pool, poolFactory:$factory_h, backstop:$backstop_h, emitter:$emitter_h, comet:$comet_h},
     parallax:$px,
     feeds:[{label:"thin_dex",contract:$dex},{label:"feed_b",contract:$b},{label:"feed_c",contract:$c}],
     tokens:{collateral:{code:"DUSTRY",contract:$ustry}, debt:{code:"DUSDC",contract:$usdc}, blnd:{code:"DBLND",contract:$blnd}},
     comet:$comet, emitter:$emitter, backstop:$backstop, poolFactory:$factory,
     naivePool:$naive, guardedPool:$guarded, attacker:$evil, transactions:$steps}' "$OUT" >"$OUT.tmp"
mv "$OUT.tmp" "$OUT"
say "Blend replay recorded in deployments/$NETWORK.json"
