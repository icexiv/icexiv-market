use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::cache::{Cache, Entry};
use crate::config::{Config, TtlConfig};
use crate::encoding::{compress_gzip, decompress_gzip, StoredEncoding, MAX_DECOMPRESS_BYTES};
use crate::{build_router, spawn_sweeper, App};

#[derive(Default)]
struct MockUpstreamState {
    hits: AtomicUsize,
    fail_500: AtomicBool,
    saw_gzip_accept: AtomicBool,
    last_uri: Mutex<String>,
    delay_ms: AtomicUsize,
    uncompressed_mode: AtomicBool,
    tiny_mode: AtomicBool,
    oversized_mode: AtomicBool,
    no_store_mode: AtomicBool,
}

fn sample_market_json(item_id: u64, listing_count: usize) -> String {
    let mut s = format!(
        "{{\"itemID\":{item_id},\"worldID\":1167,\"lastUploadTime\":1735200000000,\"currentAveragePriceNQ\":4250,\"currentAveragePriceHQ\":6800,\"nqSaleVelocity\":18.5,\"hqSaleVelocity\":9.2,\"listings\":["
    );
    let worlds = ["红玉海", "神意之地", "拉诺西亚", "幻影群岛", "萌芽池", "宇宙和音", "沃仙曦染", "晨曦王座"];
    for i in 0..listing_count {
        if i > 0 {
            s.push(',');
        }
        let price = 3800 + (i * 17) % 1500;
        let qty = 1 + (i % 99);
        let hq = if i % 3 == 0 { "true" } else { "false" };
        let world = worlds[i % worlds.len()];
        let wid = 1167 + (i % worlds.len());
        use std::fmt::Write;
        let _ = write!(
            &mut s,
            "{{\"lastReviewTime\":1735199000,\"pricePerUnit\":{price},\"quantity\":{qty},\"stainID\":0,\"worldName\":\"{world}\",\"worldID\":{wid},\"creatorName\":\"工匠{i}\",\"creatorID\":\"100000000{i}\",\"hq\":{hq},\"isCrafted\":true,\"listingID\":\"lst-{item_id}-{i:05}\",\"materia\":[],\"onMannequin\":false,\"retainerCity\":1,\"retainerID\":\"ret-{i:04}\",\"retainerName\":\"雇员{i}\",\"sellerID\":\"sel-{i:04}\",\"total\":{},\"tax\":{}}}",
            price * qty,
            (price * qty) / 20
        );
    }
    s.push_str("],\"recentHistory\":[]}");
    s
}

async fn mock_upstream_handler(State(state): State<Arc<MockUpstreamState>>, req: Request) -> Response {
    state.hits.fetch_add(1, Ordering::SeqCst);
    *state.last_uri.lock().unwrap() = req.uri().to_string();
    if let Some(ae) = req.headers().get(header::ACCEPT_ENCODING).and_then(|v| v.to_str().ok()) {
        if ae.contains("gzip") {
            state.saw_gzip_accept.store(true, Ordering::SeqCst);
        }
    }

    let delay = state.delay_ms.load(Ordering::SeqCst);
    if delay > 0 {
        tokio::time::sleep(Duration::from_millis(delay as u64)).await;
    }

    if state.fail_500.load(Ordering::SeqCst) {
        return (StatusCode::INTERNAL_SERVER_ERROR, "upstream error").into_response();
    }

    let cache_control = if state.no_store_mode.load(Ordering::SeqCst) {
        "no-store"
    } else {
        "public, max-age=300"
    };

    if state.tiny_mode.load(Ordering::SeqCst) {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::CACHE_CONTROL, cache_control)
            .body(Body::from(r#"{"results":[]}"#))
            .unwrap();
    }

    if state.oversized_mode.load(Ordering::SeqCst) {
        // 生成不可压缩的伪随机载荷，确保 gzip 后仍 > 3 KiB
        let mut x: u64 = 0x9e37_79b9_7f4a_7c15;
        let mut raw = Vec::with_capacity(4096);
        for _ in 0..4096 {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            raw.push((x & 0xff) as u8);
        }
        let gz = compress_gzip(&raw).unwrap();
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/octet-stream")
            .header(header::CONTENT_ENCODING, "gzip")
            .header(header::CACHE_CONTROL, cache_control)
            .body(Body::from(gz))
            .unwrap();
    }

    let json = sample_market_json(36114, 240);
    if state.uncompressed_mode.load(Ordering::SeqCst) {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::CACHE_CONTROL, cache_control)
            .body(Body::from(json))
            .unwrap();
    }

    let gz = compress_gzip(json.as_bytes()).unwrap();
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CONTENT_ENCODING, "gzip")
        .header(header::CACHE_CONTROL, cache_control)
        .body(Body::from(gz))
        .unwrap()
}

struct TestHarness {
    proxy_base: String,
    upstream_state: Arc<MockUpstreamState>,
    app: Arc<App>,
    shutdown_tx: watch::Sender<bool>,
}

impl Drop for TestHarness {
    fn drop(&mut self) {
        let _ = self.shutdown_tx.send(true);
    }
}

fn test_config(upstream: String) -> Config {
    Config {
        listen: "127.0.0.1:0".to_owned(),
        upstream,
        cache_max_bytes: 16 * 1024 * 1024,
        cache_max_entries: 1000,
        cache_max_entry_bytes: 512 * 1024,
        ttl: TtlConfig {
            market: Duration::from_secs(60),
            history: Duration::from_secs(300),
            marketable: Duration::from_secs(3600),
            static_data: Duration::from_secs(86400),
            stale: Duration::from_secs(600),
        },
        upstream_timeout: Duration::from_secs(5),
        upstream_connect_timeout: Duration::from_secs(2),
        upstream_queue_wait: Duration::from_secs(2),
        upstream_rps: 50.0,
        upstream_burst: 50.0,
        ip_rps: 100.0,
        ip_burst: 100.0,
        sweep_interval: Duration::from_secs(60),
    }
}

async fn spawn_harness(customize: impl FnOnce(&mut Config)) -> TestHarness {
    let upstream_state = Arc::new(MockUpstreamState::default());
    let upstream_router = Router::new()
        .fallback(mock_upstream_handler)
        .with_state(upstream_state.clone());
    let upstream_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream_addr = upstream_listener.local_addr().unwrap();
    let (shutdown_tx, mut up_rx) = watch::channel(false);
    tokio::spawn(async move {
        let _ = axum::serve(upstream_listener, upstream_router)
            .with_graceful_shutdown(async move {
                let _ = up_rx.changed().await;
            })
            .await;
    });

    let mut cfg = test_config(format!("http://{upstream_addr}"));
    customize(&mut cfg);
    let app = App::new(cfg).unwrap();
    let _sweeper = spawn_sweeper(app.clone(), shutdown_tx.subscribe());

    let proxy_router = build_router(app.clone());
    let proxy_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let proxy_addr = proxy_listener.local_addr().unwrap();
    let mut proxy_rx = shutdown_tx.subscribe();
    tokio::spawn(async move {
        let _ = axum::serve(proxy_listener, proxy_router)
            .with_graceful_shutdown(async move {
                let _ = proxy_rx.changed().await;
            })
            .await;
    });

    TestHarness {
        proxy_base: format!("http://{proxy_addr}"),
        upstream_state,
        app,
        shutdown_tx,
    }
}

fn raw_client() -> reqwest::Client {
    reqwest::Client::builder().no_gzip().build().unwrap()
}

fn stat_u64(json: &str, key: &str) -> u64 {
    let needle = format!("\"{key}\":");
    let start = json.find(&needle).unwrap_or_else(|| panic!("missing {key} in {json}")) + needle.len();
    let rest = &json[start..];
    let end = rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len());
    rest[..end].parse().unwrap()
}

#[tokio::test]
async fn gzip_upstream_passthrough_and_content_negotiation() {
    let h = spawn_harness(|_| {}).await;
    let client = raw_client();
    let url = format!("{}/api/v2/China/36114", h.proxy_base);
    let expected_plain = sample_market_json(36114, 240);

    // 1. 模拟现代浏览器 / Caddy：Accept-Encoding 包含 gzip, zstd, br -> miss + 透传 gzip
    let resp1 = client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "gzip, deflate, br, zstd")
        .send()
        .await
        .unwrap();
    assert_eq!(resp1.status(), StatusCode::OK);
    assert_eq!(resp1.headers().get("x-proxy-cache").unwrap(), "miss");
    assert_eq!(resp1.headers().get(header::CONTENT_ENCODING).unwrap(), "gzip");
    assert_eq!(resp1.headers().get(header::VARY).unwrap(), "Origin, Accept-Encoding");
    let cl1: usize = resp1.headers().get(header::CONTENT_LENGTH).unwrap().to_str().unwrap().parse().unwrap();
    let gz_body1 = resp1.bytes().await.unwrap();
    assert_eq!(gz_body1.len(), cl1);
    assert!(h.upstream_state.saw_gzip_accept.load(Ordering::SeqCst));
    assert_eq!(decompress_gzip(&gz_body1, MAX_DECOMPRESS_BYTES).unwrap().as_ref(), expected_plain.as_bytes());

    // 2. 再次请求（接受 gzip）-> hit + 透传 gzip，零解压、零回源
    let resp2 = client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(resp2.headers().get("x-proxy-cache").unwrap(), "hit");
    assert_eq!(resp2.headers().get(header::CONTENT_ENCODING).unwrap(), "gzip");
    assert!(resp2.headers().get(header::AGE).is_some());
    assert_eq!(resp2.bytes().await.unwrap(), gz_body1);

    // 3. 无 Accept-Encoding -> hit + 按需解压返回明文，无 Content-Encoding，精确 Content-Length
    let resp3 = client.get(&url).send().await.unwrap();
    assert_eq!(resp3.headers().get("x-proxy-cache").unwrap(), "hit");
    assert!(resp3.headers().get(header::CONTENT_ENCODING).is_none());
    assert_eq!(resp3.headers().get(header::VARY).unwrap(), "Origin, Accept-Encoding");
    let cl3: usize = resp3.headers().get(header::CONTENT_LENGTH).unwrap().to_str().unwrap().parse().unwrap();
    let plain_body3 = resp3.bytes().await.unwrap();
    assert_eq!(plain_body3.len(), cl3);
    assert_eq!(plain_body3.as_ref(), expected_plain.as_bytes());

    // 4. 仅接受 zstd（不接受 gzip）-> 按需解压返回明文，交由 Caddy encode 压 zstd，无双重压缩
    let resp4 = client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "zstd")
        .send()
        .await
        .unwrap();
    assert_eq!(resp4.headers().get("x-proxy-cache").unwrap(), "hit");
    assert!(resp4.headers().get(header::CONTENT_ENCODING).is_none());
    assert_eq!(resp4.bytes().await.unwrap().as_ref(), expected_plain.as_bytes());

    // 5. 显式拒绝 gzip (gzip;q=0, *) -> 返回明文
    let resp5 = client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "gzip;q=0, *")
        .send()
        .await
        .unwrap();
    assert!(resp5.headers().get(header::CONTENT_ENCODING).is_none());
    assert_eq!(resp5.bytes().await.unwrap().as_ref(), expected_plain.as_bytes());

    assert_eq!(h.upstream_state.hits.load(Ordering::SeqCst), 1);

    let stats = client.get(format!("{}/stats", h.proxy_base)).send().await.unwrap().text().await.unwrap();
    assert_eq!(stat_u64(&stats, "misses"), 1);
    assert_eq!(stat_u64(&stats, "hits"), 4);
    assert_eq!(stat_u64(&stats, "upstream_gzip_passthrough"), 1);
    assert_eq!(stat_u64(&stats, "upstream_recompressed"), 0);
    assert_eq!(stat_u64(&stats, "downstream_decompressions"), 3);
    assert_eq!(stat_u64(&stats, "cache_compressed_entries"), 1);
    assert_eq!(stat_u64(&stats, "inflight_entries"), 0);
    let stored = stat_u64(&stats, "cache_body_bytes") as usize;
    assert!(stored * 5 < expected_plain.len(), "stored={stored} should be >5x smaller than plain={}", expected_plain.len());
}

#[tokio::test]
async fn uncompressed_upstream_large_recompressed_and_tiny_identity() {
    let h = spawn_harness(|_| {}).await;
    let client = raw_client();

    // 上游返回大明文 -> 代理自动 gzip 压缩后入缓存
    h.upstream_state.uncompressed_mode.store(true, Ordering::SeqCst);
    let url_big = format!("{}/api/v2/China/100", h.proxy_base);
    let r1 = client
        .get(&url_big)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r1.headers().get(header::CONTENT_ENCODING).unwrap(), "gzip");
    let gz = r1.bytes().await.unwrap();
    assert_eq!(
        decompress_gzip(&gz, MAX_DECOMPRESS_BYTES).unwrap().as_ref(),
        sample_market_json(36114, 240).as_bytes()
    );

    // 非 gzip 客户端命中同一压缩缓存 -> 解压返回明文
    let r2 = client.get(&url_big).send().await.unwrap();
    assert_eq!(r2.headers().get("x-proxy-cache").unwrap(), "hit");
    assert!(r2.headers().get(header::CONTENT_ENCODING).is_none());
    assert_eq!(r2.bytes().await.unwrap().as_ref(), sample_market_json(36114, 240).as_bytes());

    // 上游返回极小响应（<512B）-> 存为 Identity，即使客户端支持 gzip 也不加 Content-Encoding
    h.upstream_state.tiny_mode.store(true, Ordering::SeqCst);
    let url_tiny = format!("{}/api/v2/aggregated/China/2", h.proxy_base);
    let r3 = client
        .get(&url_tiny)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert!(r3.headers().get(header::CONTENT_ENCODING).is_none());
    assert_eq!(r3.headers().get(header::VARY).unwrap(), "Origin, Accept-Encoding");
    assert_eq!(r3.text().await.unwrap(), r#"{"results":[]}"#);

    let stats = client.get(format!("{}/stats", h.proxy_base)).send().await.unwrap().text().await.unwrap();
    assert_eq!(stat_u64(&stats, "upstream_recompressed"), 1);
    assert_eq!(stat_u64(&stats, "cache_entries"), 2);
    assert_eq!(stat_u64(&stats, "cache_compressed_entries"), 1);
}

#[tokio::test]
async fn key_normalization_preserves_fields_and_deduplicates_ids() {
    let h = spawn_harness(|_| {}).await;
    let client = raw_client();

    // 1. aggregated：多物品排序去重 + 百分号编码大小写统一 + 丢弃随机参数
    let r1 = client
        .get(format!("{}/api/v2/aggregated/%e4%b8%ad%e5%9b%bd/10,2,5,2?_bust=123", h.proxy_base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r1.headers().get("x-proxy-cache").unwrap(), "miss");
    assert_eq!(
        *h.upstream_state.last_uri.lock().unwrap(),
        "/api/v2/aggregated/%E4%B8%AD%E5%9B%BD/2,5,10"
    );

    let r2 = client
        .get(format!("{}/api/v2/aggregated/%E4%B8%AD%E5%9B%BD/2,5,10", h.proxy_base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r2.headers().get("x-proxy-cache").unwrap(), "hit");
    assert_eq!(h.upstream_state.hits.load(Ordering::SeqCst), 1);

    // 2. crafting snapshot：必须保留 ?fields=... 且对其排序去重，与重排后的请求共享缓存
    let r3 = client
        .get(format!(
            "{}/api/v2/%e4%b8%ad%e5%9b%bd/5,2?listings=40&fields=listings.hq,itemID,worldID&_=999",
            h.proxy_base
        ))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r3.headers().get("x-proxy-cache").unwrap(), "miss");
    assert_eq!(
        *h.upstream_state.last_uri.lock().unwrap(),
        "/api/v2/%E4%B8%AD%E5%9B%BD/2,5?fields=itemID,listings.hq,worldID&listings=40"
    );

    let r4 = client
        .get(format!(
            "{}/api/v2/%E4%B8%AD%E5%9B%BD/2,5?fields=worldID,itemID,listings.hq&listings=40",
            h.proxy_base
        ))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r4.headers().get("x-proxy-cache").unwrap(), "hit");
    assert_eq!(h.upstream_state.hits.load(Ordering::SeqCst), 2);

    // 3. 非 aggregated 端点重复单 ID（带逗号）：维持多物品包装结构
    let _ = client
        .get(format!("{}/api/v2/%E4%B8%AD%E5%9B%BD/36114,36114", h.proxy_base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(
        *h.upstream_state.last_uri.lock().unwrap(),
        "/api/v2/%E4%B8%AD%E5%9B%BD/36114,36114"
    );
}

#[tokio::test]
async fn oversized_entry_is_served_but_not_cached() {
    let h = spawn_harness(|cfg| {
        cfg.cache_max_entry_bytes = 2048; // 仅 2 KiB
    })
    .await;
    let client = raw_client();

    // 先缓存一条小条目
    h.upstream_state.tiny_mode.store(true, Ordering::SeqCst);
    let hot_url = format!("{}/api/v2/aggregated/China/2", h.proxy_base);
    assert_eq!(client.get(&hot_url).send().await.unwrap().status(), StatusCode::OK);

    // 请求一条压缩后 > 2 KiB 的超大条目：仍正常 200 返回，但不入缓存且不冲掉热条目
    h.upstream_state.tiny_mode.store(false, Ordering::SeqCst);
    h.upstream_state.oversized_mode.store(true, Ordering::SeqCst);
    let big_url = format!("{}/api/v2/China/999", h.proxy_base);
    let r_big = client
        .get(&big_url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r_big.status(), StatusCode::OK);
    assert_eq!(r_big.headers().get("x-proxy-cache").unwrap(), "miss");
    assert!(r_big.bytes().await.unwrap().len() > 2048);

    // 热条目仍命中，大条目再次请求仍 miss
    let r_hot = client.get(&hot_url).send().await.unwrap();
    assert_eq!(r_hot.headers().get("x-proxy-cache").unwrap(), "hit");

    let r_big2 = client
        .get(&big_url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r_big2.headers().get("x-proxy-cache").unwrap(), "miss");

    let stats = client.get(format!("{}/stats", h.proxy_base)).send().await.unwrap().text().await.unwrap();
    assert_eq!(stat_u64(&stats, "cache_oversized_skips"), 2);
    assert_eq!(stat_u64(&stats, "cache_entries"), 1);
}

#[tokio::test]
async fn stale_if_error_within_window_and_expiry_after_stale_ttl() {
    let h = spawn_harness(|cfg| {
        cfg.ttl.market = Duration::from_millis(300);
        cfg.ttl.stale = Duration::from_millis(500);
        cfg.sweep_interval = Duration::from_millis(200);
    })
    .await;
    let client = raw_client();
    let url = format!("{}/api/v2/China/555", h.proxy_base);

    // 首次拉取成功并入缓存
    let r1 = client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r1.status(), StatusCode::OK);
    assert_eq!(r1.headers().get("x-proxy-cache").unwrap(), "miss");

    // 上游开始返回 500，等过期（仍在 stale 窗口内）
    h.upstream_state.fail_500.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(380)).await;

    // gzip 客户端拿到 stale gzip
    let r2 = client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r2.status(), StatusCode::OK);
    assert_eq!(r2.headers().get("x-proxy-cache").unwrap(), "stale");
    assert_eq!(r2.headers().get(header::CONTENT_ENCODING).unwrap(), "gzip");
    assert!(r2.headers().get(header::WARNING).is_some());

    // 明文客户端也拿到按需解压的 stale 明文
    let r3 = client.get(&url).send().await.unwrap();
    assert_eq!(r3.status(), StatusCode::OK);
    assert_eq!(r3.headers().get("x-proxy-cache").unwrap(), "stale");
    assert!(r3.headers().get(header::CONTENT_ENCODING).is_none());
    assert_eq!(r3.bytes().await.unwrap().as_ref(), sample_market_json(36114, 240).as_bytes());

    // 等超过 stale_ttl + sweeper 周期：不再给 stale，返回 502，且后台清扫已回收条目
    tokio::time::sleep(Duration::from_millis(700)).await;
    let r4 = client.get(&url).send().await.unwrap();
    assert_eq!(r4.status(), StatusCode::BAD_GATEWAY);

    let stats = client.get(format!("{}/stats", h.proxy_base)).send().await.unwrap().text().await.unwrap();
    assert_eq!(stat_u64(&stats, "cache_entries"), 0);
    assert!(stat_u64(&stats, "cache_expired_purged") >= 1);
}

#[tokio::test]
async fn upstream_timeout_is_configurable() {
    let h_short = spawn_harness(|cfg| {
        cfg.upstream_timeout = Duration::from_millis(150);
    })
    .await;
    h_short.upstream_state.delay_ms.store(350, Ordering::SeqCst);
    let client = raw_client();
    let r_timeout = client
        .get(format!("{}/api/v2/China/99", h_short.proxy_base))
        .send()
        .await
        .unwrap();
    assert_eq!(r_timeout.status(), StatusCode::BAD_GATEWAY);

    let h_long = spawn_harness(|cfg| {
        cfg.upstream_timeout = Duration::from_secs(2);
    })
    .await;
    h_long.upstream_state.delay_ms.store(250, Ordering::SeqCst);
    let r_ok = client
        .get(format!("{}/api/v2/China/99", h_long.proxy_base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r_ok.status(), StatusCode::OK);
}

#[tokio::test]
async fn inflight_coalescing_and_no_leak_on_client_cancel() {
    let h = spawn_harness(|_| {}).await;
    h.upstream_state.delay_ms.store(150, Ordering::SeqCst);
    let client = raw_client();
    let url = format!("{}/api/v2/China/77", h.proxy_base);

    // 8 个并发未命中合并为 1 次上游请求
    let mut set = tokio::task::JoinSet::new();
    for _ in 0..8 {
        let c = client.clone();
        let u = url.clone();
        set.spawn(async move {
            let r = c.get(&u).header(header::ACCEPT_ENCODING, "gzip").send().await.unwrap();
            assert_eq!(r.status(), StatusCode::OK);
            r.headers().get("x-proxy-cache").unwrap().to_str().unwrap().to_owned()
        });
    }
    let mut statuses = Vec::new();
    while let Some(res) = set.join_next().await {
        statuses.push(res.unwrap());
    }
    assert_eq!(h.upstream_state.hits.load(Ordering::SeqCst), 1);
    assert_eq!(statuses.iter().filter(|s| s.as_str() == "miss").count(), 1);
    assert_eq!(statuses.iter().filter(|s| s.as_str() == "hit").count(), 7);
    assert_eq!(h.app.inflight.lock().unwrap().len(), 0);

    // 客户端中途断开取消 future：inflight 必须零泄漏，后续同 key 请求可正常完成
    h.upstream_state.delay_ms.store(600, Ordering::SeqCst);
    let cancel_url = format!("{}/api/v2/China/88", h.proxy_base);
    let c2 = client.clone();
    let u2 = cancel_url.clone();
    let task = tokio::spawn(async move {
        let _ = c2.get(&u2).send().await;
    });
    tokio::time::sleep(Duration::from_millis(80)).await;
    task.abort();
    let _ = task.await;

    // 等服务端感知连接关闭并 drop handler future
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(h.app.inflight.lock().unwrap().len(), 0, "inflight map must not leak on client disconnect");

    h.upstream_state.delay_ms.store(0, Ordering::SeqCst);
    let r_after = client
        .get(&cancel_url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r_after.status(), StatusCode::OK);
    assert_eq!(h.app.inflight.lock().unwrap().len(), 0);
}

#[tokio::test]
async fn cors_head_and_no_store_behavior() {
    let h = spawn_harness(|_| {}).await;
    let client = raw_client();
    let url = format!("{}/api/v2/China/4040", h.proxy_base);

    // 允许的 Origin 带回 ACAO + Vary
    let r_ok = client
        .get(&url)
        .header(header::ORIGIN, "https://market.icexiv.top")
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(
        r_ok.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).unwrap(),
        "https://market.icexiv.top"
    );
    assert_eq!(r_ok.headers().get(header::VARY).unwrap(), "Origin, Accept-Encoding");

    // 非法 Origin 不带 ACAO，但仍带 Vary
    let r_bad = client
        .get(&url)
        .header(header::ORIGIN, "https://evil.example")
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert!(r_bad.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
    assert_eq!(r_bad.headers().get(header::VARY).unwrap(), "Origin, Accept-Encoding");

    // HEAD 请求带 Content-Length 且响应体为空
    let r_head = client
        .head(&url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r_head.status(), StatusCode::OK);
    assert!(r_head.headers().get(header::CONTENT_LENGTH).is_some());
    assert!(r_head.bytes().await.unwrap().is_empty());

    // Cache-Control: no-store 响应不入缓存
    h.upstream_state.no_store_mode.store(true, Ordering::SeqCst);
    let ns_url = format!("{}/api/v2/China/9090", h.proxy_base);
    let ns1 = client.get(&ns_url).header(header::ACCEPT_ENCODING, "gzip").send().await.unwrap();
    assert_eq!(ns1.headers().get("x-proxy-cache").unwrap(), "miss");
    let ns2 = client.get(&ns_url).header(header::ACCEPT_ENCODING, "gzip").send().await.unwrap();
    assert_eq!(ns2.headers().get("x-proxy-cache").unwrap(), "miss");
}

#[test]
fn compression_ratio_and_capacity_on_realistic_large_payloads() {
    let max_bytes = 64 * 1024 * 1024;
    let now = Instant::now();

    // 场景 1：贴近线上均值 ~473 KiB（60 MiB / 130 条）
    let avg_plain = sample_market_json(36114, 1250);
    let avg_gz = compress_gzip(avg_plain.as_bytes()).unwrap();
    let avg_ratio = avg_plain.len() as f64 / avg_gz.len() as f64;
    let avg_plain_capacity = max_bytes / avg_plain.len();
    assert!(avg_ratio >= 6.0, "expected >=6x gzip ratio on avg payload, got {avg_ratio:.2}x");

    let mut avg_cache = Cache::new(max_bytes, 20_000, 512 * 1024);
    for id in 1..=2000u64 {
        let entry = Entry {
            status: 200,
            content_type: Some(axum::http::HeaderValue::from_static("application/json")),
            encoding: StoredEncoding::Gzip,
            body: avg_gz.clone(),
            stored: now,
            expires: now + Duration::from_secs(60),
            stale_until: now + Duration::from_secs(660),
            ttl: Duration::from_secs(60),
        };
        avg_cache.insert(Arc::from(format!("/api/v2/%E4%B8%AD%E5%9B%BD/{id}")), entry, now);
    }
    let avg_snap = avg_cache.snapshot();
    assert!(avg_snap.accounted_bytes <= max_bytes);
    assert!(
        avg_snap.entries >= avg_plain_capacity * 6,
        "expected >=6x entry capacity: compressed={} vs plain_capacity={}",
        avg_snap.entries,
        avg_plain_capacity
    );

    // 场景 2：贴近线上 1.7 MiB 超大挂单响应（4500 条挂单）
    let big_plain = sample_market_json(36114, 4500);
    assert!(big_plain.len() > 1_500_000, "sample size={}", big_plain.len());
    let big_gz = compress_gzip(big_plain.as_bytes()).unwrap();
    let big_ratio = big_plain.len() as f64 / big_gz.len() as f64;
    let big_plain_capacity = max_bytes / big_plain.len();
    assert!(big_ratio >= 6.0, "expected >=6x gzip ratio on big payload, got {big_ratio:.2}x");

    let mut big_cache = Cache::new(max_bytes, 20_000, 512 * 1024);
    for id in 1..=1000u64 {
        let entry = Entry {
            status: 200,
            content_type: Some(axum::http::HeaderValue::from_static("application/json")),
            encoding: StoredEncoding::Gzip,
            body: big_gz.clone(),
            stored: now,
            expires: now + Duration::from_secs(60),
            stale_until: now + Duration::from_secs(660),
            ttl: Duration::from_secs(60),
        };
        big_cache.insert(Arc::from(format!("/api/v2/%E4%B8%AD%E5%9B%BD/{id}")), entry, now);
    }
    let big_snap = big_cache.snapshot();
    assert!(big_snap.accounted_bytes <= max_bytes);
    assert!(
        big_snap.entries >= big_plain_capacity * 6,
        "expected >=6x entry capacity: compressed={} vs plain_capacity={}",
        big_snap.entries,
        big_plain_capacity
    );

    println!(
        "avg payload: plain={} B ({:.1} KiB) -> gzip={} B ({:.1} KiB), ratio={:.2}x; 64 MiB holds {} entries vs {} uncompressed (accounted={:.2} MiB, body={:.2} MiB)",
        avg_plain.len(),
        avg_plain.len() as f64 / 1024.0,
        avg_gz.len(),
        avg_gz.len() as f64 / 1024.0,
        avg_ratio,
        avg_snap.entries,
        avg_plain_capacity,
        avg_snap.accounted_bytes as f64 / 1_048_576.0,
        avg_snap.body_bytes as f64 / 1_048_576.0,
    );
    println!(
        "large payload: plain={} B ({:.2} MiB) -> gzip={} B ({:.1} KiB), ratio={:.2}x; 64 MiB holds {} entries vs {} uncompressed (accounted={:.2} MiB, body={:.2} MiB)",
        big_plain.len(),
        big_plain.len() as f64 / 1_048_576.0,
        big_gz.len(),
        big_gz.len() as f64 / 1024.0,
        big_ratio,
        big_snap.entries,
        big_plain_capacity,
        big_snap.accounted_bytes as f64 / 1_048_576.0,
        big_snap.body_bytes as f64 / 1_048_576.0,
    );
}
