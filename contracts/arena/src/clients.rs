//! The parts of the guard, feed and pool interfaces the arena calls. The
//! types encode exactly as the originals do; importing those crates would
//! export their functions from the arena's wasm too.

#![allow(dead_code)]

use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Feed {
    Sep40(Address, Asset),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Source {
    pub label: Symbol,
    pub feed: Feed,
    pub decimals: u32,
    pub max_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub max_age: u64,
    pub max_spread_bps: u32,
    pub min_quorum: u32,
    pub outlier_policy: u32,
    pub max_jump_bps: u32,
    pub baseline_max_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub collateral: i128,
    pub debt: i128,
}

#[contractclient(name = "FeedClient")]
pub trait MockFeed {
    fn set_price_now(env: Env, asset: Asset, price: i128);
}

#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn add_asset(env: Env, asset: Asset, sources: Vec<Source>);
    fn checkpoint(env: Env, asset: Asset) -> PriceData;
}

#[contractclient(name = "PoolClient")]
pub trait Pool {
    fn supply(env: Env, from: Address, amount: i128);
    fn deposit(env: Env, user: Address, amount: i128) -> Position;
    fn borrow(env: Env, user: Address, amount: i128) -> Position;
}
