#!/usr/bin/env bash
# Deploy Parallax to Stellar testnet from a fresh throwaway key.
#
#   ./scripts/deploy-testnet.sh
#
# What it does:
#   1. builds the contracts;
#   2. creates and funds a testnet deployer with Friendbot;
#   3. deploys a "live" Parallax that guards BTC, ETH and XLM using the real
#      testnet feeds of Reflector, RedStone and Chainlink, and also guards
#      native XLM by its token contract, the way a Blend pool asks for it;
#   4. runs ./scripts/replay-testnet.sh, which re-creates the February 2026
#      attack against two demo pools on testnet, and ./scripts/blend-testnet.sh,
#      which replays it against two pools running Blend's own contracts;
#   5. runs ./scripts/arena-testnet.sh, which deploys the stage behind the
#      app's "Be the liar" page;
#   6. writes every address and transaction hash to deployments/testnet.json.
#
# Needs: stellar (CLI 30+), jq, python3, and Rust with the wasm32v1-none
# target.

source "$(dirname "$0")/lib.sh"
need stellar; need jq; need cargo; need python3

[ "$NETWORK" = "testnet" ] || die "this script only deploys to testnet"

say "Building contracts"
(cd "$ROOT" && stellar contract build --out-dir "$WASM_DIR" >/dev/null 2>"$LOG_DIR/build.log") \
  || die "build failed, see $LOG_DIR/build.log"

ADMIN="$(ensure_identity "$DEPLOYER")"
say "Deployer: $ADMIN"

say "Uploading wasm"
PX_HASH="$(upload parallax)"
MOCK_HASH="$(upload mock_oracle)"
LEND_HASH="$(upload mini_lend)"

# Oracle addresses published by each provider (see docs/oracles.md).
REFLECTOR_CEX="CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
REDSTONE_ADAPTER="CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3"
CHAINLINK_PROXY="CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"
CHAINLINK_BTC_USD="01a0b4d920000332000000000000000000000000000000000000000000000000"

# Guard settings: 10-minute freshness, 2% agreement band, two agreeing
# sources, drop outliers, refuse a 20% jump from a baseline under a day old.
CONFIG='{"max_age":600,"max_spread_bps":200,"min_quorum":2,"outlier_policy":0,"max_jump_bps":2000,"baseline_max_age":86400}'

say "Deploying the live Parallax"
LIVE="$(stellar contract deploy --wasm-hash "$PX_HASH" --source "$DEPLOYER" --network "$NETWORK" \
  --alias parallax-live 2>"$LOG_DIR/deploy-live.log" -- \
  --admin "$ADMIN" --base "$(asset_other USD)" --decimals 7 --resolution 300 \
  --timelock 86400 --config "$CONFIG")"
say "Parallax (live): $LIVE"

# Reflector's decimals, asked of Reflector itself.
REFLECTOR_DEC="$(view "$REFLECTOR_CEX" decimals || echo "")"
REFLECTOR_ASSETS="$(view "$REFLECTOR_CEX" assets || echo "[]")"

# Staleness limits per source, in seconds (0 = the guard's 10 minutes).
# Reflector writes every 5 minutes. RedStone and Chainlink push a new price
# when it moves past a deviation threshold, and otherwise only on a
# heartbeat: on testnet their BTC, ETH and XLM updates were seen 40 minutes
# to 2 hours apart, so they get a day. That is also the most the guard
# allows, because a Blend pool refuses any price older than 24 hours. A feed
# that froze inside that window and disagrees with the others is still
# dropped by the spread check. Tighten these to each feed's published
# heartbeat on mainnet.
REFLECTOR_MAX_AGE="${REFLECTOR_MAX_AGE:-0}"
REDSTONE_MAX_AGE="${REDSTONE_MAX_AGE:-86400}"
CHAINLINK_MAX_AGE="${CHAINLINK_MAX_AGE:-86400}"

reflector_source() { # ticker
  if [ -n "$REFLECTOR_DEC" ] && jq -e --arg t "$1" 'map(select(.Other == $t)) | length > 0' \
      <<<"$REFLECTOR_ASSETS" >/dev/null 2>&1; then
    jq -nc --arg o "$REFLECTOR_CEX" --arg t "$1" --argjson d "$REFLECTOR_DEC" --argjson m "$REFLECTOR_MAX_AGE" \
      '{label:"reflector", feed:{Sep40:[$o,{Other:$t}]}, decimals:$d, max_age:$m}'
  else
    warn "Reflector testnet does not list $1; leaving it out"
  fi
}
redstone_source() { # feed id
  if view "$REDSTONE_ADAPTER" read_price_data_for_feed --feed_id "$1" >/dev/null; then
    jq -nc --arg a "$REDSTONE_ADAPTER" --arg f "$1" --argjson m "$REDSTONE_MAX_AGE" '{label:"redstone", feed:{RedStone:[$a,$f]}, decimals:8, max_age:$m}'
  else
    warn "RedStone testnet has no fresh $1 feed right now; adding it anyway so it counts when it updates"
    jq -nc --arg a "$REDSTONE_ADAPTER" --arg f "$1" --argjson m "$REDSTONE_MAX_AGE" '{label:"redstone", feed:{RedStone:[$a,$f]}, decimals:8, max_age:$m}'
  fi
}
chainlink_source() { # data id
  jq -nc --arg p "$CHAINLINK_PROXY" --arg d "$1" --argjson m "$CHAINLINK_MAX_AGE" '{label:"chainlink", feed:{Chainlink:[$p,$d]}, decimals:8, max_age:$m}'
}

LIVE_ASSETS='[]'
add_live() { # ticker, asset json ("" for the ticker itself), sources json lines...
  local ticker="$1" asset="$2"; shift 2
  local address=""
  if [ -z "$asset" ]; then asset="$(asset_other "$ticker")"; else address="$(jq -r .Stellar <<<"$asset")"; fi
  local key="${ticker}${address:+-$address}"
  local sources; sources="$(printf '%s\n' "$@" | jq -sc 'map(select(. != null))')"
  local n; n="$(jq length <<<"$sources")"
  if [ "$n" -lt 2 ]; then warn "Skipping $key: only $n source available"; return; fi
  say "Guarding $ticker${address:+ (token $address)} with $(jq -r 'map(.label) | join(", ")' <<<"$sources")"
  invoke "add-$key" "$LIVE" "$DEPLOYER" add_asset --asset "$asset" --sources "$sources" >/dev/null \
    || die "add_asset $key failed, see $LOG_DIR/add-$key.log"
  LIVE_ASSETS="$(jq -c --arg t "$ticker" --arg a "$address" --argjson s "$sources" \
    '. + [{symbol:$t, address:(if $a == "" then null else $a end), sources:($s|map(.label))}]' <<<"$LIVE_ASSETS")"
}

add_live BTC "" "$(reflector_source BTC)" "$(redstone_source BTC)" "$(chainlink_source "$CHAINLINK_BTC_USD")"
add_live ETH "" "$(reflector_source ETH)" "$(redstone_source ETH)"
add_live XLM "" "$(reflector_source XLM)" "$(redstone_source XLM)"

# Blend pools ask for prices by token address, so also guard native XLM by
# its Stellar Asset Contract. A testnet Blend pool with an XLM reserve can
# then use this Parallax as its oracle unchanged.
XLM_SAC="$(stellar contract id asset --asset native --network "$NETWORK")"
add_live XLM "$(asset_stellar "$XLM_SAC")" "$(reflector_source XLM)" "$(redstone_source XLM)"

jq -n \
  --arg network "$NETWORK" \
  --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg deployer "$ADMIN" \
  --arg px "$PX_HASH" --arg mock "$MOCK_HASH" --arg lend "$LEND_HASH" \
  --arg live "$LIVE" --argjson assets "$LIVE_ASSETS" \
  '{network:$network, deployedAt:$at, deployer:$deployer,
    wasmHashes:{parallax:$px, mock_oracle:$mock, mini_lend:$lend},
    live:{parallax:$live, assets:$assets},
    replay:null}' >"$OUT"

say "Taking a first baseline for each live asset"
jq -c '.live.assets[]' "$OUT" | while read -r a; do
  t="$(jq -r .symbol <<<"$a")"; addr="$(jq -r '.address // ""' <<<"$a")"
  if [ -n "$addr" ]; then asset="$(asset_stellar "$addr")"; else asset="$(asset_other "$t")"; fi
  label="$t${addr:+ (token)}"
  if try_invoke "checkpoint-$t${addr:+-$addr}" "$LIVE" "$DEPLOYER" checkpoint --asset "$asset" >/dev/null; then
    say "Baseline stored for $label"
  else
    warn "No baseline for $label yet: every source has to be fresh and agree (see logs)"
  fi
done

"$ROOT/scripts/replay-testnet.sh"
"$ROOT/scripts/blend-testnet.sh"
"$ROOT/scripts/arena-testnet.sh"

say "Done. Addresses and transaction hashes are in deployments/$NETWORK.json"
