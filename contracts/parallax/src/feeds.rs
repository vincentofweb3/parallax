//! Read adapters, one per oracle family. Each returns the source's price at
//! its own decimals and the observation time in Unix seconds, or `None`
//! if the call fails for any reason. A failing source never makes Parallax
//! panic; it is simply counted as unavailable.
//!
//! Interfaces were taken from each provider's published code:
//! - SEP-40: `lastprice(asset) -> Option<PriceData>` (Reflector, sep-40-oracle crate).
//! - Chainlink Data Feeds proxy on Stellar:
//!   `latest_round(data_id: BytesN<32>, decimals: u32) -> Result<Round, ProxyReadError>`,
//!   where `Round { answer: I256, round_id: u64, timestamp: u64 }` (seconds).
//! - RedStone adapter on Stellar:
//!   `read_price_data_for_feed(feed_id: String) -> Result<PriceData, Error>`,
//!   where `PriceData { price: U256, package_timestamp: u64, write_timestamp: u64 }`
//!   (8 decimals, timestamps in milliseconds).

use soroban_sdk::{contractclient, contracterror, contracttype, BytesN, Env, String, I256, U256};

use crate::types::{Asset, Feed, PriceData, Source};

#[allow(dead_code)]
#[contractclient(name = "Sep40Client")]
pub trait Sep40 {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

/// Chainlink's `Round`, as defined in chainlink-stellar's proxy interface.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChainlinkRound {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ProxyReadError {
    NoDataPresent = 50,
    InvalidDecimals = 51,
    RoundsToZero = 52,
}

#[allow(dead_code)]
#[contractclient(name = "ChainlinkProxyClient")]
pub trait ChainlinkProxy {
    fn latest_round(
        env: Env,
        data_id: BytesN<32>,
        decimals: u32,
    ) -> Result<ChainlinkRound, ProxyReadError>;
}

/// RedStone's `PriceData`, as defined in its Stellar connector.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RedStonePriceData {
    pub price: U256,
    pub package_timestamp: u64,
    pub write_timestamp: u64,
}

#[allow(dead_code)]
#[contractclient(name = "RedStoneAdapterClient")]
pub trait RedStoneAdapter {
    fn read_price_data_for_feed(
        env: Env,
        feed_id: String,
    ) -> Result<RedStonePriceData, soroban_sdk::Error>;
}

/// The most decimals Parallax accepts from any source.
pub const MAX_SOURCE_DECIMALS: u32 = 18;

/// RedStone publishes prices with 8 decimals.
pub const REDSTONE_DECIMALS: u32 = 8;

/// Largest staleness limit, for a source or for the guard: 24 hours. Blend
/// pools reject any price older than that, and Parallax reports the oldest
/// reading it used, so a longer limit would give prices no pool accepts.
pub const MAX_SOURCE_AGE: u64 = 24 * 60 * 60;

/// A raw reading: price at the source's own decimals, time in seconds.
pub struct Raw {
    pub price: i128,
    pub timestamp: u64,
}

/// Read one source. Never panics.
pub fn read(env: &Env, source: &Source) -> Option<Raw> {
    match &source.feed {
        Feed::Sep40(oracle, asset) => match Sep40Client::new(env, oracle).try_lastprice(asset) {
            Ok(Ok(Some(p))) => Some(Raw {
                price: p.price,
                timestamp: p.timestamp,
            }),
            _ => None,
        },
        Feed::Chainlink(proxy, data_id) => {
            match ChainlinkProxyClient::new(env, proxy).try_latest_round(data_id, &source.decimals)
            {
                Ok(Ok(round)) => Some(Raw {
                    price: round.answer.to_i128()?,
                    timestamp: round.timestamp,
                }),
                _ => None,
            }
        }
        Feed::RedStone(adapter, feed_id) => {
            match RedStoneAdapterClient::new(env, adapter).try_read_price_data_for_feed(feed_id) {
                Ok(Ok(data)) => {
                    let price = data.price.to_u128()?;
                    if price > i128::MAX as u128 {
                        return None;
                    }
                    Some(Raw {
                        price: price as i128,
                        timestamp: data.package_timestamp / 1000,
                    })
                }
                _ => None,
            }
        }
    }
}

/// Check a source's settings when it is added. For SEP-40 sources this asks
/// the oracle for its decimals, so a misconfigured source is caught before
/// any pool depends on it.
pub fn validate(env: &Env, source: &Source) -> bool {
    if source.decimals > MAX_SOURCE_DECIMALS || source.max_age > MAX_SOURCE_AGE {
        return false;
    }
    match &source.feed {
        Feed::Sep40(oracle, _) => matches!(
            Sep40Client::new(env, oracle).try_decimals(),
            Ok(Ok(d)) if d == source.decimals
        ),
        Feed::Chainlink(_, _) => true,
        Feed::RedStone(_, _) => source.decimals == REDSTONE_DECIMALS,
    }
}
