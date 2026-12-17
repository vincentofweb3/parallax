extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token, Env,
};

const START: u64 = 1_771_761_600;
const TAKE_ALL: i128 = LIQUIDITY;
const FAIR: i128 = 5_000 * ONE; // under the honest limit of about 9,937
const LIE: i128 = 107_000_000; // $107, the February price

// The error numbers the arena passes on.
const NO_PRICE: u32 = mini_lend::Error::OraclePriceUnavailable as u32;
const NOT_ENOUGH_COLLATERAL: u32 = mini_lend::Error::InsufficientCollateral as u32;
const EMPTY: u32 = mini_lend::Error::InsufficientLiquidity as u32;
const NOT_UNANIMOUS: u32 = parallax::Error::NotUnanimous as u32;

struct Scene<'a> {
    env: Env,
    arena: ArenaClient<'a>,
    player: Address,
    collateral: Address,
    debt: Address,
}

fn scene<'a>(guard: BytesN<32>, feed: BytesN<32>, pool: BytesN<32>, env: Env) -> Scene<'a> {
    env.ledger().set_timestamp(START);
    let token = || {
        env.register_stellar_asset_contract_v2(Address::generate(&env))
            .address()
    };
    let (collateral, debt) = (token(), token());
    let id = env.register(Arena, (guard, feed, pool, collateral.clone(), debt.clone()));
    // The treasury. Only the mints are mocked: every later call has to be
    // authorised by the player or by the arena itself.
    for token in [&collateral, &debt] {
        token::StellarAssetClient::new(&env, token)
            .mock_all_auths()
            .mint(&id, &(10 * LIQUIDITY));
    }
    env.set_auths(&[]);
    Scene {
        arena: ArenaClient::new(&env, &id),
        player: Address::generate(&env),
        collateral,
        debt,
        env,
    }
}

/// A stage whose contracts are registered natively, so the tests need no
/// compiled wasm.
fn native<'a>() -> Scene<'a> {
    let env = Env::default();
    let none = BytesN::from_array(&env, &[0; 32]);
    let s = scene(none.clone(), none.clone(), none, env);
    let me = s.arena.address.clone();
    let usd = mock_oracle::Asset::Other(symbol_short!("USD"));
    let mut feeds = Vec::new(&s.env);
    for decimals in FEED_DECIMALS {
        feeds.push_back(s.env.register(
            mock_oracle::MockOracle,
            (me.clone(), usd.clone(), decimals, RESOLUTION),
        ));
    }
    let config = parallax::Config {
        max_age: 600,
        max_spread_bps: 200,
        min_quorum: 2,
        outlier_policy: parallax::OutlierPolicy::Drop,
        max_jump_bps: 2_000,
        baseline_max_age: DAY,
    };
    let guard = s
        .env
        .register(parallax::Parallax, (me, usd, 7u32, RESOLUTION, DAY, config));
    let pool = |oracle: &Address| {
        s.env.register(
            mini_lend::MiniLend,
            (
                oracle.clone(),
                s.collateral.clone(),
                s.debt.clone(),
                COLLATERAL_FACTOR_BPS,
            ),
        )
    };
    let stage = Stage {
        round: 1,
        naive: pool(&feeds.get_unchecked(0)),
        guarded: pool(&guard),
        feeds,
        guard,
        prices: vec![&s.env, HONEST, HONEST, HONEST],
    };
    s.env.as_contract(&s.arena.address, || {
        furnish(&s.env, &stage);
        save(&s.env, &s.player, &stage);
    });
    s
}

impl Scene<'_> {
    /// Sign exactly one arena call as the player, and nothing else.
    fn sign(&self, fn_name: &str, args: Vec<soroban_sdk::Val>) {
        self.env.mock_auths(&[MockAuth {
            address: &self.player,
            invoke: &MockAuthInvoke {
                contract: &self.arena.address,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }]);
    }
    fn open(&self) -> Stage {
        self.sign("open", (self.player.clone(),).into_val(&self.env));
        self.arena.open(&self.player)
    }
    fn push(&self, index: u32, price: i128) {
        self.sign(
            "push",
            (self.player.clone(), index, price).into_val(&self.env),
        );
        self.arena.push(&self.player, &index, &price);
    }
    fn attack(&self, amount: i128) -> (u32, u32) {
        self.sign("attack", (self.player.clone(), amount).into_val(&self.env));
        let o = self.arena.attack(&self.player, &amount);
        (o.naive, o.guarded)
    }
    fn rewrite(&self) -> u32 {
        self.env
            .ledger()
            .with_mut(|l| l.timestamp += RESOLUTION as u64);
        self.sign("rewrite", (self.player.clone(),).into_val(&self.env));
        self.arena.rewrite(&self.player)
    }
    fn left(&self) -> (i128, i128) {
        let stage = self.arena.stage(&self.player).unwrap();
        let token = token::Client::new(&self.env, &self.debt);
        (token.balance(&stage.naive), token.balance(&stage.guarded))
    }
}

/// The whole visit, as the app walks through it.
fn play(s: &Scene) {
    assert_eq!(s.left(), (LIQUIDITY, LIQUIDITY));
    // Honest feeds: neither pool lends a million against $13,250.
    assert_eq!(
        s.attack(TAKE_ALL),
        (NOT_ENOUGH_COLLATERAL, NOT_ENOUGH_COLLATERAL)
    );

    // One liar empties the pool that trusts it. Parallax outvotes it.
    s.push(0, LIE);
    assert_eq!(s.attack(TAKE_ALL), (0, NOT_ENOUGH_COLLATERAL));
    assert_eq!(s.left(), (0, LIQUIDITY));
    // The guarded pool still serves an honest loan meanwhile.
    assert_eq!(s.attack(FAIR), (EMPTY, 0));

    // Two liars win the vote, and Parallax still gives no price.
    s.push(1, LIE);
    assert_eq!(s.attack(TAKE_ALL).1, NO_PRICE);
    assert_eq!(s.rewrite(), NOT_UNANIMOUS);

    // Two patient liars stay inside the jump limit: they get a price, but
    // the guard won't remember it while the third feed disagrees.
    s.push(0, 1_250_000);
    s.push(1, 1_250_000);
    for _ in 0..50 {
        assert_eq!(s.rewrite(), NOT_UNANIMOUS);
    }
    assert_eq!(s.attack(TAKE_ALL).1, NOT_ENOUGH_COLLATERAL);
    assert_eq!(s.left().1, LIQUIDITY - FAIR);

    // Everyone honest again: the guard may update what it remembers.
    s.push(0, HONEST);
    s.push(1, HONEST);
    assert_eq!(s.rewrite(), 0);
}

#[test]
fn two_liars_empty_one_pool_and_not_the_other() {
    play(&native());
}

/// The limit of any oracle guard, shown instead of hidden: when every feed
/// lies together there's no honest witness left. The baseline slows that
/// down, 20% per checkpoint, but doesn't stop it.
#[test]
fn every_feed_lying_together_gets_through_in_the_end() {
    let s = native();
    for i in 0..3 {
        s.push(i, LIE);
    }
    assert_eq!(s.attack(TAKE_ALL).1, NO_PRICE);
    let mut steps = 0;
    while s.attack(TAKE_ALL).1 != 0 {
        s.rewrite();
        steps += 1;
        assert!(steps < 100);
    }
    assert!(steps >= 20, "only {steps} checkpoints");
}

#[test]
fn bad_input_is_refused() {
    let s = native();
    s.env.mock_all_auths();
    let bad = Err(Ok(Error::InvalidInput.into()));
    assert_eq!(s.arena.try_push(&s.player, &3, &HONEST), bad);
    assert_eq!(s.arena.try_push(&s.player, &0, &0), bad);
    assert_eq!(s.arena.try_push(&s.player, &0, &(MAX_PRICE + 1)), bad);
    assert!(s.arena.try_attack(&s.player, &0).is_err());
    let stranger = Address::generate(&s.env);
    assert_eq!(s.arena.stage(&stranger), None);
    assert_eq!(
        s.arena.try_rewrite(&stranger),
        Err(Ok(Error::NotOpen.into()))
    );
}

#[test]
fn nobody_can_play_for_someone_else() {
    let s = native();
    s.env.set_auths(&[]);
    assert!(s.arena.try_push(&s.player, &0, &LIE).is_err());
    assert!(s.arena.try_attack(&s.player, &TAKE_ALL).is_err());
    assert!(s.arena.try_rewrite(&s.player).is_err());
    assert!(s.arena.try_open(&s.player).is_err());
}

/// Well inside testnet's limits per transaction, read on 17 December 2026:
/// 400M instructions, 40 MB of memory, 200 writes of 129 KB and 16 KB of
/// events.
fn assert_fits_in_a_transaction(env: &Env) {
    let used = env.cost_estimate().resources();
    assert!(used.instructions < 100_000_000, "{used:?}");
    assert!(used.mem_bytes < 20_000_000, "{used:?}");
    assert!(used.write_entries < 100, "{used:?}");
    assert!(used.write_bytes < 64_000, "{used:?}");
    assert!(used.contract_events_size_bytes < 8_000, "{used:?}");
}

/// The same visit on the compiled contracts, deployed by `open` itself.
/// Run after `stellar contract build --out-dir wasm`.
#[test]
#[ignore = "needs the compiled contracts in wasm/"]
fn open_deploys_the_compiled_contracts() {
    let env = Env::default();
    // Uploading isn't part of a visit, so it doesn't count towards its cost.
    env.cost_estimate().budget().reset_unlimited();
    let wasm = |name: &str| {
        let path = std::format!("{}/../../wasm/{name}.wasm", env!("CARGO_MANIFEST_DIR"));
        let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
        env.deployer()
            .upload_contract_wasm(soroban_sdk::Bytes::from_slice(&env, &bytes))
    };
    let (guard, feed, pool) = (wasm("parallax"), wasm("mock_oracle"), wasm("mini_lend"));
    let s = scene(guard, feed, pool, env.clone());
    let first = s.open();
    assert_fits_in_a_transaction(&s.env);
    play(&s);
    s.attack(1);
    assert_fits_in_a_transaction(&s.env);

    // Opening again starts a clean round on new contracts.
    let second = s.open();
    assert_eq!(second.round, 2);
    assert_ne!(first.guard, second.guard);
    assert_eq!(s.left(), (LIQUIDITY, LIQUIDITY));
}
