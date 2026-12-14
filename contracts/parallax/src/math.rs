//! Pure, allocation-free arithmetic used by the guard. Kept free of `Env`
//! so it can be unit-tested directly.

/// The most sources one asset can have.
pub const MAX_SOURCES: usize = 8;

/// One whole unit in basis points.
pub const BPS: u128 = 10_000;

/// Rescale `price` from `from` decimals to `to` decimals.
/// Returns `None` on overflow. Scaling down truncates toward zero.
pub fn rescale(price: i128, from: u32, to: u32) -> Option<i128> {
    if from == to {
        return Some(price);
    }
    if to > from {
        let factor = 10i128.checked_pow(to - from)?;
        price.checked_mul(factor)
    } else {
        let factor = 10i128.checked_pow(from - to)?;
        Some(price / factor)
    }
}

/// Sort the first `n` values in place (insertion sort: n is at most 8).
fn sort(values: &mut [i128], n: usize) {
    for i in 1..n {
        let mut j = i;
        while j > 0 && values[j - 1] > values[j] {
            values.swap(j - 1, j);
            j -= 1;
        }
    }
}

/// Median of `values[..n]`. For an even count it is the mean of the two
/// middle values, rounded down. Returns `None` when `n` is 0.
pub fn median(values: &[i128], n: usize) -> Option<i128> {
    if n == 0 || n > values.len() || n > MAX_SOURCES {
        return None;
    }
    let mut sorted = [0i128; MAX_SOURCES];
    sorted[..n].copy_from_slice(&values[..n]);
    sort(&mut sorted, n);
    if n % 2 == 1 {
        Some(sorted[n / 2])
    } else {
        let (a, b) = (sorted[n / 2 - 1], sorted[n / 2]);
        // Overflow-safe midpoint for positive values.
        Some(a + (b - a) / 2)
    }
}

/// Distance of `value` from `reference`, in basis points of `reference`.
/// Saturates at `u32::MAX`. `reference` must be positive.
pub fn deviation_bps(value: i128, reference: i128) -> u32 {
    if reference <= 0 {
        return u32::MAX;
    }
    let diff = value.abs_diff(reference);
    let bps = diff
        .checked_mul(BPS)
        .map(|d| d / reference as u128)
        .unwrap_or(u128::MAX);
    if bps > u32::MAX as u128 {
        u32::MAX
    } else {
        bps as u32
    }
}

/// Clamp `value` to within `max_bps` of `reference`.
pub fn clamp_to(value: i128, reference: i128, max_bps: u32) -> i128 {
    if max_bps == 0 || reference <= 0 {
        return value;
    }
    let band = (reference as u128).saturating_mul(max_bps as u128) / BPS;
    let band = if band > i128::MAX as u128 {
        i128::MAX
    } else {
        band as i128
    };
    let low = reference.saturating_sub(band);
    let high = reference.saturating_add(band);
    value.clamp(low, high)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rescale_up_down_and_overflow() {
        assert_eq!(rescale(123, 7, 7), Some(123));
        assert_eq!(rescale(1_0000000, 7, 14), Some(1_00000000000000));
        assert_eq!(
            rescale(1_000000000000000000, 18, 14),
            Some(1_00000000000000)
        );
        // Truncates rather than rounds.
        assert_eq!(rescale(19, 1, 0), Some(1));
        assert_eq!(rescale(i128::MAX, 0, 1), None);
        assert_eq!(rescale(1, 0, 40), None);
    }

    #[test]
    fn median_odd_even_and_order() {
        assert_eq!(median(&[3, 1, 2], 3), Some(2));
        assert_eq!(median(&[10, 40, 20, 30], 4), Some(25));
        assert_eq!(median(&[5], 1), Some(5));
        assert_eq!(median(&[], 0), None);
        // Only the first n values count.
        assert_eq!(median(&[1, 2, 99, 99], 2), Some(1));
    }

    #[test]
    fn one_huge_value_cannot_move_a_median_of_three() {
        // The February pattern: one feed jumps ~100x.
        assert_eq!(median(&[106, 10_700, 105], 3), Some(106));
    }

    #[test]
    fn deviation_is_symmetric_in_distance() {
        assert_eq!(deviation_bps(102, 100), 200);
        assert_eq!(deviation_bps(98, 100), 200);
        assert_eq!(deviation_bps(100, 100), 0);
        assert_eq!(deviation_bps(1, 0), u32::MAX);
        assert_eq!(deviation_bps(i128::MAX, 1), u32::MAX);
    }

    #[test]
    fn clamp_limits_a_move() {
        assert_eq!(clamp_to(200, 100, 500), 105);
        assert_eq!(clamp_to(50, 100, 500), 95);
        assert_eq!(clamp_to(103, 100, 500), 103);
        assert_eq!(clamp_to(200, 100, 0), 200);
    }
}
