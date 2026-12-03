"use strict";
(function() {
  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/config/home-choices.ts
  var ROW_NAMES = {
    continue: "Continue Watching",
    recent: "Released This Year",
    latestMovies: "Newly Added Movies",
    latestShows: "Newly Added Episodes",
    services: "Streaming Services",
    because: "Because You Watched",
    mylist: "My List",
    rewatch: "Watch It Again",
    genres: "Genres",
    decades: "Decades",
    gems: "Highly Rated",
    libraries: "Your Libraries"
  };
  var ROW_DESCRIPTIONS = {
    continue: "Pick up where you left off.",
    recent: "Movies and episodes released this year.",
    latestMovies: "Movies just added to your server.",
    latestShows: "Shows with newly added episodes.",
    services: "Browse shows by streaming service.",
    because: "Based on what you’ve watched.",
    mylist: "Titles saved to your list.",
    rewatch: "Titles you’ve watched before.",
    gems: "Highly rated, unwatched titles.",
    decades: "Explore titles by decade.",
    genres: "Explore titles by genre.",
    libraries: "Your available media libraries."
  };

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/config/schema.ts
  var SETTINGS_SCHEMA = {
    ranges: {
      cornerRadius: { min: 0, max: 32 },
      glassBlur: { min: 0, max: 48 },
      hoverScalePercent: { min: 100, max: 115 },
      detailsHeroHeight: { min: 40, max: 90 },
      glassOpacityPercent: { min: 0, max: 100 },
      backdropShadePercent: { min: 0, max: 100 },
      heroCount: { min: 1, max: 12 },
      heroSeconds: { min: 0, max: 60 }
    },
    heroChoices: [
      { key: "auto", label: "Balanced mix", unwatchedOnly: false },
      { key: "latest", label: "Newly added", unwatchedOnly: true },
      { key: "favorites", label: "My List", unwatchedOnly: false },
      { key: "random", label: "Surprise me", unwatchedOnly: true },
      { key: "collection", label: "Featured collection", unwatchedOnly: false },
      { key: "tag", label: "Featured tag", unwatchedOnly: false }
    ]
  };

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/icons/chunk-icons.ts
  var ICON_DOWN = [
    "down",
    [
      [
        "path",
        {
          d: "M6.5 9.5L12 15l5.5-5.5",
          stroke: "currentColor",
          "stroke-width": "2.2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          fill: "none"
        }
      ]
    ]
  ];
  var ICON_CLOSE = [
    "close",
    [
      [
        "path",
        {
          d: "M6.5 6.5l11 11M17.5 6.5l-11 11",
          stroke: "currentColor",
          "stroke-width": "2.2",
          "stroke-linecap": "round",
          fill: "none"
        }
      ]
    ]
  ];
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
  var ICON_PALETTE = [
    "palette",
    [
      [
        "path",
        {
          d: "M12 4a8 8 0 1 0 0 16c1.1 0 1.6-.7 1.6-1.5 0-1.1-.9-1.4-.9-2.4 0-.8.7-1.4 1.6-1.4H16a4 4 0 0 0 4-4C20 6.9 16.4 4 12 4z",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.9",
          "stroke-linejoin": "round"
        }
      ],
      ["circle", { cx: "8", cy: "11", r: "1.3", fill: "currentColor" }],
      ["circle", { cx: "11", cy: "7.6", r: "1.3", fill: "currentColor" }],
      ["circle", { cx: "15", cy: "8.2", r: "1.3", fill: "currentColor" }]
    ]
  ];
  function provideIcons(entries) {
    const chunks = window.__velvetfinChunks || (window.__velvetfinChunks = {});
    const icons = chunks.icons || (chunks.icons = /* @__PURE__ */ new Map());
    for (const [name, shapes] of entries) icons.set(name, shapes);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/prefs/card-sizes.ts
  var CARD_SIZE_KEYS = ["home", "browse", "library", "seasons", "episodes", "details"];

  // velvetfin-chunk-host:core/lazy-style.ts
  function ensureStylesheet() {
    return window.__velvetfinChunks.host.ensureStylesheet.apply(this, arguments);
  }

  // velvetfin-chunk-host:data/service-settings.ts
  function compareServiceCodeUnits() {
    return window.__velvetfinChunks.host.compareServiceCodeUnits.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/prefs/service-groups.ts
  var SERVICE_GROUP_LIMIT = 40;
  var SERVICE_ALIAS_LIMIT = 20;
  var SERVICE_TEXT_LIMIT = 80;
  var SERVICE_BUILTIN_KEYS = [
    "netflix",
    "hbo",
    "prime",
    "apple",
    "hulu",
    "paramount",
    "disney",
    "showtime",
    "peacock",
    "networks"
  ];
  var own = function(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
  };
  var objectRecord = function(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  };
  function serviceGroupId(id) {
    return typeof id === "string" && /^custom-[a-z0-9]{1,40}$/.test(id);
  }
  function serviceText(text) {
    return typeof text === "string" ? text.trim().replace(/\s+/g, " ") : "";
  }
  function cleanServiceDefinition(value) {
    if (!objectRecord(value)) return null;
    const name = serviceText(value.name);
    if (!name || name.length > SERVICE_TEXT_LIMIT || !Array.isArray(value.aliases)) return null;
    const seen = /* @__PURE__ */ new Set(), aliases = [];
    for (const raw of value.aliases) {
      const alias = serviceText(raw), key = alias.toLowerCase();
      if (typeof raw !== "string" || alias.length > SERVICE_TEXT_LIMIT) return null;
      if (!alias || seen.has(key)) continue;
      seen.add(key);
      aliases.push(alias);
      if (aliases.length > SERVICE_ALIAS_LIMIT) return null;
    }
    return aliases.length ? { name, aliases } : null;
  }
  function serviceCustomOrder(custom, order) {
    const ids = Object.keys(custom).filter(serviceGroupId).sort(compareServiceCodeUnits), known = new Set(ids);
    return [.../* @__PURE__ */ new Set([...Array.isArray(order) ? order.filter(function(id) {
      return typeof id === "string" && known.has(id);
    }) : [], ...ids])];
  }
  var readStoredGroups = function(raw) {
    const current = raw ? JSON.parse(raw) : {};
    if (!objectRecord(current) || current.hidden !== void 0 && !Array.isArray(current.hidden) || current.custom !== void 0 && !objectRecord(current.custom)) throw new Error("Unreadable service choices");
    return current;
  };
  function mergeServiceDefinitions(saved, definitions) {
    if (!objectRecord(definitions)) return;
    Object.keys(definitions).forEach(function(id) {
      if (serviceGroupId(id) && Reflect.get(definitions, id) === null) {
        Reflect.deleteProperty(saved.custom, id);
        saved.hidden = saved.hidden.filter(function(key) {
          return key !== id;
        });
      }
    });
    Object.keys(definitions).forEach(function(id) {
      if (!serviceGroupId(id) || Reflect.get(definitions, id) === null) return;
      const definition = cleanServiceDefinition(Reflect.get(definitions, id));
      if (!definition) throw new Error("Invalid service definition");
      if (!own(saved.custom, id) && Object.keys(saved.custom).filter(serviceGroupId).length >= SERVICE_GROUP_LIMIT) throw new Error("Too many custom services");
      Reflect.set(saved.custom, id, definition);
    });
  }
  function sanitizeServiceGroups(value) {
    const result = { hidden: [], custom: {}, order: [] };
    if (!objectRecord(value)) return result;
    const custom = objectRecord(value.custom) ? value.custom : {};
    Object.keys(custom).slice(0, SERVICE_GROUP_LIMIT).forEach(function(id) {
      const definition = serviceGroupId(id) && cleanServiceDefinition(Reflect.get(custom, id));
      if (definition) Object.assign(result.custom, { [id]: definition });
    });
    if (Array.isArray(value.hidden))
      value.hidden.forEach(function(id) {
        if ((SERVICE_BUILTIN_KEYS.indexOf(id) !== -1 || own(result.custom, id)) && result.hidden.indexOf(id) === -1) result.hidden.push(id);
      });
    result.order = serviceCustomOrder(result.custom, value.order);
    return result;
  }
  function mergeServiceOrder(current, change) {
    const order = change.order, orderBase = change.orderBase;
    if (!Array.isArray(order) || !Array.isArray(orderBase)) return order;
    const base = orderBase.filter(function(id) {
      return order.indexOf(id) !== -1;
    });
    const retained = order.filter(function(id) {
      return orderBase.indexOf(id) !== -1;
    });
    return JSON.stringify(base) === JSON.stringify(retained) ? serviceCustomOrder(current.custom || {}, current.order).concat(order) : order;
  }
  function createServiceGroups(dependencies) {
    class ServiceValidationError extends Error {
      constructor(name) {
        super("Two services can't have the same name: " + name);
        this.name = "ServiceValidationError";
      }
    }
    const serviceGroups = {
      // A draft may temporarily contain duplicates while two names are swapped.
      validate: function(groups) {
        const names = new Set(dependencies.getBuiltins().map(function(item) {
          return serviceText(item.name).toLowerCase();
        }));
        Object.keys(groups.custom || {}).forEach(function(id) {
          const { [id]: value } = groups.custom, name = value && serviceText(value.name), key = name && name.toLowerCase();
          if (!key) return;
          if (names.has(key)) throw new ServiceValidationError(name);
          names.add(key);
        });
      }
    };
    function mergeServiceGroups(raw, change) {
      if (!objectRecord(change)) throw new Error("Invalid service choices");
      const current = readStoredGroups(raw);
      const saved = Object.assign(/* @__PURE__ */ Object.create(null), current, {
        hidden: (current.hidden || []).slice(),
        custom: Object.assign(/* @__PURE__ */ Object.create(null), current.custom || {})
      });
      mergeServiceDefinitions(saved, change.custom);
      const requestedOrder = mergeServiceOrder(current, change);
      saved.order = serviceCustomOrder(saved.custom, Array.isArray(requestedOrder) ? requestedOrder : current.order);
      serviceGroups.validate(saved);
      const hidden = change.hidden;
      if (objectRecord(hidden)) Object.keys(hidden).forEach(function(id) {
        if (SERVICE_BUILTIN_KEYS.indexOf(id) === -1 && !own(saved.custom, id)) return;
        if (Reflect.get(hidden, id) === true && saved.hidden.indexOf(id) === -1) saved.hidden.push(id);
        if (Reflect.get(hidden, id) === false) saved.hidden = saved.hidden.filter(function(key) {
          return key !== id;
        });
      });
      return saved;
    }
    return {
      SERVICE_BUILTIN_KEYS,
      SERVICE_GROUP_LIMIT,
      SERVICE_ALIAS_LIMIT,
      SERVICE_TEXT_LIMIT,
      serviceGroupId,
      serviceText,
      ServiceValidationError,
      serviceGroups,
      cleanServiceDefinition,
      serviceCustomOrder,
      cleanServiceGroups: sanitizeServiceGroups,
      mergeServiceGroups
    };
  }

  // velvetfin-chunk-host:session/lifetime.ts
  function createViewLifetime() {
    return window.__velvetfinChunks.host.createViewLifetime.apply(this, arguments);
  }
  function waitForView() {
    return window.__velvetfinChunks.host.waitForView.apply(this, arguments);
  }
  function waitForSession() {
    return window.__velvetfinChunks.host.waitForSession.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/admin-inline.ts
  var DASHBOARD_INLINE_KEY = "__velvetfinAdminInline";
  var resolveAdminClient = function(preferenceScope) {
    const candidate = (objectRecord(preferenceScope) ? preferenceScope.client : null) || window.ApiClient;
    if (!objectRecord(candidate)) return null;
    const client = candidate;
    return typeof client.getUrl === "function" && typeof client.getJSON === "function" && typeof client.ajax === "function" ? candidate : null;
  };
  var isCurrentUserAdmin = async function(client, signal) {
    try {
      const me = await waitForView(Promise.resolve(client.getJSON(client.getUrl("Users/Me"))), signal);
      return objectRecord(me) && objectRecord(me.Policy) && me.Policy.IsAdministrator === true;
    } catch {
      return false;
    }
  };
  function consumeDashboardAdminInline() {
    const requested = Reflect.get(window, DASHBOARD_INLINE_KEY);
    Reflect.deleteProperty(window, DASHBOARD_INLINE_KEY);
    if (!objectRecord(requested) || requested.url !== location.href) return null;
    const host = requested.host;
    if (!(host instanceof HTMLElement && host.isConnected)) return null;
    return { kind: requested.kind === "serviceLogos" ? "serviceLogos" : "users", host };
  }

  // velvetfin-chunk-host:core/dom.ts
  function el() {
    return window.__velvetfinChunks.host.el.apply(this, arguments);
  }

  // velvetfin-chunk-host:core/scheduler.ts
  function createDeferredJob() {
    return window.__velvetfinChunks.host.createDeferredJob.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/prefs/normalization.ts
  var ownPrefs = /* @__PURE__ */ new Set([
    "home",
    "theme",
    "motion",
    "infiniteScroll",
    "libraryBrowse",
    "cardBadges",
    "homeWatched",
    "sidebar",
    "homeOrientation",
    "cardTitles",
    "artFit",
    "rowsOff",
    "rowsOrder",
    "pinnedRows",
    "libsCustom",
    "libsHidden",
    "services",
    "look",
    "hero",
    "cardSizes",
    "serviceGroups"
  ]);
  var plainRecord = function(value) {
    if (!objectRecord(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === null || own(proto, "constructor") && typeof proto.constructor === "function" && proto.constructor.name === "Object";
  };
  var validStoredValue = function(current, key) {
    return typeof Reflect.get(current, key) === "string" || Reflect.get(current, key) === null && !ownPrefs.has(key);
  };
  function requireDisplayPreferencesRecord(record) {
    if (plainRecord(record) && plainRecord(record.CustomPrefs)) {
      const current = record.CustomPrefs;
      if (Object.keys(current).every(function(key) {
        return validStoredValue(current, key);
      })) {
        return record;
      }
    }
    throw new Error("Unreadable display preferences record");
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/prefs/persistence.ts
  var parseRecord = function(input) {
    return JSON.parse(input);
  };
  var mergeCardSizes = function(dp, sizes2, keys) {
    const saved = /* @__PURE__ */ Object.create(null);
    try {
      const parsed = parseRecord(dp.CustomPrefs.cardSizes || "{}");
      if (objectRecord(parsed)) Object.assign(saved, parsed);
    } catch {
    }
    if (objectRecord(sizes2)) keys.forEach(function(key) {
      if (!own(sizes2, key)) return;
      const value = Reflect.get(sizes2, key);
      if (value === null || value === "medium") Reflect.deleteProperty(saved, key);
      else if (value === "small" || value === "large" || value === "x-large") Reflect.set(saved, key, value);
    });
    return saved;
  };
  function mergeRecord(dp, patch, owner, deps) {
    const savedSizes = mergeCardSizes(dp, patch.cardSizes, deps.cardSizeKeys);
    const savedGroups = own(patch, "serviceGroups") ? deps.serviceChoices.mergeServiceGroups(dp.CustomPrefs.serviceGroups, patch.serviceGroups) : null;
    const merged = Object.assign({}, owner.decode(dp), patch, { cardSizes: savedSizes });
    if (savedGroups) merged.serviceGroups = savedGroups;
    const v = owner.sanitize(merged);
    const encoded = Object.assign({}, v, {
      rowsOff: v.rowsOff.join(","),
      rowsOrder: v.rowsOrder.join(","),
      pinnedRows: v.pinnedRows.length ? JSON.stringify(v.pinnedRows) : "",
      libsCustom: v.libsHidden ? "1" : "0",
      libsHidden: (v.libsHidden || []).join(","),
      services: v.services || "",
      look: v.look ? JSON.stringify(v.look) : "",
      hero: v.hero || "",
      cardSizes: JSON.stringify(savedSizes),
      serviceGroups: savedGroups && JSON.stringify(savedGroups)
    });
    dp.CustomPrefs = Object.assign({}, dp.CustomPrefs);
    Object.keys(patch).forEach(function(key) {
      if (!own(encoded, key)) return;
      Reflect.set(dp.CustomPrefs, key, Reflect.get(encoded, key));
      if (key === "libsHidden") dp.CustomPrefs.libsCustom = encoded.libsCustom;
    });
    return v;
  }

  // velvetfin-chunk-host:icons/icons.ts
  function icon() {
    return window.__velvetfinChunks.host.icon.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/admin-toast.ts
  function createAdminSaveToast(signal) {
    const iconBox = el("span", { class: "mqx-admin-toast-icon", "aria-hidden": "true" }, icon("check"));
    const label = el("span", { class: "mqx-admin-toast-text" });
    const root = el(
      "div",
      { class: "mqx-admin-toast", role: "status", "aria-live": "polite" },
      el("div", { class: "mqx-admin-toast-card" }, iconBox, label)
    );
    let timer = null;
    const clear = function() {
      timer?.finish();
      timer = null;
      root.remove();
    };
    const show = function(message, showCheck = true) {
      timer?.finish();
      iconBox.hidden = !showCheck;
      label.textContent = message;
      if (!root.isConnected) document.body.append(root);
      const job = timer = createDeferredJob();
      job.schedule(2400, clear);
    };
    signal.addEventListener("abort", clear, { once: true });
    return { show, clear };
  }

  // velvetfin-chunk-host:ui/customize/history.ts
  function watchPanelRoute() {
    return window.__velvetfinChunks.host.watchPanelRoute.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/save-controller.ts
  var homeKeys = ["home", "motion", "homeWatched", "infiniteScroll", "libraryBrowse", "cardTitles", "homeOrientation", "rowsOff", "rowsOrder", "pinnedRows", "libsHidden", "services", "hero", "cardSizes", "serviceGroups"];
  var has = function(changes, key) {
    return Object.prototype.hasOwnProperty.call(changes, key);
  };
  var hasHomeCustomizeChange = function(changes) {
    return homeKeys.some(function(key) {
      return has(changes, key);
    });
  };
  var disablePanelControls = function(root) {
    return Array.from(root.querySelectorAll("button, input, select, textarea"), function(node) {
      const disabled = node.disabled;
      node.disabled = true;
      return { node, disabled };
    });
  };
  var restorePanelControls = function(controls) {
    controls.forEach(function({ node, disabled }) {
      node.disabled = disabled;
    });
  };
  var refreshAfterSave = function(deps, serviceChanged, homeChanged) {
    if (serviceChanged) deps.invalidateServiceViews();
    if (homeChanged) deps.refreshHome();
  };
  var finishSave = function(deps, saved, attempt) {
    const { done, saveError, pendingClose, reset, isCurrent, isCurrentActor, closed, close } = deps;
    const { controls, validationError, serviceChanged, homeChanged } = attempt;
    if (!saved || closed() || !isCurrent()) reset.clear();
    if (closed()) {
      if (saved && isCurrentActor()) refreshAfterSave(deps, serviceChanged, homeChanged);
      return;
    }
    if (!isCurrent()) {
      close();
      return;
    }
    const pendingHadFocus = document.activeElement === saveError || document.activeElement === pendingClose;
    restorePanelControls(controls);
    done.textContent = "Done";
    pendingClose.hidden = true;
    if (!saved) {
      deps.prefs.apply();
      saveError.textContent = validationError || "Settings could not be saved. Check the connection and your choices, then select Done to retry.";
      saveError.hidden = false;
      if (pendingHadFocus) saveError.focus();
      return;
    }
    if (serviceChanged) deps.invalidateServiceViews();
    close(pendingHadFocus);
    if (homeChanged) deps.refreshHome();
    reset.afterSave();
  };
  function createCustomizeSaveController(deps) {
    const { panel, done, saveError, pendingClose, reset, isCurrent, closed, close } = deps;
    let pending = false, timeout = null;
    const clearForClose = function() {
      if (pending || !isCurrent()) reset.clear();
      timeout?.finish();
    };
    const showValidation = function(message) {
      reset.clear();
      saveError.textContent = message;
      saveError.hidden = false;
      if (saveError.scrollIntoView) saveError.scrollIntoView({ block: "nearest" });
      saveError.focus();
    };
    const showTimeout = function() {
      if (closed() || !pending || !isCurrent()) return;
      saveError.textContent = "Saving is taking longer than expected. The pending request cannot be canceled; Close dismisses this panel.";
      saveError.hidden = false;
      pendingClose.hidden = false;
      pendingClose.disabled = false;
    };
    done.addEventListener("click", function() {
      if (closed() || pending || !isCurrent()) {
        reset.clear();
        return;
      }
      if (!deps.prepareServiceChanges()) {
        reset.clear();
        return;
      }
      const changes = deps.collectChanges();
      if (!Object.keys(changes).length) {
        close();
        reset.afterSave();
        return;
      }
      const serviceChanged = has(changes, "serviceGroups");
      if (serviceChanged) {
        const message = deps.validateServices();
        if (message !== null) {
          showValidation(message);
          return;
        }
      }
      const homeChanged = hasHomeCustomizeChange(changes);
      pending = true;
      const hadPanelFocus = panel.contains(document.activeElement);
      saveError.textContent = "Saving settings…";
      saveError.hidden = false;
      if (hadPanelFocus) saveError.focus();
      const controls = disablePanelControls(panel);
      done.textContent = "Saving…";
      const deadline = timeout = createDeferredJob();
      deadline.schedule(15e3, showTimeout);
      const attempt = { controls, validationError: null, serviceChanged, homeChanged };
      const complete = function(saved) {
        deadline.finish();
        pending = false;
        finishSave(deps, saved, attempt);
      };
      void deps.prefs.save(changes, function() {
        return !closed() && isCurrent();
      }, function(error) {
        attempt.validationError = error.message;
      }).then(complete, function() {
        complete(false);
      });
    });
    pendingClose.addEventListener("click", function() {
      if (!pending || !isCurrent()) return;
      reset.clear();
      pending = false;
      close();
    });
    return { pending: function() {
      return pending;
    }, clearForClose };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/admin-users.ts
  var FEED_TYPES = /* @__PURE__ */ new Set(["movies", "tvshows", "homevideos", "musicvideos", "mixed"]);
  var normId = function(value) {
    return typeof value === "string" ? value.toLowerCase() : "";
  };
  var hasKey = function(record, key) {
    return Object.prototype.hasOwnProperty.call(record, key);
  };
  var emptySelectionNote = function() {
    return el("p", { class: "mqx-hint mqx-inline-empty", text: "Choose a user above to view or edit their Velvetfin settings." });
  };
  var compareUsers = function(left, right, selfKey) {
    const leftSelf = normId(left.id) === selfKey, rightSelf = normId(right.id) === selfKey;
    if (leftSelf !== rightSelf) return leftSelf ? -1 : 1;
    return left.name.localeCompare(right.name, void 0, { sensitivity: "base" }) || left.id.localeCompare(right.id);
  };
  var fetchAdminUsers = async function(client, selfUid, signal) {
    try {
      const raw = await waitForView(Promise.resolve(client.getJSON(client.getUrl("Users"))), signal);
      if (!Array.isArray(raw)) return [];
      const users = [];
      for (const entry of raw) {
        if (!objectRecord(entry) || typeof entry.Id !== "string" || !entry.Id) continue;
        const name = typeof entry.Name === "string" && entry.Name.trim() ? entry.Name.trim() : entry.Id;
        users.push({ id: entry.Id, name });
      }
      return users.sort(function(a, b) {
        return compareUsers(a, b, normId(selfUid));
      });
    } catch {
      return [];
    }
  };
  var parseFeedViews = function(raw) {
    const items = objectRecord(raw) && Array.isArray(raw.Items) ? raw.Items : [];
    const views = [];
    for (const item of items) {
      if (!objectRecord(item) || typeof item.Id !== "string") continue;
      const kind = typeof item.CollectionType === "string" ? item.CollectionType : void 0;
      if (!kind || FEED_TYPES.has(kind)) {
        views.push({ Id: item.Id, Name: typeof item.Name === "string" ? item.Name : null, CollectionType: kind });
      }
    }
    return views;
  };
  var parseDefaultHidden = function(raw) {
    if (!objectRecord(raw) || !Array.isArray(raw.defaultHidden)) throw new Error("Target settings unavailable");
    return raw.defaultHidden.filter(function(id) {
      return typeof id === "string";
    });
  };
  var readTargetData = async function(client, uid, signal) {
    const [rawDp, rawViews, rawSettings] = await Promise.all([
      waitForView(Promise.resolve(client.getJSON(client.getUrl("DisplayPreferences/velvetfin", { userId: uid, client: "velvetfin" }))), signal),
      waitForView(Promise.resolve(client.getJSON(client.getUrl("UserViews", { userId: uid }))), signal),
      waitForView(Promise.resolve(client.getJSON(client.getUrl("Velvetfin/Admin/UserSettings", { userId: uid }))), signal)
    ]);
    return {
      record: requireDisplayPreferencesRecord(rawDp),
      views: parseFeedViews(rawViews),
      defaultHidden: parseDefaultHidden(rawSettings)
    };
  };
  var createInlineShell = function(host, users, selfUid) {
    const selfKey = normId(selfUid);
    const select = el(
      "select",
      { id: "vf-admin-user-picker", class: "mqx-select mqx-admin-picker" },
      el("option", { value: "", text: "Select a user…" }),
      ...users.map(function(user) {
        return el("option", { value: user.id, text: normId(user.id) === selfKey ? user.name + " (You)" : user.name });
      })
    );
    const resetAll = el("button", { type: "button", class: "mqx-link mqx-admin-reset", text: "Reset all to defaults", hidden: true });
    const status = el("p", { class: "mqx-hint mqx-admin-status", role: "status", hidden: true });
    const bar = el(
      "div",
      { class: "mqx-admin-bar" },
      el("label", { class: "mqx-label mqx-admin-label", for: "vf-admin-user-picker", text: "Editing settings for" }),
      el("div", { class: "mqx-admin-controls" }, select, resetAll),
      status
    );
    const sectionsHost = el("div", { class: "mqx-inline-sections" }, emptySelectionNote());
    const saveError = el("p", { class: "mqx-hint mqx-service-save-error", role: "alert", tabindex: "-1", hidden: true });
    const note = el("span", { class: "mqx-note" });
    const saveButton = el("button", { type: "button", class: "mqx-done", disabled: true, text: "Save user settings" });
    const footer = el("div", { class: "mqx-inline-foot", hidden: true }, note, saveButton);
    host.replaceChildren(bar, sectionsHost, saveError, footer);
    return { select, resetAll, status, sectionsHost, saveError, note, saveButton, footer };
  };
  var saveOtherUser = async function(deps, client, user, serviceGroups, changes, accept, onValidation) {
    const prefUrl = client.getUrl("DisplayPreferences/velvetfin", { userId: user.id, client: "velvetfin" });
    try {
      const latest = requireDisplayPreferencesRecord(await Promise.resolve(client.getJSON(prefUrl)));
      if (!accept()) return false;
      mergeRecord(latest, changes, deps.prefs, { cardSizeKeys: deps.sizeKeys, serviceChoices: serviceGroups });
      await Promise.resolve(client.ajax({ type: "POST", url: prefUrl, data: JSON.stringify(latest), contentType: "application/json" }));
      return accept();
    } catch (error) {
      if (error instanceof Error && error.name === "ServiceValidationError") onValidation(error);
      return false;
    }
  };
  var saveSelfUser = async function(deps, changes, accept, onValidation) {
    const saved = await deps.prefs.save(changes, accept, onValidation);
    if (!saved || !accept()) return false;
    if (hasKey(changes, "serviceGroups")) deps.invalidateServiceViews();
    if (hasHomeCustomizeChange(changes)) deps.refreshHome();
    deps.prefs.apply();
    return true;
  };
  var buildInlineOwner = function(base, openSections) {
    return {
      ...base,
      open: true,
      sectionIdPrefix: "vf-admin-sec-",
      sectionOpen: function(key) {
        return openSections.has(key);
      },
      onSectionToggle: function(key, open) {
        if (open) openSections.add(key);
        else openSections.delete(key);
      }
    };
  };
  var collectTargetPayload = function(deps, before, draft, defaultHidden, librariesEdited, current, showValidation) {
    if (!current.prepareServiceChanges()) return null;
    const changes = deps.diffChanges(before, draft, {
      defaultHidden,
      librariesEdited: librariesEdited || current.librariesEdited(),
      sizeKeys: deps.sizeKeys
    });
    const serviceChanged = hasKey(changes, "serviceGroups");
    if (serviceChanged) {
      const message = deps.validateServices(draft);
      if (message !== null) {
        showValidation(message);
        return null;
      }
    }
    return { changes, serviceChanged };
  };
  var mountTargetEditor = function(deps, client, user, isSelf, data, sectionsHost, targetSignal, isUserActive, showStatus, toast) {
    let before = JSON.stringify(deps.prefs.decode(data.record));
    const draft = JSON.parse(before);
    const serviceGroups = createServiceGroups({ getBuiltins: function() {
      return [...deps.sectionDeps.builtins()];
    } });
    const openSections = /* @__PURE__ */ new Set();
    const owner = buildInlineOwner(deps.sectionDeps.owner, openSections);
    let editedLibraries = false;
    let current = null;
    const renderTarget = function() {
      if (current) editedLibraries = editedLibraries || current.librariesEdited();
      const mounted = deps.buildSections(draft, {
        ...deps.sectionDeps,
        owner,
        views: data.views,
        settings: { defaultHidden: data.defaultHidden },
        prefs: { apply() {
        } },
        isCurrent: function() {
          return !targetSignal.aborted && isUserActive();
        },
        signal: targetSignal,
        pinTarget: function() {
          return { client, uid: user.id };
        },
        saveReset() {
          openSections.add("look");
          renderTarget();
          showStatus("Look reset to default — select Save to apply.");
        }
      });
      current = mounted;
      sectionsHost.replaceChildren(...mounted.sections);
    };
    renderTarget();
    return {
      saveLabel: isSelf ? "Save your settings" : "Save settings for " + user.name,
      noChangesMessage: isSelf ? "No changes to save." : "No changes to save for " + user.name + ".",
      collectPayload: function(showValidation) {
        return collectTargetPayload(deps, before, draft, data.defaultHidden, editedLibraries, current, showValidation);
      },
      save: function(changes, accept, onValidation) {
        return isSelf ? saveSelfUser(deps, changes, accept, onValidation) : saveOtherUser(deps, client, user, serviceGroups, changes, accept, onValidation);
      },
      markSaved() {
        before = JSON.stringify(draft);
        editedLibraries = false;
        const message = isSelf ? "Saved your settings." : "Saved " + user.name + "’s settings.";
        showStatus(message);
        toast.show(message);
      },
      resetAll() {
        const fresh = deps.prefs.blank();
        Object.keys(draft).forEach(function(key) {
          Reflect.deleteProperty(draft, key);
        });
        Object.assign(draft, fresh);
        current = null;
        editedLibraries = false;
        renderTarget();
        showStatus("Reset to defaults — select Save to apply.");
      }
    };
  };
  var createInlineFeedback = function(status, saveError) {
    return {
      showStatus(message) {
        status.textContent = message;
        status.hidden = false;
      },
      hideStatus() {
        status.hidden = true;
        status.textContent = "";
      },
      hideError() {
        saveError.hidden = true;
        saveError.textContent = "";
      },
      showError(message, focusError = true) {
        saveError.textContent = message;
        saveError.hidden = false;
        if (focusError) {
          saveError.scrollIntoView?.({ block: "nearest" });
          saveError.focus();
        }
      }
    };
  };
  var createInlineSaver = function(deps, shell, feedback, toast, state) {
    const { saveButton, saveError } = shell;
    let pending = false, activeDeadline = null;
    const cancel = function() {
      activeDeadline?.finish();
      activeDeadline = null;
    };
    const triggerSave = function() {
      const editor = state.currentEditor(), target = state.currentTarget();
      if (pending || !editor || !target) return;
      const payload = editor.collectPayload(feedback.showError);
      if (!payload) return;
      if (!Object.keys(payload.changes).length) {
        feedback.hideError();
        feedback.showStatus(editor.noChangesMessage);
        toast.show(editor.noChangesMessage, false);
        return;
      }
      pending = true;
      feedback.showError("Saving settings…", deps.host.contains(document.activeElement));
      const controls = disablePanelControls(deps.host);
      saveButton.textContent = "Saving…";
      const deadline = activeDeadline = createDeferredJob();
      const accept = function() {
        return state.currentTarget()?.seq === target.seq && !target.signal.aborted && state.isActive();
      };
      deadline.schedule(15e3, function() {
        if (pending && accept()) feedback.showError("Saving is taking longer than expected. The pending request cannot be canceled.", false);
      });
      let validationError = null;
      const complete = function(saved) {
        deadline.finish();
        if (activeDeadline === deadline) activeDeadline = null;
        pending = false;
        if (!accept()) return;
        const focusOnError = document.activeElement === saveError;
        restorePanelControls(controls);
        saveButton.textContent = editor.saveLabel;
        if (!saved) {
          feedback.showError(validationError || "Settings could not be saved. Check the connection and your choices, then try again.", focusOnError);
          return;
        }
        feedback.hideError();
        editor.markSaved();
        if (focusOnError) saveButton.focus();
      };
      void editor.save(payload.changes, accept, function(error) {
        validationError = error.message;
      }).then(complete);
    };
    return { cancel, triggerSave };
  };
  var bindInlineEvents = function(deps, client, users, shell, lifeSignal, isActive) {
    const { select, resetAll, status, sectionsHost, saveError, note, saveButton, footer } = shell;
    const usersById = new Map(users.map(function(user) {
      return [user.id, user];
    }));
    const feedback = createInlineFeedback(status, saveError);
    const toast = createAdminSaveToast(lifeSignal);
    let switchLife = null, activeEditor = null, seq = 0;
    const saver = createInlineSaver(deps, shell, feedback, toast, {
      currentEditor: function() {
        return activeEditor;
      },
      currentTarget: function() {
        return switchLife ? { seq, signal: switchLife.signal } : null;
      },
      isActive
    });
    lifeSignal.addEventListener("abort", function() {
      saver.cancel();
      switchLife?.abort();
      switchLife = null;
      activeEditor = null;
    }, { once: true });
    const clearSelection = function() {
      toast.clear();
      switchLife?.abort();
      switchLife = null;
      seq++;
      activeEditor = null;
      feedback.hideError();
      feedback.hideStatus();
      resetAll.hidden = true;
      footer.hidden = true;
      saveButton.disabled = true;
      saveButton.textContent = "Save user settings";
      note.textContent = "";
      sectionsHost.replaceChildren(emptySelectionNote());
    };
    const loadUser = async function(user) {
      toast.clear();
      switchLife?.abort();
      const userLife = switchLife = createViewLifetime(lifeSignal);
      const requestSeq = ++seq, isSelf = normId(user.id) === normId(deps.selfUid);
      const isUserActive = function() {
        return requestSeq === seq && !userLife.signal.aborted && isActive();
      };
      activeEditor = null;
      feedback.hideError();
      resetAll.hidden = true;
      footer.hidden = false;
      saveButton.disabled = true;
      saveButton.textContent = isSelf ? "Save your settings" : "Save settings for " + user.name;
      note.textContent = isSelf ? "Saved to your account on every device." : "Saved to " + user.name + "’s account on every device.";
      sectionsHost.replaceChildren();
      feedback.showStatus("Loading " + user.name + "’s settings…");
      try {
        const data = await readTargetData(client, user.id, userLife.signal);
        if (!isUserActive()) return;
        feedback.hideStatus();
        activeEditor = mountTargetEditor(deps, client, user, isSelf, data, sectionsHost, userLife.signal, isUserActive, function(msg) {
          feedback.showStatus(msg);
        }, toast);
        resetAll.hidden = false;
        saveButton.disabled = false;
      } catch {
        if (isUserActive()) {
          sectionsHost.replaceChildren();
          feedback.showStatus("Could not load " + user.name + "’s settings.");
        }
      }
    };
    resetAll.addEventListener("click", function() {
      activeEditor?.resetAll();
    });
    saveButton.addEventListener("click", saver.triggerSave);
    select.addEventListener("change", function() {
      if (!select.value) {
        clearSelection();
        return;
      }
      const target = usersById.get(select.value);
      if (target) void loadUser(target);
    });
  };
  async function mountInlineAdminUsers(deps) {
    const host = deps.host;
    host._velvetfinUnmount?.();
    const client = resolveAdminClient(deps.preferenceScope);
    if (!client) return;
    const life = createViewLifetime(deps.session);
    let mounted = true;
    const route = watchPanelRoute(function() {
      unmount();
    }, life.signal);
    const isActive = function() {
      return mounted && !life.signal.aborted && host.isConnected && deps.isCurrent();
    };
    const unmount = function() {
      if (!mounted) return;
      mounted = false;
      life.abort();
      route.close();
      host.replaceChildren();
      delete host._velvetfinUnmount;
    };
    host._velvetfinUnmount = unmount;
    host.replaceChildren(el("p", { class: "mqx-hint mqx-admin-status", role: "status", text: "Loading users…" }));
    const isAdmin = await isCurrentUserAdmin(client, life.signal);
    if (!isAdmin || !isActive()) {
      unmount();
      return;
    }
    const users = await fetchAdminUsers(client, deps.selfUid, life.signal);
    if (!isActive()) {
      unmount();
      return;
    }
    if (!users.length) {
      host.replaceChildren(el("p", { class: "mqx-hint mqx-admin-status", role: "status", text: "Could not load users." }));
      return;
    }
    const shell = createInlineShell(host, users, deps.selfUid);
    bindInlineEvents(deps, client, users, shell, life.signal, isActive);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/rows/service-branding.ts
  var SVG_NS = "http://www.w3.org/2000/svg";
  var VALID_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
  var VALID_TAG = /^[a-f0-9]{8,32}$/;
  var LOGO_REVISION = /* @__PURE__ */ Symbol.for("velvetfin.serviceLogoRevision");
  var SERVICE_BRAND_RGB = /* @__PURE__ */ new Map([
    ["netflix", "229 9 20"],
    ["hbo", "147 83 255"],
    ["prime", "0 168 225"],
    ["apple", "176 184 200"],
    ["hulu", "28 231 131"],
    ["paramount", "20 120 255"],
    ["disney", "36 146 255"],
    ["showtime", "224 28 48"],
    ["peacock", "250 185 10"]
  ]);
  var DEFAULT_MARK = [
    ["rect", { x: "4", y: "4", width: "7", height: "7", rx: "2", fill: "currentColor" }],
    ["rect", { x: "13", y: "4", width: "7", height: "7", rx: "2", fill: "currentColor", opacity: "0.68" }],
    ["rect", { x: "4", y: "13", width: "7", height: "7", rx: "2", fill: "currentColor", opacity: "0.68" }],
    ["rect", { x: "13", y: "13", width: "7", height: "7", rx: "2", fill: "currentColor" }]
  ];
  var SERVICE_MARKS = /* @__PURE__ */ new Map([
    ["netflix", [
      ["rect", { x: "4", y: "4.5", width: "4.2", height: "15", rx: "1.2", fill: "currentColor" }],
      ["rect", { x: "9.9", y: "4.5", width: "4.2", height: "15", rx: "1.2", fill: "currentColor", opacity: "0.68" }],
      ["rect", { x: "15.8", y: "4.5", width: "4.2", height: "15", rx: "1.2", fill: "currentColor" }]
    ]],
    ["hbo", [
      ["polygon", { points: "12,3.5 20.5,12 12,20.5 3.5,12", fill: "none", stroke: "currentColor", "stroke-width": "2.2" }],
      ["circle", { cx: "12", cy: "12", r: "2.6", fill: "currentColor" }]
    ]],
    ["prime", [
      ["rect", { x: "3.5", y: "5.5", width: "17", height: "13", rx: "2.8", fill: "none", stroke: "currentColor", "stroke-width": "2" }],
      ["path", { d: "M10 9l5.2 3-5.2 3z", fill: "currentColor" }]
    ]],
    ["apple", [
      ["rect", { x: "3.5", y: "4.5", width: "17", height: "11.5", rx: "2.4", fill: "none", stroke: "currentColor", "stroke-width": "2" }],
      ["path", { d: "M8 19.5h8", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }]
    ]],
    ["hulu", [
      ["rect", { x: "4", y: "12.5", width: "4.2", height: "7.5", rx: "1.6", fill: "currentColor" }],
      ["rect", { x: "9.9", y: "8.5", width: "4.2", height: "11.5", rx: "1.6", fill: "currentColor" }],
      ["rect", { x: "15.8", y: "4.5", width: "4.2", height: "15.5", rx: "1.6", fill: "currentColor" }]
    ]],
    ["paramount", [
      ["path", { d: "M4 17.5L12 5.5l8 12z", fill: "none", stroke: "currentColor", "stroke-width": "2.1", "stroke-linejoin": "round" }],
      ["circle", { cx: "12", cy: "13.6", r: "1.9", fill: "currentColor" }]
    ]],
    ["disney", [
      ["path", { d: "M12 3.8l2 5.2 5.2 2-5.2 2-2 5.2-2-5.2-5.2-2 5.2-2z", fill: "currentColor" }]
    ]],
    ["showtime", [
      ["circle", { cx: "12", cy: "12", r: "8", fill: "none", stroke: "currentColor", "stroke-width": "2" }],
      ["path", { d: "M10 8.8l5.6 3.2-5.6 3.2z", fill: "currentColor" }]
    ]],
    ["peacock", [
      ["circle", { cx: "12", cy: "12", r: "2.4", fill: "currentColor" }],
      ["path", { d: "M7.5 16.5a6.4 6.4 0 0 1 0-9M16.5 7.5a6.4 6.4 0 0 1 0 9", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }],
      ["path", { d: "M4.8 19.2a10.2 10.2 0 0 1 0-14.4M19.2 4.8a10.2 10.2 0 0 1 0 14.4", fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", opacity: "0.68" }]
    ]]
  ]);
  var logoCaches = /* @__PURE__ */ new WeakMap();
  function invalidateClientServiceLogos(client) {
    const current = Reflect.get(client, LOGO_REVISION);
    Reflect.set(client, LOGO_REVISION, (typeof current === "number" ? current : 0) + 1);
    logoCaches.delete(client);
  }
  function serviceBrandRgb(key) {
    return SERVICE_BRAND_RGB.get(key) ?? null;
  }
  function buildServiceMarkSvg(key) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "mqh-svc-glyph");
    svg.setAttribute("aria-hidden", "true");
    const shapes = SERVICE_MARKS.get(key) ?? DEFAULT_MARK;
    for (const [tag, attrs] of shapes) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [attr, value] of Object.entries(attrs)) {
        node.setAttribute(attr, value);
      }
      svg.append(node);
    }
    return svg;
  }
  function serviceLogoUrl(client, key, tag) {
    return client.getUrl("Velvetfin/ServiceLogos/" + encodeURIComponent(key), { tag });
  }
  function parseServiceLogoMap(raw) {
    const parsed = /* @__PURE__ */ new Map();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return parsed;
    for (const [key, entry] of Object.entries(raw)) {
      if (!VALID_KEY.test(key) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const tag = entry.tag;
      if (typeof tag === "string" && VALID_TAG.test(tag)) parsed.set(key, tag);
    }
    return parsed;
  }
  function renderServiceBrand(slot, key, logoUrl) {
    if (!logoUrl) {
      slot.classList.remove("is-logo");
      slot.replaceChildren(buildServiceMarkSvg(key));
      return;
    }
    const image = document.createElement("img");
    image.alt = "";
    image.className = "mqh-svc-logo";
    image.decoding = "async";
    image.loading = "lazy";
    image.src = logoUrl;
    image.onerror = function() {
      image.onerror = null;
      renderServiceBrand(slot, key, null);
    };
    slot.classList.add("is-logo");
    slot.replaceChildren(image);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/admin-service-logos.ts
  var MAX_LOGO_BYTES = 512 * 1024;
  var READ_ERROR = "Could not read the selected image file.";
  var ACCEPTED_TYPES = "image/png,image/webp,image/jpeg,image/svg+xml,.png,.webp,.jpg,.jpeg,.svg";
  async function extractAjaxError(error, fallback) {
    if (error instanceof Error && error.message === READ_ERROR) return READ_ERROR;
    if (objectRecord(error) && typeof error.json === "function") {
      const body = await error.json().catch(function() {
        return null;
      });
      if (objectRecord(body) && typeof body.error === "string" && body.error) return body.error;
    }
    return fallback;
  }
  function readFileBase64(file, signal) {
    return new Promise(function(resolve, reject) {
      const reader = new FileReader();
      const cleanup = function() {
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = function() {
        reader.abort();
        cleanup();
        reject(new Error("Canceled"));
      };
      reader.onload = function() {
        cleanup();
        const raw = typeof reader.result === "string" ? reader.result : "";
        const comma = raw.indexOf(",");
        if (comma === -1) reject(new Error(READ_ERROR));
        else resolve(raw.slice(comma + 1));
      };
      reader.onerror = function() {
        cleanup();
        reject(new Error(READ_ERROR));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      reader.readAsDataURL(file);
    });
  }
  function collectServices(deps, logos) {
    const seen = /* @__PURE__ */ new Set();
    const items = [];
    const append = function(entry) {
      if (seen.has(entry.key)) return;
      seen.add(entry.key);
      items.push(entry);
    };
    deps.builtins().forEach(append);
    deps.services.definitions?.().forEach(append);
    Array.from(logos.keys()).sort(function(a, b) {
      return a.localeCompare(b);
    }).forEach(function(key) {
      return append({ key, name: key });
    });
    return items;
  }
  function paintLogoRow(client, handles, tag) {
    const { service, preview, detail, uploadButton, removeButton } = handles;
    const rgb = serviceBrandRgb(service.key);
    if (rgb) preview.style.setProperty("--svc-rgb", rgb);
    const url = tag ? serviceLogoUrl(client, service.key, tag) : null;
    renderServiceBrand(preview, service.key, url);
    detail.textContent = url ? "Custom logo" : "Built-in badge";
    uploadButton.textContent = url ? "Replace logo" : "Upload logo";
    removeButton.hidden = !url;
  }
  async function fetchLogoMap(client, signal) {
    const raw = await waitForView(Promise.resolve(client.getJSON(client.getUrl("Velvetfin/ServiceLogos"))), signal);
    return parseServiceLogoMap(raw);
  }
  async function uploadLogoFile(deps, client, handles, file, signal, isActive, showError, toast) {
    if (file.size <= 0 || file.size > MAX_LOGO_BYTES) {
      showError(file.size <= 0 ? "Choose a non-empty image file." : "Logo file must be 512 KB or smaller.");
      return;
    }
    handles.uploadButton.disabled = true;
    handles.removeButton.disabled = true;
    try {
      const data = await readFileBase64(file, signal);
      if (!isActive()) return;
      const url = client.getUrl("Velvetfin/ServiceLogos/" + encodeURIComponent(handles.service.key));
      const response = await waitForView(Promise.resolve(client.ajax({
        type: "PUT",
        url,
        data: JSON.stringify({ data }),
        contentType: "application/json",
        dataType: "json"
      })), signal);
      if (!isActive()) return;
      let nextTag = objectRecord(response) && typeof response.tag === "string" ? response.tag : null;
      if (!nextTag) nextTag = (await fetchLogoMap(client, signal)).get(handles.service.key) ?? null;
      if (!isActive()) return;
      paintLogoRow(client, handles, nextTag);
      invalidateClientServiceLogos(client);
      deps.invalidateServiceViews();
      deps.refreshHome();
      toast.show("Saved logo for " + handles.service.name);
    } catch (error) {
      if (isActive()) showError(await extractAjaxError(error, "Could not upload logo. Check the file format and try again."));
    } finally {
      if (isActive()) {
        handles.uploadButton.disabled = false;
        handles.removeButton.disabled = false;
      }
    }
  }
  async function removeLogoFile(deps, client, handles, signal, isActive, showError, toast) {
    handles.uploadButton.disabled = true;
    handles.removeButton.disabled = true;
    try {
      const url = client.getUrl("Velvetfin/ServiceLogos/" + encodeURIComponent(handles.service.key));
      await waitForView(Promise.resolve(client.ajax({ type: "DELETE", url })), signal);
      if (!isActive()) return;
      paintLogoRow(client, handles, null);
      invalidateClientServiceLogos(client);
      deps.invalidateServiceViews();
      deps.refreshHome();
      toast.show("Removed logo for " + handles.service.name);
    } catch {
      if (isActive()) showError("Could not remove logo. Try again.");
    } finally {
      if (isActive()) {
        handles.uploadButton.disabled = false;
        handles.removeButton.disabled = false;
      }
    }
  }
  function buildLogoRow(deps, client, service, initialTag, signal, isActive, clearError, showError, toast) {
    const preview = el("span", { class: "mqx-logo-preview", "aria-hidden": "true" });
    const detail = el("span");
    const uploadButton = el("button", { type: "button", class: "mqx-logo-btn" });
    const removeButton = el("button", { type: "button", class: "mqx-logo-btn mqx-logo-remove", text: "Remove", hidden: true });
    const input = el("input", { type: "file", class: "mqx-logo-file", accept: ACCEPTED_TYPES, "aria-label": "Upload logo for " + service.name });
    const handles = { service, preview, detail, uploadButton, removeButton, input };
    paintLogoRow(client, handles, initialTag);
    uploadButton.addEventListener("click", function() {
      clearError();
      input.click();
    });
    input.addEventListener("change", function() {
      clearError();
      const file = input.files?.[0];
      input.value = "";
      if (file) void uploadLogoFile(deps, client, handles, file, signal, isActive, showError, toast);
    });
    removeButton.addEventListener("click", function() {
      clearError();
      void removeLogoFile(deps, client, handles, signal, isActive, showError, toast);
    });
    return el(
      "div",
      { class: "mqx-logo-row", "data-service": service.key },
      preview,
      el("div", { class: "mqx-logo-meta" }, el("strong", { text: service.name }), detail),
      el("div", { class: "mqx-logo-actions" }, uploadButton, removeButton, input)
    );
  }
  async function mountInlineServiceLogos(deps) {
    const host = deps.host;
    host._velvetfinUnmount?.();
    const client = resolveAdminClient(deps.preferenceScope);
    if (!client) return;
    const life = createViewLifetime(deps.session);
    let mounted = true;
    const route = watchPanelRoute(function() {
      unmount();
    }, life.signal);
    const isActive = function() {
      return mounted && !life.signal.aborted && host.isConnected && deps.isCurrent();
    };
    const unmount = function() {
      if (!mounted) return;
      mounted = false;
      life.abort();
      route.close();
      host.replaceChildren();
      delete host._velvetfinUnmount;
    };
    host._velvetfinUnmount = unmount;
    host.replaceChildren(el("p", { class: "mqx-hint mqx-admin-status", role: "status", text: "Loading service logos…" }));
    if (!await isCurrentUserAdmin(client, life.signal) || !isActive()) {
      unmount();
      return;
    }
    try {
      const logos = await fetchLogoMap(client, life.signal);
      if (!isActive()) return;
      const toast = createAdminSaveToast(life.signal);
      const errorBox = el("p", { class: "mqx-hint mqx-service-save-error", role: "alert", tabindex: "-1", hidden: true });
      const clearError = function() {
        errorBox.hidden = true;
        errorBox.textContent = "";
      };
      const showError = function(message) {
        errorBox.textContent = message;
        errorBox.hidden = false;
        errorBox.focus();
      };
      const list = el(
        "div",
        { class: "mqx-logo-list" },
        collectServices(deps, logos).map(function(service) {
          return buildLogoRow(deps, client, service, logos.get(service.key) ?? null, life.signal, isActive, clearError, showError, toast);
        })
      );
      host.replaceChildren(errorBox, list);
    } catch {
      if (isActive()) host.replaceChildren(el("p", { class: "mqx-hint mqx-admin-status", role: "status", text: "Could not load streaming service logos." }));
    }
  }

  // velvetfin-chunk-host:data/collections.ts
  function norm() {
    return window.__velvetfinChunks.host.norm.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/changes.ts
  var changed = function(before, after) {
    return JSON.stringify(after) !== JSON.stringify(before);
  };
  var compareIds = function(left, right) {
    return left < right ? -1 : Number(left > right);
  };
  var serviceChanges = function(before, after) {
    const hidden = /* @__PURE__ */ Object.create(null), custom = /* @__PURE__ */ Object.create(null);
    for (const id of new Set(before.hidden.concat(after.hidden))) {
      const next = after.hidden.includes(id);
      if (before.hidden.includes(id) !== next) Reflect.set(hidden, id, next);
    }
    for (const id of new Set(Object.keys(before.custom).concat(Object.keys(after.custom)))) {
      const prior = Reflect.get(before.custom, id);
      const next = Reflect.get(after.custom, id);
      if (changed(prior, next)) Reflect.set(custom, id, next || null);
    }
    const patch = { hidden, custom };
    if (changed(before.order, after.order)) {
      patch.order = after.order.slice();
      patch.orderBase = before.order.slice();
    }
    return patch;
  };
  var sizeChanges = function(before, after, keys) {
    const patch = {};
    for (const key of keys) {
      const next = Reflect.get(after, key);
      if (next !== Reflect.get(before, key)) Reflect.set(patch, key, next || null);
    }
    return patch;
  };
  function collectCustomizeChanges(before, draft, deps) {
    const { defaultHidden, librariesEdited, sizeKeys } = deps;
    if (librariesEdited && draft.libsHidden && defaultHidden !== null) {
      const defaults = defaultHidden.map(norm).sort(compareIds).join(",");
      if (draft.libsHidden.map(norm).sort(compareIds).join(",") === defaults) draft.libsHidden = null;
    }
    const previous = JSON.parse(before);
    const changes = {};
    for (const key of Object.keys(draft)) {
      const prior = Reflect.get(previous, key), next = Reflect.get(draft, key);
      if (!changed(prior, next)) continue;
      if (key === "serviceGroups") changes.serviceGroups = serviceChanges(previous.serviceGroups, draft.serviceGroups);
      else if (key === "cardSizes") changes.cardSizes = sizeChanges(previous.cardSizes, draft.cardSizes, sizeKeys);
      else Reflect.set(changes, key, next);
    }
    return changes;
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/panel.ts
  var focusNextControl = function(panel, event) {
    const controls = Array.from(panel.querySelectorAll("button, input, select, textarea")).filter(function(control) {
      return control.offsetParent !== null && !control.disabled;
    });
    if (!controls.length) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement, first = controls[0], last = controls[controls.length - 1];
    if (!panel.contains(active)) {
      first.focus();
      event.preventDefault();
      return;
    }
    if (!controls.includes(active)) {
      const count = controls.length;
      const ahead = controls.filter(function(control) {
        return active.compareDocumentPosition(control) & active.DOCUMENT_POSITION_FOLLOWING;
      }).length;
      Reflect.get(controls, (count - ahead - (event.shiftKey ? 1 : 0) + count) % count).focus();
      event.preventDefault();
      return;
    }
    if (event.shiftKey && active === first) {
      last.focus();
      event.preventDefault();
    } else if (!event.shiftKey && active === last) {
      first.focus();
      event.preventDefault();
    }
  };
  var panelControls = function(sections, close) {
    const done = el("button", { type: "button", class: "mqx-done", text: "Done" });
    const saveError = el("p", { class: "mqx-hint mqx-service-save-error", role: "alert", tabindex: "-1", hidden: true });
    const pendingClose = el("button", { type: "button", class: "mqx-link mqx-service-pending-close", text: "Close", hidden: true });
    const closeButton = el("button", { type: "button", class: "mqx-x", "aria-label": "Close", onclick: close }, icon("close"));
    const body = el("div", { class: "mqx-body", tabindex: "-1" }, sections);
    const note = el("span", { class: "mqx-note", text: "Saved to your account on every device." });
    const panel = el(
      "div",
      { class: "mqx-panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "mqx-title" },
      el("header", { class: "mqx-head" }, el("h2", { id: "mqx-title", text: "Customize" }), closeButton),
      body,
      saveError,
      pendingClose,
      el("footer", { class: "mqx-foot" }, note, done)
    );
    return { panel, body, note, closeButton, done, saveError, pendingClose };
  };
  var watchPanelControls = function(panel, isCurrent, close) {
    panel.addEventListener("focusin", function(event) {
      const target = event.target;
      if (target.tabIndex >= 0 && target.matches(":focus-visible") && target.scrollIntoView) target.scrollIntoView({ block: "nearest" });
    });
    for (const name of ["click", "input", "change"]) {
      panel.addEventListener(name, function(event) {
        if (isCurrent()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }, true);
    }
  };
  function createCustomizePanel(sections, deps) {
    const { owner, history, isCurrent } = deps;
    const controls = panelControls(sections, function() {
      close();
    });
    const { panel, closeButton } = controls;
    const scrim = el("div", { class: "mqx-scrim" }, panel);
    const opener = document.activeElement, openedUrl = location.href;
    let navigated = false, closed = false, outsideDown = false, save, releaseHistory = null;
    const markNavigation = function() {
      navigated = true;
    };
    document.addEventListener("viewbeforeshow", markNavigation, true);
    const close = function(focusWasInPanel) {
      if (closed || save.pending() && isCurrent()) return;
      save.clearForClose();
      closed = true;
      owner.dismiss = null;
      const restore = (focusWasInPanel || panel.contains(document.activeElement)) && !navigated && location.href === openedUrl;
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("viewbeforeshow", markNavigation, true);
      scrim.remove();
      if (releaseHistory) releaseHistory();
      owner.open = false;
      deps.retireDraft();
      if (!isCurrent()) {
        deps.clearStalePreview();
        return;
      }
      if (restore && opener?.isConnected) opener.focus();
      deps.applyPreferences();
    };
    const onKey = function(event) {
      if (!isCurrent()) {
        close();
        return;
      }
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
      if (event.key === "Tab") focusNextControl(panel, event);
    };
    const back = function() {
      if (save.pending() && isCurrent()) {
        releaseHistory = history.enter(back);
        return;
      }
      close();
    };
    watchPanelControls(panel, isCurrent, close);
    return { ...controls, closed: function() {
      return closed;
    }, close, mount(state) {
      save = state;
      scrim.addEventListener("pointerdown", function(event) {
        outsideDown = event.target === scrim;
      });
      scrim.addEventListener("click", function(event) {
        if (event.target === scrim && outsideDown) close();
      });
      document.addEventListener("keydown", onKey, true);
      owner.dismiss = function() {
        close();
      };
      deps.applyPreview();
      document.body.append(scrim);
      releaseHistory = history.enter(back);
      closeButton.focus();
    } };
  }
  function showPendingCustomize(deps) {
    const { owner, history, session, isCurrentActor, pendingForActor } = deps;
    let closed = false, releaseHistory = null;
    const dismiss = function(navigate = true) {
      if (closed) return;
      closed = true;
      route.signal.removeEventListener("abort", close);
      route.close();
      document.removeEventListener("keydown", onKey, true);
      scrim.remove();
      releaseHistory?.(navigate);
      if (owner.dismiss === dismiss) {
        owner.dismiss = null;
        owner.open = false;
      }
    };
    const close = function() {
      dismiss();
    };
    const route = watchPanelRoute(function() {
      dismiss(false);
    }, session);
    const closeButton = el("button", { type: "button", class: "mqx-done", text: "Close", onclick: close });
    const scrim = el("div", { class: "mqx-scrim" }, el(
      "div",
      { class: "mqx-panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "mqx-title" },
      el("header", { class: "mqx-head" }, el("h2", { id: "mqx-title", text: "Customize" })),
      el("div", { class: "mqx-body" }, el("p", { class: "mqx-hint", role: "status", text: "A previous settings request is still pending and cannot be canceled. No new changes can be saved until it completes." })),
      el("footer", { class: "mqx-foot" }, closeButton)
    ));
    let scrimPressed = false;
    scrim.addEventListener("pointerdown", function(event) {
      scrimPressed = event.target === scrim;
    });
    scrim.addEventListener("click", function(event) {
      const clicked = scrimPressed && event.target === scrim;
      scrimPressed = false;
      if (clicked) close();
    });
    const onKey = function(event) {
      if (event.key === "Escape") {
        event.stopPropagation();
        dismiss();
      } else if (event.key === "Tab") {
        event.preventDefault();
        closeButton.focus();
      }
    };
    const check = function() {
      if (!isCurrentActor()) {
        dismiss();
        return;
      }
      if (!route.current()) {
        dismiss(false);
        return;
      }
      if (!pendingForActor()) {
        dismiss();
        void owner.show();
        return;
      }
      const job = createDeferredJob(route.signal);
      job.schedule(500, function() {
        job.finish();
        check();
      });
    };
    owner.dismiss = dismiss;
    route.signal.addEventListener("abort", close, { once: true });
    document.addEventListener("keydown", onKey, true);
    document.body.append(scrim);
    releaseHistory = history.enter(close);
    closeButton.focus();
    check();
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/reset-reopen.ts
  function createResetReopen(deps) {
    const { owner, isCurrentActor, reopen, session } = deps;
    let resetRoute = null;
    const clear = function() {
      if (resetRoute) resetRoute.cleanup();
      resetRoute = null;
      if (owner.retireResetReopen === clear) delete owner.retireResetReopen;
    };
    const start = function() {
      clear();
      if (session.aborted) return;
      const route = watchPanelRoute(clear, session), job = createDeferredJob(route.signal);
      const cleanup = function() {
        route.signal.removeEventListener("abort", clear);
        route.close();
      };
      const allowed = function() {
        return job.pending && route.current() && isCurrentActor();
      };
      resetRoute = { allowed, cleanup, job, signal: route.signal };
      owner.retireResetReopen = clear;
      route.signal.addEventListener("abort", clear, { once: true });
    };
    const afterSave = function() {
      if (!resetRoute) return;
      const watch = resetRoute;
      const finish = function() {
        if (resetRoute === watch) clear();
      };
      watch.job.schedule(200, function() {
        if (!watch.allowed()) {
          finish();
          return;
        }
        void reopen(watch.allowed, watch.signal).then(finish, finish);
      });
    };
    return { clear, start, afterSave };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/sections/card-sizes.ts
  var sizes = [["small", "Small"], ["medium", "Medium"], ["large", "Large"], ["x-large", "X-Large"]];
  var categories = [
    ["home", "Home cards"],
    ["browse", "Browse and See all cards"],
    ["library", "Library cards"],
    ["seasons", "Season cards"],
    ["episodes", "Episode cards"],
    ["details", "Details cards"]
  ];
  function createCardSizesSection(draft, deps) {
    const { owner, config } = deps;
    const fields = categories.map(function([key, label]) {
      const selected = Reflect.get(draft.cardSizes, key) || "medium";
      const control = owner.segmented(label, sizes, selected, function(value) {
        if (value === "medium") Reflect.deleteProperty(draft.cardSizes, key);
        else Reflect.set(draft.cardSizes, key, value);
        section._refresh();
      });
      return { control, home: key === "home" || key === "browse" };
    });
    const section = owner.section("card-sizes", "tune", "Card sizes", function() {
      const count = Object.keys(draft.cardSizes).length;
      if (!count) return "Default sizes";
      return count + (count === 1 ? " size changed" : " sizes changed");
    }, fields.map(function(field) {
      return field.control;
    }), false);
    const refresh = function() {
      const tv = document.documentElement.classList.contains("layout-tv");
      const homeEnabled = config.home && !(config.userHomeOptOut && draft.home === "off");
      const themeEnabled = config.theme && !(config.userThemeOptOut && draft.theme === "off");
      fields.forEach(function({ control, home }) {
        control.hidden = tv || !(home ? homeEnabled : themeEnabled);
      });
      section.hidden = tv || !fields.some(function({ control }) {
        return !control.hidden;
      });
    };
    return { section, refresh };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/pinned-rows.ts
  var MAX_TITLE_LENGTH = 60;
  var MAX_ID_LENGTH = 48;
  var cleanId = function(value) {
    return value.replace(/-/g, "").toLowerCase();
  };
  var hashTag = function(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash = (hash * 16777619 + text.charCodeAt(i)) % 4294967296;
    }
    return hash.toString(36);
  };
  function buildPinnedRowId(kind, value, existing) {
    let base;
    if (kind === "tag") {
      const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
      base = "t-" + (slug ? slug + "-" : "") + hashTag(value.toLowerCase());
    } else {
      const prefix = kind === "collection" ? "c-" : "p-";
      base = prefix + (cleanId(value).replace(/[^a-z0-9_-]/g, "") || hashTag(value));
    }
    let id = base.slice(0, MAX_ID_LENGTH);
    let suffix = 2;
    while (existing.has(id)) {
      const tail = "-" + suffix++;
      id = base.slice(0, MAX_ID_LENGTH - tail.length) + tail;
    }
    return id;
  }
  var parseNamedItems = function(raw) {
    const envelope = raw && typeof raw === "object" ? raw.Items : null;
    if (!Array.isArray(envelope)) return [];
    const list = [];
    for (const entry of envelope) {
      if (!entry || typeof entry !== "object") continue;
      const id = entry.Id, name = entry.Name;
      if (typeof id === "string" && id && typeof name === "string" && name.trim()) {
        list.push({ value: id, label: name.trim() });
      }
    }
    return list;
  };
  var parseTagFilters = function(raw) {
    const tags = raw && typeof raw === "object" ? raw.Tags : null;
    if (!Array.isArray(tags)) return [];
    const seen = /* @__PURE__ */ new Set(), list = [];
    for (const entry of tags) {
      if (typeof entry !== "string") continue;
      const text = entry.trim();
      if (text && !seen.has(text.toLowerCase())) {
        seen.add(text.toLowerCase());
        list.push({ value: text, label: text });
      }
    }
    return list.sort(function(a, b) {
      return a.label.localeCompare(b.label, void 0, { sensitivity: "base" });
    });
  };
  var readSourceChoices = async function(kind, target, signal) {
    const { client, uid } = target;
    if (!client || !uid) throw new Error("Source list unavailable");
    if (kind === "tag") {
      const raw2 = await waitForView(Promise.resolve(client.getJSON(client.getUrl("Items/Filters", {
        userId: uid,
        Recursive: true,
        IncludeItemTypes: "Movie,Series"
      }))), signal);
      return parseTagFilters(raw2);
    }
    const itemType = kind === "collection" ? "BoxSet" : "Playlist";
    const raw = await waitForView(Promise.resolve(client.getJSON(client.getUrl("Items", {
      userId: uid,
      IncludeItemTypes: itemType,
      Recursive: true,
      SortBy: "SortName",
      SortOrder: "Ascending",
      Limit: 100
    }))), signal);
    return parseNamedItems(raw);
  };
  var PLACEHOLDER_LABELS = {
    collection: "Choose a collection…",
    playlist: "Choose a playlist…",
    tag: "Choose a detected tag…"
  };
  var EMPTY_HINTS = {
    collection: "No items found.",
    playlist: "No items found.",
    tag: "Type a tag name below."
  };
  var ERROR_HINTS = {
    collection: "Could not load items from server.",
    playlist: "Could not load items from server.",
    tag: "Could not load tags; enter one below."
  };
  var fillSourceSelect = function(select, kind, list) {
    select.textContent = "";
    select.append(el("option", { value: "", text: list.length ? Reflect.get(PLACEHOLDER_LABELS, kind) : "No items found" }));
    list.forEach(function(item) {
      select.append(el("option", { value: item.value, text: item.label }));
    });
  };
  var createEditorNodes = function() {
    const kindSelect = el(
      "select",
      { class: "mqx-select", "aria-label": "Row source type" },
      el("option", { value: "collection", text: "Collection" }),
      el("option", { value: "playlist", text: "Playlist" }),
      el("option", { value: "tag", text: "Tag" })
    );
    const pickSelect = el("select", { class: "mqx-select", "aria-label": "Choose source" });
    const tagInput = el("input", { type: "text", class: "mqx-service-input", "aria-label": "Tag name", placeholder: "Or type any tag name" });
    const tagField = el("label", { class: "mqx-field", hidden: true }, el("span", { class: "mqx-label", text: "Tag name" }), tagInput);
    const titleInput = el("input", { type: "text", class: "mqx-service-input", "aria-label": "Row title", maxlength: String(MAX_TITLE_LENGTH) });
    const status = el("p", { class: "mqx-hint mqx-pin-status", role: "status", "aria-live": "polite" });
    const error = el("p", { class: "mqx-hint mqx-pin-error", role: "alert", tabindex: "-1", hidden: true });
    const saveBtn = el("button", { type: "button", class: "mqx-link mqx-pin-save", text: "Pin" });
    const cancelBtn = el("button", { type: "button", class: "mqx-link mqx-pin-cancel", text: "Cancel" });
    const openBtn = el("button", { type: "button", class: "mqx-link mqx-pin-open", text: "Pin a row" });
    const formNodes = [
      el("label", { class: "mqx-field" }, el("span", { class: "mqx-label", text: "Source type" }), kindSelect),
      el("label", { class: "mqx-field" }, el("span", { class: "mqx-label", text: "Source" }), pickSelect),
      tagField,
      el("label", { class: "mqx-field" }, el("span", { class: "mqx-label", text: "Row title" }), titleInput),
      status,
      error,
      el("div", { class: "mqx-service-actions" }, saveBtn, cancelBtn)
    ];
    const editor = el("div", { class: "mqx-pin-editor", hidden: true });
    return { kindSelect, pickSelect, tagInput, tagField, titleInput, status, error, saveBtn, cancelBtn, openBtn, formNodes, editor };
  };
  var readDraftPin = function(nodes) {
    const kind = nodes.kindSelect.value;
    const value = (kind === "tag" ? nodes.tagInput.value || nodes.pickSelect.value : nodes.pickSelect.value).trim();
    if (!value) return { pin: null, error: kind === "tag" ? "Choose or enter a tag name." : "Choose a collection or playlist." };
    const idx = nodes.pickSelect.selectedIndex;
    const selectedLabel = idx >= 0 ? nodes.pickSelect.options.item(idx)?.textContent?.trim() : "";
    const name = (nodes.titleInput.value.trim() || selectedLabel || value).slice(0, MAX_TITLE_LENGTH);
    return name ? { pin: { id: buildPinnedRowId(kind, value, /* @__PURE__ */ new Set()), kind, value, name }, error: null } : { pin: null, error: "Enter a row title." };
  };
  function createPinnedRowEditor(deps) {
    const nodes = createEditorNodes();
    const { kindSelect, pickSelect, tagInput, tagField, titleInput, status, error, saveBtn, cancelBtn, openBtn, editor } = nodes;
    const cache = /* @__PURE__ */ new Map();
    let pending = null;
    const showError = function(msg) {
      error.textContent = msg;
      error.hidden = !msg;
    };
    const close = function() {
      pending?.abort();
      pending = null;
      editor.hidden = true;
      editor.replaceChildren();
      openBtn.hidden = false;
      showError("");
    };
    const loadKind = async function(kind) {
      pending?.abort();
      const request = pending = createViewLifetime(deps.signal);
      showError("");
      tagField.hidden = kind !== "tag";
      const cached = cache.get(kind);
      if (cached) {
        fillSourceSelect(pickSelect, kind, cached);
        status.textContent = "";
        return;
      }
      fillSourceSelect(pickSelect, kind, []);
      status.textContent = "Loading available sources…";
      try {
        const items = await readSourceChoices(kind, deps.getTarget(), request.signal);
        if (request.signal.aborted || !deps.isCurrent() || editor.hidden) return;
        cache.set(kind, items);
        if (kindSelect.value === kind) fillSourceSelect(pickSelect, kind, items);
        status.textContent = items.length ? "" : Reflect.get(EMPTY_HINTS, kind);
      } catch {
        if (!request.signal.aborted && deps.isCurrent() && !editor.hidden) {
          status.textContent = Reflect.get(ERROR_HINTS, kind);
        }
      } finally {
        if (pending === request) pending = null;
        request.abort();
      }
    };
    kindSelect.addEventListener("change", function() {
      titleInput.value = "";
      tagInput.value = "";
      void loadKind(kindSelect.value);
    });
    pickSelect.addEventListener("change", function() {
      const idx = pickSelect.selectedIndex, selected = idx >= 0 ? pickSelect.options.item(idx) : null;
      if (!pickSelect.value || !selected) return;
      if (kindSelect.value === "tag") tagInput.value = pickSelect.value;
      titleInput.value = (selected.textContent || "").trim().slice(0, MAX_TITLE_LENGTH);
      showError("");
    });
    openBtn.addEventListener("click", function() {
      editor.replaceChildren(...nodes.formNodes);
      openBtn.hidden = true;
      editor.hidden = false;
      kindSelect.value = "collection";
      titleInput.value = "";
      tagInput.value = "";
      void loadKind("collection");
      kindSelect.focus();
    });
    cancelBtn.addEventListener("click", function() {
      close();
      if (openBtn.isConnected && deps.isCurrent()) openBtn.focus();
    });
    saveBtn.addEventListener("click", function() {
      const { pin, error: inputError } = readDraftPin(nodes);
      const failure = inputError || deps.onAdd(pin);
      if (failure) {
        showError(failure);
        error.focus();
        return;
      }
      close();
    });
    return { openButton: openBtn, editor, close };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/sections/home.ts
  var availableFeaturedChoices = function({ config, featuredChoices }) {
    const options = config.heroChoices || featuredChoices;
    return options.filter(function(choice) {
      return choice.key !== "collection" && choice.key !== "tag" || !!(choice.key === "collection" ? config.heroCollection : config.heroTag);
    }).map(function(choice) {
      return [choice.key, choice.label + (choice.unwatchedOnly ? " (unwatched only)" : "")];
    });
  };
  var featuredSourceControl = function(draft, deps) {
    const options = availableFeaturedChoices(deps);
    const adminSource = String(deps.config.heroSource || "random").toLowerCase();
    const source = draft.hero || adminSource;
    const select = el(
      "select",
      { class: "mqx-select", "aria-label": "Featured titles" },
      options.map(function([value, text]) {
        return el("option", { value, text });
      })
    );
    select.value = options.some(function([value]) {
      return value === source;
    }) ? source : "auto";
    select.addEventListener("change", function() {
      draft.hero = select.value;
    });
    return el("label", { class: "mqx-home-choice" }, el("span", { class: "mqx-label", text: "Featured titles" }), select);
  };
  function createHomeSection(draft, deps) {
    const { owner, config, refreshSizeControls } = deps;
    const home = [];
    if (config.userHomeOptOut) {
      home.push(owner.switchRow("Velvetfin home", "Off uses the standard Jellyfin home.", draft.home !== "off", function(on) {
        draft.home = on ? "on" : "off";
        refreshSizeControls();
      }));
    }
    home.push(featuredSourceControl(draft, deps));
    home.push(owner.segmented(
      "Home card orientation",
      [["vertical", "Vertical"], ["horizontal", "Horizontal"]],
      draft.homeOrientation,
      function(value) {
        draft.homeOrientation = value;
      }
    ));
    home.push(owner.switchRow("Motion", "Rotate featured titles and slowly zoom the artwork.", draft.motion !== "off", function(on) {
      draft.motion = on ? "on" : "off";
    }));
    home.push(owner.switchRow("Show watched titles", "Include already-watched titles in Home discovery feeds.", draft.homeWatched === "on", function(on) {
      draft.homeWatched = on ? "on" : "off";
    }));
    home.push(owner.switchRow("Desktop sidebar", "Show a collapsible navigation rail along the side on desktop.", draft.sidebar === "on", function(on) {
      draft.sidebar = on ? "on" : "off";
    }));
    return owner.section("home", "home", "Home", function() {
      return "Featured titles and motion";
    }, home, true);
  }
  var serviceLayouts = [["tiles", "Tiles"], ["bar", "Bar"], ["rows", "Rows"]];
  var createServiceLayout = function(draft, owner, style) {
    const layout = owner.segmented("Service layout", serviceLayouts, style, function(value) {
      draft.services = value;
    });
    layout.classList.add("mqx-feed-layout");
    layout.querySelectorAll('[role="radio"]').forEach(function(button, index) {
      button.dataset.style = Reflect.get(serviceLayouts, index)?.[0];
    });
    return layout;
  };
  var MAX_PINNED_ROWS = 12;
  var PINNED_LABELS = {
    collection: "Pinned collection",
    playlist: "Pinned playlist",
    tag: "Pinned tag"
  };
  var orderFeedKeys = function(available, saved) {
    return [...new Set((saved || []).filter(function(key) {
      return available.includes(key);
    }).concat(available))];
  };
  var normalizeFeedOrder = function(available, next) {
    return next.length === available.length && next.every(function(key, i) {
      return key === Reflect.get(available, i);
    }) ? [] : next.slice();
  };
  var focusAfterFeedMove = function(row, trigger) {
    if (!trigger.disabled) {
      trigger.focus();
      return;
    }
    const fallback = Array.from(row.querySelectorAll(".mqx-feed-btn")).find(function(btn) {
      return !btn.disabled;
    });
    fallback?.focus();
  };
  var addFeedControls = function(row, name, onMove, onRemove) {
    const up = el("button", { type: "button", class: "mqx-feed-btn mqx-feed-btn--up", "data-move": "-1", "aria-label": "Move " + name + " up" }, icon("down"));
    const down = el("button", { type: "button", class: "mqx-feed-btn", "data-move": "1", "aria-label": "Move " + name + " down" }, icon("down"));
    up.addEventListener("click", function() {
      onMove(-1, up);
    });
    down.addEventListener("click", function() {
      onMove(1, down);
    });
    const group = el("div", { class: "mqx-feed-move" }, up, down);
    if (onRemove) {
      const remove = el("button", { type: "button", class: "mqx-feed-btn mqx-feed-remove", "aria-label": "Remove pinned row " + name, title: "Remove" }, icon("close"));
      remove.addEventListener("click", onRemove);
      group.append(remove);
    }
    row.insertBefore(group, row.querySelector('[role="switch"]'));
  };
  var renderFeedOrder = function(feeds, rowsByKey, keys, serviceLayout) {
    feeds.textContent = "";
    keys.forEach(function(key, index) {
      const row = rowsByKey.get(key);
      row.querySelector('[data-move="-1"]').disabled = index === 0;
      row.querySelector('[data-move="1"]').disabled = index === keys.length - 1;
      feeds.append(row);
      if (key === "services" && serviceLayout) feeds.append(serviceLayout);
    });
  };
  var syncServiceLayout = function(layout, shown, activeStyle) {
    if (!layout) return;
    layout.hidden = !shown;
    layout.querySelectorAll('[role="radio"]').forEach(function(button) {
      button.setAttribute("aria-checked", String(button.dataset.style === activeStyle));
    });
  };
  var validatePinnedAddition = function(draft, candidate) {
    if (draft.pinnedRows.length >= MAX_PINNED_ROWS) return "You can pin at most " + MAX_PINNED_ROWS + " custom rows.";
    const needle = candidate.value.toLowerCase();
    if (draft.pinnedRows.some(function(existing) {
      return existing.kind === candidate.kind && existing.value.toLowerCase() === needle;
    })) {
      return "This source is already pinned.";
    }
    return null;
  };
  var populateFeedRows = function(ctx) {
    const { draft, deps, feeds, rowsByKey, switches, enabled, availableKeys, serviceLayout, refresh, onMove, onRemovePin } = ctx;
    rowsByKey.clear();
    switches.length = 0;
    const pinnedByKey = new Map(draft.pinnedRows.map(function(pin) {
      return ["pin:" + pin.id, pin];
    }));
    for (const key of availableKeys()) {
      const pin = pinnedByKey.get(key);
      const name = pin ? pin.name : Reflect.get(deps.names, key);
      const desc = pin ? Reflect.get(PINNED_LABELS, pin.kind) : Reflect.get(deps.descriptions, key);
      const row = deps.owner.switchRow(name, desc, enabled(key), function(on) {
        draft.rowsOff = draft.rowsOff.filter(function(rowKey) {
          return rowKey !== key;
        });
        if (!on) draft.rowsOff.push(key);
        if (key === "services" && on && (draft.services || deps.config.serviceStyle || "tiles") === "off") {
          draft.services = deps.config.serviceStyle === "bar" || deps.config.serviceStyle === "rows" ? deps.config.serviceStyle : "tiles";
        }
        refresh();
      });
      row.dataset.feed = key;
      addFeedControls(row, name, function(delta, trigger) {
        onMove(key, delta, trigger);
      }, pin ? function() {
        onRemovePin(pin.id);
      } : void 0);
      switches.push([key, row.querySelector('[role="switch"]')]);
      rowsByKey.set(key, row);
    }
    renderFeedOrder(feeds, rowsByKey, orderFeedKeys(availableKeys(), draft.rowsOrder), serviceLayout);
  };
  function createFeedsSection(draft, deps) {
    const { owner, config } = deps;
    const style = function() {
      return draft.services || config.serviceStyle || "tiles";
    };
    const availableKeys = function() {
      return config.rows.concat(draft.pinnedRows.map(function(pin) {
        return "pin:" + pin.id;
      }));
    };
    const enabled = function(key) {
      return !draft.rowsOff.includes(key) && (key !== "services" || style() !== "off");
    };
    const feeds = el("div", { class: "mqx-feeds", role: "group", "aria-label": "Feeds" });
    const rowsByKey = /* @__PURE__ */ new Map(), switches = [];
    const serviceLayout = config.rows.includes("services") ? createServiceLayout(draft, owner, style()) : void 0;
    const refresh = function() {
      switches.forEach(function([key, button]) {
        button.setAttribute("aria-checked", String(enabled(key)));
      });
      syncServiceLayout(serviceLayout, enabled("services"), style());
      section._refresh();
    };
    const syncOrder = function() {
      renderFeedOrder(feeds, rowsByKey, orderFeedKeys(availableKeys(), draft.rowsOrder), serviceLayout);
    };
    const onMove = function(key, delta, trigger) {
      const avail = availableKeys(), keys = orderFeedKeys(avail, draft.rowsOrder), from = keys.indexOf(key), to = from + delta;
      if (from < 0 || to < 0 || to >= keys.length) return;
      const focused = document.activeElement === trigger;
      keys.splice(to, 0, ...keys.splice(from, 1));
      draft.rowsOrder = normalizeFeedOrder(avail, keys);
      syncOrder();
      refresh();
      if (focused) focusAfterFeedMove(rowsByKey.get(key), trigger);
    };
    const rebuild = function() {
      populateFeedRows({ draft, deps, feeds, rowsByKey, switches, enabled, availableKeys, serviceLayout, refresh, onMove, onRemovePin });
    };
    const onRemovePin = function(id) {
      const key = "pin:" + id, avail = availableKeys(), remaining = avail.filter(function(entry) {
        return entry !== key;
      });
      draft.pinnedRows = draft.pinnedRows.filter(function(pin) {
        return pin.id !== id;
      });
      draft.rowsOff = draft.rowsOff.filter(function(entry) {
        return entry !== key;
      });
      draft.rowsOrder = normalizeFeedOrder(remaining, orderFeedKeys(avail, draft.rowsOrder).filter(function(entry) {
        return entry !== key;
      }));
      rebuild();
      refresh();
    };
    const pinEditor = createPinnedRowEditor({
      signal: deps.signal,
      isCurrent: deps.isCurrent,
      getTarget: deps.pinTarget,
      onAdd(candidate) {
        const err = validatePinnedAddition(draft, candidate);
        if (err) return err;
        const id = buildPinnedRowId(candidate.kind, candidate.value, new Set(draft.pinnedRows.map(function(pin) {
          return pin.id;
        })));
        draft.pinnedRows.push({ ...candidate, id });
        if (draft.rowsOrder.length) draft.rowsOrder.push("pin:" + id);
        rebuild();
        refresh();
        return null;
      }
    });
    const reset = el("button", { type: "button", class: "mqx-link", text: "Reset to defaults", "aria-label": "Reset feeds to defaults" });
    reset.addEventListener("click", function() {
      draft.rowsOff = [];
      draft.rowsOrder = [];
      draft.pinnedRows = [];
      draft.services = null;
      pinEditor.close();
      rebuild();
      refresh();
    });
    const section = owner.section("feeds", "stack", "Feeds", function() {
      const all = availableKeys();
      return all.filter(enabled).length + " of " + all.length + " shown";
    }, [feeds, el("div", { class: "mqx-feed-actions" }, pinEditor.openButton, reset), pinEditor.editor], false);
    rebuild();
    return { section, refresh };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/sections/libraries.ts
  function createLibrariesSection(draft, deps) {
    const { owner, views, settings, feedLibraries, markEdited } = deps;
    const hiddenNow = function() {
      return (draft.libsHidden || settings.defaultHidden || []).map(norm);
    };
    const controls = [
      owner.switchRow("Velvetfin libraries", "Use Velvetfin’s grid, sort and filter controls on video library pages. Off uses classic Jellyfin.", draft.libraryBrowse !== "off", function(on) {
        draft.libraryBrowse = on ? "on" : "off";
        section._refresh();
      }),
      owner.switchRow("Infinite scroll", "Load more titles automatically as you scroll. Off shows page buttons instead.", draft.infiniteScroll !== "off", function(on) {
        draft.infiniteScroll = on ? "on" : "off";
        section._refresh();
      }),
      owner.segmented("Card titles", [["off", "Off"], ["browse", "Libraries & Browse"], ["all", "Everywhere"]], draft.cardTitles, function(value) {
        draft.cardTitles = value;
        section._refresh();
      }),
      owner.segmented("Artwork fit", [["cover", "Fill frame"], ["contain", "Fit full"]], draft.artFit, function(value) {
        draft.artFit = value;
        section._refresh();
      }),
      owner.switchRow("Watched badges", "Show watched checkmarks and unwatched episode counts on cards.", draft.cardBadges !== "off", function(on) {
        draft.cardBadges = on ? "on" : "off";
        section._refresh();
      })
    ];
    if (feedLibraries && views.length) {
      const libraryChips = owner.chips(
        "Libraries",
        views.map(function(view) {
          return { key: norm(view.Id), name: view.Name };
        }),
        function(key) {
          return !hiddenNow().includes(key);
        },
        function(key, on) {
          markEdited();
          const hidden = hiddenNow().filter(function(id) {
            return id !== key;
          });
          if (!on) hidden.push(key);
          draft.libsHidden = hidden;
          section._refresh();
        }
      );
      const reset = el("button", { type: "button", class: "mqx-link", text: "Reset to default" });
      reset.addEventListener("click", function() {
        draft.libsHidden = null;
        const hidden = (settings.defaultHidden || []).map(norm);
        libraryChips.querySelectorAll(".mqx-chip").forEach(function(chip, index) {
          const view = Reflect.get(views, index);
          chip.setAttribute("aria-pressed", String(!hidden.includes(norm(view.Id))));
        });
        section._refresh();
      });
      controls.push(el("p", { class: "mqx-hint", text: "Turned-off libraries leave every feed except Your Libraries." }), libraryChips, reset);
    }
    const section = owner.section("libraries", "stack", "Libraries", function() {
      if (feedLibraries && views.length) {
        const hidden = hiddenNow();
        const shown = views.filter(function(view) {
          return !hidden.includes(norm(view.Id));
        }).length;
        return shown + " of " + views.length + " in your feeds";
      }
      return (draft.libraryBrowse === "off" ? "Classic libraries" : "Velvetfin libraries") + " · " + (draft.infiniteScroll === "off" ? "Pages" : "Infinite scroll");
    }, controls, false);
    return section;
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/sections/look-presets.ts
  var ACCENTS = [["Cinema red", "#e50914"], ["Studio silver", "#d6d8de"], ["Ocean", "#0a84ff"], ["Lagoon", "#2ec4b6"], ["Orchid", "#bf5af2"], ["Ember", "#ff8a00"]];
  var CUSTOMIZE_BACKGROUNDS = {
    graphite: { name: "Graphite", bg: [11, 12, 15], raised: [27, 28, 34] },
    oled: { name: "OLED black", bg: [0, 0, 0], raised: [20, 20, 23] },
    midnight: { name: "Midnight", bg: [8, 12, 24], raised: [22, 29, 48] }
  };
  var LOOK_MOODS = [
    { key: "cinema", label: "Cinema", accent: "#e50914", background: "graphite", play: "white", radius: 14, blur: 24 },
    { key: "oled-noir", label: "OLED Noir", accent: "#d6d8de", background: "oled", play: "white", radius: 12, blur: 18 },
    { key: "midnight-glass", label: "Midnight Glass", accent: "#0a84ff", background: "midnight", play: "accent", radius: 18, blur: 32 },
    { key: "nordic-frost", label: "Nordic Frost", accent: "#2ec4b6", background: "graphite", play: "white", radius: 16, blur: 28 },
    { key: "velvet-orchid", label: "Velvet Orchid", accent: "#bf5af2", background: "midnight", play: "accent", radius: 16, blur: 26 }
  ];

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/sections/look.ts
  var currentLook = function(draft, deps) {
    return Object.assign({}, deps.config.look, draft.look || {});
  };
  var accentControl = function(draft, deps, set) {
    const swatches = el("div", { class: "mqx-swatches", role: "radiogroup", "aria-label": "Accent colour" });
    const custom = el("input", { type: "color", class: "mqx-color", value: currentLook(draft, deps).accent, "aria-label": "Custom accent colour" });
    const paint = function() {
      const accent = currentLook(draft, deps).accent.toLowerCase();
      swatches.querySelectorAll(".mqx-swatch").forEach(function(swatch) {
        swatch.setAttribute("aria-checked", String(swatch.dataset.hex === accent));
      });
      custom.value = accent;
    };
    for (const [label, hex] of deps.accents) {
      const style = { background: hex };
      const swatch = el("button", {
        type: "button",
        class: "mqx-swatch",
        role: "radio",
        "data-hex": hex,
        title: label,
        "aria-label": label,
        style
      });
      swatch.addEventListener("click", function() {
        set({ accent: hex });
        paint();
      });
      swatches.append(swatch);
    }
    custom.addEventListener("input", function() {
      set({ accent: custom.value });
      paint();
    });
    swatches.append(custom);
    return { control: el("div", { class: "mqx-field" }, el("span", { class: "mqx-label", text: "Accent colour" }), swatches), paint };
  };
  var syncSegmented = function(field, options, value) {
    const selected = options.findIndex(function([key]) {
      return key === value;
    });
    field.querySelectorAll("button").forEach(function(button, index) {
      button.setAttribute("aria-checked", String(index === selected));
    });
  };
  var syncSlider = function(field, value, unit) {
    const input = field.querySelector("input");
    const out = field.querySelector("output");
    if (input) input.value = String(value);
    if (out) out.textContent = value + unit;
  };
  var moodControl = function(draft, deps, applyMood) {
    const group = el("div", { class: "mqx-moods", role: "radiogroup", "aria-label": "Mood" });
    const entries = [];
    const paintMoods = function() {
      const cur = currentLook(draft, deps);
      const accent = cur.accent.toLowerCase();
      entries.forEach(function({ button, mood }) {
        const match = mood.accent === accent && mood.background === cur.background && mood.play === cur.play && mood.radius === cur.radius && mood.blur === cur.blur;
        button.setAttribute("aria-checked", String(match));
      });
    };
    for (const mood of LOOK_MOODS) {
      const style = { background: mood.accent };
      const button = el(
        "button",
        { type: "button", class: "mqx-mood", role: "radio", "data-mood": mood.key },
        el("span", { class: "mqx-mood-dot", style }),
        el("span", { text: mood.label })
      );
      button.addEventListener("click", function() {
        applyMood({ accent: mood.accent, background: mood.background, play: mood.play, radius: mood.radius, blur: mood.blur });
      });
      entries.push({ button, mood });
      group.append(button);
    }
    return { control: el("div", { class: "mqx-field" }, el("span", { class: "mqx-label", text: "Mood" }), group), paintMoods };
  };
  var appearanceControls = function(draft, deps, preview) {
    const { owner, backgrounds, config, saveReset } = deps;
    let paintMoods = function() {
    };
    const set = function(patch) {
      draft.look = Object.assign({}, draft.look || {}, patch);
      paintMoods();
      preview();
    };
    const { control, paint } = accentControl(draft, deps, set);
    const backgroundChoices = Object.entries(backgrounds).map(function([key, value]) {
      return [key, value.name];
    });
    const playChoices = [["white", "White"], ["accent", "Accent"]];
    const background = owner.segmented("Background", backgroundChoices, currentLook(draft, deps).background, function(value) {
      set({ background: value });
    });
    const play = owner.segmented("Play button", playChoices, currentLook(draft, deps).play, function(value) {
      set({ play: value });
    });
    const cornerRange = config.ranges?.cornerRadius || SETTINGS_SCHEMA.ranges.cornerRadius;
    const blurRange = config.ranges?.glassBlur || SETTINGS_SCHEMA.ranges.glassBlur;
    const corners = owner.slider(
      "Card corners",
      cornerRange.min,
      cornerRange.max,
      currentLook(draft, deps).radius,
      "px",
      function(value) {
        set({ radius: value });
      }
    );
    const blur = owner.slider(
      "Glass blur",
      blurRange.min,
      blurRange.max,
      currentLook(draft, deps).blur,
      "px",
      function(value) {
        set({ blur: value });
      }
    );
    const mood = moodControl(draft, deps, function(values) {
      draft.look = Object.assign({}, draft.look || {}, values);
      paint();
      syncSegmented(background, backgroundChoices, values.background);
      syncSegmented(play, playChoices, values.play);
      syncSlider(corners, values.radius, "px");
      syncSlider(blur, values.blur, "px");
      paintMoods();
      preview();
    });
    paintMoods = mood.paintMoods;
    const reset = el("button", { type: "button", class: "mqx-link", text: "Reset look to default" });
    reset.addEventListener("click", function() {
      draft.look = null;
      preview();
      saveReset();
    });
    paint();
    paintMoods();
    return [mood.control, control, background, play, corners, blur, reset];
  };
  var lookSummary = function(draft, deps) {
    if (draft.theme === "off") return "Standard Jellyfin";
    const accent = draft.look && draft.look.accent || deps.config.look.accent;
    const preset = deps.accents.find(function([, hex]) {
      return hex === String(accent).toLowerCase();
    });
    return (preset ? preset[0] : "Custom colour") + (draft.look ? "" : " (default)");
  };
  function createLookSection(draft, deps) {
    const { owner, config, prefs, refreshSizeControls } = deps;
    const controls = [];
    if (config.userThemeOptOut) {
      controls.push(owner.switchRow("Velvetfin look", "Off uses Jellyfin’s standard colours.", draft.theme !== "off", function(on) {
        draft.theme = on ? "on" : "off";
        prefs.apply();
        refreshSizeControls();
      }));
    }
    const preview = function() {
      prefs.apply();
      section._refresh();
    };
    if (config.userLook) controls.push(...appearanceControls(draft, deps, preview));
    const section = owner.section("look", "palette", "Look", function() {
      return lookSummary(draft, deps);
    }, controls, false);
    return section;
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/service-editor.ts
  var editorControls = function() {
    return {
      serviceList: el("div", { class: "mqx-service-list" }),
      customList: el("div", { class: "mqx-service-list" }),
      editor: el("div", { class: "mqx-service-editor", hidden: true }),
      nameInput: el("input", { type: "text", class: "mqx-service-input", "aria-label": "Service name" }),
      aliasInput: el("textarea", { rows: "3", class: "mqx-service-input", "aria-label": "Matching metadata names" }),
      searchInput: el("input", { type: "search", class: "mqx-service-input", "aria-label": "Search detected metadata", placeholder: "Search detected names" }),
      detected: el("select", { class: "mqx-select mqx-service-select", size: "5", "aria-label": "Detected metadata names", hidden: true }),
      status: el("p", { class: "mqx-hint", role: "status", "aria-live": "polite" }),
      error: el("p", { class: "mqx-hint mqx-service-error", role: "alert", tabindex: "-1", hidden: true }),
      find: el("button", { type: "button", class: "mqx-link", text: "Find detected names" }),
      addMatch: el("button", { type: "button", class: "mqx-link", text: "Add selected match", hidden: true }),
      saveGroup: el("button", { type: "button", class: "mqx-link", text: "Save service" }),
      cancelGroup: el("button", { type: "button", class: "mqx-link", text: "Cancel" }),
      addGroup: el("button", { type: "button", class: "mqx-link", text: "Add service" })
    };
  };
  var discoveryChoices = function(result, validation) {
    const byName = /* @__PURE__ */ new Map();
    const sources = [["studios", "Studio/network"], ["tags", "Tag"]];
    for (const [field, label] of sources) {
      const value = result && Reflect.get(Object(result), field);
      const list = Array.isArray(value) ? value : [];
      for (const raw of list) {
        const name = validation.serviceText(raw), key = name.toLowerCase();
        if (!name || name.length > validation.SERVICE_TEXT_LIMIT) continue;
        if (!byName.has(key)) byName.set(key, { name, sources: [] });
        const entry = byName.get(key);
        if (!entry.sources.includes(label)) entry.sources.push(label);
      }
    }
    return Array.from(byName.values()).sort(function(a, b) {
      return a.name.localeCompare(b.name, void 0, { sensitivity: "base" });
    });
  };
  var resultLabel = function(length) {
    if (!length) return "No matching names found.";
    if (length > 100) return "Showing 100 of " + length + " detected names.";
    return length + (length === 1 ? " detected name." : " detected names.");
  };
  var readAliases = function(control, validation) {
    return control.value.split(/\r?\n/).map(validation.serviceText).filter(Boolean);
  };
  var serviceDefinition = function(groups, id) {
    return Reflect.get(groups.custom, id);
  };
  var bindDiscovery = function(c, deps, showError) {
    const { find, status, editor, searchInput, detected, addMatch, aliasInput, nameInput } = c;
    const { owner, services, validation, isCurrent } = deps;
    let choices = [], pending = null;
    const render = function() {
      const query = validation.serviceText(searchInput.value).toLowerCase();
      const matches = choices.filter(function(entry) {
        return entry.name.toLowerCase().includes(query);
      });
      detected.textContent = "";
      for (const entry of matches.slice(0, 100)) {
        detected.append(el("option", { value: entry.name, text: entry.name + " (" + entry.sources.join(" / ") + ")" }));
      }
      detected.hidden = !matches.length;
      addMatch.hidden = !matches.length;
      status.textContent = resultLabel(matches.length);
    };
    searchInput.addEventListener("input", function() {
      if (choices.length) render();
    });
    const discover = async function() {
      pending?.abort();
      const request = pending = createViewLifetime(deps.signal);
      const current = function() {
        return !request.signal.aborted && isCurrent() && owner.open;
      };
      find.disabled = true;
      status.textContent = "Loading detected names…";
      showError("");
      try {
        const result = await services.discover({ force: find.textContent === "Refresh detected names", signal: request.signal });
        if (!current() || editor.hidden) return;
        choices = discoveryChoices(result, validation);
        render();
        find.textContent = "Refresh detected names";
      } catch {
        if (!current() || editor.hidden) return;
        choices = [];
        detected.hidden = true;
        addMatch.hidden = true;
        status.textContent = "Detected names are unavailable. Retry to load them.";
        find.textContent = "Retry detected names";
      } finally {
        if (current()) find.disabled = false;
        if (pending === request) pending = null;
        request.abort();
      }
    };
    find.addEventListener("click", function() {
      void discover();
    });
    addMatch.addEventListener("click", function() {
      const name = validation.serviceText(detected.value);
      if (!name) return;
      const aliases = readAliases(aliasInput, validation);
      if (aliases.some(function(alias) {
        return alias.toLowerCase() === name.toLowerCase();
      })) {
        showError("The selected name is already listed.");
        return;
      }
      if (aliases.length >= validation.SERVICE_ALIAS_LIMIT) {
        showError("A service can have at most " + validation.SERVICE_ALIAS_LIMIT + " matching names.");
        return;
      }
      aliases.push(name);
      aliasInput.value = aliases.join("\n");
      if (!validation.serviceText(nameInput.value)) nameInput.value = name;
      showError("");
    });
    return {
      invalidate() {
        pending?.abort();
        pending = null;
        find.disabled = false;
      },
      clear() {
        searchInput.value = "";
        choices = [];
        detected.hidden = true;
        addMatch.hidden = true;
        status.textContent = "";
        find.textContent = "Find detected names";
      }
    };
  };
  var validatedAliases = function(c, validation, showError) {
    const name = validation.serviceText(c.nameInput.value), raw = readAliases(c.aliasInput, validation);
    if (!name || name.length > validation.SERVICE_TEXT_LIMIT) {
      showError("Enter a service name of at most " + validation.SERVICE_TEXT_LIMIT + " characters.");
      return null;
    }
    if (raw.some(function(value) {
      return value.length > validation.SERVICE_TEXT_LIMIT;
    })) {
      showError("Matching names must be at most " + validation.SERVICE_TEXT_LIMIT + " characters.");
      return null;
    }
    const aliases = raw.length ? raw : [name], unique = new Set(aliases.map(function(alias) {
      return alias.toLowerCase();
    }));
    if (unique.size > validation.SERVICE_ALIAS_LIMIT) {
      showError("A service can have at most " + validation.SERVICE_ALIAS_LIMIT + " matching names.");
      return null;
    }
    try {
      validation.serviceGroups.validate({ custom: { draft: { name } } });
    } catch (err) {
      if (!(err instanceof validation.ServiceValidationError)) throw err;
      showError("A service with this name already exists.");
      return null;
    }
    return { name, aliases };
  };
  var newId = function(groups, deps, showError) {
    if (Object.keys(groups.custom).length >= deps.validation.SERVICE_GROUP_LIMIT) {
      showError("A maximum of " + deps.validation.SERVICE_GROUP_LIMIT + " custom services is supported.");
      return null;
    }
    const bytes = new Uint8Array(16);
    try {
      window.crypto.getRandomValues(bytes);
    } catch {
      showError("A service could not be created. Try again.");
      return null;
    }
    const id = "custom-" + Array.from(bytes, function(byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
    if (Object.prototype.hasOwnProperty.call(groups.custom, id)) {
      showError("A service could not be created. Try again.");
      return null;
    }
    return id;
  };
  var mountEditorControls = function(c) {
    const { editor, nameInput, aliasInput, find, searchInput, detected, addMatch, status, error, saveGroup, cancelGroup } = c;
    editor.append(
      el("label", { class: "mqx-field" }, el("span", { class: "mqx-label", text: "Service name" }), nameInput),
      el("label", { class: "mqx-field" }, el("span", { class: "mqx-label", text: "Matching names, one per line" }), aliasInput),
      el("p", { class: "mqx-hint", text: "Names match studios, networks or tags exactly. An empty list uses the service name." }),
      find,
      searchInput,
      detected,
      addMatch,
      status,
      error,
      el("div", { class: "mqx-service-actions" }, saveGroup, cancelGroup)
    );
  };
  var focusServiceRow = function(c, section, id, isCurrent) {
    const row = Array.from(c.customList.children).find(function(node) {
      return node.getAttribute("data-service-id") === id;
    });
    const target = row?.querySelector('button[aria-label^="Edit service"]') || !c.addGroup.disabled && c.addGroup || section.querySelector(".mqx-sec-head");
    if (target?.isConnected && isCurrent()) target.focus();
  };
  var prepareChanges = function(c, section) {
    if (c.editor.hidden) return true;
    c.saveGroup.click();
    if (c.error.hidden) return true;
    if (section.querySelector(".mqx-sec-body").hidden) section.querySelector(".mqx-sec-head").click();
    if (c.error.scrollIntoView) c.error.scrollIntoView({ block: "nearest" });
    c.error.focus();
    return false;
  };
  var renderServiceRows = function(groups, c, deps, callbacks) {
    c.customList.textContent = "";
    for (const id of deps.validation.serviceCustomOrder(groups.custom, groups.order)) {
      const item = serviceDefinition(groups, id);
      const toggle = deps.owner.switchRow("Show " + item.name, item.aliases.join(", "), !callbacks.hidden(id), function(on) {
        callbacks.setHidden(id, on);
      });
      const edit = el("button", { type: "button", class: "mqx-link", "aria-label": "Edit service " + item.name, onclick: function() {
        callbacks.open(id);
      } }, "Edit");
      const remove = el("button", { type: "button", class: "mqx-link", "aria-label": "Remove service " + item.name, onclick: function() {
        callbacks.remove(id);
      } }, "Remove");
      c.customList.append(el("div", { class: "mqx-service-group", "data-service-id": id }, toggle, el("div", { class: "mqx-service-actions" }, edit, remove)));
    }
    c.addGroup.disabled = Object.keys(groups.custom).length >= deps.validation.SERVICE_GROUP_LIMIT;
  };
  var bindEditor = function(v, c, deps) {
    const { editor, nameInput, aliasInput, customList, saveGroup, cancelGroup, addGroup } = c;
    const { validation, owner, isCurrent } = deps;
    let editing = null, editorOpener = null, section;
    const showError = function(message) {
      c.error.textContent = message;
      c.error.hidden = !message;
    };
    const discovery = bindDiscovery(c, deps, showError);
    const closeEditor = function() {
      discovery.invalidate();
      editor.hidden = true;
      editing = null;
      showError("");
    };
    const openEditor = function(id) {
      discovery.invalidate();
      editing = id;
      editorOpener = document.activeElement;
      const item = id ? serviceDefinition(v.serviceGroups, id) : null;
      nameInput.value = item ? item.name : "";
      aliasInput.value = item ? item.aliases.join("\n") : "";
      discovery.clear();
      showError("");
      editor.hidden = false;
      nameInput.focus();
    };
    const hidden = function(id) {
      return v.serviceGroups.hidden.includes(id);
    };
    const setHidden = function(id, on) {
      v.serviceGroups.hidden = v.serviceGroups.hidden.filter(function(key) {
        return key !== id;
      });
      if (!on) v.serviceGroups.hidden.push(id);
      section._refresh();
    };
    const focus = function(id) {
      return focusServiceRow(c, section, id, isCurrent);
    };
    const rerender = function() {
      renderServiceRows(v.serviceGroups, c, deps, { hidden, setHidden, open: openEditor, remove });
      section._refresh();
    };
    const remove = function(id) {
      const focused = customList.contains(document.activeElement) || editing === id && editor.contains(document.activeElement);
      const ids = validation.serviceCustomOrder(v.serviceGroups.custom, v.serviceGroups.order), index = ids.indexOf(id);
      Reflect.deleteProperty(v.serviceGroups.custom, id);
      v.serviceGroups.hidden = v.serviceGroups.hidden.filter(function(key) {
        return key !== id;
      });
      v.serviceGroups.order = ids.filter(function(key) {
        return key !== id;
      });
      if (editing === id) closeEditor();
      rerender();
      if (focused) focus(ids[index + 1] || ids[index - 1]);
    };
    for (const item of deps.builtins) c.serviceList.append(owner.switchRow("Show " + item.name, null, !hidden(item.key), function(on) {
      setHidden(item.key, on);
    }));
    addGroup.addEventListener("click", function() {
      openEditor(null);
    });
    cancelGroup.addEventListener("click", function() {
      const focused = editor.contains(document.activeElement), target = editorOpener;
      closeEditor();
      if (focused && target?.isConnected && !target.disabled && isCurrent()) target.focus();
      else if (focused) focus(null);
    });
    saveGroup.addEventListener("click", function() {
      const definition = validatedAliases(c, validation, showError);
      if (!definition) return;
      const id = editing || newId(v.serviceGroups, deps, showError);
      if (!id) return;
      const focused = editor.contains(document.activeElement) || customList.contains(document.activeElement);
      const order = validation.serviceCustomOrder(v.serviceGroups.custom, v.serviceGroups.order);
      Reflect.set(v.serviceGroups.custom, id, validation.cleanServiceDefinition(definition));
      if (!order.includes(id)) order.push(id);
      v.serviceGroups.order = order;
      closeEditor();
      rerender();
      if (focused) focus(id);
    });
    return {
      start(mounted) {
        section = mounted;
        renderServiceRows(v.serviceGroups, c, deps, { hidden, setHidden, open: openEditor, remove });
      }
    };
  };
  function createServiceEditor(draft, deps) {
    const c = editorControls(), editor = bindEditor(draft, c, deps);
    mountEditorControls(c);
    const section = deps.owner.section("service-groups", "stack", "Streaming services", function() {
      const total = deps.validation.SERVICE_BUILTIN_KEYS.length + Object.keys(draft.serviceGroups.custom).length;
      return total - draft.serviceGroups.hidden.length + " of " + total + " shown";
    }, [
      el("p", { class: "mqx-hint", text: "Choose built-in services or add names from library metadata." }),
      c.serviceList,
      el("p", { class: "mqx-label", text: "Custom services" }),
      c.customList,
      c.addGroup,
      c.editor
    ], false);
    return { section, render: function() {
      editor.start(section);
    }, prepareChanges: function() {
      return prepareChanges(c, section);
    } };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/sections/index.ts
  function createCustomizeSections(draft, deps) {
    const { owner, config, views, isCurrent, saveReset, settings, services, validation, builtins, prefs, featuredChoices, rowNames, rowDescriptions } = deps;
    const sections = [];
    let librariesEdited = false;
    let prepareServiceChanges = function() {
      return true;
    };
    const refreshSizeControls = function() {
      cardSizesSection.refresh();
    };
    if (config.home) {
      sections.push(createHomeSection(draft, { owner, config, featuredChoices, refreshSizeControls }));
      const feedSection = createFeedsSection(draft, {
        owner,
        config,
        names: rowNames,
        descriptions: rowDescriptions,
        signal: deps.signal,
        isCurrent,
        pinTarget: deps.pinTarget || function() {
          return { client: null, uid: "" };
        }
      });
      sections.push(feedSection.section);
      feedSection.refresh();
    }
    if (config.home && config.rows.includes("services")) {
      const serviceEditor = createServiceEditor(draft, { owner, isCurrent, services, signal: deps.signal, builtins: builtins(), validation });
      sections.push(serviceEditor.section);
      serviceEditor.render();
      prepareServiceChanges = serviceEditor.prepareChanges;
    }
    if (config.home && views.length || config.theme) {
      sections.push(createLibrariesSection(draft, { owner, views, settings, feedLibraries: config.home && views.length > 0, markEdited() {
        librariesEdited = true;
      } }));
    }
    const cardSizesSection = createCardSizesSection(draft, { owner, config });
    refreshSizeControls();
    sections.push(cardSizesSection.section);
    if (config.theme && (config.userThemeOptOut || config.userLook)) {
      const { accents, backgrounds } = deps;
      sections.push(createLookSection(draft, { owner, config, prefs, accents, backgrounds, refreshSizeControls, saveReset }));
    }
    return { sections, prepareServiceChanges, librariesEdited: function() {
      return librariesEdited;
    } };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/controller.ts
  async function waitForPanelBack(history, parent, reset) {
    if (reset?.aborted) return false;
    const route = watchPanelRoute(function() {
      return route.close();
    }, parent);
    reset?.addEventListener("abort", route.close, { once: true });
    try {
      await history.wait(route.signal);
      return route.current();
    } finally {
      reset?.removeEventListener("abort", route.close);
      route.close();
    }
  }
  var validateServices = function(draft, validation) {
    try {
      validation.serviceGroups.validate(draft.serviceGroups);
      return null;
    } catch (error) {
      if (!(error instanceof validation.ServiceValidationError)) throw error;
      return error.message;
    }
  };
  var mountPanel = function(deps, current) {
    const { history, data, prefs, settings, sizeKeys, validation, reopen, clearStalePreview, invalidateServiceViews, refreshHome } = deps;
    const { owner, actor, preferenceScope, views } = current;
    const session = deps.sessionSignal(actor);
    const isCurrentActor = function() {
      return !session.aborted && data.sessionLifetime.isActive(actor);
    };
    const isCurrent = function() {
      return !session.aborted && current.isCurrent();
    };
    const before = JSON.stringify(prefs.values);
    const draft = JSON.parse(before);
    const lookPreview = { scope: preferenceScope, values: draft };
    const lifetime = createViewLifetime(session);
    const sectionState = createCustomizeSections(draft, {
      ...deps,
      owner,
      views,
      isCurrent,
      signal: lifetime.signal,
      pinTarget: function() {
        return { client: resolveAdminClient(preferenceScope), uid: typeof deps.userId() === "string" ? deps.userId() : "" };
      },
      saveReset() {
        reset.start();
        panel.done.click();
      }
    });
    const panel = createCustomizePanel(sectionState.sections, {
      owner,
      history,
      isCurrent,
      applyPreview() {
        prefs.lookPreview = lookPreview;
      },
      retireDraft() {
        lifetime.signal.removeEventListener("abort", retirePanel);
        lifetime.abort();
        if (prefs.lookPreview === lookPreview) prefs.lookPreview = null;
      },
      clearStalePreview,
      applyPreferences() {
        prefs.apply();
      }
    });
    const retirePanel = function() {
      panel.close();
    };
    const reset = createResetReopen({ owner, isCurrentActor, reopen, session });
    const save = createCustomizeSaveController({
      panel: panel.panel,
      done: panel.done,
      saveError: panel.saveError,
      pendingClose: panel.pendingClose,
      reset,
      isCurrent,
      isCurrentActor,
      closed: panel.closed,
      close: panel.close,
      prefs,
      prepareServiceChanges: sectionState.prepareServiceChanges,
      collectChanges() {
        return collectCustomizeChanges(before, draft, { defaultHidden: settings.defaultHidden, librariesEdited: sectionState.librariesEdited(), sizeKeys });
      },
      validateServices() {
        return validateServices(draft, validation);
      },
      invalidateServiceViews,
      refreshHome
    });
    lifetime.signal.addEventListener("abort", retirePanel, { once: true });
    panel.mount(save);
  };
  var loadAndMount = async function(deps, current, allowed, signal) {
    const { prefs, settings, visibility } = deps;
    const { owner, actor } = current;
    const stillAllowed = function() {
      return current.isCurrent() && (!allowed || allowed());
    };
    let mounted = false;
    try {
      await waitForSession(prefs.load(true), signal);
      if (!stillAllowed()) return;
      await waitForSession(settings.load(), signal);
      if (!stillAllowed()) return;
      const views = await waitForSession(visibility.feedViews().catch(function() {
        return [];
      }), signal);
      if (!stillAllowed()) return;
      mountPanel(deps, { ...current, views });
      mounted = true;
    } catch (error) {
      if (!signal?.aborted) throw error;
    } finally {
      if (!mounted && owner.actor === actor) owner.open = false;
    }
  };
  var loadInRoute = function(deps, current, allowed, signal) {
    if (signal) return loadAndMount(deps, current, allowed, signal);
    const { owner } = current;
    const release = function() {
      route.signal.removeEventListener("abort", release);
      route.close();
      if (owner.dismiss === release) {
        owner.dismiss = null;
        owner.open = false;
      }
    };
    const route = watchPanelRoute(release, deps.sessionSignal(current.actor));
    owner.dismiss = release;
    route.signal.addEventListener("abort", release, { once: true });
    const stillAllowed = function() {
      return route.current() && (!allowed || allowed());
    };
    return loadAndMount(deps, current, stillAllowed, route.signal).finally(release);
  };
  var startInlineAdmin = function(deps, owner, target, rawUid, signal) {
    const actor = deps.data.scope(), preferenceScope = deps.prefs.scope(), session = signal || deps.sessionSignal(actor);
    const isCurrent = function() {
      return deps.data.sessionLifetime.isActive(actor) && deps.prefs.sessionLifetime.isActive(preferenceScope);
    };
    if (target.kind === "serviceLogos") {
      return mountInlineServiceLogos({
        host: target.host,
        preferenceScope,
        session,
        isCurrent,
        builtins: deps.builtins,
        services: deps.services,
        invalidateServiceViews: deps.invalidateServiceViews,
        refreshHome: deps.refreshHome
      });
    }
    return mountInlineAdminUsers({
      host: target.host,
      selfUid: typeof rawUid === "string" ? rawUid : "",
      preferenceScope,
      session,
      isCurrent,
      validateServices: function(targetDraft) {
        return validateServices(targetDraft, deps.validation);
      },
      buildSections: createCustomizeSections,
      diffChanges: collectCustomizeChanges,
      sectionDeps: { ...deps, owner },
      prefs: deps.prefs,
      sizeKeys: deps.sizeKeys,
      invalidateServiceViews: deps.invalidateServiceViews,
      refreshHome: deps.refreshHome
    });
  };
  var settlePanelBack = async function(deps, signal) {
    const requestedBy = deps.data.scope(), requestedAt = location.href;
    const session = deps.sessionSignal(requestedBy);
    return await waitForPanelBack(deps.history, session, signal) && !session.aborted && deps.data.sessionLifetime.isActive(requestedBy) && location.href === requestedAt;
  };
  function createCustomizeController(deps) {
    const { history, userId, data, prefs } = deps;
    const showPending = function(actor) {
      ensureStylesheet("customize.css", "velvetfin-customize");
      const session = deps.sessionSignal(actor);
      showPendingCustomize({
        owner: this,
        history,
        session,
        isCurrentActor: function() {
          return !session.aborted && data.sessionLifetime.isActive(actor);
        },
        pendingForActor: function() {
          return prefs.pendingFor(actor);
        }
      });
    };
    const show = async function(allowed, signal) {
      var _this = this;
      if (allowed && !allowed()) return;
      const inlineTarget = allowed ? null : consumeDashboardAdminInline();
      if (!inlineTarget && history.pending) {
        if (await settlePanelBack(deps, signal)) return this.show(allowed, signal);
        return;
      }
      const rawUid = userId();
      if (!rawUid) return;
      ensureStylesheet("customize.css", "velvetfin-customize");
      if (inlineTarget) return startInlineAdmin(deps, this, inlineTarget, rawUid, signal);
      if (this.open && (!this.actor || data.sessionLifetime.isActive(this.actor))) return;
      if (this.open) this.dismiss?.();
      if (!allowed) this.retireResetReopen?.();
      const actor = data.scope(), preferenceScope = prefs.scope();
      const isCurrent = function() {
        return _this.actor === actor && data.sessionLifetime.isActive(actor) && prefs.sessionLifetime.isActive(preferenceScope);
      };
      this.actor = actor;
      this.open = true;
      if (prefs.pendingFor(actor)) {
        this.showPending(actor);
        return;
      }
      return loadInRoute(deps, { owner: this, actor, preferenceScope, isCurrent }, allowed, signal);
    };
    return { show, showPending };
  }

  // velvetfin-chunk-host:storage/browser-storage.ts
  function storageGet() {
    return window.__velvetfinChunks.host.storageGet.apply(this, arguments);
  }
  function storageSet() {
    return window.__velvetfinChunks.host.storageSet.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/customize/controls.ts
  var nextCustomizeHint = 0;
  function sectionOpen(key, fallback) {
    const value = storageGet("velvetfin:section:" + key);
    return value === null ? fallback : value === "1";
  }
  function customizeSection(key, iconName, title, summary, bodyChildren, openByDefault) {
    var _this = this;
    const isOpen = this.sectionOpen(key, openByDefault);
    const bodyId = (this.sectionIdPrefix || "mqx-sec-") + key;
    const body = el("div", { class: "mqx-sec-body", id: bodyId, hidden: !isOpen }, bodyChildren);
    const summaryNode = el("span", { class: "mqx-sec-summary", text: summary() });
    const head = el(
      "button",
      { type: "button", class: "mqx-sec-head", "aria-expanded": String(isOpen), "aria-controls": bodyId },
      el("span", { class: "mqx-sec-icon" }, icon(iconName)),
      el("span", { class: "mqx-sec-title" }, el("strong", { text: title }), summaryNode),
      el("span", { class: "mqx-sec-caret" }, icon("down"))
    );
    head.addEventListener("click", function() {
      const now = Boolean(body.hidden);
      body.hidden = !now;
      head.setAttribute("aria-expanded", String(now));
      if (_this.onSectionToggle) _this.onSectionToggle(key, now);
      else storageSet("velvetfin:section:" + key, now ? "1" : "0");
    });
    const result = el("section", { class: "mqx-sec" }, head, body);
    result._refresh = function() {
      summaryNode.textContent = summary();
    };
    return result;
  }
  function switchRow(title, text, on, onChange) {
    const hint = text ? el("span", { id: "mqx-hint-" + ++nextCustomizeHint, text }) : null;
    const button = el("button", { type: "button", class: "mqx-switch", role: "switch", "aria-checked": String(on), "aria-label": title, "aria-describedby": hint && hint.id });
    button.addEventListener("click", function() {
      const next = button.getAttribute("aria-checked") !== "true";
      button.setAttribute("aria-checked", String(next));
      onChange(next);
    });
    return el("div", { class: "mqx-line" }, el("div", { class: "mqx-line-text" }, el("strong", { text: title }), hint), button);
  }
  function customizeSegmented(label, options, value, onChange) {
    const group = el("div", { class: "mqx-seg", role: "radiogroup", "aria-label": label });
    options.forEach(function([key, text]) {
      const button = el("button", { type: "button", role: "radio", "aria-checked": String(key === value), text });
      button.addEventListener("click", function() {
        group.querySelectorAll("button").forEach(function(choice) {
          choice.setAttribute("aria-checked", "false");
        });
        button.setAttribute("aria-checked", "true");
        onChange(key);
      });
      group.append(button);
    });
    return el("div", { class: "mqx-field" }, el("span", { class: "mqx-label", text: label }), group);
  }
  function chips(label, items, isOn, onToggle) {
    const wrap = el("div", { class: "mqx-chips", role: "group", "aria-label": label });
    items.forEach(function(item) {
      const chip = el("button", { type: "button", class: "mqx-chip", "aria-pressed": String(isOn(item.key)) }, icon("check"), el("span", { text: item.name }));
      chip.addEventListener("click", function() {
        const next = chip.getAttribute("aria-pressed") !== "true";
        chip.setAttribute("aria-pressed", String(next));
        onToggle(item.key, next);
      });
      wrap.append(chip);
    });
    return wrap;
  }
  function slider(label, min, max, value, unit, onInput) {
    const out = el("output", { text: value + unit });
    const input = el("input", { type: "range", min: String(min), max: String(max), step: "1", value: String(value), "aria-label": label });
    input.addEventListener("input", function() {
      out.textContent = input.value + unit;
      onInput(Number(input.value));
    });
    return el("div", { class: "mqx-field mqx-range" }, el("span", { class: "mqx-label" }, label, out), input);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/customize-entry.ts
  function createCustomizeChunk(deps) {
    const { show, showPending } = createCustomizeController({
      ...deps,
      featuredChoices: SETTINGS_SCHEMA.heroChoices,
      rowNames: ROW_NAMES,
      rowDescriptions: ROW_DESCRIPTIONS,
      sizeKeys: CARD_SIZE_KEYS,
      accents: ACCENTS,
      backgrounds: CUSTOMIZE_BACKGROUNDS
    });
    return {
      show,
      showPending,
      sectionOpen,
      section: customizeSection,
      switchRow,
      segmented: customizeSegmented,
      chips,
      slider,
      _createResetReopen: createResetReopen
    };
  }
  function startCustomizeChunk() {
    provideIcons([ICON_HOME, ICON_STACK, ICON_PALETTE, ICON_CLOSE, ICON_DOWN]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.customize = createCustomizeChunk;
  }
  startCustomizeChunk();
})();
