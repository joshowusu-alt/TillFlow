# Offline checkout rollback target after PR #231

Phase 2B targets the immediately preceding production release
`6e344ba9835639666ac4c0ec9549993f977fda56` (PR #233).
It contains the PR #231 tender-aware offline queue, hash, and same-attempt reconciliation.
The independent fallback checkout and both source checksum checks remain mandatory.

The historical `dfce423c571c99f98ef2efbe7d8f834bf741047c` gate proved legacy retail,
food and cash-review recovery (run 45732452825), but it predates the new
`cashReceivedPence` and `changeDuePence` fields. Its queue normalization strips them;
its canonical hash does not bind them. Do not roll back to that release with
pending tender-bearing sales. The historical commit and frozen-reader tests remain intact.

The Pilot Acceptance workflow independently builds the current production
fallback, switches one native IndexedDB origin between candidate and fallback,
and verifies pending identities, lost acknowledgements, tender/change,
exactly-once invoices/payments/stock/drawer/journals, tenant isolation, food,
and closed cash reviews. Native migration and full recovery gates remain required.
Never edit queue contents or weaken a checksum to make an incompatible release pass.

No production database migrations or data changes are required for this rollback-target update.
