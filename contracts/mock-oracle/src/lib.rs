//! # Mock oracle
//!
//! A SEP-40 oracle whose prices are set by its admin. Parallax's tests and
//! the testnet attack replay use it to play the part of a manipulated feed.
//! It is clearly not a price source: never point a real pool at it.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, Symbol,
    Vec,
};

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

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The oracle has been switched off to simulate an outage.
    Offline = 1,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Base,
    Decimals,
    Resolution,
    Offline,
    Assets,
    Price(Asset),
}

const BUMP: u32 = 30 * 17_280;
const THRESHOLD: u32 = BUMP - 17_280;

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn __constructor(env: Env, admin: Address, base: Asset, decimals: u32, resolution: u32) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Base, &base);
        s.set(&Key::Decimals, &decimals);
        s.set(&Key::Resolution, &resolution);
        s.set(&Key::Offline, &false);
        s.set(&Key::Assets, &Vec::<Asset>::new(&env));
        s.extend_ttl(THRESHOLD, BUMP);
    }

    /// Set the price of `asset`, observed at `timestamp` (Unix seconds).
    pub fn set_price(env: Env, asset: Asset, price: i128, timestamp: u64) {
        Self::admin(env.clone()).require_auth();
        let s = env.storage().instance();
        let mut assets: Vec<Asset> = s.get(&Key::Assets).unwrap();
        if !assets.contains(&asset) {
            assets.push_back(asset.clone());
            s.set(&Key::Assets, &assets);
        }
        let key = Key::Price(asset);
        env.storage()
            .persistent()
            .set(&key, &PriceData { price, timestamp });
        env.storage().persistent().extend_ttl(&key, THRESHOLD, BUMP);
        s.extend_ttl(THRESHOLD, BUMP);
    }

    /// Set the price of `asset` at the current ledger time.
    pub fn set_price_now(env: Env, asset: Asset, price: i128) {
        let now = env.ledger().timestamp();
        Self::set_price(env, asset, price, now);
    }

    /// Simulate an outage: every read fails while offline.
    pub fn set_offline(env: Env, offline: bool) {
        Self::admin(env.clone()).require_auth();
        env.storage().instance().set(&Key::Offline, &offline);
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    // SEP-40

    pub fn base(env: Env) -> Asset {
        env.storage().instance().get(&Key::Base).unwrap()
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        env.storage().instance().get(&Key::Assets).unwrap()
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&Key::Decimals).unwrap()
    }

    pub fn resolution(env: Env) -> u32 {
        env.storage().instance().get(&Key::Resolution).unwrap()
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let offline: bool = env.storage().instance().get(&Key::Offline).unwrap_or(false);
        if offline {
            panic_with_error!(&env, Error::Offline);
        }
        env.storage().persistent().get(&Key::Price(asset))
    }

    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        Self::lastprice(env, asset).filter(|p| p.timestamp == timestamp)
    }

    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        let last = Self::lastprice(env.clone(), asset)?;
        let mut out = Vec::new(&env);
        out.push_back(last);
        Some(out)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, Ledger},
        Env,
    };

    #[test]
    fn set_and_read() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000);
        let admin = Address::generate(&env);
        let usd = Asset::Other(symbol_short!("USD"));
        let id = env.register(MockOracle, (admin, usd.clone(), 7u32, 300u32));
        let c = MockOracleClient::new(&env, &id);
        let xlm = Asset::Other(symbol_short!("XLM"));
        assert_eq!(c.lastprice(&xlm), None);
        c.set_price_now(&xlm, &1_234_567);
        assert_eq!(
            c.lastprice(&xlm),
            Some(PriceData {
                price: 1_234_567,
                timestamp: 1_000
            })
        );
        assert_eq!(c.assets().len(), 1);
        assert_eq!(c.decimals(), 7);
        c.set_offline(&true);
        assert!(c.try_lastprice(&xlm).is_err());
    }
}
