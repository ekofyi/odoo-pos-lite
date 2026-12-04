# Odoo POS Lite v0.3.2 — Preview

- Default-on persistent toggle with a minimal popup, local Odoo assets, and developer credit.
- Paged product loading, server-side search counts, page numbers, and direct page navigation.
- Dynamic register/session detection on `/pos/ui` and `/pos/web` across HTTP/HTTPS domains.
- Odoo 18 bootstrap checks and bounded catalog/dependency reads.

Download **odoo-pos-lite-v0.3.2.zip**, extract it, and select its **extension** folder using **Load unpacked** in `chrome://extensions` with Developer mode enabled. When updating an unpacked installation, replace the files, reload the extension, and reload the POS page.

This is a preview. Cross-domain detection does not guarantee compatibility with every Odoo installation. Formula taxes, configurable product variants, parent-company configurations, and currency conversion still require additional adapters. Full transaction behavior and million-record datasets have not been validated.

Validation: adapter, toggle, and pagination checks pass. Chrome MV3 tests use isolated local fixtures on two HTTPS domains and an HTTP POS path; no live transactions are sent.
