//! Every error code the guard can return, each made to happen through the
//! public client.
//!
//! `trigger` matches on every variant with no catch-all arm, so a new error
//! code does not compile until it has a trigger here. `scripts/check-errors.mjs`
//! checks that `ALL`, the client's `PARALLAX_ERRORS` and `docs/ERRORS.md` list
//! the same codes as `errors.rs`.

extern crate std;

use soroban_sdk::symbol_short;

use super::{config, Fixture, TIMELOCK};
use crate::storage::Key;
use crate::{Asset, Change, Error};

/// Every code, in order.
const ALL: [Error; 13] = [
    Error::NotInitialized,
    Error::InvalidConfig,
    Error::InvalidSources,
    Error::AssetExists,
    Error::UnknownAsset,
    Error::ChangePending,
    Error::NothingPending,
    Error::TooEarly,
    Error::PriceUnavailable,
    Error::BaselineTooRecent,
    Error::InvalidParams,
    Error::TooManyAssets,
    Error::NotUnanimous,
];

/// The error a failed call returned, whichever error type its client uses.
fn code<E: Into<soroban_sdk::Error>>(e: E) -> soroban_sdk::Error {
    e.into()
}

/// Make a fresh guard return `error`, and return what it actually returned.
fn trigger(error: Error) -> soroban_sdk::Error {
    let f = Fixture::new();
    let xlm = Asset::Other(symbol_short!("XLM"));
    match error {
        Error::NotInitialized => {
            // The constructor stores every setting, so a deployed guard never
            // returns this. Remove one by hand to show that a missing setting
            // stops the call with this code instead of reading as a default.
            f.env.as_contract(&f.px.address, || {
                f.env.storage().instance().remove(&Key::Config)
            });
            code(f.px.try_config().unwrap_err().unwrap())
        }
        Error::InvalidConfig => {
            f.add("XLM", 1);
            let mut cfg = config();
            cfg.min_quorum = 4; // XLM has only three sources.
            code(f.px.try_propose(&Change::Config(cfg)).unwrap_err().unwrap())
        }
        Error::InvalidSources => {
            let mut one = f.sources("XLM", 1);
            one.pop_back();
            one.pop_back();
            code(f.px.try_add_asset(&xlm, &one).unwrap_err().unwrap())
        }
        Error::AssetExists => {
            f.add("XLM", 1);
            code(
                f.px.try_add_asset(&xlm, &f.sources("XLM", 1))
                    .unwrap_err()
                    .unwrap(),
            )
        }
        Error::UnknownAsset => code(f.px.try_sources(&xlm).unwrap_err().unwrap()),
        Error::ChangePending => {
            f.px.propose(&Change::Timelock(10));
            code(
                f.px.try_propose(&Change::Timelock(20))
                    .unwrap_err()
                    .unwrap(),
            )
        }
        Error::NothingPending => code(f.px.try_execute().unwrap_err().unwrap()),
        Error::TooEarly => {
            f.px.propose(&Change::Timelock(10));
            f.advance(TIMELOCK - 1);
            code(f.px.try_execute().unwrap_err().unwrap())
        }
        Error::PriceUnavailable => {
            // Guarded, but no source has reported a price yet.
            let xlm = f.add("XLM", 1);
            code(f.px.try_checkpoint(&xlm).unwrap_err().unwrap())
        }
        Error::BaselineTooRecent => {
            let xlm = f.add_with_baseline("XLM", 1, 120_000);
            code(f.px.try_checkpoint(&xlm).unwrap_err().unwrap())
        }
        Error::InvalidParams => code(
            f.px.try_propose(&Change::Timelock(crate::MAX_TIMELOCK + 1))
                .unwrap_err()
                .unwrap(),
        ),
        Error::TooManyAssets => {
            for i in 0..crate::MAX_ASSETS {
                f.add(&std::format!("A{}", i), i as u8);
            }
            let extra = Asset::Other(symbol_short!("EXTRA"));
            code(
                f.px.try_add_asset(&extra, &f.sources("EXTRA", 200))
                    .unwrap_err()
                    .unwrap(),
            )
        }
        Error::NotUnanimous => {
            // Two of three sources agree: enough to price, not to remember.
            let xlm = f.add_with_baseline("XLM", 1, 100_000);
            f.advance(300);
            f.set_prices("XLM", 1, [110_000, 110_000, 100_000], [5, 5, 5]);
            code(f.px.try_checkpoint(&xlm).unwrap_err().unwrap())
        }
    }
}

#[test]
fn every_error_code_can_happen() {
    for (i, error) in ALL.iter().enumerate() {
        assert_eq!(*error as u32, i as u32 + 1, "ALL lists the codes in order");
        assert_eq!(trigger(*error), code(*error), "{:?}", error);
    }
}
