# Notes: validate_url

Validates and normalizes HTTP(S) URLs using pure Rust stdlib, matching `utils/validation.ts:validateUrl` across every fixture case with typed errors and `#![forbid(unsafe_code)]`.

## Design decisions

1. Typed `UrlValidationError` enum with `Display` and `Error` instead of raw strings so callers can branch safely without fragile string matching, while parity tests compare exact display text against the TypeScript implementation.
2. Pure-stdlib authority parser rather than pulling in an external `url` crate, keeping builds offline, dependency-free, and free of `unwrap`, `expect`, or panics.
3. Exact `normalize_url` parity (`trim`, default `https://`, single trailing slash strip) before authority parsing, including matching how `ftp://example.com` becomes `https://ftp://example.com` and triggers the missing-TLD refusal.

## Interviewer questions

1. Q: Why did you omit the `error` field in JSON when `isValid` is `true`?
   A: The TypeScript original returns `{ isValid: true }` with `error` undefined, which `JSON.stringify` omits, so parity requires matching that exact object shape.
2. Q: How do you handle port validation and integer overflow?
   A: `parse_port` accepts only ASCII digits and parses into `u16`, returning `UrlValidationError::InvalidFormat` for non-digits or values above `65535`.
3. Q: What edge case does this stdlib parser not cover?
   A: Full WHATWG IDNA/punycode conversion for internationalized domain names is out of scope; ASCII hostnames, IPv4-shaped literals, ports, and forbidden host characters match the original.
