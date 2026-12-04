# Odoo POS Lite v0.5.2 — Preview

Downloads the register catalog in the background while keeping the initial 60-product startup and bounded Odoo product models.

- Stores products, packaging, references, pricelists and price rules in IndexedDB in batches of 200. Publishes only complete generations; failed refreshes preserve the previous complete snapshot.
- Uses a complete catalog for pagination, search, barcode lookup and supported price/dependency reads, including products outside the visible page.
- Rechecks catalog membership and product/template timestamps; unchanged product payloads are reused locally. Deleted products and rules disappear in the next published generation.
- Reuses persistent catalogs across POS sessions with matching database, user, company, register, context and adapter/business metadata. Refresh runs once per POS page opening/reload, including when a recent persisted snapshot exists. There is no periodic refresh or time-based expiry of the full catalog. Reload POS to receive server changes or retry a failed sync.
- Shows synchronization progress. Detected configuration/tax/category/loyalty changes require a POS reload. Coordinates downloads between tabs with Web Locks and limits each generation to 150 MiB, retaining three recent identity scopes plus snapshots still pinned by open tabs.
- Pins each tab's snapshot until its own reload/startup sync; another tab cannot silently change its catalog or collect data still in use.
- Rebuilds Odoo's native per-product price-rule cache to remove deleted/expired rules and preserve priority. Product clicks hydrate current local prices; queries with custom contexts fall back to the server.
- Keeps pagination mounted for empty results, hides the redundant native Search more button while pagination is active, and hides the ready notice after five seconds. Progress and errors remain visible.
- Keeps the 30-second response cache as a fallback while full synchronization is unavailable. Unknown barcodes, unsupported query fields/operators and uncached dependencies use the server.

Extract **odoo-pos-lite-v0.5.2.zip** and load its **extension** folder through `chrome://extensions`. For an existing unpacked install, replace the files, reload the extension, then reload POS when the current order is safe to reload.

Local validation covers native Odoo pricing (deleted/expired rules, quantity precedence, formula, percentage and base pricelists), adapter/pagination/loyalty behavior, real IndexedDB persistence, atomic publication/abort, bounded pagination, barcode/packaging lookup, incremental product/template changes, deletions, scope separation and storage failure. Scheduling tests verify one refresh per bootstrap, no recurring refresh timer, continued local reads after eight simulated hours, and refresh on the next opening. Chrome MV3 registration and UI fixture checks also pass. Production measurements from 0.5.0 are recorded in COMPATIBILITY.md. The final audit revision was verified with local fixtures, including the inspected native Odoo pricing code; a fresh production browser connection was unavailable during that audit.

This snapshot stays in use until a page reload; it does not provide real-time pricing or full offline POS. Images, customers, loyalty cards and transaction flows may still use the network. Formula taxes, configurable variants, parent-company configurations, currency conversion and million-record datasets remain outside validated support. End-to-end payment and loyalty transactions remain unvalidated.
