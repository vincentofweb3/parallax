//! The February 2026 attack, replayed against Blend's own contracts.
//!
//! The replay in `test.rs` uses `mini-lend`, a small pool written for this
//! repository. This file runs the same attack against the real Blend v2
//! pool, pool factory, backstop and Comet LP, loaded from the compiled wasm
//! in `vendor/blend`. Those files are byte-for-byte the wasm Blend deployed
//! on Stellar testnet (see `vendor/blend/README.md` for the hashes), so this
//! shows how an unmodified Blend pool behaves with Parallax as its oracle.

use super::*;

// Generated clients for Blend's wasm.
#[allow(clippy::too_many_arguments)]
mod pool {
    soroban_sdk::contractimport!(file = "../../vendor/blend/pool.wasm");
}
#[allow(clippy::too_many_arguments)]
mod pool_factory {
    soroban_sdk::contractimport!(file = "../../vendor/blend/pool_factory.wasm");
}
#[allow(clippy::too_many_arguments)]
mod backstop {
    soroban_sdk::contractimport!(file = "../../vendor/blend/backstop.wasm");
}
#[allow(clippy::too_many_arguments)]
mod comet {
    soroban_sdk::contractimport!(file = "../../vendor/blend/comet.wasm");
}
#[allow(clippy::too_many_arguments)]
mod emitter {
    soroban_sdk::contractimport!(file = "../../vendor/blend/emitter.wasm");
}

// Blend's request types (pool/src/pool/actions.rs).
const SUPPLY: u32 = 0;
const SUPPLY_COLLATERAL: u32 = 2;
const WITHDRAW_COLLATERAL: u32 = 3;
const BORROW: u32 = 4;
const REPAY: u32 = 5;

/// Blend's error for a borrow the collateral doesn't cover.
const INVALID_HF: u32 = 1205;

/// The same sizes as the testnet replay: 1,000,000 DUSDC lent, 12,500
/// DUSTRY of collateral (about $13,250 at the real price).
const LENT: i128 = 1_000_000 * ONE;
const COLLATERAL: i128 = 12_500 * ONE;
/// What the attacker asks for once the feed reads $107: 95% of the pool,
/// the most Blend lets anyone borrow from a reserve.
const GRAB: i128 = 950_000 * ONE;

struct Blend<'a> {
    pool: pool::Client<'a>,
    dustry: Address,
    dusdc: Address,
    attacker: Address,
}

fn reserve(c_factor: u32, l_factor: u32) -> pool::ReserveConfig {
    pool::ReserveConfig {
        index: 0,
        decimals: 7,
        c_factor,
        l_factor,
        util: 8_000_000,
        max_util: 9_500_000,
        r_base: 50_000,
        r_one: 500_000,
        r_two: 5_000_000,
        r_three: 15_000_000,
        reactivity: 20,
        supply_cap: i128::MAX,
        enabled: true,
    }
}

fn req(request_type: u32, address: &Address, amount: i128) -> pool::Request {
    pool::Request {
        request_type,
        address: address.clone(),
        amount,
    }
}

/// Deploys Blend (emitter, backstop, pool factory, Comet LP) and one pool
/// whose oracle is `oracle`, funds its backstop, switches it on, and has a
/// lender supply 1,000,000 DUSDC and the attacker post 12,500 DUSTRY.
fn blend_pool<'a>(f: &Fixture<'a>, oracle: &Address) -> Blend<'a> {
    let env = &f.env;
    env.cost_estimate().budget().reset_unlimited();
    let admin = f.admin.clone();
    let sac = |a: &Address| token::StellarAssetClient::new(env, a);

    // Tokens: BLND and USDC for the backstop, DUSTRY and DUSDC for the pool.
    let issuer = Address::generate(env);
    let new_token = || {
        env.register_stellar_asset_contract_v2(issuer.clone())
            .address()
    };
    let (blnd, usdc, dustry, dusdc) = (new_token(), new_token(), new_token(), new_token());

    // Comet LP, 80% BLND / 20% USDC, as Blend's backstop expects.
    let lp = env.register(comet::WASM, ());
    let lp_client = comet::Client::new(env, &lp);
    sac(&blnd).mint(&admin, &(1_000_000 * ONE));
    sac(&usdc).mint(&admin, &(25_000 * ONE));
    lp_client.init(
        &admin,
        &vec![env, blnd.clone(), usdc.clone()],
        &vec![env, 8_000_000i128, 2_000_000i128],
        &vec![env, 1_000_000 * ONE, 25_000 * ONE],
        &30_000,
    );

    // Blend's emitter, backstop and pool factory point at each other.
    let emitter = env.register(emitter::WASM, ());
    let backstop_id = Address::generate(env);
    let factory_id = Address::generate(env);
    env.register_at(
        &backstop_id,
        backstop::WASM,
        (
            lp.clone(),
            emitter.clone(),
            blnd.clone(),
            usdc.clone(),
            factory_id.clone(),
            Vec::<(Address, i128)>::new(env),
        ),
    );
    let pool_hash = env.deployer().upload_contract_wasm(pool::WASM);
    env.register_at(
        &factory_id,
        pool_factory::WASM,
        (pool_factory::PoolInitMeta {
            backstop: backstop_id.clone(),
            pool_hash,
            blnd_id: blnd.clone(),
        },),
    );

    // The pool itself, created the way every Blend pool is.
    let pool_id = pool_factory::Client::new(env, &factory_id).deploy(
        &admin,
        &String::from_str(env, "Replay"),
        &BytesN::from_array(env, &[7u8; 32]),
        oracle,
        &1_000_000,
        &4,
        &0,
    );
    let pool = pool::Client::new(env, &pool_id);
    // DUSTRY is collateral at 75%, DUSDC is what gets borrowed.
    pool.queue_set_reserve(&dustry, &reserve(7_500_000, 0));
    pool.set_reserve(&dustry);
    pool.queue_set_reserve(&dusdc, &reserve(0, 10_000_000));
    pool.set_reserve(&dusdc);

    // Fund the backstop past Blend's threshold and switch the pool on.
    let shares = token::Client::new(env, &lp).balance(&admin);
    backstop::Client::new(env, &backstop_id).deposit(&admin, &pool_id, &shares);
    pool.set_status(&0);

    let lender = Address::generate(env);
    let attacker = Address::generate(env);
    sac(&dusdc).mint(&lender, &LENT);
    pool.submit(
        &lender,
        &lender,
        &lender,
        &vec![env, req(SUPPLY, &dusdc, LENT)],
    );
    sac(&dustry).mint(&attacker, &COLLATERAL);
    pool.submit(
        &attacker,
        &attacker,
        &attacker,
        &vec![env, req(SUPPLY_COLLATERAL, &dustry, COLLATERAL)],
    );

    Blend {
        pool,
        dustry,
        dusdc,
        attacker,
    }
}

fn guard(f: &Fixture, b: &Blend) {
    for (token, ticker, tag) in [(&b.dustry, "USTRY", 10u8), (&b.dusdc, "USDC", 11u8)] {
        let sources = vec![
            &f.env,
            Source {
                label: symbol_short!("reflector"),
                feed: Feed::Sep40(f.reflector.address.clone(), Asset::Stellar(token.clone())),
                decimals: REFLECTOR_DEC,
                max_age: 0,
            },
            Source {
                label: symbol_short!("redstone"),
                feed: Feed::RedStone(f.redstone.address.clone(), String::from_str(&f.env, ticker)),
                decimals: 8,
                max_age: 0,
            },
            Source {
                label: symbol_short!("chainlink"),
                feed: Feed::Chainlink(f.chainlink.address.clone(), f.data_id(tag)),
                decimals: CHAINLINK_DEC,
                max_age: 0,
            },
        ];
        f.px.add_asset(&Asset::Stellar(token.clone()), &sources);
    }
}

/// Sets DUSTRY on the three feeds (in millionths of a dollar) and DUSDC at $1.
fn price(f: &Fixture, b: &Blend, dustry: [i128; 3]) {
    let now = f.now();
    for (token, micros) in [(&b.dustry, dustry[0]), (&b.dusdc, USDC_REAL)] {
        f.reflector.set_price(
            &MockAsset::Stellar(token.clone()),
            &(micros * 100_000_000),
            &now,
        );
    }
    for (ticker, micros) in [("USTRY", dustry[1]), ("USDC", USDC_REAL)] {
        f.redstone.set(
            &String::from_str(&f.env, ticker),
            &((micros * 100) as u128),
            &(now * 1000),
        );
    }
    f.chainlink
        .set(&f.data_id(10), &(dustry[2] * 1_000_000_000_000), &now);
    f.chainlink
        .set(&f.data_id(11), &(USDC_REAL * 1_000_000_000_000), &now);
}

fn usdc_held(f: &Fixture, b: &Blend, who: &Address) -> i128 {
    token::Client::new(&f.env, &b.dusdc).balance(who)
}

fn borrow(b: &Blend, amount: i128) -> Result<(), ()> {
    let env = &b.pool.env;
    match b.pool.try_submit(
        &b.attacker,
        &b.attacker,
        &b.attacker,
        &vec![env, req(BORROW, &b.dusdc, amount)],
    ) {
        Ok(Ok(_)) => Ok(()),
        _ => Err(()),
    }
}

fn borrow_error(b: &Blend, amount: i128) -> u32 {
    let env = &b.pool.env;
    let err = b
        .pool
        .try_submit(
            &b.attacker,
            &b.attacker,
            &b.attacker,
            &vec![env, req(BORROW, &b.dusdc, amount)],
        )
        .unwrap_err()
        .unwrap();
    match err {
        e if e.is_type(soroban_sdk::xdr::ScErrorType::Contract) => e.get_code(),
        _ => 0,
    }
}

#[test]
fn blend_pool_on_one_feed_is_drained() {
    let f = Fixture::new();
    // The pool's oracle is the thin feed itself, as in February.
    let b = blend_pool(&f, &f.reflector.address);
    price(&f, &b, [USTRY_REAL; 3]);
    // Honest limit: 12,500 x $1.06 x 75% = $9,937.50.
    assert_eq!(borrow_error(&b, 9_950 * ONE), INVALID_HF);

    price(&f, &b, [USTRY_PUMPED, USTRY_REAL, USTRY_REAL]);
    // 12,500 x $107 x 75% = $1,003,125, so Blend lends 95% of the pool.
    borrow(&b, GRAB).unwrap();
    assert_eq!(usdc_held(&f, &b, &b.attacker), GRAB);
    assert_eq!(usdc_held(&f, &b, &b.pool.address), LENT - GRAB);
}

#[test]
fn blend_pool_on_parallax_refuses_the_same_borrow() {
    let f = Fixture::new();
    let b = blend_pool(&f, &f.px.address);
    guard(&f, &b);
    price(&f, &b, [USTRY_REAL; 3]);
    f.px.checkpoint(&Asset::Stellar(b.dustry.clone()));

    f.advance(60);
    price(&f, &b, [USTRY_PUMPED, USTRY_REAL, USTRY_REAL]);
    // Parallax drops the pushed feed, so Blend values the collateral at
    // $1.06 and turns the big borrow down with its own health check.
    assert_eq!(borrow_error(&b, GRAB), INVALID_HF);
    assert_eq!(usdc_held(&f, &b, &b.pool.address), LENT);
    // An honest-sized loan still works: the pool is running, not frozen.
    borrow(&b, 9_000 * ONE).unwrap();
    assert_eq!(usdc_held(&f, &b, &b.attacker), 9_000 * ONE);
}

#[test]
fn blend_pool_on_parallax_pauses_when_two_feeds_are_pushed() {
    let f = Fixture::new();
    let b = blend_pool(&f, &f.px.address);
    guard(&f, &b);
    price(&f, &b, [USTRY_REAL; 3]);
    f.px.checkpoint(&Asset::Stellar(b.dustry.clone()));
    borrow(&b, 5_000 * ONE).unwrap();

    f.advance(60);
    price(&f, &b, [USTRY_PUMPED, USTRY_PUMPED, USTRY_REAL]);
    assert_eq!(f.px.lastprice(&Asset::Stellar(b.dustry.clone())), None);
    // With no price, Blend stops every action that needs one: borrowing...
    assert!(borrow(&b, GRAB).is_err());
    // ...and taking collateral out. (Liquidations need a price too, so they
    // wait as well; see the trade-off in SECURITY.md.)
    let env = &f.env;
    let out = b.pool.try_submit(
        &b.attacker,
        &b.attacker,
        &b.attacker,
        &vec![env, req(WITHDRAW_COLLATERAL, &b.dustry, ONE)],
    );
    assert!(!matches!(out, Ok(Ok(_))));
    // Repaying doesn't need a price, so borrowers can still pay back.
    b.pool.submit(
        &b.attacker,
        &b.attacker,
        &b.attacker,
        &vec![env, req(REPAY, &b.dusdc, 1_000 * ONE)],
    );
    assert_eq!(usdc_held(&f, &b, &b.pool.address), LENT - 4_000 * ONE);
}

/// The attack that broke the first version of Parallax: hold two of three
/// feeds at $107 and call `checkpoint` whenever it is allowed. Back then the
/// baseline climbed 20% per call and the pool was drained after 25 calls, 130
/// minutes in. Now the honest feed's dissent freezes the baseline, however
/// long the attacker keeps it up.
#[test]
fn blend_pool_on_parallax_outlasts_two_liars_for_a_week() {
    let f = Fixture::new();
    let b = blend_pool(&f, &f.px.address);
    guard(&f, &b);
    price(&f, &b, [USTRY_REAL; 3]);
    let asset = Asset::Stellar(b.dustry.clone());
    f.px.checkpoint(&asset);

    let liars = [USTRY_PUMPED, USTRY_PUMPED, USTRY_REAL];
    // Every five minutes for the first three hours, then hourly for a week.
    let waits = std::iter::repeat_n(300, 36).chain(std::iter::repeat_n(3_600, 165));
    for wait in waits {
        f.advance(wait);
        price(&f, &b, liars);
        assert_eq!(
            f.px.try_checkpoint(&asset).unwrap_err().unwrap(),
            Error::NotUnanimous.into()
        );
        assert!(borrow(&b, GRAB).is_err());
    }
    assert_eq!(f.px.baseline(&asset).unwrap().price, px(USTRY_REAL));
    assert_eq!(usdc_held(&f, &b, &b.pool.address), LENT);

    // The moment the feeds tell the truth again, the pool is back.
    price(&f, &b, [USTRY_REAL; 3]);
    borrow(&b, 9_000 * ONE).unwrap();
}

/// The most two lying feeds can do is move the price by `max_jump_bps` (20%).
/// At Blend's 75% collateral factor the loan is still worth less than the
/// collateral behind it, so the pool is left whole.
#[test]
fn two_liars_inside_the_jump_limit_cannot_leave_bad_debt() {
    let f = Fixture::new();
    let b = blend_pool(&f, &f.px.address);
    guard(&f, &b);
    price(&f, &b, [USTRY_REAL; 3]);
    f.px.checkpoint(&Asset::Stellar(b.dustry.clone()));

    f.advance(60);
    let nudged = USTRY_REAL * 12 / 10;
    price(&f, &b, [nudged, nudged, USTRY_REAL]);
    // 12,500 x $1.272 x 75% = $11,925, against $13,250 of real collateral.
    borrow(&b, 11_900 * ONE).unwrap();
    assert!(borrow(&b, 100 * ONE).is_err());
    let collateral_value = COLLATERAL * USTRY_REAL / USDC_REAL;
    assert!(usdc_held(&f, &b, &b.attacker) < collateral_value);
}

/// What no set of feeds can prove wrong: every source lying together. The
/// baseline still limits it to 20% per five minutes, so the pool refuses for
/// more than two hours, with a `refused` event on every attempt.
#[test]
fn every_source_lying_together_is_the_limit() {
    let f = Fixture::new();
    let b = blend_pool(&f, &f.px.address);
    guard(&f, &b);
    price(&f, &b, [USTRY_REAL; 3]);
    let asset = Asset::Stellar(b.dustry.clone());
    f.px.checkpoint(&asset);
    let start = f.now();
    loop {
        f.advance(300);
        price(&f, &b, [USTRY_PUMPED; 3]);
        if f.px.lastprice(&asset).is_some() {
            break;
        }
        assert!(borrow(&b, GRAB).is_err());
        f.px.checkpoint(&asset);
    }
    assert!(f.now() - start >= 2 * 3_600);
}

/// Blend rejects prices older than 24 hours. Every price Parallax gives must
/// pass that check, even when a heartbeat source is as old as it may be.
#[test]
fn blend_accepts_the_oldest_price_parallax_gives() {
    let f = Fixture::new();
    let b = blend_pool(&f, &f.px.address);
    let day = crate::feeds::MAX_SOURCE_AGE;
    for (token, ticker, tag) in [(&b.dustry, "USTRY", 10u8), (&b.dusdc, "USDC", 11u8)] {
        let sources = vec![
            &f.env,
            Source {
                label: symbol_short!("reflector"),
                feed: Feed::Sep40(f.reflector.address.clone(), Asset::Stellar(token.clone())),
                decimals: REFLECTOR_DEC,
                max_age: 0,
            },
            Source {
                label: symbol_short!("redstone"),
                feed: Feed::RedStone(f.redstone.address.clone(), String::from_str(&f.env, ticker)),
                decimals: 8,
                max_age: day,
            },
            Source {
                label: symbol_short!("chainlink"),
                feed: Feed::Chainlink(f.chainlink.address.clone(), f.data_id(tag)),
                decimals: CHAINLINK_DEC,
                max_age: day,
            },
        ];
        f.px.add_asset(&Asset::Stellar(token.clone()), &sources);
    }
    price(&f, &b, [USTRY_REAL; 3]);
    let asset = Asset::Stellar(b.dustry.clone());
    f.px.checkpoint(&asset);
    let redstone_at = |age: u64| {
        f.redstone.set(
            &String::from_str(&f.env, "USTRY"),
            &((USTRY_REAL * 100) as u128),
            &((f.now() - age) * 1000),
        );
    };

    // Exactly 24 hours old: the oldest reading used, and Blend takes it.
    redstone_at(day);
    assert_eq!(f.px.lastprice(&asset).unwrap().timestamp, f.now() - day);
    borrow(&b, 1_000 * ONE).unwrap();

    // One second older: Parallax leaves it out, so Blend never sees it.
    redstone_at(day + 1);
    assert_eq!(f.px.check(&asset).sources_used, 2);
    assert_eq!(f.px.lastprice(&asset).unwrap().timestamp, f.now());
    borrow(&b, 1_000 * ONE).unwrap();
}
