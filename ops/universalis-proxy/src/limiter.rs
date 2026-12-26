use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub struct IpLimiter {
    buckets: Mutex<HashMap<String, (f64, Instant)>>,
    rate: f64,
    burst: f64,
}

impl IpLimiter {
    pub fn new(rate: f64, burst: f64) -> Self {
        Self {
            buckets: Mutex::new(HashMap::new()),
            rate,
            burst,
        }
    }

    pub fn check(&self, ip: &str) -> bool {
        let mut buckets = self.buckets.lock().unwrap();
        let now = Instant::now();
        if buckets.len() > 10_000 {
            buckets.retain(|_, (_, last)| {
                now.saturating_duration_since(*last) < Duration::from_secs(60)
            });
        }
        let entry = buckets.entry(ip.to_owned()).or_insert((self.burst, now));
        let elapsed = now.saturating_duration_since(entry.1).as_secs_f64();
        entry.0 = (entry.0 + elapsed * self.rate).min(self.burst);
        entry.1 = now;
        if entry.0 >= 1.0 {
            entry.0 -= 1.0;
            true
        } else {
            false
        }
    }

    pub fn purge_stale(&self) {
        let mut buckets = self.buckets.lock().unwrap();
        let now = Instant::now();
        buckets.retain(|_, (_, last)| {
            now.saturating_duration_since(*last) < Duration::from_secs(60)
        });
        if buckets.capacity() > buckets.len().saturating_mul(4) + 256 {
            buckets.shrink_to_fit();
        }
    }
}

/// 预约式令牌桶（GCRA 思路）+ 429 指数冷却：
/// - 命中不走这里，仅真实回源请求排队；
/// - 排队时预先扣减槽位并精确计算各自等待时间，消除多线程惊群与饥饿；
/// - 队列预计等待超过 `max_wait` 时立即快速失败，避免白等几秒再 503；
/// - 若等待期间客户端断开导致 future 被 drop，Drop 守卫自动退还预约令牌。
pub struct Limiter {
    inner: Mutex<Bucket>,
    rate: f64,
    burst: f64,
}

struct Bucket {
    tokens: f64,
    last: Instant,
    cooldown_until: Option<Instant>,
    consecutive_429: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Gate {
    Ready,
    /// 上游正在 429 冷却期，别再去撞
    Cooling(Duration),
    /// 排队预计超时（上游被限速或很慢）
    Timeout,
}

struct ReservationGuard<'a> {
    limiter: &'a Limiter,
    active: bool,
}

impl<'a> ReservationGuard<'a> {
    fn disarm(&mut self) {
        self.active = false;
    }
}

impl Drop for ReservationGuard<'_> {
    fn drop(&mut self) {
        if self.active {
            self.limiter.refund_token();
        }
    }
}

impl Limiter {
    pub fn new(rate: f64, burst: f64) -> Self {
        Self {
            inner: Mutex::new(Bucket {
                tokens: burst,
                last: Instant::now(),
                cooldown_until: None,
                consecutive_429: 0,
            }),
            rate: rate.max(0.1),
            burst: burst.max(1.0),
        }
    }

    fn refill_locked(&self, bucket: &mut Bucket, now: Instant) {
        let elapsed = now.saturating_duration_since(bucket.last).as_secs_f64();
        bucket.tokens = (bucket.tokens + elapsed * self.rate).min(self.burst);
        bucket.last = now;
    }

    fn refund_token(&self) {
        let mut bucket = self.inner.lock().unwrap();
        let now = Instant::now();
        self.refill_locked(&mut bucket, now);
        bucket.tokens = (bucket.tokens + 1.0).min(self.burst);
    }

    pub async fn acquire(&self, max_wait: Duration) -> Gate {
        let wait = {
            let mut bucket = self.inner.lock().unwrap();
            let now = Instant::now();
            if let Some(until) = bucket.cooldown_until {
                if until > now {
                    return Gate::Cooling(until - now);
                }
                bucket.cooldown_until = None;
            }
            self.refill_locked(&mut bucket, now);
            if bucket.tokens >= 1.0 {
                bucket.tokens -= 1.0;
                return Gate::Ready;
            }
            let wait = Duration::from_secs_f64((1.0 - bucket.tokens) / self.rate);
            if wait > max_wait {
                return Gate::Timeout;
            }
            // 预约此槽位（tokens 允许暂时为负，表达已排队的债务）
            bucket.tokens -= 1.0;
            wait
        };

        let mut guard = ReservationGuard {
            limiter: self,
            active: true,
        };
        tokio::time::sleep(wait).await;

        // 醒来后再检查等待期间是否触发了 429 冷却
        let cooling = {
            let mut bucket = self.inner.lock().unwrap();
            let now = Instant::now();
            if let Some(until) = bucket.cooldown_until {
                if until > now {
                    Some(until - now)
                } else {
                    bucket.cooldown_until = None;
                    None
                }
            } else {
                None
            }
        };

        if let Some(rem) = cooling {
            // 未真正发出上游请求，guard drop 自动退还槽位
            return Gate::Cooling(rem);
        }

        guard.disarm();
        Gate::Ready
    }

    /// 429 后进入冷却；连续撞墙时间递增，最长 8 s。
    /// 同一批并发请求会一起收到 429，已经在冷却就不重复叠加。
    pub fn penalize(&self, retry_after: Option<Duration>) {
        let mut bucket = self.inner.lock().unwrap();
        let now = Instant::now();
        if bucket.cooldown_until.is_some_and(|until| until > now) {
            return;
        }
        bucket.consecutive_429 = bucket.consecutive_429.saturating_add(1);
        let backoff = retry_after
            .unwrap_or_else(|| {
                Duration::from_millis(500 * 2u64.pow(bucket.consecutive_429.min(4)))
            })
            .min(Duration::from_secs(8));
        bucket.cooldown_until = Some(now + backoff);
    }

    pub fn reward(&self) {
        self.inner.lock().unwrap().consecutive_429 = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn limiter_fails_fast_when_queue_exceeds_max_wait() {
        // burst=1, rate=10/s -> 每个额外请求多等 100ms
        let limiter = Limiter::new(10.0, 1.0);
        assert_eq!(limiter.acquire(Duration::from_millis(150)).await, Gate::Ready);

        // 立刻再发 1 个会预约 wait≈100ms（<=150ms），第 3 个 wait≈200ms 应立刻超时
        let l1 = std::sync::Arc::new(limiter);
        let l2 = l1.clone();
        let t0 = Instant::now();
        let h1 = tokio::spawn(async move { l2.acquire(Duration::from_millis(150)).await });
        tokio::task::yield_now().await;
        // 队列此时深度为 1，再请求 wait≈200ms > 150ms，应该几乎立刻返回 Timeout
        let gate = l1.acquire(Duration::from_millis(150)).await;
        assert_eq!(gate, Gate::Timeout);
        assert!(t0.elapsed() < Duration::from_millis(80), "should fail fast without sleeping");
        assert_eq!(h1.await.unwrap(), Gate::Ready);
    }

    #[tokio::test]
    async fn limiter_refunds_slot_when_waiter_is_cancelled() {
        let limiter = std::sync::Arc::new(Limiter::new(2.0, 1.0));
        // 消耗初始令牌
        assert_eq!(limiter.acquire(Duration::from_millis(100)).await, Gate::Ready);

        // 启动一个等待 500ms 的任务并立刻取消
        let l2 = limiter.clone();
        let handle = tokio::spawn(async move { l2.acquire(Duration::from_secs(2)).await });
        tokio::time::sleep(Duration::from_millis(20)).await;
        handle.abort();
        let _ = handle.await;

        // 令牌已退还，因此下一次等待只需要 <=500ms（而非被取消者叠加到 1000ms）
        let t0 = Instant::now();
        assert_eq!(limiter.acquire(Duration::from_millis(600)).await, Gate::Ready);
        assert!(t0.elapsed() < Duration::from_millis(650));
    }
}
