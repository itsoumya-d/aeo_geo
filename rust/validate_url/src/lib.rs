//! Validates and normalizes HTTP(S) URLs. The Rust version of `validateUrl` in `utils/validation.ts`.
#![forbid(unsafe_code)]

use std::fmt;

/// Typed outcome returned by [`validate_url`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UrlValidationResult {
    /// Whether the normalized URL passed all hostname and scheme checks.
    pub is_valid: bool,
    /// Specific validation refusal reason when `is_valid` is `false`.
    pub error: Option<UrlValidationError>,
}

/// Refusal reasons matching `utils/validation.ts:validateUrl`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UrlValidationError {
    /// Input was empty or whitespace-only.
    Required,
    /// Input failed basic URL syntax checks.
    InvalidFormat,
    /// Protocol was neither `http:` nor `https:`.
    UnsupportedProtocol,
    /// Parsed hostname was missing or shorter than 3 characters.
    InvalidDomain,
    /// Parsed hostname did not contain a dot (TLD).
    MissingTld,
    /// Hostname was `localhost` or a dotted-quad IPv4 address.
    LocalNotSupported,
}

impl fmt::Display for UrlValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let msg = match self {
            Self::Required => "URL is required",
            Self::InvalidFormat => "Invalid URL format",
            Self::UnsupportedProtocol => "URL must use http or https",
            Self::InvalidDomain => "Invalid domain name",
            Self::MissingTld => "Domain must include a TLD (e.g., .com)",
            Self::LocalNotSupported => "Local URLs are not supported",
        };
        f.write_str(msg)
    }
}

impl std::error::Error for UrlValidationError {}

/// Normalizes a URL by trimming, defaulting to `https://`, and removing one trailing slash.
fn normalize_url(url: &str) -> String {
    let trimmed = url.trim();
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    with_scheme
        .strip_suffix('/')
        .map_or(with_scheme.clone(), str::to_string)
}

/// Parses scheme and ASCII-lowercased hostname for HTTP(S) URLs using stdlib only.
fn parse_http_hostname(normalized: &str) -> Result<String, UrlValidationError> {
    let (scheme_raw, rest) = normalized
        .split_once("://")
        .ok_or(UrlValidationError::InvalidFormat)?;
    let scheme = scheme_raw.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(UrlValidationError::UnsupportedProtocol);
    }

    // Strip path, query, or fragment to isolate authority.
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return Err(UrlValidationError::InvalidFormat);
    }

    // Reject whitespace or control characters in authority.
    if authority
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || c == '\\')
    {
        return Err(UrlValidationError::InvalidFormat);
    }

    // Strip optional userinfo (`user:pass@`).
    let host_port = authority.rsplit_once('@').map_or(authority, |(_, hp)| hp);
    if host_port.is_empty() {
        return Err(UrlValidationError::InvalidFormat);
    }

    // Split optional port (reject invalid non-numeric or > 65535 ports).
    let host_raw = if let Some(h) = host_port.strip_prefix('[') {
        let (addr, after) = h.split_once(']').ok_or(UrlValidationError::InvalidFormat)?;
        if let Some(port_str) = after.strip_prefix(':') {
            parse_port(port_str)?;
        } else if !after.is_empty() {
            return Err(UrlValidationError::InvalidFormat);
        }
        format!("[{addr}]")
    } else if let Some((h, port_str)) = host_port.rsplit_once(':') {
        if !port_str.is_empty() {
            parse_port(port_str)?;
        }
        h.to_string()
    } else {
        host_port.to_string()
    };

    if host_raw.is_empty() {
        return Err(UrlValidationError::InvalidFormat);
    }

    let hostname = host_raw.to_ascii_lowercase();
    // Reject forbidden host code points that WHATWG URL parsing rejects.
    if hostname.chars().any(|c| {
        matches!(
            c,
            '<' | '>' | '"' | '^' | '`' | '{' | '|' | '}' | '%' | '\0'
        )
    }) {
        return Err(UrlValidationError::InvalidFormat);
    }

    Ok(hostname)
}

fn parse_port(port_str: &str) -> Result<u16, UrlValidationError> {
    if !port_str.chars().all(|c| c.is_ascii_digit()) {
        return Err(UrlValidationError::InvalidFormat);
    }
    port_str
        .parse::<u16>()
        .map_err(|_| UrlValidationError::InvalidFormat)
}

/// Returns `true` if `host` matches `/^\d{1,3}(\.\d{1,3}){3}$/`.
fn is_dotted_ipv4_shape(host: &str) -> bool {
    let mut parts = host.split('.');
    let mut count = 0usize;
    for part in parts.by_ref() {
        count = match count.checked_add(1) {
            Some(v) => v,
            None => return false,
        };
        if part.is_empty() || part.len() > 3 || !part.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
    }
    count == 4
}

/// Validates a URL string using the same normalization and checks as `utils/validation.ts:validateUrl`.
pub fn validate_url(url: &str) -> UrlValidationResult {
    if url.trim().is_empty() {
        return UrlValidationResult {
            is_valid: false,
            error: Some(UrlValidationError::Required),
        };
    }

    let normalized = normalize_url(url);
    let hostname = match parse_http_hostname(&normalized) {
        Ok(h) => h,
        Err(err) => {
            return UrlValidationResult {
                is_valid: false,
                error: Some(err),
            }
        }
    };

    if hostname.len() < 3 {
        return UrlValidationResult {
            is_valid: false,
            error: Some(UrlValidationError::InvalidDomain),
        };
    }

    if !hostname.contains('.') {
        return UrlValidationResult {
            is_valid: false,
            error: Some(UrlValidationError::MissingTld),
        };
    }

    if hostname == "localhost" || is_dotted_ipv4_shape(&hostname) {
        return UrlValidationResult {
            is_valid: false,
            error: Some(UrlValidationError::LocalNotSupported),
        };
    }

    UrlValidationResult {
        is_valid: true,
        error: None,
    }
}
