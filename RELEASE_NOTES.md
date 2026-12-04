# Odoo POS Lite v0.3.3 — Preview

Fixes the blank POS startup on the inspected Cermart Odoo 18 production installation, which has the `pos_loyalty` order-line contract absent from the dev snapshot.

- Preserves native loyalty programs, rules, and rewards, with dependency products protected from cache eviction.
- Reads loyalty cards on demand instead of requesting all customer cards at startup.
- Keeps metadata checks and bounded product reads; rule membership lists do not expand the entire catalog.
- Reduces repeated reward processing and batches cache eviction; reserves catalog cache separately from loyalty dependencies.
- Retains persistent ON/OFF, dynamic registers, pagination, and cross-domain POS detection.

Extract **odoo-pos-lite-v0.3.3.zip** and load its **extension** folder through `chrome://extensions`. For an existing unpacked install, replace the files, reload the extension, then reload POS.

Validation: production config 60 bootstrap and actual MV3 startup reached **Unlock Register** with no observed JavaScript error. Adapter, toggle, pagination, and Chrome MV3 local-fixture checks pass. Production pagination diagnostics improved from about 3.5 seconds to 0.87–1.01 seconds across five page transitions after applying the source functions to the live tab. Full product-screen validation after reinstall and transaction validation remain pending. Loyalty dependency products can exceed the 200-product cache target (751 initial products observed, including 60 catalog products).

This remains a preview. Formula taxes, configurable variants, parent-company configurations, currency conversion, full transaction behavior, and million-record datasets are not validated.
