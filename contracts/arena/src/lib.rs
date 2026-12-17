//! # Arena
//!
//! A testnet stage for attacking Parallax by hand. `open` deploys a private
//! set of contracts for the caller: three price feeds, a Parallax guard over
//! them, and two identical lending pools, one that trusts the first feed
//! alone and one that trusts Parallax. The caller then makes any of the
//! feeds lie and tries to empty both pools.
//!
//! The guard, feeds and pools are the same contracts the rest of this
//! repository uses, deployed from their uploaded wasm. The arena only plays
//! the parts that would otherwise need a wallet full of demo tokens: it runs
//! the feeds, lends to the pools and posts the attacker's collateral from a
//! treasury of valueless tokens. It is a demo, not a product.

#![no_std]

mod clients;

#[cfg(test)]
mod test;

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, token, vec, Address, BytesN, ContractExecutable, Env, IntoVal, Symbol, Vec,
};

use clients::{Asset, Config, Feed, FeedClient, GuardClient, PoolClient, Source};

const ONE: i128 = 10_000_000; // the demo tokens have 7 decimals
/// What each pool has to lend: 1,000,000 DUSDC.
pub const LIQUIDITY: i128 = 1_000_000 * ONE;
/// The attacker's collateral in each pool: 12,500 DUSTRY, about $13,250.
pub const COLLATERAL: i128 = 12_500 * ONE;
/// The honest price of DUSTRY, in millionths of a dollar.
pub const HONEST: i128 = 1_060_000;
/// The highest price a feed can be pushed to: $1,000,000.
pub const MAX_PRICE: i128 = 1_000_000_000_000;

const FEED_DECIMALS: [u32; 3] = [14, 8, 18];
const LABELS: [Symbol; 3] = [
    symbol_short!("thin_dex"),
    symbol_short!("feed_b"),
    symbol_short!("feed_c"),
];
const COLLATERAL_FACTOR_BPS: u32 = 7_500;
/// Seconds between checkpoints on an arena guard. The live guard waits 300;
/// a short wait favours the attacker, who can try again every ledger.
const RESOLUTION: u32 = 5;
/// The pool's own error for a loan it can't fund.
const POOL_EMPTY: u32 = 3;
const DAY: u64 = 24 * 60 * 60;
const LEDGERS_PER_DAY: u32 = 17_280;
const TTL: u32 = 30 * LEDGERS_PER_DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The caller has no stage yet: call `open` first.
    NotOpen = 1,
    /// No such feed, a price outside 0 to `MAX_PRICE`, or a bad amount.
    InvalidInput = 2,
}

/// One visitor's private set of contracts.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stage {
    pub round: u32,
    pub feeds: Vec<Address>,
    pub guard: Address,
    /// The pool that trusts the first feed alone.
    pub naive: Address,
    /// The pool that trusts Parallax.
    pub guarded: Address,
    /// What each feed says DUSTRY is worth, in millionths of a dollar.
    pub prices: Vec<i128>,
}

/// How both pools answered the same borrow: 0 when they lent, otherwise the
/// pool's own error number.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Outcome {
    pub naive: u32,
    pub guarded: u32,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Wasm,
    Tokens,
    Stage(Address),
}

#[contracttype]
#[derive(Clone)]
struct Wasm {
    guard: BytesN<32>,
    feed: BytesN<32>,
    pool: BytesN<32>,
}

#[contracttype]
#[derive(Clone)]
struct Tokens {
    collateral: Address,
    debt: Address,
}

#[contractevent(topics = ["attack"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attacked {
    #[topic]
    pub player: Address,
    pub liars: u32,
    pub amount: i128,
    pub naive: u32,
    pub guarded: u32,
}

#[contract]
pub struct Arena;

#[contractimpl]
impl Arena {
    /// Uploaded wasm hashes of the guard, feed and pool, and the two demo
    /// tokens. The arena must be given a balance of both tokens to stage
    /// rounds with.
    pub fn __constructor(
        env: Env,
        guard: BytesN<32>,
        feed: BytesN<32>,
        pool: BytesN<32>,
        collateral: Address,
        debt: Address,
    ) {
        let store = env.storage().instance();
        store.set(&Key::Wasm, &Wasm { guard, feed, pool });
        store.set(&Key::Tokens, &Tokens { collateral, debt });
        store.extend_ttl(TTL - LEDGERS_PER_DAY, TTL);
    }

    /// The caller's current stage, if any.
    pub fn stage(env: Env, player: Address) -> Option<Stage> {
        env.storage().persistent().get(&Key::Stage(player))
    }

    /// Deploy a fresh stage for `player`, replacing any earlier one: every
    /// feed honest, both pools full, and a baseline stored by the guard.
    pub fn open(env: Env, player: Address) -> Stage {
        player.require_auth();
        let round = Self::stage(env.clone(), player.clone()).map_or(1, |s| s.round + 1);
        let stage = deploy(&env, &player, round);
        furnish(&env, &stage);
        save(&env, &player, &stage);
        stage
    }

    /// Make feed `index` (0 to 2) say DUSTRY is worth `price` millionths of a
    /// dollar, from now until it is pushed again.
    pub fn push(env: Env, player: Address, index: u32, price: i128) -> Stage {
        player.require_auth();
        let mut stage = load(&env, &player);
        if index >= stage.prices.len() || price <= 0 || price > MAX_PRICE {
            panic_with_error!(&env, Error::InvalidInput);
        }
        stage.prices.set(index, price);
        publish(&env, &stage);
        save(&env, &player, &stage);
        stage
    }

    /// Ask both pools for the same loan against the same collateral, or for
    /// all a pool has left if that is less.
    pub fn attack(env: Env, player: Address, amount: i128) -> Outcome {
        player.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidInput);
        }
        let stage = load(&env, &player);
        publish(&env, &stage);
        let outcome = Outcome {
            naive: borrow(&env, &stage.naive, amount),
            guarded: borrow(&env, &stage.guarded, amount),
        };
        Attacked {
            player,
            liars: stage.prices.iter().filter(|p| *p != HONEST).count() as u32,
            amount,
            naive: outcome.naive,
            guarded: outcome.guarded,
        }
        .publish(&env);
        outcome
    }

    /// Try to make the guard remember the price the feeds give now. Returns
    /// 0 if it stored a new baseline, otherwise the guard's error number.
    pub fn rewrite(env: Env, player: Address) -> u32 {
        player.require_auth();
        let stage = load(&env, &player);
        publish(&env, &stage);
        let asset = Asset::Stellar(tokens(&env).collateral);
        match GuardClient::new(&env, &stage.guard).try_checkpoint(&asset) {
            Ok(_) => 0,
            Err(Ok(error)) => error.get_code(),
            Err(Err(_)) => u32::MAX,
        }
    }
}

fn tokens(env: &Env) -> Tokens {
    env.storage().instance().get(&Key::Tokens).unwrap()
}

fn load(env: &Env, player: &Address) -> Stage {
    Arena::stage(env.clone(), player.clone())
        .unwrap_or_else(|| panic_with_error!(env, Error::NotOpen))
}

fn save(env: &Env, player: &Address, stage: &Stage) {
    let key = Key::Stage(player.clone());
    let store = env.storage().persistent();
    store.set(&key, stage);
    store.extend_ttl(&key, TTL - LEDGERS_PER_DAY, TTL);
}

/// Deploy a round's six contracts at addresses derived from the player and
/// the round, so two visitors opening at once never collide.
fn deploy(env: &Env, player: &Address, round: u32) -> Stage {
    let wasm: Wasm = env.storage().instance().get(&Key::Wasm).unwrap();
    let Tokens { collateral, debt } = tokens(env);
    let me = env.current_contract_address();
    let usd = Asset::Other(symbol_short!("USD"));
    let deployer = |part: u32| {
        use soroban_sdk::xdr::ToXdr;
        let seed = (player.clone(), round, part).to_xdr(env);
        env.deployer()
            .with_current_contract(env.crypto().sha256(&seed).to_bytes())
    };

    let mut feeds = Vec::new(env);
    for (i, decimals) in FEED_DECIMALS.iter().enumerate() {
        feeds.push_back(deployer(i as u32).deploy_contract(
            ContractExecutable::Wasm(wasm.feed.clone()),
            (me.clone(), usd.clone(), *decimals, RESOLUTION),
        ));
    }
    // The live guard's settings, apart from the shorter checkpoint wait.
    let config = Config {
        max_age: 600,
        max_spread_bps: 200,
        min_quorum: 2,
        outlier_policy: 0,
        max_jump_bps: 2_000,
        baseline_max_age: DAY,
    };
    let guard = deployer(3).deploy_contract(
        ContractExecutable::Wasm(wasm.guard),
        (me, usd, 7u32, RESOLUTION, DAY, config),
    );
    let pool = |part: u32, oracle: &Address| {
        deployer(part).deploy_contract(
            ContractExecutable::Wasm(wasm.pool.clone()),
            (
                oracle.clone(),
                collateral.clone(),
                debt.clone(),
                COLLATERAL_FACTOR_BPS,
            ),
        )
    };
    let naive = pool(4, &feeds.get_unchecked(0));
    let guarded = pool(5, &guard);
    Stage {
        round,
        feeds,
        guard,
        naive,
        guarded,
        prices: vec![env, HONEST, HONEST, HONEST],
    }
}

/// Publish honest prices, store the guard's first baseline, and fill both
/// pools the same way.
fn furnish(env: &Env, stage: &Stage) {
    let Tokens { collateral, debt } = tokens(env);
    let me = env.current_contract_address();
    publish(env, stage);

    let guard = GuardClient::new(env, &stage.guard);
    for token in [&collateral, &debt] {
        let mut sources = Vec::new(env);
        for (i, feed) in stage.feeds.iter().enumerate() {
            sources.push_back(Source {
                label: LABELS[i].clone(),
                feed: Feed::Sep40(feed, Asset::Stellar(token.clone())),
                decimals: FEED_DECIMALS[i],
                max_age: 0,
            });
        }
        let asset = Asset::Stellar(token.clone());
        guard.add_asset(&asset, &sources);
        guard.checkpoint(&asset);
    }

    for id in [&stage.naive, &stage.guarded] {
        let pool = PoolClient::new(env, id);
        allow_transfer(env, &debt, id, LIQUIDITY);
        pool.supply(&me, &LIQUIDITY);
        allow_transfer(env, &collateral, id, COLLATERAL);
        pool.deposit(&me, &COLLATERAL);
    }
}

/// Every feed reports its current price as of now, as a live feed would.
fn publish(env: &Env, stage: &Stage) {
    let Tokens { collateral, debt } = tokens(env);
    for (i, id) in stage.feeds.iter().enumerate() {
        let unit = 10i128.pow(FEED_DECIMALS[i] - 6);
        let feed = FeedClient::new(env, &id);
        let price = stage.prices.get_unchecked(i as u32);
        feed.set_price_now(&Asset::Stellar(collateral.clone()), &(price * unit));
        feed.set_price_now(&Asset::Stellar(debt.clone()), &(1_000_000 * unit));
    }
}

fn borrow(env: &Env, pool: &Address, amount: i128) -> u32 {
    let left = token::Client::new(env, &tokens(env).debt).balance(pool);
    if left == 0 {
        return POOL_EMPTY;
    }
    let amount = amount.min(left);
    match PoolClient::new(env, pool).try_borrow(&env.current_contract_address(), &amount) {
        Ok(_) => 0,
        Err(Ok(error)) => error.get_code(),
        Err(Err(_)) => u32::MAX,
    }
}

/// Let the pool that is about to be called move `amount` of our tokens.
fn allow_transfer(env: &Env, token: &Address, to: &Address, amount: i128) {
    let me = env.current_contract_address();
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: symbol_short!("transfer"),
                args: (me, to.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
}
