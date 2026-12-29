// Runs the original `validateUrl` of this repo and writes fixtures/validate_url.json.
// The Rust core in rust/validate_url must give the same answer for every case.
import { mkdirSync, writeFileSync } from "node:fs";
import * as original from "../utils/validation.ts";

const validateUrl = original.validateUrl ?? original.default?.validateUrl;

// Each case: ["short_name", [first argument, second argument, ...]].
const CASES = [
  ["https_domain", ["https://example.com"]],
  ["http_with_path_and_query", ["http://sub.example.co.nz/docs?a=1#top"]],
  ["bare_domain_normalized", ["example.com"]],
  ["uppercase_domain_with_trailing_slash", ["  HTTPS://WWW.EXAMPLE.COM/  "]],
  ["valid_domain_with_port", ["https://api.example.com:8443/v1"]],
  ["valid_ip_like_hostname_with_letters", ["https://v1.2.example.org"]],
  ["empty_string", [""]],
  ["empty_whitespace_only", ["   \t\n  "]],
  ["zero_ipv4_address", ["http://0.0.0.0"]],
  ["limit_single_char_host", ["http://a"]],
  ["invalid_no_tld_localhost", ["http://localhost:3000"]],
  ["invalid_ipv4_local", ["https://127.0.0.1/status"]],
  ["invalid_space_in_host", ["https://exa mple.com"]],
  ["invalid_bad_port", ["https://example.com:99999"]],
  ["unicode_domain_rejected_or_accepted", ["https://exämple.com"]],
  ["duplicate_scheme_prefix", ["ftp://example.com"]],
];

// Calls the original function with the arguments of one case.
function call(args) {
  return validateUrl(...args);
}

const cases = CASES.map(([name, args]) => {
  const given = JSON.parse(JSON.stringify(args));
  try {
    return { name, args: given, expected: call(args) ?? null };
  } catch (error) {
    return { name, args: given, error: error.name };
  }
});
const data = { unit: "validate_url", source: "utils/validation.ts:validateUrl", cases };
mkdirSync(new URL("../fixtures/", import.meta.url), { recursive: true });
writeFileSync(new URL("../fixtures/validate_url.json", import.meta.url), JSON.stringify(data, null, 2) + "\n");
process.stdout.write(`${cases.length} cases written to fixtures/validate_url.json\n`);
