//! Storage keys and helpers.
//!
//! Small, global settings live in instance storage. Per-asset data (its
//! sources and baseline) lives in persistent storage and has its time to
//! live extended whenever it is read.

use soroban_sdk::{contracttype, panic_with_error, Address, Env, Vec};

use crate::errors::Error;
use crate::types::{Asset, Config, Pending, PriceData, Source};

/// About one day of ledgers at 5-second closes. Used only for TTL maths.
const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;
const ASSET_BUMP: u32 = 60 * DAY_IN_LEDGERS;
const ASSET_THRESHOLD: u32 = ASSET_BUMP - DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
pub enum Key {
    Admin,
    Base,
    Decimals,
    Resolution,
    Timelock,
    Config,
    Assets,
    Pending,
    Sources(Asset),
    Baseline(Asset),
}

pub fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

fn get_instance<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key) -> T {
    env.storage()
        .instance()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, Error::NotInitialized))
}

pub fn admin(env: &Env) -> Address {
    get_instance(env, &Key::Admin)
}
pub fn set_admin(env: &Env, admin: &Address) {
    env.storage().instance().set(&Key::Admin, admin);
}

pub fn base(env: &Env) -> Asset {
    get_instance(env, &Key::Base)
}
pub fn set_base(env: &Env, base: &Asset) {
    env.storage().instance().set(&Key::Base, base);
}

pub fn decimals(env: &Env) -> u32 {
    get_instance(env, &Key::Decimals)
}
pub fn set_decimals(env: &Env, decimals: u32) {
    env.storage().instance().set(&Key::Decimals, &decimals);
}

pub fn resolution(env: &Env) -> u32 {
    get_instance(env, &Key::Resolution)
}
pub fn set_resolution(env: &Env, resolution: u32) {
    env.storage().instance().set(&Key::Resolution, &resolution);
}

pub fn timelock(env: &Env) -> u64 {
    get_instance(env, &Key::Timelock)
}
pub fn set_timelock(env: &Env, seconds: u64) {
    env.storage().instance().set(&Key::Timelock, &seconds);
}

pub fn config(env: &Env) -> Config {
    get_instance(env, &Key::Config)
}
pub fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&Key::Config, config);
}

pub fn assets(env: &Env) -> Vec<Asset> {
    env.storage()
        .instance()
        .get(&Key::Assets)
        .unwrap_or_else(|| Vec::new(env))
}
pub fn set_assets(env: &Env, assets: &Vec<Asset>) {
    env.storage().instance().set(&Key::Assets, assets);
}

pub fn pending(env: &Env) -> Option<Pending> {
    env.storage().instance().get(&Key::Pending)
}
pub fn set_pending(env: &Env, pending: &Pending) {
    env.storage().instance().set(&Key::Pending, pending);
}
pub fn clear_pending(env: &Env) {
    env.storage().instance().remove(&Key::Pending);
}

pub fn sources(env: &Env, asset: &Asset) -> Option<Vec<Source>> {
    let key = Key::Sources(asset.clone());
    let found: Option<Vec<Source>> = env.storage().persistent().get(&key);
    if found.is_some() {
        env.storage()
            .persistent()
            .extend_ttl(&key, ASSET_THRESHOLD, ASSET_BUMP);
    }
    found
}
pub fn set_sources(env: &Env, asset: &Asset, sources: &Vec<Source>) {
    let key = Key::Sources(asset.clone());
    env.storage().persistent().set(&key, sources);
    env.storage()
        .persistent()
        .extend_ttl(&key, ASSET_THRESHOLD, ASSET_BUMP);
}
pub fn remove_sources(env: &Env, asset: &Asset) {
    env.storage()
        .persistent()
        .remove(&Key::Sources(asset.clone()));
    env.storage()
        .persistent()
        .remove(&Key::Baseline(asset.clone()));
}

pub fn baseline(env: &Env, asset: &Asset) -> Option<PriceData> {
    let key = Key::Baseline(asset.clone());
    let found: Option<PriceData> = env.storage().persistent().get(&key);
    if found.is_some() {
        env.storage()
            .persistent()
            .extend_ttl(&key, ASSET_THRESHOLD, ASSET_BUMP);
    }
    found
}
pub fn set_baseline(env: &Env, asset: &Asset, data: &PriceData) {
    let key = Key::Baseline(asset.clone());
    env.storage().persistent().set(&key, data);
    env.storage()
        .persistent()
        .extend_ttl(&key, ASSET_THRESHOLD, ASSET_BUMP);
}
pub fn remove_baseline(env: &Env, asset: &Asset) {
    env.storage()
        .persistent()
        .remove(&Key::Baseline(asset.clone()));
}
