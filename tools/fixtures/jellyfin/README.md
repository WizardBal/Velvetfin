# Jellyfin integration-test snapshots

Test-only snapshots from the official jellyfin/jellyfin-web repository, fetched on 2026-10-24:

- shortcuts.js: https://github.com/jellyfin/jellyfin-web/blob/master/src/components/shortcuts.js
- dom.js: https://github.com/jellyfin/jellyfin-web/blob/master/src/utils/dom.js
- items-container.js: https://github.com/jellyfin/jellyfin-web/blob/master/src/elements/emby-itemscontainer/emby-itemscontainer.js
- card.css: https://github.com/jellyfin/jellyfin-web/blob/master/src/components/cardbuilder/card.scss (plain CSS source)
- itemContextMenu.js: https://github.com/jellyfin/jellyfin-web/blob/master/src/components/itemContextMenu.js
- itemHelper.js: https://github.com/jellyfin/jellyfin-web/blob/master/src/components/itemHelper.js
- listview.js and listview.css: https://github.com/jellyfin/jellyfin-web/tree/master/src/components/listview (SCSS uses browser-supported CSS nesting)
- details-controller.js: https://github.com/jellyfin/jellyfin-web/blob/master/src/apps/legacy/controllers/itemDetails/index.js
- details.html and details.scss: the native details template/styles captured for the earlier details integration fixture.
- image-loader.js and image-loader.css: https://github.com/jellyfin/jellyfin-web/tree/master/src/components/images
- lazy-loader.js: https://github.com/jellyfin/jellyfin-web/blob/master/src/components/lazyLoader/lazyLoaderIntersectionObserver.js
- emby-scroller.js and emby-scrollbuttons.js: https://github.com/jellyfin/jellyfin-web/tree/master/src/elements (native custom-element lifecycle callbacks, including asynchronous scroll-button creation).
- library-card.cjs: the library cards Jellyfin 12.4 renders, with neutral ids: card() is the React card on desktop library pages, and legacyCard() is the string builder's card that getItemsHtml returns. The library tests share them, so they cannot drift from the real cards.
- episode-card.html: a native rendered episode card captured on 2026-10-24, with neutral item/server IDs, a placeholder name and local artwork. This preserves the actual native DOM structure; it is not a substitute card implementation. The episode browser fixture runs the upstream renderMoreFromSeason controller with card rendering at this recorded HTML boundary.

`velvetfin-season-regression-1.2.0.11.css` is Velvetfin's own previous stylesheet, used as a negative control. It is not Jellyfin source. The browser tests must reproduce its vertical-slice bug and pass with the current stylesheet.

These are upstream source snapshots, not replacement implementations of the action dispatch code. The test adapter removes module imports and supplies external service boundaries. The native click dispatcher, item identity resolution, menu options and container click handler run unchanged. Native card sizing rules are used by the browser regression fixture. The original Jellyfin license is included here. None of these files are embedded in the plugin DLL.

## Native header regression

`header-modern.html` and `header-legacy.html` are sanitized rendered DOM snapshots captured on 2026-10-24 from a running Jellyfin 12.2 web client (web bundle fingerprint fd083178eda672854efd). Account/image URLs, account IDs and resource URLs are removed or replaced with placeholders. They are rendered DOM, not upstream component source. The legacy header was present inside an ancestor with display:none while the React header was visible; its Velvetfin button was consequently invisible. The fixtures omit the injected button so startup creates a real control with its original event listener.

`customize-placement-1.2.0.16.js` records Velvetfin's previous production placement function. The browser builder substitutes it inside the normal closure as a negative control. It must fail the visible-header handoff assertion while the current function passes. React rendering and service transport are boundaries; the fixture drives the recorded header mount/visibility/replacement sequence and uses a small layout shell for the captured hierarchy. This is not a claim to execute React itself or every native client layout.

The native scroller imports `webcomponents.js/webcomponents-lite` and registers through `document.registerElement`. Browser fixtures now load the same pinned `webcomponents.js` 0.7.24 package (BSD-3-Clause, Polymer authors) from test dependencies and use that V0 registration API. This preserves the upstream created/attached/detached callbacks on WebKit, where V1 customized built-in elements are unsupported. The package is test-only, retains its license header, and is never shipped in the plugin.

- multiSelect-12.2.chunk.js: exact compiled module35308 from the official Jellyfin12.2 web runtime, captured on2026-10-25. Upstream source: https://github.com/jellyfin/jellyfin-web/blob/master/src/components/multiSelect/multiSelect.js . It is unmodified upstream test-fixture code, covered by the upstream LICENSE in this directory; its byte hash and capture provenance are in multiSelect-12.2.provenance.json. The native constructor and destroy callbacks execute unchanged in the lifecycle regression.
