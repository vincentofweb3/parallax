//! # Mini Lend
//!
//! A deliberately small lending pool that prices collateral the way a Blend
//! pool does: it calls `lastprice(Asset::Stellar(token))` on its oracle and
//! stops if the answer is `None`. Parallax uses it to replay the February
//! 2026 oracle attack on testnet. It is a demo, not a product: no interest,
//! no liquidations, one collateral and one borrowable token.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Symbol,
};

/// SEP-40 asset identifier (same encoding as every SEP-40 oracle).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[allow(dead_code)]
#[soroban_sdk::contractclient(name = "OracleClient")]
pub trait Oracle {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The oracle gave no price: the pool refuses to act.
    OraclePriceUnavailable = 1,
    /// The position would be worth less than the debt allows.
    InsufficientCollateral = 2,
    /// The pool does not hold enough of the borrowable token.
    InsufficientLiquidity = 3,
    /// Zero or negative amount, or more than the position holds.
    InvalidAmount = 4,
    /// An arithmetic overflow.
    Overflow = 5,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Position {
    pub collateral: i128,
    pub debt: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settings {
    pub oracle: Address,
    pub collateral: Address,
    pub debt: Address,
    /// Share of collateral value that can be borrowed, in basis points.
    pub collateral_factor_bps: u32,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Settings,
    Position(Address),
}

#[contractevent(topics = ["borrow"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Borrowed {
    #[topic]
    pub user: Address,
    pub amount: i128,
    pub collateral_price: i128,
}

const BUMP: u32 = 30 * 17_280;
const THRESHOLD: u32 = BUMP - 17_280;

#[contract]
pub struct MiniLend;

#[contractimpl]
impl MiniLend {
    pub fn __constructor(
        env: Env,
        oracle: Address,
        collateral: Address,
        debt: Address,
        collateral_factor_bps: u32,
    ) {
        let settings = Settings {
            oracle,
            collateral,
            debt,
            collateral_factor_bps: collateral_factor_bps.min(9_500),
        };
        env.storage().instance().set(&Key::Settings, &settings);
        env.storage().instance().extend_ttl(THRESHOLD, BUMP);
    }

    pub fn settings(env: Env) -> Settings {
        env.storage().instance().get(&Key::Settings).unwrap()
    }

    pub fn position(env: Env, user: Address) -> Position {
        env.storage()
            .persistent()
            .get(&Key::Position(user))
            .unwrap_or_default()
    }

    /// Add borrowable tokens to the pool (the lenders' side).
    pub fn supply(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let s = Self::settings(env.clone());
        token::Client::new(&env, &s.debt).transfer(&from, env.current_contract_address(), &amount);
        Ok(())
    }

    /// Lock collateral.
    pub fn deposit(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let s = Self::settings(env.clone());
        token::Client::new(&env, &s.collateral).transfer(
            &user,
            env.current_contract_address(),
            &amount,
        );
        let mut p = Self::position(env.clone(), user.clone());
        p.collateral = p.collateral.checked_add(amount).ok_or(Error::Overflow)?;
        save(&env, &user, &p);
        Ok(p)
    }

    /// Borrow against locked collateral, priced by the oracle.
    pub fn borrow(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let s = Self::settings(env.clone());
        let debt_token = token::Client::new(&env, &s.debt);
        if debt_token.balance(&env.current_contract_address()) < amount {
            return Err(Error::InsufficientLiquidity);
        }
        let mut p = Self::position(env.clone(), user.clone());
        p.debt = p.debt.checked_add(amount).ok_or(Error::Overflow)?;
        let collateral_price = check_health(&env, &s, &p)?;
        save(&env, &user, &p);
        debt_token.transfer(&env.current_contract_address(), &user, &amount);
        Borrowed {
            user,
            amount,
            collateral_price,
        }
        .publish(&env);
        Ok(p)
    }

    /// Pay back debt.
    pub fn repay(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        let mut p = Self::position(env.clone(), user.clone());
        if amount <= 0 || amount > p.debt {
            return Err(Error::InvalidAmount);
        }
        let s = Self::settings(env.clone());
        token::Client::new(&env, &s.debt).transfer(&user, env.current_contract_address(), &amount);
        p.debt -= amount;
        save(&env, &user, &p);
        Ok(p)
    }

    /// Take collateral back, as long as the remaining debt stays covered.
    pub fn withdraw(env: Env, user: Address, amount: i128) -> Result<Position, Error> {
        user.require_auth();
        let mut p = Self::position(env.clone(), user.clone());
        if amount <= 0 || amount > p.collateral {
            return Err(Error::InvalidAmount);
        }
        p.collateral -= amount;
        let s = Self::settings(env.clone());
        if p.debt > 0 {
            check_health(&env, &s, &p)?;
        }
        save(&env, &user, &p);
        token::Client::new(&env, &s.collateral).transfer(
            &env.current_contract_address(),
            &user,
            &amount,
        );
        Ok(p)
    }
}

fn save(env: &Env, user: &Address, p: &Position) {
    let key = Key::Position(user.clone());
    env.storage().persistent().set(&key, p);
    env.storage().persistent().extend_ttl(&key, THRESHOLD, BUMP);
}

/// Price both tokens and check the debt is within the collateral factor.
/// Returns the collateral price used.
fn check_health(env: &Env, s: &Settings, p: &Position) -> Result<i128, Error> {
    let oracle = OracleClient::new(env, &s.oracle);
    let price = |token: &Address| -> Result<i128, Error> {
        match oracle.lastprice(&Asset::Stellar(token.clone())) {
            Some(d) if d.price > 0 => Ok(d.price),
            _ => Err(Error::OraclePriceUnavailable),
        }
    };
    let cp = price(&s.collateral)?;
    let dp = price(&s.debt)?;
    // Both values share the oracle's decimals, so they cancel out.
    let collateral_value = p.collateral.checked_mul(cp).ok_or(Error::Overflow)?;
    let borrowable = collateral_value / 10_000 * s.collateral_factor_bps as i128;
    let debt_value = p.debt.checked_mul(dp).ok_or(Error::Overflow)?;
    if debt_value > borrowable {
        return Err(Error::InsufficientCollateral);
    }
    Ok(cp)
}
