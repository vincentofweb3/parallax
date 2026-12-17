//! The guard: read every source, normalise, drop bad readings, take the
//! median, check agreement and the baseline, and explain the result.

use soroban_sdk::{Env, Vec};

use crate::feeds;
use crate::math::{deviation_bps, median, rescale, MAX_SOURCES};
use crate::storage;
use crate::types::{Asset, OutlierPolicy, ReadStatus, Reading, Report, Source, Verdict};

/// A reading dated further than this into the future is invalid.
pub const FUTURE_TOLERANCE_SECS: u64 = 60;

/// The staleness limit for `source`: its own, or the guard's default.
pub fn max_age(source: &Source, default: u64) -> u64 {
    if source.max_age == 0 {
        default
    } else {
        source.max_age
    }
}

/// Whether every configured source was fresh, valid and agreed. Only then may
/// the baseline move: a majority can be bought, so it can't rewrite the
/// guard's memory on its own.
pub fn unanimous(report: &Report) -> bool {
    !report.readings.is_empty() && report.sources_used == report.readings.len()
}

/// Evaluate `asset`. When `use_baseline` is false the baseline check is
/// skipped (used when storing a new baseline).
pub fn evaluate(env: &Env, asset: &Asset, use_baseline: bool) -> Report {
    let mut report = Report {
        asset: asset.clone(),
        verdict: Verdict::UnknownAsset,
        price: 0,
        timestamp: 0,
        sources_used: 0,
        outliers: 0,
        baseline: 0,
        readings: Vec::new(env),
    };
    let sources = match storage::sources(env, asset) {
        Some(s) => s,
        None => return report,
    };

    let config = storage::config(env);
    let decimals = storage::decimals(env);
    let now = env.ledger().timestamp();
    let n = (sources.len() as usize).min(MAX_SOURCES);

    let mut prices = [0i128; MAX_SOURCES];
    let mut times = [0u64; MAX_SOURCES];
    let mut status = [ReadStatus::Unavailable; MAX_SOURCES];
    let mut devs = [0u32; MAX_SOURCES];

    // 1-3. Read, normalise and drop stale or invalid readings.
    let mut fresh = [0i128; MAX_SOURCES];
    let mut fresh_n = 0usize;
    for i in 0..n {
        let source = sources.get_unchecked(i as u32);
        let raw = match feeds::read(env, &source) {
            Some(raw) => raw,
            None => continue, // Unavailable
        };
        times[i] = raw.timestamp;
        let price = match rescale(raw.price, source.decimals, decimals) {
            Some(p) if p > 0 => p,
            _ => {
                status[i] = ReadStatus::Invalid;
                continue;
            }
        };
        prices[i] = price;
        if raw.timestamp > now.saturating_add(FUTURE_TOLERANCE_SECS) {
            status[i] = ReadStatus::Invalid;
        } else if now.saturating_sub(raw.timestamp) > max_age(&source, config.max_age) {
            status[i] = ReadStatus::Stale;
        } else {
            status[i] = ReadStatus::Agrees;
            fresh[fresh_n] = price;
            fresh_n += 1;
        }
    }

    let quorum = config.min_quorum as usize;
    if fresh_n < quorum {
        finish(
            &mut report,
            &sources,
            n,
            &prices,
            &times,
            &status,
            &devs,
            Verdict::NoQuorum,
        );
        return report;
    }

    // 4. Median of the fresh readings, and each one's distance from it.
    let first_median = median(&fresh, fresh_n).unwrap_or(0);
    let mut agree = [0i128; MAX_SOURCES];
    let mut agree_n = 0usize;
    for i in 0..n {
        if status[i] != ReadStatus::Agrees {
            continue;
        }
        devs[i] = deviation_bps(prices[i], first_median);
        if devs[i] > config.max_spread_bps {
            status[i] = ReadStatus::Outlier;
            report.outliers += 1;
        } else {
            agree[agree_n] = prices[i];
            agree_n += 1;
        }
    }

    // 5. Agreement: enough sources must agree, and with the Refuse policy
    // nobody may disagree.
    if agree_n < quorum || (report.outliers > 0 && config.outlier_policy == OutlierPolicy::Refuse) {
        finish(
            &mut report,
            &sources,
            n,
            &prices,
            &times,
            &status,
            &devs,
            Verdict::Disagreement,
        );
        return report;
    }
    let price = median(&agree, agree_n).unwrap_or(0);
    // Re-check the agreeing set against the final median.
    for i in 0..n {
        if status[i] == ReadStatus::Agrees
            && deviation_bps(prices[i], price) > config.max_spread_bps
        {
            finish(
                &mut report,
                &sources,
                n,
                &prices,
                &times,
                &status,
                &devs,
                Verdict::Disagreement,
            );
            return report;
        }
    }

    let mut oldest = u64::MAX;
    for i in 0..n {
        if status[i] == ReadStatus::Agrees && times[i] < oldest {
            oldest = times[i];
        }
    }

    // 6. Baseline: refuse a jump too large for one window. An old baseline
    // expires only when every source agrees. While any source dissents or is
    // missing, the last price they all agreed on still binds, however old it
    // is, and with no such price there is nothing to settle the dispute.
    if use_baseline && config.max_jump_bps > 0 {
        let contested = agree_n < n;
        let refusal = match storage::baseline(env, asset) {
            Some(baseline)
                if contested
                    || now.saturating_sub(baseline.timestamp) <= config.baseline_max_age =>
            {
                report.baseline = baseline.price;
                (deviation_bps(price, baseline.price) > config.max_jump_bps)
                    .then_some(Verdict::BaselineJump)
            }
            Some(_) => None,
            None => contested.then_some(Verdict::NoBaseline),
        };
        if let Some(verdict) = refusal {
            finish(
                &mut report,
                &sources,
                n,
                &prices,
                &times,
                &status,
                &devs,
                verdict,
            );
            return report;
        }
    }

    report.price = price;
    report.timestamp = oldest;
    report.sources_used = agree_n as u32;
    finish(
        &mut report,
        &sources,
        n,
        &prices,
        &times,
        &status,
        &devs,
        Verdict::Accepted,
    );
    report
}

/// Record the verdict and every source's reading in the report.
#[allow(clippy::too_many_arguments)]
fn finish(
    report: &mut Report,
    sources: &Vec<Source>,
    n: usize,
    prices: &[i128; MAX_SOURCES],
    times: &[u64; MAX_SOURCES],
    status: &[ReadStatus; MAX_SOURCES],
    devs: &[u32; MAX_SOURCES],
    verdict: Verdict,
) {
    report.verdict = verdict;
    for i in 0..n {
        report.readings.push_back(Reading {
            label: sources.get_unchecked(i as u32).label,
            price: prices[i],
            timestamp: times[i],
            status: status[i],
            deviation_bps: devs[i],
        });
    }
}
