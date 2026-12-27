# IRON Foundry: standard services

A single IRON program can consume HTTP/HTTPS, WebSocket/wss, optional strict
HTTP/3, JSON and SQLite without importing third-party application libraries.
The effect-aware interpreter remains the execution engine. The host supplies
explicit capabilities; IRON code has no access to unrestricted sockets,
arbitrary SQL, arbitrary filesystem paths, TLS overrides or service profiles.

## Run a local IRON JSON API backed by real SQLite

From the distribution directory on Node 24+:

```sh
node apps/foundry-service/setup.js ./catalog-demo
node iron.js serve ./catalog-demo/catalog.iron --services ./catalog-demo/services.json --port 8080
curl -H 'Content-Type: application/json' -d '{"title":"IRON in practice"}' http://127.0.0.1:8080/run
# {"output":[2]}
```

The setup command requires a **new** directory and writes a small sample
database. The server listens only on 127.0.0.1. Stop with Ctrl+C. Every POST
/run accepts one strict JSON object matching the program's typed inputs; all
other paths/methods return 404, non-JSON content 415, oversized input 413.
This is a local application development server, not an Internet-hardened
server, HTTP/3 listener, authentication layer or production multi-tenant host.

## Client operations and effects

| Service import | IRON signature | Required effect |
| --- | --- | --- |
| Net.get | Text → Text | Net |
| Net.post | Text, Text → Text | Net |
| Net.websocket | Text, Text → Text | Net |
| SQLite.query | Text, Text → Text | SQLite |
| SQLite.exec | Text, Text → Int | SQLite |
| Json.parse | Text → Text | Json |
| Json.get | Text, Text → Text | Json |
| Json.getInt | Text, Text → Int | Json |
| Json.getText | Text, Text → Text | Json |
| Json.getBool | Text, Text → Bool | Json |
| Json.encodeText | Text → Text | Json |

JSON is deliberately represented as validated Text (not an arbitrary
dynamic object value). Parse compacts JSON, get accepts JSON Pointer
(RFC 6901 escapes ~0/~1) and returns compact JSON; typed accessors reject
wrong types, absent keys and unsafe integers. Duplicate keys, malformed
Unicode transport and JSON, oversized inputs, excessive depth/nodes and
non-finite or unsafe integral numbers are rejected. Fractional numbers use
IEEE-754; this is not a cryptographic canonicalization or decimal library.
JSON parsing remains an explicit, traceable effect in v0.8, so use an
`emit` or declared function, not a `verify` expression.

Use named capabilities:

```iron
mode strict
use Net.get as fetch
use Json.getInt as count
pub fn score() -> Int needs { Net, Json } {
  count(fetch("local-api"), "/count")
}
emit score()
```

```json
{
  "format": "IRON-SERVICES/1",
  "endpoints": {
    "local-api": {
      "url": "https://localhost:8443/count",
      "address": "127.0.0.1",
      "methods": ["GET"],
      "caFile": "local-ca.pem"
    },
    "events": {
      "url": "ws://127.0.0.1:8081/ws",
      "methods": ["WS"]
    }
  }
}
```

```sh
node iron.js run example.iron --services services.json
```

No profile is required for JSON-only operations on the Node CLI. All network
operations require a granted alias and method. Post accepts strictly validated
JSON text and creates a JSON HTTP POST; get returns a UTF-8 HTTP response body.
WebSocket opens a connection, sends one text message, receives one text reply,
then closes. This is a one-shot request/reply client rather than a general
long-lived asynchronous socket API. No binary frames, streaming or custom
headers/authentication API yet. Payloads are capped at 16 KiB, headers at 8 KiB
for the HTTP/1.1 adapter, requests at 4 seconds (+ process cleanup), 128
network requests per open service instance. Native WebSocket's internal
buffering is not a certified memory bound; child isolation gives coarse
time and response-size boundaries. The local server itself has no
authentication; do not expose it externally.

TLS uses the system roots (or an explicit CA file for HTTPS in the host
profile), certificate and hostname/IP verification and TLS 1.2+. For wss,
a custom CA is supplied to the isolated Node process as an extra trust root.
HTTP destinations use literal IP or exact pinned addresses with DNS resolution
overridden; WS endpoints require literal IP. No redirects, implicit DNS
for WS, proxy/preload environment inheritance, or guest-controlled TLS options.

## Optional HTTP/3 (actual QUIC validation)

If the host has HTTP/3-capable curl, add `"transport":"http3"` to an HTTPS GET
endpoint with a fixed IPv4 address. No IRON source change is needed. This selects
the built-in profile adapter using the native curl executable (not a new
dependency for HTTP/HTTPS/WS/SQLite). It disables curl startup configuration,
proxying and redirects, pins the address, verifies TLS with HTTPS, and
requires curl to report HTTP version 3 and the exact pinned remote IPv4.
It invokes `--http3-only`: absence of QUIC or HTTP/3 support **fails**, never
falls back to HTTP/2/1.1. HTTP/3 POST and a complete QUIC server remain future
work.

The integration test compiles a local OpenSSL 3.5 QUIC fixture using real UDP
and h3 ALPN, then requests a fixed HTTP/3 response using the adapter. The
fixture sends a minimal standards-compatible static QPACK/header+data
response; it is test-only, not a production HTTP/3 server or general request
parser. An untrusted QUIC certificate is rejected. A separate HTTPS-over-TCP
server refuses to serve an HTTP/3-only profile, and its request log remains
untouched. The platform requires
OpenSSL 3.5 development headers and curl with HTTP3 for this optional test;
unsupported hosts skip it clearly. Verified in Linux with curl 8.14.1 and
OpenSSL 3.5.10; other operating systems not independently validated.

## SQLite and audit boundary

The developer provides a host-owned database + named prepared statements:

```json
{
  "format": "IRON-SERVICES/1",
  "database": {
    "file": "catalog.sqlite",
    "statements": {
      "matches": {
        "kind": "read",
        "sql": "SELECT count(*) AS matches FROM books WHERE title=?"
      }
    }
  }
}
```

SQLite uses Node's built-in `node:sqlite` (SQLite C library, not a fake
database). Existing initialized idle rollback-journal databases only; WAL or
recovery sidecars are rejected. Profile preflight prepares every statement
under read-only access, then closes it without executing statements. The
writable connection is opened only following an explicitly permitted SQL
alias and valid JSON positional parameters (`null`, numeric and Text only).
No SQL text or database pathname comes from the IRON caller. Bind safe
integers as exact SQLite integers. SELECT queries return compact JSON rows,
max 128 rows/16 KiB, with unique column aliases. To mutate the database,
provide `"write":true` and named statements with `"kind":"write"` for a
single INSERT/UPDATE/DELETE; `SQLite.exec` returns changed rows. Connection
mutation, other schemas, extensions, system table reads, triggers and
ungranted SQL functions are denied using SQLite's native authorizer.
BLOB outputs, unsafe numeric results, RETURNS/RETURNING, DDL, multi-statement
scripts, transaction API and arbitrary CTE statements are outside this
adapter. Prepared statements are trusted host configuration; an expensive
trusted query can be slow. This is not a sandbox for untrusted SQL authors
or a substitute for OS file permissions, process isolation, TLS policy and
SQL transaction discipline.

The interpreter records declared effect operations and responses. Replaying
a trace does not reconnect or repeat SQL mutations. Conversely, a trace may
contain request/response payloads: do not trace private secrets unless the
trace itself is protected.

## Evidence and scope

```sh
node --test test/network-foundry.test.js
```

Real loopback HTTP GET/POST, validated HTTPS, WS and encrypted WSS,
strict HTTP/3, SQLite SELECT/INSERT and a real HTTP-to-IRON-to-SQLite sample.
Negative controls cover ungranted alias/method, no redirect following,
untrusted TLS, no HTTP/3 TCP fallback, response/body limits, invalid UTF-8,
duplicate JSON keys, SQL injection literal binding, blocked extension or
system table, multiple SQL statements, compile rejection with unchanged
database bytes, and effect-trace replay without repeated writes/network.
The current core keeps its existing limits. Native standalone binaries,
mobile and browser do not yet embed these native host adapters. No
production security certification, HTTP/3 server, pooled connections,
Postgres/MySQL drivers, persistent authenticated service sessions or
large/streaming data guarantees are claimed.
