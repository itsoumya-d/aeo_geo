use validate_url::*;

#[test]
fn normal_https_and_bare_domain_are_valid() {
    let ok = validate_url("https://example.com");
    assert!(ok.is_valid);
    assert_eq!(ok.error, None);

    let bare = validate_url("  example.co.nz/  ");
    assert!(bare.is_valid);
    assert_eq!(bare.error, None);
}

#[test]
fn empty_and_whitespace_urls_are_required() {
    assert_eq!(validate_url("").error, Some(UrlValidationError::Required));
    assert_eq!(
        validate_url("  \t\n ").error,
        Some(UrlValidationError::Required)
    );
}

#[test]
fn limit_short_hostname_and_missing_tld_rejected() {
    assert_eq!(
        validate_url("http://a").error,
        Some(UrlValidationError::InvalidDomain)
    );
    assert_eq!(
        validate_url("http://intranet").error,
        Some(UrlValidationError::MissingTld)
    );
}

#[test]
fn zero_and_local_ipv4_addresses_rejected() {
    assert_eq!(
        validate_url("http://0.0.0.0").error,
        Some(UrlValidationError::LocalNotSupported)
    );
    assert_eq!(
        validate_url("https://127.0.0.1/health").error,
        Some(UrlValidationError::LocalNotSupported)
    );
    assert_eq!(
        validate_url("http://localhost:3000").error,
        Some(UrlValidationError::MissingTld)
    );
}

#[test]
fn invalid_space_and_overflow_port_rejected() {
    assert_eq!(
        validate_url("https://exa mple.com").error,
        Some(UrlValidationError::InvalidFormat)
    );
    assert_eq!(
        validate_url("https://example.com:99999").error,
        Some(UrlValidationError::InvalidFormat)
    );
}

#[test]
fn duplicate_non_http_scheme_treated_as_missing_tld() {
    assert_eq!(
        validate_url("ftp://example.com").error,
        Some(UrlValidationError::MissingTld)
    );
}
