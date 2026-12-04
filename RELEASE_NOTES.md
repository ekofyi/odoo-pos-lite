# Odoo POS Lite v0.5.3 — Preview

Pagination now keeps a stable navigation row when moving between one-, two-, and three-digit page numbers. The Next button has a visible text label and a solid accent color. Container queries adapt the toolbar to the product pane width; narrow panes show a compact page indicator with direct page entry.

Public documentation and the release package contain generic Odoo guidance. Local analysis tools, investigation notes, and older ZIP packages are excluded from the current repository tree.

The existing catalog behavior remains: 60 initial products, bounded Odoo product models, batched IndexedDB storage, and one catalog synchronization per POS opening/reload. Reload POS to receive server updates or retry a failed synchronization.

## Installation

Extract **odoo-pos-lite-v0.5.3.zip**, then select its **extension** folder using **Load unpacked** at `chrome://extensions`. For an existing installation, replace the files, reload the extension, and reload POS when the current order is safe to reload.

## Validation and support

Local checks passed for pagination behavior, catalog flow, Chrome MV3 registration, and responsive toolbar geometry at pane widths from 320 to 1,200 px. Navigation stayed on one row and toolbar height stayed stable across page digit changes. This is fixture validation, not a fresh end-to-end transaction test.

The adapter targets recognized Odoo 18 contracts, including standard loyalty metadata. Arbitrary Odoo versions and custom modules are not automatically supported. Formula taxes, configurable variants, parent-company configurations, currency conversion, full offline operation, and million-record datasets remain outside validated support. See **COMPATIBILITY.md** for details.
