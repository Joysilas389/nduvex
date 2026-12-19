//! Classification of raw text tokens: missing-value markers, numbers,
//! booleans, dates. Pure functions, no allocation on the hot path.

/// Tokens conventionally used to mean "no value". Matching is exact and
/// case-sensitive on the trimmed token, so `"Na"` (sodium) or `"NONE"` as a
/// category label are not swallowed. Every match is counted per token and
/// reported, never silently dropped.
pub const MISSING_TOKENS: &[&str] = &[
    "", "NA", "N/A", "n/a", "na", "NULL", "null", "None", "NaN", "nan", ".",
];

pub fn is_missing_token(t: &str) -> bool {
    MISSING_TOKENS.contains(&t)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Token {
    Integer(i64),
    Float(f64),
    Bool(bool),
    /// Days since 1970-01-01, plus which layout matched.
    Date(i64, DateLayout),
    Text,
}

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize, serde::Deserialize,
)]
#[serde(rename_all = "snake_case")]
pub enum DateLayout {
    /// YYYY-MM-DD or YYYY/MM/DD, optionally followed by a time.
    IsoYmd,
    /// NN/NN/YYYY where only day-first is valid (first field > 12).
    DayFirst,
    /// NN/NN/YYYY where only month-first is valid (second field > 12).
    MonthFirst,
    /// NN/NN/YYYY where both readings are valid: genuinely ambiguous.
    AmbiguousDmyMdy,
    /// NN/NN/YYYY with equal day and month: both readings agree.
    Symmetric,
}

pub fn classify(t: &str) -> Token {
    let b = t.as_bytes();
    if b.is_empty() {
        return Token::Text;
    }
    if let Ok(i) = t.parse::<i64>() {
        return Token::Integer(i);
    }
    // Reject Rust-accepted words like "inf"/"infinity"/"nan" as numbers:
    // they are handled as text so they get reported explicitly.
    if b[0].is_ascii_digit() || b[0] == b'-' || b[0] == b'+' || b[0] == b'.' {
        if let Ok(f) = t.parse::<f64>() {
            if f.is_finite() {
                return Token::Float(f);
            }
        }
    }
    match t {
        "true" | "True" | "TRUE" => return Token::Bool(true),
        "false" | "False" | "FALSE" => return Token::Bool(false),
        _ => {}
    }
    if let Some((d, l)) = parse_date(t) {
        return Token::Date(d, l);
    }
    Token::Text
}

/// True for numerals with a leading zero like "007" (but not "0" or "0.5"):
/// a strong hint the value is a code, not a quantity.
pub fn has_leading_zero(t: &str) -> bool {
    let d = t.strip_prefix('-').unwrap_or(t).as_bytes();
    d.len() > 1 && d[0] == b'0' && d[1].is_ascii_digit()
}

fn num(s: &[u8]) -> Option<u32> {
    if s.is_empty() || s.len() > 4 || !s.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(s.iter().fold(0u32, |a, &c| a * 10 + (c - b'0') as u32))
}

fn valid_time_suffix(rest: &[u8]) -> bool {
    if rest.is_empty() {
        return true;
    }
    if rest[0] != b'T' && rest[0] != b' ' {
        return false;
    }
    let r = &rest[1..];
    // HH:MM at least.
    r.len() >= 5
        && r[0].is_ascii_digit()
        && r[1].is_ascii_digit()
        && r[2] == b':'
        && r[3].is_ascii_digit()
        && r[4].is_ascii_digit()
}

/// Parse common date layouts into days since the Unix epoch.
pub fn parse_date(t: &str) -> Option<(i64, DateLayout)> {
    let b = t.as_bytes();
    if b.len() < 8 {
        return None;
    }
    // ISO-like: YYYY-MM-DD / YYYY/MM/DD
    if b.len() >= 10 && (b[4] == b'-' || b[4] == b'/') && b[7] == b[4] {
        let (y, m, d) = (num(&b[0..4])?, num(&b[5..7])?, num(&b[8..10])?);
        if !valid_time_suffix(&b[10..]) {
            return None;
        }
        return days_from_civil(y as i64, m, d).map(|x| (x, DateLayout::IsoYmd));
    }
    // NN/NN/YYYY (also with '-' or '.')
    let sep = *b.iter().find(|c| matches!(c, b'/' | b'-' | b'.'))?;
    let mut parts = t.splitn(3, sep as char);
    let a = num(parts.next()?.as_bytes())?;
    let c = num(parts.next()?.as_bytes())?;
    let rest = parts.next()?.as_bytes();
    if rest.len() < 4 {
        return None;
    }
    let y = num(&rest[..4])?;
    if !valid_time_suffix(&rest[4..]) {
        return None;
    }
    let dmy = days_from_civil(y as i64, c, a);
    let mdy = days_from_civil(y as i64, a, c);
    match (dmy, mdy) {
        (Some(x), Some(_)) if a == c => Some((x, DateLayout::Symmetric)),
        (Some(x), Some(_)) => Some((x, DateLayout::AmbiguousDmyMdy)),
        (Some(x), None) => Some((x, DateLayout::DayFirst)),
        (None, Some(x)) => Some((x, DateLayout::MonthFirst)),
        (None, None) => None,
    }
}

/// Howard Hinnant's days-from-civil, with calendar validation.
pub fn days_from_civil(y: i64, m: u32, d: u32) -> Option<i64> {
    if !(1..=12).contains(&m) || d == 0 || !(1000..=9999).contains(&y) {
        return None;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let mdays = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    if d > mdays[(m - 1) as usize] {
        return None;
    }
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

/// Inverse of [`days_from_civil`], for reporting.
pub fn civil_from_days(z: i64) -> String {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", if m <= 2 { y + 1 } else { y }, m, d)
}

/// Shape signature of a token: digits→9, letters→A, other chars kept,
/// runs collapsed. "AB-1234" → "A-9", "2024-01-05" → "9-9-9".
pub fn shape(t: &str) -> String {
    let mut out = String::with_capacity(8);
    shape_into(t, &mut out);
    out
}

/// Allocation-free variant of [`shape`]: writes into `out` (cleared first).
pub fn shape_into(t: &str, out: &mut String) {
    out.clear();
    let mut last = '\0';
    for ch in t.chars().take(64) {
        let c = if ch.is_ascii_digit() {
            '9'
        } else if ch.is_alphabetic() {
            'A'
        } else if ch.is_whitespace() {
            '_'
        } else {
            ch
        };
        if c != last || !(c == '9' || c == 'A' || c == '_') {
            out.push(c);
        }
        last = c;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(parse_date("1970-01-01"), Some((0, DateLayout::IsoYmd)));
        assert_eq!(parse_date("2024-02-30"), None);
        assert_eq!(
            parse_date("2024-02-29T10:00:00").map(|x| x.1),
            Some(DateLayout::IsoYmd)
        );
        assert_eq!(
            parse_date("25/12/2020").map(|x| x.1),
            Some(DateLayout::DayFirst)
        );
        assert_eq!(
            parse_date("12/25/2020").map(|x| x.1),
            Some(DateLayout::MonthFirst)
        );
        assert_eq!(
            parse_date("03/04/2020").map(|x| x.1),
            Some(DateLayout::AmbiguousDmyMdy)
        );
        assert_eq!(
            civil_from_days(days_from_civil(2023, 7, 15).unwrap()),
            "2023-07-15"
        );
        assert_eq!(parse_date("12345678"), None);
    }

    #[test]
    fn tokens() {
        assert_eq!(classify("42"), Token::Integer(42));
        assert_eq!(classify("-1.5e3"), Token::Float(-1500.0));
        assert_eq!(classify("inf"), Token::Text);
        assert_eq!(classify("TRUE"), Token::Bool(true));
        assert!(has_leading_zero("007"));
        assert!(!has_leading_zero("0.7"));
        assert!(!has_leading_zero("0"));
        assert!(is_missing_token("NA") && !is_missing_token("Na"));
        assert_eq!(shape("AB-1234"), "A-9");
    }
}
