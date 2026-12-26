use std::time::Duration;

#[derive(Clone, Debug)]
pub struct TtlConfig {
    pub market: Duration,
    pub history: Duration,
    pub marketable: Duration,
    pub static_data: Duration,
    pub stale: Duration,
}

#[derive(Clone, Debug)]
pub struct Config {
    pub listen: String,
    pub upstream: String,
    pub cache_max_bytes: usize,
    pub cache_max_entries: usize,
    pub cache_max_entry_bytes: usize,
    pub ttl: TtlConfig,
    pub upstream_timeout: Duration,
    pub upstream_connect_timeout: Duration,
    pub upstream_queue_wait: Duration,
    pub upstream_rps: f64,
    pub upstream_burst: f64,
    pub ip_rps: f64,
    pub ip_burst: f64,
    pub sweep_interval: Duration,
}

impl Config {
    pub fn from_env() -> Self {
        let cache_max_mb = env_usize("CACHE_MAX_MB", 64).max(1);
        let cache_max_entries = env_usize("CACHE_MAX_ENTRIES", 20_000).max(1);
        let cache_max_entry_kb = env_usize("CACHE_MAX_ENTRY_KB", 512).max(1);

        let upstream_rps = env_f64("UPSTREAM_RPS", 8.0).max(0.1);
        let upstream_burst = env_f64("UPSTREAM_BURST", 8.0).max(1.0);
        let ip_rps = env_f64("IP_RPS", 5.0).max(0.1);
        let ip_burst = env_f64("IP_BURST", 20.0).max(1.0);

        Self {
            listen: std::env::var("LISTEN").unwrap_or_else(|_| "127.0.0.1:18090".to_owned()),
            upstream: std::env::var("UPSTREAM")
                .unwrap_or_else(|_| "https://universalis.app".to_owned())
                .trim_end_matches('/')
                .to_owned(),
            cache_max_bytes: cache_max_mb * 1024 * 1024,
            cache_max_entries,
            cache_max_entry_bytes: cache_max_entry_kb * 1024,
            ttl: TtlConfig {
                market: env_secs("MARKET_TTL", 60),
                history: env_secs("HISTORY_TTL", 300),
                marketable: env_secs("MARKETABLE_TTL", 3600),
                static_data: env_secs("STATIC_TTL", 24 * 60 * 60),
                stale: env_secs("STALE_TTL", 600),
            },
            upstream_timeout: env_secs("UPSTREAM_TIMEOUT", 20).max(Duration::from_secs(1)),
            upstream_connect_timeout: env_secs("UPSTREAM_CONNECT_TIMEOUT", 5)
                .max(Duration::from_secs(1)),
            upstream_queue_wait: env_secs("UPSTREAM_QUEUE_WAIT", 4).max(Duration::from_secs(1)),
            upstream_rps,
            upstream_burst,
            ip_rps,
            ip_burst,
            sweep_interval: env_secs("SWEEP_INTERVAL", 60).max(Duration::from_secs(5)),
        }
    }
}

fn env_secs(key: &str, default: u64) -> Duration {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .map(Duration::from_secs)
        .unwrap_or(Duration::from_secs(default))
}

fn env_usize(key: &str, default: usize) -> usize {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn env_f64(key: &str, default: f64) -> f64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .unwrap_or(default)
}
