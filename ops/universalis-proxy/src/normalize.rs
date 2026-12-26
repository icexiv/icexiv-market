use std::collections::BTreeMap;
use std::time::Duration;

use crate::config::TtlConfig;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum EndpointKind {
    Static,
    Marketable,
    Aggregated,
    History,
    Market,
}

fn is_valid_scope(scope: &str) -> bool {
    !scope.is_empty()
        && scope != "."
        && scope != ".."
        && !scope.bytes().any(|b| b <= 0x20 || b == 0x7f || b == b'\\')
}

fn parse_ids(ids: &str) -> Option<(Vec<u64>, bool)> {
    if ids.is_empty() {
        return None;
    }
    let has_comma = ids.contains(',');
    let mut parsed = Vec::new();
    for token in ids.split(',') {
        if token.is_empty() || !token.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let id = token.parse::<u64>().ok()?;
        if id == 0 {
            return None;
        }
        parsed.push(id);
    }
    if parsed.is_empty() {
        return None;
    }
    Some((parsed, has_comma))
}

fn classify_path(path: &str) -> Option<(EndpointKind, Option<(&str, &str)>)> {
    match path {
        "/api/v2/data-centers" | "/api/v2/worlds" => return Some((EndpointKind::Static, None)),
        "/api/v2/marketable" => return Some((EndpointKind::Marketable, None)),
        _ => {}
    }

    let rest = path.strip_prefix("/api/v2/")?;
    if let Some(sub) = rest.strip_prefix("aggregated/") {
        let (scope, ids) = split_two_segments(sub)?;
        if is_valid_scope(scope) && parse_ids(ids).is_some() {
            return Some((EndpointKind::Aggregated, Some((scope, ids))));
        }
        return None;
    }
    if let Some(sub) = rest.strip_prefix("history/") {
        let (scope, ids) = split_two_segments(sub)?;
        if is_valid_scope(scope) && parse_ids(ids).is_some() {
            return Some((EndpointKind::History, Some((scope, ids))));
        }
        return None;
    }

    let (scope, ids) = split_two_segments(rest)?;
    if is_valid_scope(scope) && parse_ids(ids).is_some() {
        return Some((EndpointKind::Market, Some((scope, ids))));
    }
    None
}

fn split_two_segments(s: &str) -> Option<(&str, &str)> {
    let (a, b) = s.split_once('/')?;
    if a.is_empty() || b.is_empty() || b.contains('/') {
        return None;
    }
    Some((a, b))
}

/// 只允许行情相关的 GET 路径，避免被当成通用代理滥用。
pub fn is_allowed(path: &str) -> bool {
    classify_path(path).is_some()
}

/// RFC 3986 规范化百分号编码里的十六进制字母为大写（例如 `%e4` -> `%E4`），不改动其他字符。
fn normalize_percent_encoding(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && bytes[i + 1].is_ascii_hexdigit()
            && bytes[i + 2].is_ascii_hexdigit()
        {
            out.push('%');
            out.push((bytes[i + 1] as char).to_ascii_uppercase());
            out.push((bytes[i + 2] as char).to_ascii_uppercase());
            i += 3;
        } else {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

/// 对多物品 ID 列表数值排序并去重。
///
/// 语义保证：
/// - `/api/v2/aggregated/<scope>/<ids>` 始终返回 `{ "results": [...] }`，单/多物品 schema 一致，始终安全去重；
/// - `/api/v2/<scope>/<ids>` 与 `/api/v2/history/<scope>/<ids>` 在上游按"请求是否包含逗号"决定返回单物品对象还是
///   `{ "items": { ... } }` 多物品包装；若原始输入带逗号但去重后只剩 1 个 ID（如 `36114,36114`），保留双份以维持多物品响应结构。
fn normalize_ids(ids: &str, preserve_multi_shape: bool) -> String {
    let Some((mut parsed, has_comma)) = parse_ids(ids) else {
        return ids.to_owned();
    };
    parsed.sort_unstable();
    parsed.dedup();
    if preserve_multi_shape && has_comma && parsed.len() == 1 {
        return format!("{0},{0}", parsed[0]);
    }
    let mut out = String::with_capacity(ids.len());
    for (idx, id) in parsed.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        use std::fmt::Write;
        let _ = write!(&mut out, "{id}");
    }
    out
}

fn normalize_u64_param(val: &str) -> Option<String> {
    if val.is_empty() || !val.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    val.parse::<u64>().ok().map(|n| n.to_string())
}

fn normalize_bool_param(val: &str) -> Option<String> {
    let lower = val.to_ascii_lowercase();
    match lower.as_str() {
        "true" | "false" | "1" | "0" => Some(lower),
        _ => None,
    }
}

/// 归一化 Universalis 的 `fields` 裁剪参数：展开 `%2C`、校验合法字段路径、按字典序排序并去重。
fn normalize_fields_param(val: &str) -> Option<String> {
    let decoded = val.replace("%2C", ",").replace("%2c", ",");
    let mut fields = Vec::new();
    for token in decoded.split(',') {
        let token = token.trim();
        if token.is_empty() {
            continue;
        }
        if token.starts_with('.') || token.ends_with('.') || token.contains("..") {
            return None;
        }
        if !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'*'))
        {
            return None;
        }
        fields.push(token);
    }
    if fields.is_empty() {
        return None;
    }
    fields.sort_unstable();
    fields.dedup();
    Some(fields.join(","))
}

/// 归一化缓存键（同时也是实际发往上游的规范化 path+query）：
/// - 规范化 `<scope>` 的百分号十六进制大小写；
/// - 对多物品 `<ids>` 数值排序去重（严守单/多物品 JSON 结构语义）；
/// - 仅保留各接口白名单 query 参数并按 key 字典序重排（`fields` 列表亦排序去重），剥离随机防缓存参数。
pub fn normalize_key(path: &str, query: Option<&str>) -> String {
    let Some((kind, segments)) = classify_path(path) else {
        return path.to_owned();
    };

    let normalized_path = match (kind, segments) {
        (EndpointKind::Aggregated, Some((scope, ids))) => format!(
            "/api/v2/aggregated/{}/{}",
            normalize_percent_encoding(scope),
            normalize_ids(ids, false)
        ),
        (EndpointKind::History, Some((scope, ids))) => format!(
            "/api/v2/history/{}/{}",
            normalize_percent_encoding(scope),
            normalize_ids(ids, true)
        ),
        (EndpointKind::Market, Some((scope, ids))) => format!(
            "/api/v2/{}/{}",
            normalize_percent_encoding(scope),
            normalize_ids(ids, true)
        ),
        _ => path.to_owned(),
    };

    let Some(q) = query else {
        return normalized_path;
    };
    if q.is_empty() {
        return normalized_path;
    }

    let mut canonical: BTreeMap<&str, String> = BTreeMap::new();
    for pair in q.split('&') {
        let Some((k, v)) = pair.split_once('=') else {
            continue;
        };
        match kind {
            EndpointKind::History => match k {
                "entriesToReturn" | "entriesUntil" | "entriesWithin" | "maxSalePrice"
                | "minSalePrice" | "statsWithin" => {
                    if let Some(norm) = normalize_u64_param(v) {
                        canonical.insert(k, norm);
                    }
                }
                _ => {}
            },
            EndpointKind::Market => match k {
                "entries" | "entriesWithin" | "listings" | "statsWithin" => {
                    if let Some(norm) = normalize_u64_param(v) {
                        canonical.insert(k, norm);
                    }
                }
                "hq" | "noGst" => {
                    if let Some(norm) = normalize_bool_param(v) {
                        canonical.insert(k, norm);
                    }
                }
                "fields" => {
                    if let Some(norm) = normalize_fields_param(v) {
                        canonical.insert("fields", norm);
                    }
                }
                _ => {}
            },
            EndpointKind::Static | EndpointKind::Marketable | EndpointKind::Aggregated => {}
        }
    }

    if canonical.is_empty() {
        return normalized_path;
    }

    let mut out = String::with_capacity(normalized_path.len() + q.len() + 1);
    out.push_str(&normalized_path);
    out.push('?');
    for (idx, (k, v)) in canonical.iter().enumerate() {
        if idx > 0 {
            out.push('&');
        }
        out.push_str(k);
        out.push('=');
        out.push_str(v);
    }
    out
}

pub fn parse_max_age(cache_control: Option<&str>) -> Option<Duration> {
    let value = cache_control?;
    value.split(',').find_map(|part| {
        let part = part.trim();
        let (k, v) = part.split_once('=')?;
        if !k.trim().eq_ignore_ascii_case("max-age") {
            return None;
        }
        v.trim().parse::<u64>().ok().map(Duration::from_secs)
    })
}

pub fn is_no_store(cache_control: Option<&str>) -> bool {
    let Some(value) = cache_control else {
        return false;
    };
    value.split(',').any(|part| {
        let d = part.trim();
        d.eq_ignore_ascii_case("no-store") || d.eq_ignore_ascii_case("private")
    })
}

pub fn ttl_for(path: &str, cache_control: Option<&str>, ttls: &TtlConfig) -> Duration {
    if matches!(path, "/api/v2/data-centers" | "/api/v2/worlds") {
        return ttls.static_data;
    }
    if path == "/api/v2/marketable" {
        return ttls.marketable;
    }
    let cap = if path.starts_with("/api/v2/history/") {
        ttls.history
    } else {
        ttls.market
    };
    parse_max_age(cache_control).map_or(cap, |upstream_ttl| upstream_ttl.min(cap))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_ttls() -> TtlConfig {
        TtlConfig {
            market: Duration::from_secs(60),
            history: Duration::from_secs(300),
            marketable: Duration::from_secs(3600),
            static_data: Duration::from_secs(86400),
            stale: Duration::from_secs(600),
        }
    }

    #[test]
    fn path_allowlist_checks() {
        assert!(is_allowed("/api/v2/marketable"));
        assert!(is_allowed("/api/v2/data-centers"));
        assert!(is_allowed("/api/v2/worlds"));
        assert!(is_allowed("/api/v2/aggregated/%E4%B8%AD%E5%9B%BD/2,3,4"));
        assert!(is_allowed("/api/v2/history/%E4%B8%AD%E5%9B%BD/36114"));
        assert!(is_allowed("/api/v2/%E4%B8%AD%E5%9B%BD/36114,36115"));

        // 非法或越权路径必须拒绝
        assert!(!is_allowed("/api/v2/aggregated/"));
        assert!(!is_allowed("/api/v2/aggregated/China"));
        assert!(!is_allowed("/api/v2/aggregated/China/0"));
        assert!(!is_allowed("/api/v2/aggregated/China/1,,2"));
        assert!(!is_allowed("/api/v2/history/China/abc"));
        assert!(!is_allowed("/api/v2/China/1/extra"));
        assert!(!is_allowed("/api/v2/../secret/1"));
        assert!(!is_allowed("/other"));
    }

    #[test]
    fn key_normalization_ids_scope_and_query() {
        // 多物品 ID 排序去重 + 百分号编码大写归一化
        assert_eq!(
            normalize_key("/api/v2/aggregated/%e4%b8%ad%e5%9b%bd/10,2,5,2", Some("_=12345")),
            "/api/v2/aggregated/%E4%B8%AD%E5%9B%BD/2,5,10"
        );
        // aggregated 即使全部重复去重成单个 ID 也不改 schema
        assert_eq!(
            normalize_key("/api/v2/aggregated/China/42,42", None),
            "/api/v2/aggregated/China/42"
        );
        // market / history 如果原始带逗号且全相同，保留双份以保持多物品响应结构
        assert_eq!(
            normalize_key("/api/v2/China/42,42", None),
            "/api/v2/China/42,42"
        );
        assert_eq!(
            normalize_key("/api/v2/China/42,10,42", None),
            "/api/v2/China/10,42"
        );
        assert_eq!(
            normalize_key("/api/v2/history/China/42,42", Some("entriesWithin=2592000")),
            "/api/v2/history/China/42,42?entriesWithin=2592000"
        );
        // crafting snapshot 的 fields 参数必须保留并排序去重，且随机参数剥离
        assert_eq!(
            normalize_key(
                "/api/v2/%e4%b8%ad%e5%9b%bd/5,2,9",
                Some("listings=40&fields=listings.hq,itemID,listings.hq%2CworldID&_=bust&hq=TRUE")
            ),
            "/api/v2/%E4%B8%AD%E5%9B%BD/2,5,9?fields=itemID,listings.hq,worldID&hq=true&listings=40"
        );
        // history 多参数按 key 字典序稳定归一化
        assert_eq!(
            normalize_key(
                "/api/v2/history/China/36114",
                Some("minSalePrice=100&entriesWithin=02592000&unknown=1")
            ),
            "/api/v2/history/China/36114?entriesWithin=2592000&minSalePrice=100"
        );
    }

    #[test]
    fn tiered_ttl_calculation() {
        let ttls = test_ttls();
        assert_eq!(
            ttl_for("/api/v2/aggregated/%E4%B8%AD%E5%9B%BD/5710", None, &ttls),
            Duration::from_secs(60)
        );
        assert_eq!(
            ttl_for("/api/v2/aggregated/%E4%B8%AD%E5%9B%BD/5710", Some("public, max-age=300"), &ttls),
            Duration::from_secs(60)
        );
        assert_eq!(
            ttl_for("/api/v2/aggregated/%E4%B8%AD%E5%9B%BD/5710", Some("max-age=15"), &ttls),
            Duration::from_secs(15)
        );
        assert_eq!(
            ttl_for("/api/v2/history/%E4%B8%AD%E5%9B%BD/5710", None, &ttls),
            Duration::from_secs(300)
        );
        assert_eq!(
            ttl_for("/api/v2/history/%E4%B8%AD%E5%9B%BD/5710", Some("public, max-age=120"), &ttls),
            Duration::from_secs(120)
        );
        assert_eq!(
            ttl_for("/api/v2/history/%E4%B8%AD%E5%9B%BD/5710", Some("public, max-age=900"), &ttls),
            Duration::from_secs(300)
        );
        assert_eq!(
            ttl_for("/api/v2/marketable", None, &ttls),
            Duration::from_secs(3600)
        );
        assert_eq!(
            ttl_for("/api/v2/data-centers", None, &ttls),
            Duration::from_secs(86400)
        );
        assert_eq!(
            ttl_for("/api/v2/worlds", None, &ttls),
            Duration::from_secs(86400)
        );
        assert!(is_no_store(Some("private, no-store")));
        assert!(!is_no_store(Some("public, max-age=60")));
    }
}
