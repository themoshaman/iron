# Security policy

IRON is a pre-1.0 research language and runtime. It is not currently recommended as the sole isolation layer for untrusted or high-risk code. Only the latest source preview is the active development target; there is no production support commitment.

## Reporting a vulnerability

Use GitHub's private vulnerability-reporting option if the repository has it enabled. If that option is unavailable, open an issue asking maintainers to establish a private reporting route; do not include exploit details, sensitive records or credentials in the public issue. Include the affected version, platform, a minimal synthetic reproduction, expected behavior and impact through the confirmed private route.

Do not run tests against systems you do not own or have explicit authorization to test. Do not submit private trace contents, hardware device identities, keys or account information. Do not assume maintenance response dates, coordinated disclosure timelines or bug-bounty rewards.

## Boundaries

Effect checks and proof claims are scoped to supported language features, trusted host components and explicitly documented execution profiles. The interpreter and ordinary proof checks alone are not operating-system security boundaries. Sandbox and attestation experimental integrations require platform-local validation and separate operational trust.
