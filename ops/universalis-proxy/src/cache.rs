use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::http::HeaderValue;
use bytes::Bytes;

use crate::encoding::StoredEncoding;

/// 每条缓存记录除正文外的估算固定元数据开销（HashMap 槽位 + LRU 节点 + Arc/Bytes 控制块）
const ENTRY_OVERHEAD_BYTES: usize = 128;

#[derive(Clone)]
pub struct Entry {
    pub status: u16,
    pub content_type: Option<HeaderValue>,
    pub encoding: StoredEncoding,
    pub body: Bytes,
    pub stored: Instant,
    pub expires: Instant,
    pub stale_until: Instant,
    pub ttl: Duration,
}

impl Entry {
    pub fn footprint(&self, key: &str) -> usize {
        key.len()
            + self.body.len()
            + self.content_type.as_ref().map_or(0, |v| v.as_bytes().len())
            + std::mem::size_of::<Node>()
            + ENTRY_OVERHEAD_BYTES
    }
}

struct Node {
    key: Arc<str>,
    entry: Entry,
    footprint: usize,
    prev: Option<usize>,
    next: Option<usize>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InsertOutcome {
    Stored,
    SkippedOversized,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct CacheSnapshot {
    pub entries: usize,
    pub accounted_bytes: usize,
    pub body_bytes: usize,
    pub max_bytes: usize,
    pub compressed_entries: usize,
    pub evictions: u64,
    pub expired_purged: u64,
    pub oversized_skips: u64,
}

/// 进程内 O(1) LRU 缓存（单份 `Arc<str>` 键 + 索引式双向链表）：
/// - 准确核算 key、元数据与压缩后正文的内存占用；
/// - 单条正文超过 `max_entry_bytes` 时跳过缓存，避免超大响应冲垮热数据；
/// - 淘汰优先级：超过 `stale_until` 的死条目 → 已过期的 stale 条目 → 最久未使用的活跃条目；
/// - 支持周期性回收过期条目并收缩底层数组容量。
pub struct Cache {
    map: HashMap<Arc<str>, usize>,
    nodes: Vec<Option<Node>>,
    free_list: Vec<usize>,
    head: Option<usize>, // MRU
    tail: Option<usize>, // LRU
    accounted_bytes: usize,
    body_bytes: usize,
    compressed_entries: usize,
    max_bytes: usize,
    max_entries: usize,
    max_entry_bytes: usize,
    evictions: u64,
    expired_purged: u64,
    oversized_skips: u64,
}

impl Cache {
    pub fn new(max_bytes: usize, max_entries: usize, max_entry_bytes: usize) -> Self {
        Self {
            map: HashMap::new(),
            nodes: Vec::new(),
            free_list: Vec::new(),
            head: None,
            tail: None,
            accounted_bytes: 0,
            body_bytes: 0,
            compressed_entries: 0,
            max_bytes,
            max_entries,
            max_entry_bytes,
            evictions: 0,
            expired_purged: 0,
            oversized_skips: 0,
        }
    }

    pub fn snapshot(&self) -> CacheSnapshot {
        CacheSnapshot {
            entries: self.map.len(),
            accounted_bytes: self.accounted_bytes,
            body_bytes: self.body_bytes,
            max_bytes: self.max_bytes,
            compressed_entries: self.compressed_entries,
            evictions: self.evictions,
            expired_purged: self.expired_purged,
            oversized_skips: self.oversized_skips,
        }
    }

    /// 读取未过期条目并将其提升到 MRU 头部。
    pub fn get(&mut self, key: &str, now: Instant) -> Option<Entry> {
        let &idx = self.map.get(key)?;
        let fresh = self.nodes[idx]
            .as_ref()
            .is_some_and(|node| node.entry.expires > now);
        if !fresh {
            return None;
        }
        self.move_to_front(idx);
        self.nodes[idx].as_ref().map(|node| node.entry.clone())
    }

    /// 忽略 TTL 但在 `stale_until` 窗口内取缓存，用于上游失败时兜底。
    pub fn get_stale(&self, key: &str, now: Instant) -> Option<Entry> {
        let &idx = self.map.get(key)?;
        self.nodes[idx]
            .as_ref()
            .filter(|node| node.entry.stale_until > now)
            .map(|node| node.entry.clone())
    }

    pub fn insert(&mut self, key: Arc<str>, entry: Entry, now: Instant) -> InsertOutcome {
        let footprint = entry.footprint(&key);
        if entry.body.len() > self.max_entry_bytes || footprint > self.max_bytes {
            // 新数据超大不入缓存；若存在同 key 的旧副本一并删掉，避免返回过时内容
            if let Some(&old_idx) = self.map.get(&key) {
                self.remove_node(old_idx);
            }
            self.oversized_skips += 1;
            return InsertOutcome::SkippedOversized;
        }

        if let Some(&old_idx) = self.map.get(&key) {
            self.remove_node(old_idx);
        }

        self.evict_for(footprint, now);

        let idx = self.alloc_node(Node {
            key: key.clone(),
            entry,
            footprint,
            prev: None,
            next: None,
        });
        self.push_front(idx);
        self.map.insert(key, idx);
        let node = self.nodes[idx].as_ref().unwrap();
        self.accounted_bytes += node.footprint;
        self.body_bytes += node.entry.body.len();
        if node.entry.encoding == StoredEncoding::Gzip {
            self.compressed_entries += 1;
        }
        InsertOutcome::Stored
    }

    /// 周期性清理已超过 `stale_until` 的死条目并按需收缩底层存储。
    pub fn purge_expired(&mut self, now: Instant) -> usize {
        let mut purged = 0usize;
        let mut cursor = self.tail;
        while let Some(idx) = cursor {
            let (prev, dead) = {
                let node = self.nodes[idx].as_ref().unwrap();
                (node.prev, node.entry.stale_until <= now)
            };
            if dead {
                self.remove_node(idx);
                self.expired_purged += 1;
                purged += 1;
            }
            cursor = prev;
        }
        self.compact_storage();
        purged
    }

    fn needs_eviction(&self, incoming_footprint: usize) -> bool {
        self.accounted_bytes + incoming_footprint > self.max_bytes
            || self.map.len() >= self.max_entries
    }

    fn evict_for(&mut self, incoming_footprint: usize, now: Instant) {
        if !self.needs_eviction(incoming_footprint) {
            return;
        }

        // 1. 先清理已彻底过期的死条目（超过 stale_until）
        let mut cursor = self.tail;
        while self.needs_eviction(incoming_footprint) {
            let Some(idx) = cursor else {
                break;
            };
            let (prev, dead) = {
                let node = self.nodes[idx].as_ref().unwrap();
                (node.prev, node.entry.stale_until <= now)
            };
            if dead {
                self.remove_node(idx);
                self.expired_purged += 1;
            }
            cursor = prev;
        }

        // 2. 若仍超限，优先淘汰已过新鲜期但尚在 stale 窗口内的冷条目
        let mut cursor = self.tail;
        while self.needs_eviction(incoming_footprint) {
            let Some(idx) = cursor else {
                break;
            };
            let (prev, expired) = {
                let node = self.nodes[idx].as_ref().unwrap();
                (node.prev, node.entry.expires <= now)
            };
            if expired {
                self.remove_node(idx);
                self.evictions += 1;
            }
            cursor = prev;
        }

        // 3. 最后按 LRU 从尾部淘汰活跃条目
        while self.needs_eviction(incoming_footprint) {
            let Some(victim) = self.tail else {
                break;
            };
            self.remove_node(victim);
            self.evictions += 1;
        }
    }

    fn alloc_node(&mut self, node: Node) -> usize {
        if let Some(idx) = self.free_list.pop() {
            self.nodes[idx] = Some(node);
            idx
        } else {
            let idx = self.nodes.len();
            self.nodes.push(Some(node));
            idx
        }
    }

    fn unlink(&mut self, idx: usize) {
        let (prev, next) = {
            let node = self.nodes[idx].as_mut().unwrap();
            let prev = node.prev.take();
            let next = node.next.take();
            (prev, next)
        };
        match prev {
            Some(p) => self.nodes[p].as_mut().unwrap().next = next,
            None => self.head = next,
        }
        match next {
            Some(n) => self.nodes[n].as_mut().unwrap().prev = prev,
            None => self.tail = prev,
        }
    }

    fn push_front(&mut self, idx: usize) {
        let old_head = self.head;
        {
            let node = self.nodes[idx].as_mut().unwrap();
            node.prev = None;
            node.next = old_head;
        }
        match old_head {
            Some(h) => self.nodes[h].as_mut().unwrap().prev = Some(idx),
            None => self.tail = Some(idx),
        }
        self.head = Some(idx);
    }

    fn move_to_front(&mut self, idx: usize) {
        if self.head == Some(idx) {
            return;
        }
        self.unlink(idx);
        self.push_front(idx);
    }

    fn remove_node(&mut self, idx: usize) {
        self.unlink(idx);
        let node = self.nodes[idx].take().unwrap();
        self.map.remove(&node.key);
        self.accounted_bytes = self.accounted_bytes.saturating_sub(node.footprint);
        self.body_bytes = self.body_bytes.saturating_sub(node.entry.body.len());
        if node.entry.encoding == StoredEncoding::Gzip {
            self.compressed_entries = self.compressed_entries.saturating_sub(1);
        }
        self.free_list.push(idx);
    }

    fn compact_storage(&mut self) {
        if self.map.is_empty() {
            self.nodes.clear();
            self.nodes.shrink_to_fit();
            self.free_list.clear();
            self.free_list.shrink_to_fit();
            self.map.shrink_to_fit();
            self.head = None;
            self.tail = None;
            return;
        }

        // 当空槽明显多于活跃节点时重建紧凑数组，释放峰值后的 Vec 余量
        if self.nodes.len() > 256 && self.free_list.len() > self.map.len() {
            let mut new_nodes: Vec<Option<Node>> = Vec::with_capacity(self.map.len());
            let mut cursor = self.head;
            while let Some(idx) = cursor {
                let mut node = self.nodes[idx].take().unwrap();
                cursor = node.next;
                let new_idx = new_nodes.len();
                node.prev = if new_idx == 0 { None } else { Some(new_idx - 1) };
                node.next = None;
                if let Some(prev) = node.prev {
                    new_nodes[prev].as_mut().unwrap().next = Some(new_idx);
                }
                self.map.insert(node.key.clone(), new_idx);
                new_nodes.push(Some(node));
            }
            self.head = if new_nodes.is_empty() { None } else { Some(0) };
            self.tail = new_nodes.len().checked_sub(1);
            self.nodes = new_nodes;
            self.free_list.clear();
            self.free_list.shrink_to_fit();
        }

        if self.map.capacity() > self.map.len().saturating_mul(4) + 256 {
            self.map.shrink_to_fit();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_entry(size: usize, now: Instant, ttl_secs: u64, stale_secs: u64) -> Entry {
        let ttl = Duration::from_secs(ttl_secs);
        Entry {
            status: 200,
            content_type: Some(HeaderValue::from_static("application/json")),
            encoding: StoredEncoding::Gzip,
            body: Bytes::from(vec![b'x'; size]),
            stored: now,
            expires: now + ttl,
            stale_until: now + ttl + Duration::from_secs(stale_secs),
            ttl,
        }
    }

    #[test]
    fn lru_keeps_hot_entries_and_evicts_cold() {
        let now = Instant::now();
        // 容量仅够放 2 条（每条约 1000B + overhead）
        let entry = make_entry(1000, now, 60, 600);
        let fp = entry.footprint("k1");
        let mut cache = Cache::new(fp * 2 + 10, 100, 4096);

        assert_eq!(cache.insert(Arc::from("k1"), make_entry(1000, now, 60, 600), now), InsertOutcome::Stored);
        assert_eq!(cache.insert(Arc::from("k2"), make_entry(1000, now, 60, 600), now), InsertOutcome::Stored);
        // 访问 k1 使其成为 MRU
        assert!(cache.get("k1", now).is_some());
        // 插入 k3 应淘汰最久未使用的 k2，保留 k1
        assert_eq!(cache.insert(Arc::from("k3"), make_entry(1000, now, 60, 600), now), InsertOutcome::Stored);
        assert!(cache.get("k1", now).is_some());
        assert!(cache.get("k2", now).is_none());
        assert!(cache.get("k3", now).is_some());
        assert_eq!(cache.snapshot().evictions, 1);
    }

    #[test]
    fn expired_entries_evicted_before_fresh_and_purged_past_stale() {
        let t0 = Instant::now();
        let sample = make_entry(1000, t0, 10, 20);
        let fp = sample.footprint("hot");
        let mut cache = Cache::new(fp * 2 + 10, 100, 4096);

        cache.insert(Arc::from("old"), make_entry(1000, t0, 5, 10), t0);
        cache.insert(Arc::from("hot"), make_entry(1000, t0, 60, 600), t0);

        // t0 + 8s：old 已过期但仍在 stale 窗口，优先于 hot 被淘汰
        let t1 = t0 + Duration::from_secs(8);
        assert!(cache.get("old", t1).is_none());
        assert!(cache.get_stale("old", t1).is_some());

        cache.insert(Arc::from("new"), make_entry(1000, t1, 60, 600), t1);
        assert!(cache.get_stale("old", t1).is_none());
        assert!(cache.get("hot", t1).is_some());
        assert!(cache.get("new", t1).is_some());

        // 超过 stale_until 后 purge_expired 彻底清理
        let t2 = t1 + Duration::from_secs(700);
        let purged = cache.purge_expired(t2);
        assert_eq!(purged, 2);
        let snap = cache.snapshot();
        assert_eq!(snap.entries, 0);
        assert_eq!(snap.accounted_bytes, 0);
        assert_eq!(snap.body_bytes, 0);
        assert_eq!(snap.compressed_entries, 0);
    }

    #[test]
    fn oversized_entry_is_skipped_and_clears_old_stale() {
        let now = Instant::now();
        let mut cache = Cache::new(1024 * 1024, 100, 512);
        assert_eq!(cache.insert(Arc::from("big"), make_entry(200, now, 60, 600), now), InsertOutcome::Stored);
        assert_eq!(cache.insert(Arc::from("big"), make_entry(1024, now, 60, 600), now), InsertOutcome::SkippedOversized);
        assert!(cache.get("big", now).is_none());
        assert!(cache.get_stale("big", now).is_none());
        assert_eq!(cache.snapshot().oversized_skips, 1);
        assert_eq!(cache.snapshot().entries, 0);
    }
}
