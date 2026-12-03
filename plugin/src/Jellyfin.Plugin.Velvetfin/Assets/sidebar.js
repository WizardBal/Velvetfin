"use strict";
(function() {
  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/icons/chunk-icons.ts
  var ICON_HOME = [
    "home",
    [
      [
        "path",
        {
          d: "M4 11l8-6.5 8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.9",
          "stroke-linejoin": "round"
        }
      ]
    ]
  ];
  var ICON_STACK = [
    "stack",
    [
      [
        "rect",
        {
          x: "4",
          y: "5",
          width: "16",
          height: "4",
          rx: "1.5",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.9"
        }
      ],
      [
        "rect",
        {
          x: "4",
          y: "11",
          width: "16",
          height: "4",
          rx: "1.5",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.9"
        }
      ],
      ["path", { d: "M6 19h12", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" }]
    ]
  ];
  var ICON_SEARCH = [
    "search",
    [
      ["circle", { cx: "11", cy: "11", r: "6", fill: "none", stroke: "currentColor", "stroke-width": "1.9" }],
      ["path", { d: "M15.8 15.8l4.2 4.2", fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round" }]
    ]
  ];
  function provideIcons(entries) {
    const chunks = window.__velvetfinChunks || (window.__velvetfinChunks = {});
    const icons = chunks.icons || (chunks.icons = /* @__PURE__ */ new Map());
    for (const [name, shapes] of entries) icons.set(name, shapes);
  }

  // velvetfin-chunk-host:core/dom.ts
  function el() {
    return window.__velvetfinChunks.host.el.apply(this, arguments);
  }

  // velvetfin-chunk-host:data/collections.ts
  function norm() {
    return window.__velvetfinChunks.host.norm.apply(this, arguments);
  }

  // velvetfin-chunk-host:icons/icons.ts
  function icon() {
    return window.__velvetfinChunks.host.icon.apply(this, arguments);
  }

  // velvetfin-chunk-host:session/lifetime.ts
  function createViewLifetime() {
    return window.__velvetfinChunks.host.createViewLifetime.apply(this, arguments);
  }

  // velvetfin-chunk-host:storage/browser-storage.ts
  function storageGet() {
    return window.__velvetfinChunks.host.storageGet.apply(this, arguments);
  }
  function storageSet() {
    return window.__velvetfinChunks.host.storageSet.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/sidebar/controller.ts
  var COLLAPSED_KEY = "velvetfin:sidebar:collapsed";
  var LIBRARY_ROUTES = /* @__PURE__ */ new Map([
    ["movies", "#/movies?topParentId="],
    ["tvshows", "#/tv?topParentId="],
    ["music", "#/music?topParentId="],
    ["books", "#/books?topParentId="]
  ]);
  var libraryHref = function(view) {
    const id = encodeURIComponent(view.Id);
    const prefix = view.CollectionType ? LIBRARY_ROUTES.get(view.CollectionType) : void 0;
    return (prefix || "#/list?parentId=") + id;
  };
  var activeRouteKey = function() {
    const hash = location.hash || "#/home";
    const q = hash.indexOf("?");
    const path = (q === -1 ? hash : hash.slice(0, q)).toLowerCase();
    const params = new URLSearchParams(q === -1 ? "" : hash.slice(q + 1));
    if (path === "#/home" || path === "#/index.html" || path === "#/" || path === "") {
      return params.get("tab") === "1" ? "favorites" : "home";
    }
    if (path === "#/search") return "search";
    const libId = params.get("topParentId") || params.get("parentId");
    return libId ? "lib:" + norm(libId) : "";
  };
  var navLink = function(href, routeKey, iconName, label) {
    return el(
      "a",
      { href, class: "mq-sidebar-item", "data-route": routeKey },
      el("span", { class: "mq-sidebar-icon", "aria-hidden": "true" }, icon(iconName)),
      el("span", { class: "mq-sidebar-label", text: label })
    );
  };
  var buildSidebarDom = function(customizeShow) {
    const toggle = el("button", { type: "button", class: "mq-sidebar-toggle", "aria-expanded": "true", "aria-label": "Collapse navigation sidebar", title: "Collapse sidebar" });
    const brand = el("span", { class: "mq-sidebar-brand", text: "Velvetfin" });
    const head = el("div", { class: "mq-sidebar-head" }, brand, toggle);
    const primary = el(
      "div",
      { class: "mq-sidebar-group", role: "group", "aria-label": "Primary" },
      navLink("#/home", "home", "home", "Home"),
      navLink("#/home?tab=1", "favorites", "heart", "Favorites"),
      navLink("#/search", "search", "search", "Search")
    );
    const libsHeading = el("h2", { class: "mq-sidebar-heading", text: "Libraries" });
    const libsList = el("div", { class: "mq-sidebar-libraries", role: "group", "aria-label": "Libraries" });
    const customize = el(
      "button",
      { type: "button", class: "mq-sidebar-item mq-sidebar-action" },
      el("span", { class: "mq-sidebar-icon", "aria-hidden": "true" }, icon("tune")),
      el("span", { class: "mq-sidebar-label", text: "Customize" })
    );
    customize.addEventListener("click", function() {
      void customizeShow();
    });
    const footer = el("div", { class: "mq-sidebar-footer" }, customize);
    const nav = el(
      "nav",
      { id: "mq-sidebar", class: "mq-sidebar", "aria-label": "Velvetfin navigation" },
      head,
      primary,
      libsHeading,
      libsList,
      footer
    );
    return { nav, toggle, libsHeading, libsList };
  };
  var syncToggleState = function(toggle) {
    const collapsed = storageGet(COLLAPSED_KEY) === "1";
    document.documentElement.classList.toggle("mq-sidebar-collapsed", collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    const text = collapsed ? "Expand navigation sidebar" : "Collapse navigation sidebar";
    toggle.setAttribute("aria-label", text);
    toggle.setAttribute("title", text);
    toggle.replaceChildren(icon(collapsed ? "right" : "left"));
  };
  var syncActiveLinks = function(nav) {
    const active = activeRouteKey();
    nav.querySelectorAll("a.mq-sidebar-item").forEach(function(link) {
      if (link.dataset.route === active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  };
  var renderLibraries = function(libsHeading, libsList, views, hidden) {
    const hiddenSet = new Set(hidden.map(norm));
    const visible = views.filter(function(view) {
      return typeof view.Id === "string" && view.Id !== "" && !hiddenSet.has(norm(view.Id));
    });
    libsHeading.hidden = !visible.length;
    libsList.replaceChildren(...visible.map(function(view) {
      return navLink(libraryHref(view), "lib:" + norm(view.Id), "stack", view.Name || "Library");
    }));
  };
  var actorKey = function(actor, hidden) {
    return JSON.stringify([actor.uid, actor.server, hidden]);
  };
  function createSidebarController(deps) {
    const dom = buildSidebarDom(function() {
      return deps.customize.show();
    });
    let loadedKey = "";
    let activeView = null;
    dom.toggle.addEventListener("click", function() {
      const next = storageGet(COLLAPSED_KEY) !== "1";
      storageSet(COLLAPSED_KEY, next ? "1" : "0");
      syncToggleState(dom.toggle);
    });
    const loadLibraries = function(actor, hidden, key) {
      loadedKey = key;
      activeView?.abort();
      const view = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
      activeView = view;
      void deps.visibility.getViews().then(function(views) {
        if (view.signal.aborted || !deps.sessionLifetime.isActive(actor) || !dom.nav.isConnected) return;
        renderLibraries(dom.libsHeading, dom.libsList, views, hidden);
        syncActiveLinks(dom.nav);
      }).catch(function(err) {
        if (loadedKey === key) loadedKey = "";
        console.debug("[Velvetfin] sidebar libraries unavailable", err);
      });
    };
    const sync = function() {
      const root = document.documentElement;
      root.classList.add("mq-sidebar-on");
      if (!dom.nav.isConnected) document.body.append(dom.nav);
      syncToggleState(dom.toggle);
      const actor = deps.data.scope();
      const hidden = deps.visibility.hidden();
      const key = actorKey(actor, hidden);
      if (key !== loadedKey) loadLibraries(actor, hidden, key);
      syncActiveLinks(dom.nav);
    };
    const unmount = function() {
      activeView?.abort();
      activeView = null;
      loadedKey = "";
      dom.nav.remove();
      document.documentElement.classList.remove("mq-sidebar-on", "mq-sidebar-collapsed");
    };
    return { sync, unmount };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/sidebar-entry.ts
  function startSidebarChunk() {
    provideIcons([ICON_HOME, ICON_STACK, ICON_SEARCH]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.sidebar = createSidebarController;
  }
  startSidebarChunk();
})();
