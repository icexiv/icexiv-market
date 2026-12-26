use std::io::{self, Read, Write};

use axum::http::{header, HeaderMap};
use bytes::Bytes;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;

/// 未压缩上游响应大于等于此阈值时，在本地做一次快速 gzip 后再入缓存。
pub const COMPRESS_MIN_BYTES: usize = 512;

/// 兜底解压大小上限，防止异常响应或压缩炸弹把内存打爆。
pub const MAX_DECOMPRESS_BYTES: usize = 32 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StoredEncoding {
    Identity,
    Gzip,
}

impl StoredEncoding {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Identity => "identity",
            Self::Gzip => "gzip",
        }
    }
}

pub fn is_gzip_magic(bytes: &[u8]) -> bool {
    bytes.len() >= 10 && bytes[0] == 0x1f && bytes[1] == 0x8b
}

/// 按 RFC 9110 解析客户端所有 Accept-Encoding 头，判断是否接受 gzip（或 x-gzip）。
/// 显式 `gzip;q=0` 优先于通配符 `*`。
pub fn accepts_gzip(headers: &HeaderMap) -> bool {
    let mut explicit_gzip: Option<bool> = None;
    let mut wildcard: Option<bool> = None;

    for value in headers.get_all(header::ACCEPT_ENCODING) {
        let Ok(raw) = value.to_str() else {
            continue;
        };
        for item in raw.split(',') {
            let mut parts = item.split(';');
            let Some(coding) = parts.next().map(str::trim) else {
                continue;
            };
            if coding.is_empty() {
                continue;
            }
            let mut q_allowed = true;
            for param in parts {
                let param = param.trim();
                if let Some((k, v)) = param.split_once('=') {
                    if k.trim().eq_ignore_ascii_case("q") {
                        match v.trim().parse::<f32>() {
                            Ok(q) if q.is_finite() => q_allowed = q > 0.0,
                            _ => q_allowed = false,
                        }
                    }
                }
            }
            if coding.eq_ignore_ascii_case("gzip") || coding.eq_ignore_ascii_case("x-gzip") {
                explicit_gzip = Some(q_allowed);
            } else if coding == "*" {
                wildcard = Some(q_allowed);
            }
        }
    }

    explicit_gzip.or(wildcard).unwrap_or(false)
}

/// 快速 gzip 压缩并精确收缩底层缓冲容量，避免 Vec 倍增余量常驻缓存。
pub fn compress_gzip(raw: &[u8]) -> io::Result<Bytes> {
    let mut encoder = GzEncoder::new(Vec::with_capacity(raw.len() / 4 + 64), Compression::fast());
    encoder.write_all(raw)?;
    let mut compressed = encoder.finish()?;
    compressed.shrink_to_fit();
    Ok(Bytes::from(compressed))
}

/// 带上限的按需 gzip 解压，返回精确容量的 Bytes。
pub fn decompress_gzip(compressed: &[u8], max_bytes: usize) -> io::Result<Bytes> {
    let decoder = GzDecoder::new(compressed);
    let mut limited = decoder.take((max_bytes as u64).saturating_add(1));
    let mut out = Vec::with_capacity(compressed.len().saturating_mul(4).min(max_bytes));
    limited.read_to_end(&mut out)?;
    if out.len() > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("decompressed payload exceeds {} bytes limit", max_bytes),
        ));
    }
    out.shrink_to_fit();
    Ok(Bytes::from(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn headers_with(values: &[&str]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for v in values {
            map.append(header::ACCEPT_ENCODING, HeaderValue::from_str(v).unwrap());
        }
        map
    }

    #[test]
    fn accepts_gzip_negotiation() {
        assert!(!accepts_gzip(&HeaderMap::new()));
        assert!(accepts_gzip(&headers_with(&["gzip"])));
        assert!(accepts_gzip(&headers_with(&["zstd, br, gzip, deflate"])));
        assert!(accepts_gzip(&headers_with(&["GZIP;q=0.5, br;q=1.0"])));
        assert!(accepts_gzip(&headers_with(&["x-gzip"])));
        assert!(accepts_gzip(&headers_with(&["*"])));
        assert!(!accepts_gzip(&headers_with(&["zstd, br"])));
        assert!(!accepts_gzip(&headers_with(&["gzip;q=0"])));
        assert!(!accepts_gzip(&headers_with(&["gzip;q=0.000, *"])));
        assert!(!accepts_gzip(&headers_with(&["*;q=0"])));
        assert!(accepts_gzip(&headers_with(&["zstd", "gzip"])));
        assert!(!accepts_gzip(&headers_with(&["gzip;q=invalid"])));
    }

    #[test]
    fn gzip_roundtrip_and_limit() {
        let sample = r#"{"itemID":36114,"listings":[{"pricePerUnit":1200,"worldName":"红玉海","hq":true}]}"#.repeat(200);
        let compressed = compress_gzip(sample.as_bytes()).unwrap();
        assert!(is_gzip_magic(&compressed));
        assert!(compressed.len() * 10 < sample.len(), "expected >10x ratio on repetitive JSON");
        let restored = decompress_gzip(&compressed, MAX_DECOMPRESS_BYTES).unwrap();
        assert_eq!(restored.as_ref(), sample.as_bytes());

        let err = decompress_gzip(&compressed, 100).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }
}
