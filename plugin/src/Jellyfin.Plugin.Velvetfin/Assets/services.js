"use strict";
(function() {
  // velvetfin-chunk-host:data/collections.ts
  function norm() {
    return window.__velvetfinChunks.host.norm.apply(this, arguments);
  }

  // velvetfin-chunk-host:session/lifetime.ts
  function createViewLifetime() {
    return window.__velvetfinChunks.host.createViewLifetime.apply(this, arguments);
  }
  function waitForSession() {
    return window.__velvetfinChunks.host.waitForSession.apply(this, arguments);
  }
  function requireCurrentSession() {
    return window.__velvetfinChunks.host.requireCurrentSession.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data/services-catalog.ts
  var WINDOW_SIZE = 1e3;
  var CATALOG_LIMIT = 1e5;
  var RAW_LIMIT = 1e6;
  var LIMIT_ERROR = "Streaming service metadata exceeds the supported scan limit";
  var newParent = function(view) {
    return { view, id: view.Id, offset: 0, total: null, rows: [], next: 0, ids: /* @__PURE__ */ new Set(), lastDate: null };
  };
  var ownsParent = function(visibility, parent, view) {
    return parent.view === view && parent.id === parent.view.Id && !!visibility.views?.includes(parent.view) && !visibility.hidden().includes(norm(parent.id));
  };
  var pageGuard = function(deps, owner, scan, scope, state, views, signal) {
    return function() {
      requireCurrentSession(signal);
      if (!deps.visibility.isCurrentRevision(scan) || !deps.sessionLifetime.isActive(scope) || !state.parents.every(function(parent, index) {
        return ownsParent(deps.visibility, parent, views.at(index));
      })) {
        throw new deps.VisibilityChangedError();
      }
    };
  };
  function dateKey(item) {
    const date = String(item.DateCreated || "");
    if (!date.endsWith("Z")) return date;
    const end = date.length - 1;
    let start = end;
    while (start > 0 && isDigit(date.charCodeAt(start - 1))) start--;
    if (start < end && date.charCodeAt(start - 1) === 46) return date.slice(0, end).padEnd(start + 7, "0") + "Z";
    return date.slice(0, end) + ".0000000Z";
  }
  var isDigit = function(code) {
    return code >= 48 && code <= 57;
  };
  var catalogRow = function(owner, parent, item) {
    const id = norm(item?.Id);
    if (!id || parent.ids.has(id)) throw owner.mergeRestart("Service catalog inventory repeated or omitted identifiers");
    const date = dateKey(item);
    if (parent.lastDate !== null && date > parent.lastDate) throw owner.mergeRestart("Service catalog source order changed");
    parent.ids.add(id);
    parent.lastDate = date;
    return { item, id, date };
  };
  var completeWindow = function(parent, response) {
    const total = response.TotalRecordCount;
    return Number.isSafeInteger(total) && total >= 0 && total <= CATALOG_LIMIT && (parent.total === null || parent.total === total) && response.Items.length === Math.min(WINDOW_SIZE, total - parent.offset);
  };
  async function refillParent(deps, owner, params, requireCurrent, parent, signal) {
    if (parent.next < parent.rows.length || parent.offset === parent.total) return;
    requireCurrent();
    const response = await deps.getJSON("Items", owner.base({
      ...params,
      ParentId: parent.id,
      StartIndex: parent.offset,
      Limit: WINDOW_SIZE,
      EnableTotalRecordCount: true
    }), signal);
    requireCurrent();
    if (!completeWindow(parent, response)) throw owner.mergeRestart("Service catalog inventory changed or was incomplete");
    parent.rows = response.Items.map(function(item) {
      return catalogRow(owner, parent, item);
    });
    parent.offset += parent.rows.length;
    parent.next = 0;
    parent.total = response.TotalRecordCount;
  }
  var nextParent = function(parents) {
    let selected = null;
    for (const parent of parents) {
      const head = parent.rows.at(parent.next);
      if (head && (!selected || head.date > selected.rows.at(selected.next).date)) selected = parent;
    }
    return selected;
  };
  async function serviceCatalogPage(deps, owner, params, scan, views, scope, signal) {
    const start = params.StartIndex || 0, limit = params.Limit;
    if (!scan.scope) deps.visibility.captureRevision(scan, scope);
    const state = scan.servicePaging ||= { position: 0, seen: /* @__PURE__ */ new Set(), parents: views.map(newParent) };
    const requireCurrent = pageGuard(deps, owner, scan, scope, state, views, signal);
    try {
      requireCurrent();
      if (state.position !== start) throw owner.mergeRestart("Service catalog position changed");
      const items = [];
      while (items.length < limit) {
        const needing = state.parents.filter(function(parent) {
          return parent.next === parent.rows.length && parent.offset !== parent.total;
        });
        if (needing.length) {
          await deps.all(needing.map(function(parent) {
            return refillParent(deps, owner, params, requireCurrent, parent, signal);
          }));
          requireCurrent();
        }
        const selected = nextParent(state.parents);
        if (!selected) break;
        const { item, id } = selected.rows.at(selected.next++);
        if (state.seen.has(id)) continue;
        state.seen.add(id);
        items.push(item);
      }
      state.position += items.length;
      scan.rawStart = state.parents.reduce(function(sum, parent) {
        return sum + parent.offset;
      }, 0);
      scan.done = state.parents.every(function(parent) {
        return parent.offset === parent.total && parent.next === parent.rows.length;
      });
      items.forEach(function(item) {
        return deps.accept(item);
      });
      return items;
    } catch (error) {
      scan.invalid = true;
      throw error;
    }
  }
  var catalogQuery = function(start) {
    return {
      Recursive: true,
      IncludeItemTypes: "Movie,Series",
      Fields: "Studios,Tags,Genres,OfficialRating,SortName,DateCreated,DateLastMediaAdded,PremiereDate,ProductionYear,CommunityRating",
      SortBy: "DateCreated,SortName",
      SortOrder: "Descending,Ascending",
      StartIndex: start,
      Limit: WINDOW_SIZE
    };
  };
  var requireProgress = function(scan, count, previousRaw) {
    if (!count && (scan.rawStart || 0) <= previousRaw) throw new Error("Streaming service metadata scan could not advance");
    if ((scan.rawStart || 0) >= RAW_LIMIT && scan.done === false) throw new Error(LIMIT_ERROR);
  };
  async function unscopedServiceCatalogPage(deps, owner, params, scan, scope, signal) {
    if (!scan.scope) deps.visibility.captureRevision(scan, scope);
    const start = params.StartIndex ?? 0;
    const response = await deps.getJSON("Items", owner.base({ ...params, EnableTotalRecordCount: start === 0 }), signal);
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope)) return [];
    if (!deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    const total = response.TotalRecordCount;
    if (start === 0 && typeof total === "number" && Number.isSafeInteger(total) && total >= 0) scan.directTotal = total;
    const expected = scan.directTotal;
    if (expected !== void 0 && start <= expected && response.Items.length === Math.min(params.Limit, expected - start)) {
      scan.done = start + response.Items.length === expected;
    } else {
      delete scan.directTotal;
      delete scan.done;
    }
    const items = response.Items;
    items.forEach(function(item) {
      return deps.accept(item);
    });
    return items;
  }
  async function allServiceTitles(deps, owner, scanState, signal) {
    const scope = owner.scope();
    const out = [], scan = scanState || {};
    scan.strictLibraryFailures = true;
    scan.serviceCatalog = true;
    let start = 0, attempts = 0;
    try {
      while (attempts++ < WINDOW_SIZE && start <= CATALOG_LIMIT) {
        const previousRaw = scan.rawStart || 0;
        const page = await owner.items(catalogQuery(start), scan, signal);
        requireCurrentSession(signal);
        if (!scan.scope) deps.visibility.captureRevision(scan, scope);
        if (!deps.sessionLifetime.isActive(scope)) return [];
        if (!deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
        if (start + page.length > CATALOG_LIMIT) throw new Error(LIMIT_ERROR);
        out.push(...page.map(function(item) {
          return deps.titleRecord(item);
        }));
        if (scan.directTotal !== void 0 && scan.done || page.length < WINDOW_SIZE && scan.done !== false) return out;
        requireProgress(scan, page.length, previousRaw);
        start += page.length;
      }
      throw new Error(LIMIT_ERROR);
    } finally {
      delete scan.servicePaging;
      delete scan.directTotal;
      delete scan.serviceCatalog;
    }
  }
  function createServiceCatalogLoaders(deps) {
    return {
      serviceCatalogPage(params, scan, views, scope, signal) {
        return views === null ? unscopedServiceCatalogPage(deps, this, params, scan, scope, signal) : serviceCatalogPage(deps, this, params, scan, views, scope, signal);
      },
      allServiceTitles(scanState, signal) {
        return allServiceTitles(deps, this, scanState, signal);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/icons/chunk-icons.ts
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
  function provideIcons(entries) {
    const chunks = window.__velvetfinChunks || (window.__velvetfinChunks = {});
    const icons = chunks.icons || (chunks.icons = /* @__PURE__ */ new Map());
    for (const [name, shapes] of entries) icons.set(name, shapes);
  }

  // velvetfin-chunk-host:data/service-settings.ts
  function compareServiceCodeUnits() {
    return window.__velvetfinChunks.host.compareServiceCodeUnits.apply(this, arguments);
  }
  function normalizeServiceName() {
    return window.__velvetfinChunks.host.normalizeServiceName.apply(this, arguments);
  }
  function readServiceSettings() {
    return window.__velvetfinChunks.host.readServiceSettings.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data/service-inventory.ts
  var CATALOG_LIFETIME = 3e5;
  var TITLE_FIELDS = [
    "Id",
    "Name",
    "SortName",
    "Type",
    "ServerId",
    "MediaType",
    "IsFolder",
    "ChannelId",
    "CollectionType",
    "DateCreated",
    "DateLastMediaAdded",
    "PremiereDate",
    "CommunityRating",
    "ProductionYear",
    "OfficialRating",
    "RunTimeTicks",
    "ChildCount",
    "Overview",
    "ParentBackdropItemId",
    "ParentLogoItemId",
    "ParentLogoImageTag"
  ];
  var studioName = function(studio) {
    return studio && studio.Name;
  };
  var names = function(value) {
    return Array.isArray(value) ? value : [];
  };
  function copyArtworkTags(item, record) {
    if (item.ImageTags && typeof item.ImageTags === "object") {
      const tags = record.ImageTags = {};
      ["Primary", "Thumb", "Logo"].forEach(function(key) {
        if (typeof Reflect.get(item.ImageTags, key) === "string") Reflect.set(tags, key, Reflect.get(item.ImageTags, key));
      });
    }
  }
  function copyListField(item, record, key, limit) {
    if (!Array.isArray(Reflect.get(item, key))) return;
    const values = Reflect.get(item, key).filter(function(value) {
      return typeof value === "string";
    });
    Reflect.set(record, key, limit === void 0 ? values.slice(0) : values.slice(0, limit));
  }
  function titleRecord(item, deps) {
    if (Reflect.get(item, deps.recordMarker)) return item;
    const record = {};
    TITLE_FIELDS.forEach(function(key) {
      const value = Reflect.get(item, key);
      if (typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) Reflect.set(record, key, value);
    });
    copyArtworkTags(item, record);
    copyListField(item, record, "BackdropImageTags", 1);
    copyListField(item, record, "ParentBackdropImageTags", 1);
    copyListField(item, record, "Genres", 3);
    copyListField(item, record, "Tags");
    if (Array.isArray(item.Studios)) record.Studios = item.Studios.filter(function(studio) {
      return typeof studioName(studio) === "string";
    }).map(function(studio) {
      return { Name: studio.Name };
    });
    const userData = deps.userState().copyCatalogUserData(item);
    if (userData) record.UserData = userData;
    const token = deps.stateRequest(item);
    if (token) deps.stampState(record, token);
    Object.defineProperty(record, deps.recordMarker, { value: true });
    return record;
  }
  function releaseGroupReferences(entry, deps) {
    const home = deps.home();
    [home.idle].concat(Array.from(home.roots, function(root) {
      return root._mqHome;
    })).forEach(function(state2) {
      if (entry.groups && state2 && state2.cache && state2.cache.rows && entry.groups.has(state2.cache.rows.services)) delete state2.cache.rows.services;
    });
    const browse = deps.browse(), last = browse.last, state = last && last.state;
    if (last && last.key && last.key.indexOf("service:") === 0 && state && entry.shows && entry.shows.has(state.all)) {
      if (browse.node && browse.state === state) state._serviceCatalogExpired = true;
      else browse.last = null;
    }
  }
  var catalogKey = function(visibility, uid, server) {
    return uid + "|" + server + "|" + visibility.hidden().slice().sort(compareServiceCodeUnits).join(",");
  };
  var cacheFresh = function(at) {
    return Date.now() >= at && Date.now() - at < CATALOG_LIFETIME;
  };
  async function loadCatalog(owner, request, uid, deps) {
    const { key, scope, lifetime } = request, scan = {};
    const records = await deps.data.allServiceTitles(scan, lifetime.signal);
    requireCurrentSession(lifetime.signal);
    if (!deps.sessionLifetime.isActive(scope) || key !== catalogKey(deps.visibility, uid, scope.server) || !deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    const titles = records.map(function(item) {
      return owner.titleRecord(item);
    });
    const entry = owner.catalogCache = { key, scope, at: Date.now(), scan, titles, groups: /* @__PURE__ */ new WeakSet(), shows: /* @__PURE__ */ new WeakSet() };
    owner.scheduleCatalogExpiry(entry);
    return entry;
  }
  async function catalog(owner, options, deps) {
    const scope = deps.data.scope(), uid = scope.uid, client = scope.client;
    if (!uid || !client) throw new deps.VisibilityChangedError();
    const session = deps.sessionLifetime.adopt(scope);
    if (options && options.force) owner.invalidate();
    const key = catalogKey(deps.visibility, uid, scope.server);
    const valid = function(entry) {
      return entry && entry.key === key && entry.scope.client === client && deps.sessionLifetime.isActive(entry.scope) && deps.visibility.isCurrentRevision(entry.scan) && cacheFresh(entry.at);
    };
    if (valid(owner.catalogCache)) return owner.catalogCache;
    if (owner.catalogCache) owner.expireCatalog(owner.catalogCache);
    const pending = owner.catalogPending;
    if (pending?.key === key && !pending.lifetime.signal.aborted) return pending.promise;
    pending?.lifetime.abort();
    const lifetime = createViewLifetime(session.signal), request = { key, scope, lifetime, promise: null };
    request.promise = loadCatalog(owner, request, uid, deps).catch(function(error) {
      if (lifetime.signal.aborted) throw new deps.VisibilityChangedError();
      throw error;
    }).finally(function() {
      lifetime.abort();
      if (owner.catalogPending === request) owner.catalogPending = null;
    });
    owner.catalogPending = request;
    return request.promise;
  }
  function uniqueNames(values, deps) {
    const result = /* @__PURE__ */ new Map();
    values.forEach(function(value) {
      if (typeof value !== "string") return;
      const label = value.trim().replace(/\s+/g, " "), key = deps.normalizeName(label);
      if (key && label.length <= 80 && !result.has(key)) result.set(key, label);
    });
    return Array.from(result.values()).sort(function(a, b) {
      return a.localeCompare(b);
    });
  }
  function classify(data, settings, owner, deps) {
    const definitions = deps.services.concat(settings.custom, [deps.networks]);
    const buckets = new Map(definitions.map(function(service) {
      return [service.key, []];
    }));
    for (const item of data.titles) {
      const matches = names(item.Studios).map(studioName).concat(names(item.Tags)).map(owner.normalizeName).filter(Boolean);
      const hits = definitions.filter(function(service) {
        return service.key !== deps.networks.key && matches.some(function(name) {
          return service.test ? service.test.test(name) : service.aliases.indexOf(name) !== -1;
        });
      });
      if (hits.length) hits.forEach(function(service) {
        return buckets.get(service.key).push(item);
      });
      else buckets.get(deps.networks.key).push(item);
    }
    return definitions.map(function(service) {
      return { key: service.key, name: service.name, description: service.description, shows: buckets.get(service.key) };
    }).filter(function(group) {
      return group.shows.length > 0 && settings.hidden.indexOf(group.key) === -1;
    });
  }
  async function groups(owner, deps, signal) {
    requireCurrentSession(signal);
    const scope = deps.data.scope(), uid = scope.uid, client = scope.client;
    if (!uid || !client) return [];
    const key = catalogKey(deps.visibility, uid, scope.server);
    const settings = owner.settings(), fingerprint = JSON.stringify(settings);
    if (owner.cache && owner.cache.key === key && owner.cache.client === client && owner.cache.fingerprint === fingerprint && cacheFresh(owner.cache.at) && owner.catalogCache && deps.visibility.isCurrentRevision(owner.catalogCache.scan)) return owner.cache.groups;
    const data = await deps.retryVisibility(function() {
      requireCurrentSession(signal);
      return waitForSession(owner.catalog(), signal);
    }, scope, 1);
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope) || key !== catalogKey(deps.visibility, uid, scope.server) || fingerprint !== owner.fingerprint() || !deps.visibility.isCurrentRevision(data.scan)) throw new deps.VisibilityChangedError();
    const result = classify(data, settings, owner, deps);
    if (data.groups) data.groups.add(result);
    if (data.shows) result.forEach(function(group) {
      return data.shows.add(group.shows);
    });
    owner.cache = { key, client, fingerprint, at: Date.now(), groups: result, catalog: data };
    return result;
  }
  function scheduleCatalogExpiry(owner, entry, schedule) {
    owner.clearCatalogExpiry();
    owner.catalogExpiry = { cancel: schedule(CATALOG_LIFETIME, function() {
      return owner.expireCatalog(entry);
    }) };
  }
  function createServiceInventory(deps) {
    let scheduleDeadline;
    return {
      bindCatalogClock(schedule) {
        scheduleDeadline = schedule;
      },
      generation: 0,
      titleRecord(item) {
        return titleRecord(item, deps);
      },
      normalizeName: normalizeServiceName,
      settings() {
        return readServiceSettings(this, deps);
      },
      fingerprint() {
        return JSON.stringify(this.settings());
      },
      definitions() {
        return deps.services.concat(this.settings().custom, [deps.networks]);
      },
      invalidateGroups() {
        this.cache = null;
      },
      invalidate() {
        this.generation++;
        this.catalogPending?.lifetime.abort();
        if (this.catalogCache) this.expireCatalog(this.catalogCache);
        this.cache = null;
        this.clearCatalogExpiry();
        this.catalogCache = null;
        this.catalogPending = null;
      },
      clearCatalogExpiry() {
        this.catalogExpiry?.cancel();
        this.catalogExpiry = null;
      },
      expireCatalog(entry) {
        if (this.catalogCache !== entry) return;
        this.clearCatalogExpiry();
        this.catalogCache = null;
        if (this.cache && this.cache.catalog === entry) this.cache = null;
        releaseGroupReferences(entry, deps);
      },
      scheduleCatalogExpiry(entry) {
        scheduleCatalogExpiry(this, entry, scheduleDeadline);
      },
      catalog(options) {
        return catalog(this, options, deps);
      },
      async discover(options) {
        var _this = this;
        const scope = deps.data.scope();
        const signal = options?.signal;
        let force = !!options?.force;
        const entry = await deps.retryVisibility(async function() {
          requireCurrentSession(signal);
          const refresh = force;
          force = false;
          const data = await waitForSession(_this.catalog({ force: refresh }), signal);
          if (!deps.sessionLifetime.isActive(data.scope) || !deps.visibility.isCurrentRevision(data.scan)) throw new deps.VisibilityChangedError();
          return data;
        }, scope, 1);
        requireCurrentSession(signal);
        return {
          studios: uniqueNames(entry.titles.flatMap(function(item) {
            return names(item.Studios).map(studioName);
          }), deps),
          tags: uniqueNames(entry.titles.flatMap(function(item) {
            return names(item.Tags);
          }), deps)
        };
      },
      groups(signal) {
        return groups(this, deps, signal);
      }
    };
  }

  // velvetfin-chunk-host:core/dom.ts
  function el() {
    return window.__velvetfinChunks.host.el.apply(this, arguments);
  }

  // velvetfin-chunk-host:core/drag-scroll.ts
  function bindDragScroll() {
    return window.__velvetfinChunks.host.bindDragScroll.apply(this, arguments);
  }

  // velvetfin-chunk-host:icons/icons.ts
  function icon() {
    return window.__velvetfinChunks.host.icon.apply(this, arguments);
  }

  // velvetfin-chunk-host:ui/customize/history.ts
  function watchPanelRoute() {
    return window.__velvetfinChunks.host.watchPanelRoute.apply(this, arguments);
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
  function serviceLogoRevision(scope, baseRevision) {
    const client = logoClient(scope);
    const local = client ? Reflect.get(client, LOGO_REVISION) : 0;
    return baseRevision + (typeof local === "number" ? local : 0);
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
  function logoClient(scope) {
    const candidate = scope?.client ?? window.ApiClient;
    if (!candidate || typeof candidate !== "object") return null;
    const client = candidate;
    if (typeof client.getUrl !== "function") return null;
    return candidate;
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
  var urlMapFromTags = function(client, record) {
    const urls = /* @__PURE__ */ new Map();
    for (const [key, tag] of Object.entries(record)) {
      urls.set(key, serviceLogoUrl(client, key, tag));
    }
    return urls;
  };
  function peekServiceLogos(scope, revision) {
    const client = logoClient(scope);
    if (!client) return /* @__PURE__ */ new Map();
    const cached = logoCaches.get(client);
    if (!cached || cached.revision !== revision || !cached.logos) return null;
    return urlMapFromTags(client, cached.logos);
  }
  async function loadServiceLogos(scope, revision) {
    const client = logoClient(scope);
    if (!client || typeof client.getJSON !== "function") return /* @__PURE__ */ new Map();
    const existing = logoCaches.get(client);
    if (existing && existing.revision === revision && existing.pending) {
      return urlMapFromTags(client, await existing.pending);
    }
    const entry = { revision, logos: null, pending: null };
    const fetchLogos = Promise.resolve(client.getJSON(client.getUrl("Velvetfin/ServiceLogos"))).then(
      function(raw) {
        const record = Object.fromEntries(parseServiceLogoMap(raw));
        entry.logos = record;
        entry.pending = null;
        return record;
      },
      function() {
        entry.logos = {};
        entry.pending = null;
        return {};
      }
    );
    entry.pending = fetchLogos;
    logoCaches.set(client, entry);
    return urlMapFromTags(client, await fetchLogos);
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

  // velvetfin-chunk-host:core/scheduler.ts
  function createDeferredJob() {
    return window.__velvetfinChunks.host.createDeferredJob.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/rows/service-panel-motion.ts
  function createPanelRevealer(panel, motionOn) {
    let revision = 0;
    const cancel = function() {
      revision += 1;
    };
    const queue = function() {
      cancel();
      const ticket = revision;
      void Promise.resolve().then(function() {
        if (ticket !== revision || !panel.isConnected || panel.hidden) return;
        panel.scrollIntoView?.({ behavior: motionOn() ? "smooth" : "auto", block: "nearest", inline: "nearest" });
      });
    };
    return { cancel, queue };
  }
  function createPanelCollapse(panel) {
    let fallback = null;
    let onEnd = null;
    const cancel = function() {
      fallback?.finish();
      fallback = null;
      if (onEnd) {
        panel.removeEventListener("transitionend", onEnd);
        onEnd = null;
      }
      panel.classList.remove("is-leaving");
      panel.style.removeProperty("block-size");
      panel.removeAttribute("aria-hidden");
      panel.removeAttribute("inert");
    };
    const hideNow = function() {
      cancel();
      panel.classList.remove("is-entering");
      panel.hidden = true;
      panel.textContent = "";
    };
    const collapse = function(animate) {
      const height = animate ? panel.getBoundingClientRect().height || panel.offsetHeight : 0;
      if (height <= 0) {
        hideNow();
        return;
      }
      cancel();
      panel.classList.remove("is-entering");
      panel.setAttribute("aria-hidden", "true");
      panel.toggleAttribute("inert", true);
      panel.style.blockSize = height + "px";
      void panel.offsetHeight;
      panel.classList.add("is-leaving");
      panel.style.blockSize = "0px";
      onEnd = function(event) {
        const name = event.propertyName;
        if (event.target === panel && (name === "block-size" || name === "height")) hideNow();
      };
      panel.addEventListener("transitionend", onEnd);
      fallback = createDeferredJob();
      fallback.schedule(360, hideNow);
    };
    return { cancel, collapse };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/rows/service-panels.ts
  var applyBrandStyle = function(control, key) {
    const rgb = serviceBrandRgb(key);
    if (rgb) control.style.setProperty("--svc-rgb", rgb);
  };
  function buildServiceBar(groups2, panel, show, cachedLogos) {
    const bar = el("div", { class: "mqh-svc-bar", role: "tablist", "aria-label": "Streaming services" });
    const drag = bindDragScroll(bar);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(function() {
      if (!bar.isConnected) {
        observer?.disconnect();
        return;
      }
      drag.sync();
    }) : null;
    observer?.observe(bar);
    const onMediaLoad = function(event) {
      if (event.target?.tagName === "IMG") drag.sync();
    };
    bar.addEventListener("load", onMediaLoad, true);
    bar.addEventListener("error", onMediaLoad, true);
    const cleanupBar = function() {
      observer?.disconnect();
      bar.removeEventListener("load", onMediaLoad, true);
      bar.removeEventListener("error", onMediaLoad, true);
      drag.cleanup();
    };
    panel.setAttribute("role", "tabpanel");
    panel.tabIndex = 0;
    const tabs = [];
    const slots = [];
    let initial;
    groups2.forEach(function(group, index) {
      const mark = el("span", { class: "mqh-svc-mark", "aria-hidden": "true" });
      renderServiceBrand(mark, group.key, cachedLogos?.get(group.key) ?? null);
      const chip = el(
        "button",
        { type: "button", id: panel.id + "-tab-" + index, class: "mqh-chip", role: "tab", "aria-expanded": "false", "aria-selected": "false", "aria-controls": panel.id, title: group.description },
        group.name,
        el("span", { class: "mqh-chip-count", text: String(group.count) }),
        mark
      );
      applyBrandStyle(chip, group.key);
      slots.push({ key: group.key, slot: mark });
      chip.tabIndex = -1;
      chip.onclick = function() {
        show(group, chip, true, true);
      };
      chip.onkeydown = function(event) {
        const rtl = getComputedStyle(bar).direction === "rtl";
        let next;
        if (event.key === "Home") next = 0;
        else if (event.key === "End") next = tabs.length - 1;
        else if (event.key === "ArrowRight") next = (index + (rtl ? -1 : 1) + tabs.length) % tabs.length;
        else if (event.key === "ArrowLeft") next = (index + (rtl ? 1 : -1) + tabs.length) % tabs.length;
        else return;
        event.preventDefault();
        const selected = tabs[next];
        selected.click();
        selected.focus();
      };
      bar.append(chip);
      tabs.push(chip);
      if (index === 0) initial = function() {
        show(group, chip, true, false);
      };
    });
    drag.sync();
    return { bar, initial, slots, syncBar: function() {
      return drag.sync();
    }, cleanupBar };
  }
  function buildServiceTiles(groups2, panel, show, services, deps, cachedLogos) {
    const tiles = deps.buildTrack("streaming services");
    tiles.track.classList.add("mqh-svc-tiles");
    const slots = [];
    groups2.forEach(function(group) {
      const brand = el("span", { class: "mqh-svc-mark", "aria-hidden": "true" });
      renderServiceBrand(brand, group.key, cachedLogos?.get(group.key) ?? null);
      const collage = el(
        "div",
        { class: "mqh-svc-collage", "aria-hidden": "true" },
        group.shows.slice(0, 3).map(function(item) {
          return deps.img(deps.posterUrl(item, 220), "mqh-img", "", true);
        })
      );
      const tile = el(
        "button",
        { type: "button", class: "mqh-svc-tile", "aria-expanded": "false", "aria-controls": panel.id, title: group.description },
        collage,
        brand,
        el("span", { class: "mqh-svc-name", text: group.name }),
        el("span", { class: "mqh-svc-count", text: services.countLabel(group.count) })
      );
      applyBrandStyle(tile, group.key);
      slots.push({ key: group.key, slot: brand });
      tile.onclick = function() {
        show(group, tile, false, true);
      };
      tiles.track.append(el("div", { class: "mqh-card mqh-card--service", role: "listitem" }, tile));
    });
    tiles.queueSync();
    return { viewport: tiles.viewport, slots };
  }
  function servicePanelHeading(group, services, seeAll, close) {
    return el(
      "div",
      { class: "mqh-svc-panel-head" },
      el("strong", { text: group.name, title: group.description }),
      el("span", { text: services.countLabel(group.count) }),
      el("button", { type: "button", class: "mqh-svc-all", "aria-label": "See all: " + services.title(group), onclick: seeAll }, "See all", icon("right")),
      close ? el("button", { type: "button", class: "mqh-svc-close", "aria-label": "Close " + group.name, onclick: close }, icon("close")) : null
    );
  }
  function releaseServiceControls(section) {
    section._mqBarCleanup?.();
    delete section._mqBarCleanup;
    section.querySelectorAll(".mqh-chip, .mqh-svc-tile").forEach(function(control) {
      control.onclick = null;
      control.onkeydown = null;
    });
    delete section._mqServiceDismiss;
  }
  function createServiceHistoryAction(section, deps) {
    let pending = null;
    let route = null;
    const clear = function() {
      const previous = route;
      pending = null;
      route = null;
      previous?.close();
    };
    return {
      clear,
      queue(action, actor = deps.data.scope(), url = location.href) {
        const resume = function() {
          if (section.isConnected && deps.data.sessionLifetime.isActive(actor) && location.href === url) action();
        };
        const history = deps.history();
        if (!history.pending) {
          resume();
          return;
        }
        pending = resume;
        if (route) return;
        const waiting = route = watchPanelRoute(clear);
        history.wait(waiting.signal).then(function() {
          if (route !== waiting) return;
          const next = pending;
          clear();
          next?.();
        });
      }
    };
  }
  function syncServiceTabSelection(section, panel, button) {
    section.querySelectorAll('[role="tab"]').forEach(function(tab) {
      const selected = tab === button;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    panel.setAttribute("aria-labelledby", button.id);
  }
  function bindServicePanel(section, panel, style, services, deps) {
    let open = null, releaseHistory = null;
    const afterHistory = createServiceHistoryAction(section, deps);
    const revealer = createPanelRevealer(panel, deps.motionOn);
    const collapse = createPanelCollapse(panel);
    let tileOpener = null, tileActor = null, tileUrl = null;
    const resetExpanded = function() {
      section.querySelectorAll("[aria-expanded]").forEach(function(button) {
        button.setAttribute("aria-expanded", "false");
      });
    };
    const dismiss = function(restore) {
      const animate = restore !== false && style === "tiles" && !panel.hidden && deps.motionOn();
      afterHistory.clear();
      revealer.cancel();
      const returnFocus = restore !== false && style === "tiles" && panel.contains(document.activeElement);
      deps.releaseTracks(panel);
      resetExpanded();
      open = null;
      if (releaseHistory) {
        releaseHistory();
        releaseHistory = null;
      }
      if (returnFocus && tileOpener && tileOpener.isConnected && deps.data.sessionLifetime.isActive(tileActor) && location.href === tileUrl) tileOpener.focus();
      tileOpener = null;
      tileActor = null;
      tileUrl = null;
      collapse.collapse(animate);
    };
    section._mqServiceDismiss = function() {
      dismiss(false);
      releaseServiceControls(section);
    };
    const seeAll = function(group) {
      if (style !== "tiles") {
        deps.openBrowse("service:" + group.key);
        return;
      }
      const actor = deps.data.scope(), url = location.href;
      dismiss(false);
      afterHistory.queue(function() {
        deps.openBrowse("service:" + group.key);
      }, actor, url);
    };
    const show = function(group, button, keepOpen, reveal) {
      if (style === "tiles" && deps.history().pending) {
        afterHistory.queue(function() {
          show(group, button, keepOpen, reveal);
        });
        return;
      }
      deps.releaseTracks(panel);
      const same = open === group.key;
      resetExpanded();
      if (same && !keepOpen) {
        dismiss();
        return;
      }
      if (style === "tiles" && !open) releaseHistory = deps.history().enter(dismiss);
      open = group.key;
      if (style === "tiles") {
        tileOpener = button;
        tileActor = deps.data.scope();
        tileUrl = location.href;
      }
      button.setAttribute("aria-expanded", "true");
      if (style === "bar") syncServiceTabSelection(section, panel, button);
      collapse.cancel();
      panel.textContent = "";
      const titles = services.showsTrack(group);
      panel.append(servicePanelHeading(group, services, function() {
        seeAll(group);
      }, style === "tiles" ? function() {
        show(group, button);
      } : null), titles.viewport);
      panel.hidden = false;
      panel.classList.remove("is-entering");
      void panel.offsetWidth;
      if (reveal) revealer.queue();
      else revealer.cancel();
      if (deps.motionOn()) panel.classList.add("is-entering");
    };
    return show;
  }
  function createServicePanels(deps) {
    return {
      showsTrack(services, group) {
        const layout = deps.buildTrack(group.name);
        layout.track.append(...deps.cardsFor(group.shows.slice(0, 250), "landscape"));
        layout.track.append(deps.moreCard("service:" + group.key, services.title(group), services.countLabel(group.count === void 0 ? group.shows.length : group.count)));
        layout.queueSync();
        return layout;
      },
      render(services, placeholder, groups2, style) {
        const section = el(
          "section",
          { class: "mqh-row mqh-services mqh-services--" + style, "data-row": "services", "aria-label": "Streaming services" },
          el("header", { class: "mqh-row-head" }, el("h2", { class: "mqh-row-title", text: "Streaming Services" }), el("span", { class: "mqh-row-sub", text: "Movies and shows" }))
        );
        const panel = el("div", { class: "mqh-svc-panel" + (deps.homePoster("landscape") ? " mqh-row--poster" : ""), id: "mqh-svc-panel-" + Math.random().toString(36).slice(2), hidden: true });
        const show = bindServicePanel(section, panel, style, services, deps);
        const actor = deps.data.scope(), revision = serviceLogoRevision(actor, services.generation ?? 0), cached = peekServiceLogos(actor, revision);
        let initial;
        let syncBar;
        let slots;
        if (style === "bar") {
          const controls = buildServiceBar(groups2, panel, show, cached);
          initial = controls.initial;
          syncBar = controls.syncBar;
          section._mqBarCleanup = controls.cleanupBar;
          slots = controls.slots;
          section.append(controls.bar, panel);
        } else {
          const tiles = buildServiceTiles(groups2, panel, show, services, deps, cached);
          slots = tiles.slots;
          section.append(tiles.viewport, panel);
        }
        placeholder.replaceWith(section);
        syncBar?.();
        if (!cached) {
          void loadServiceLogos(actor, revision).then(function(logos) {
            if (!logos.size || !section.isConnected || !deps.data.sessionLifetime.isActive(actor)) return;
            slots.forEach(function({ key, slot }) {
              const url = logos.get(key);
              if (url) renderServiceBrand(slot, key, url);
            });
            syncBar?.();
          });
        }
        if (initial) initial();
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/rows/service-rows.ts
  var ROW_PREVIEW_LIMIT = 24;
  var PANEL_PREVIEW_LIMIT = 250;
  var PREVIEW_LIFETIME = 3e5;
  async function readFreshGroups(owner, actor, deps, signal) {
    requireCurrentSession(signal);
    const catalog2 = await waitForSession(owner.catalog(), signal);
    requireCurrentSession(signal);
    const groups2 = await owner.groups(signal);
    requireCurrentSession(signal);
    if (!deps.data.sessionLifetime.isActive(actor) || !deps.visibility.isCurrentRevision(catalog2.scan)) throw new deps.VisibilityChangedError();
    return { groups: groups2, scan: catalog2.scan, at: catalog2.at };
  }
  function refreshServiceRows(owner, root, deps) {
    const actor = deps.data.scope(), hidden = deps.visibility.hidden().join(","), fingerprint = owner.fingerprint();
    const state = deps.home().state(root), generation = owner.generation, seq = state.seq, prior = root._mqServiceRefresh;
    if (prior && deps.data.sessionLifetime.isActive(prior.actor) && prior.hidden === hidden && prior.fingerprint === fingerprint && prior.generation === generation && prior.seq === seq) return prior.promise;
    const promise = readFreshGroups(owner, actor, deps, state.lifetime?.signal).finally(function() {
      if (root._mqServiceRefresh === request) delete root._mqServiceRefresh;
    });
    const request = { actor, hidden, fingerprint, generation, seq, promise };
    root._mqServiceRefresh = request;
    return promise;
  }
  function ownsServiceRow(row, render, deps) {
    return row.isConnected && deps.data.sessionLifetime.isActive(render.actor) && render.scan.hidden === deps.visibility.hidden().join(",") && render.fingerprint === deps.services().fingerprint() && !!render.route && (!render.homeRoot || render.homeRoot._mqHome === render.homeState) && render.renderSeq === render.homeState.seq;
  }
  function refreshRowCounts(deps, row, more, groups2, key) {
    const fresh = deps.services().homeGroups(groups2).find(function(item) {
      return item.key === key;
    });
    if (!fresh || !fresh.shows.length) return null;
    const count = deps.services().countLabel(fresh.shows.length);
    row.querySelector(".mqh-row-sub").textContent = count;
    more.querySelector(".mqh-more-count").textContent = count;
    return fresh.shows.slice(0, ROW_PREVIEW_LIMIT);
  }
  function buildServiceRow(group, previewAt, render, deps) {
    const key = group.key, title = deps.services().title(group), count = deps.services().countLabel(group.count), browseKey = "service:" + key;
    const row = deps.buildRow("svc-" + key, "landscape", title, count, browseKey);
    row.classList.add("mqh-service-row");
    if (group.description) row.querySelector(".mqh-row-link").setAttribute("title", group.description);
    const more = deps.moreCard(browseKey, title, count);
    row._track.append(more);
    let preview = group.shows, created = previewAt, pending = null, disposed = false;
    const release = function() {
      deps.lazy.forget(row);
      row.removeEventListener("focusin", load);
      row._load = null;
      preview = null;
      pending = null;
      disposed = true;
    };
    const refresh = function() {
      preview = null;
      const startGen = deps.services().generation;
      const request = pending = deps.services().refreshRows(row.closest(".mqh-root") || row);
      void request.then(function(result) {
        if (disposed || pending !== request) return;
        pending = null;
        if (!ownsServiceRow(row, render, deps)) {
          release();
          return;
        }
        if (startGen !== deps.services().generation || !deps.visibility.isCurrentRevision(result.scan)) return;
        const updated = refreshRowCounts(deps, row, more, result.groups, key);
        if (!updated) {
          release();
          deps.releaseTracks(row);
          row.remove();
          return;
        }
        preview = updated;
        created = result.at;
        Object.assign(render.scan, result.scan);
        render.generation = startGen;
        load();
      }).catch(function() {
        if (disposed || pending !== request) return;
        pending = null;
        if (!ownsServiceRow(row, render, deps)) {
          release();
          return;
        }
        row.querySelector(".mqh-row-sub").textContent = "Couldn't refresh titles. Focus this row to retry.";
      });
    };
    const load = function() {
      if (disposed || pending) return;
      if (!render.route) render.route = deps.services().homeRoute();
      if (!render.route) return;
      const expired = Date.now() < created || Date.now() - created >= PREVIEW_LIFETIME;
      const stale = expired || !deps.visibility.isCurrentRevision(render.scan) || render.generation !== deps.services().generation;
      if (!ownsServiceRow(row, render, deps)) {
        release();
        return;
      }
      if (render.route !== deps.services().homeRoute() || deps.browse().urlKey() || deps.browse().isOpenIn(row.closest(".mqh-root"))) return;
      if (stale) {
        refresh();
        return;
      }
      const items = preview;
      release();
      deps.cardsFor(items, "landscape").forEach(function(card) {
        row._track.insertBefore(card, more);
      });
      row._queueSync();
    };
    row._load = load;
    row._mqServiceDismiss = release;
    row.addEventListener("focusin", load);
    return row;
  }
  function mountServiceRows(owner, placeholder, groups2, previewAt, deps) {
    const fragment = document.createDocumentFragment();
    const actor = deps.data.scope(), scan = {}, generation = owner.generation;
    const homeRoot = placeholder.closest(".mqh-root"), homeState = deps.home().state(homeRoot);
    const render = { actor, scan, generation, homeRoot, homeState, fingerprint: owner.fingerprint(), renderSeq: homeState.seq, route: owner.homeRoute() };
    deps.visibility.captureRevision(scan, actor);
    const rows = groups2.map(function(group) {
      const row = buildServiceRow(group, previewAt, render, deps);
      fragment.append(row);
      row._queueSync();
      return row;
    });
    placeholder.replaceWith(fragment);
    rows.forEach(function(row) {
      deps.lazy.observe(row);
    });
  }
  function createServiceRows(deps) {
    return {
      resumeRows(root) {
        if (!root?.isConnected) return;
        root.querySelectorAll(".mqh-service-row").forEach(function(row) {
          if (row._load) deps.lazy.observe(row);
        });
        root._mqHome?.drainRows?.();
      },
      refreshRows(root) {
        return refreshServiceRows(this, root, deps);
      },
      render(placeholder, groups2, style) {
        if (!placeholder.isConnected) return;
        deps.releaseTracks(placeholder);
        if (!groups2.length || style === "off") {
          placeholder.remove();
          return;
        }
        const catalog2 = this.catalogCache;
        const previewAt = catalog2?.groups?.has(groups2) ? catalog2.at : Date.now();
        const limit = style === "rows" ? ROW_PREVIEW_LIMIT : PANEL_PREVIEW_LIMIT;
        const previews = groups2.map(function(group) {
          return {
            key: group.key,
            name: group.name,
            description: group.description,
            count: group.shows.length,
            shows: group.shows.slice(0, limit)
          };
        });
        if (style === "rows") mountServiceRows(this, placeholder, previews, previewAt, deps);
        else deps.renderPanel(placeholder, previews, style);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/rows/service-chunk.ts
  var homePaths = /* @__PURE__ */ new Set(["#/", "#/home", "#/home/", "#/home.html", "#/home.html/"]);
  function createServicesChunk(deps) {
    const {
      data,
      prefs,
      visibility,
      sessionLifetime,
      services: builtinServices,
      networks,
      recordMarker,
      home,
      browse,
      userState,
      history,
      serviceCustomOrder,
      stateRequest,
      stampState,
      retryVisibility,
      VisibilityChangedError,
      buildTrack,
      cardsFor,
      moreCard,
      releaseTracks,
      homePoster,
      posterUrl,
      img,
      lazy,
      buildRow,
      owner
    } = deps;
    const panels = createServicePanels({
      data,
      history,
      openBrowse: function(key) {
        browse().open(key);
      },
      buildTrack,
      cardsFor,
      moreCard,
      releaseTracks,
      homePoster,
      posterUrl,
      img,
      motionOn: function() {
        return prefs.motionOn();
      }
    });
    const inventory = createServiceInventory({
      data,
      prefs,
      visibility,
      sessionLifetime,
      services: builtinServices,
      networks,
      recordMarker,
      home,
      browse,
      userState,
      normalizeName: function(name) {
        return services.normalizeName(name);
      },
      serviceCustomOrder,
      stateRequest,
      stampState,
      retryVisibility,
      VisibilityChangedError
    });
    const rows = createServiceRows({
      data,
      visibility,
      lazy,
      VisibilityChangedError,
      releaseTracks,
      buildRow,
      moreCard,
      cardsFor,
      home,
      browse,
      services: function() {
        return services;
      },
      renderPanel: function(placeholder, groups2, style) {
        panels.render(services, placeholder, groups2, style);
      }
    });
    const base = owner ?? {};
    const services = Object.assign(base, {
      ...inventory,
      homeGroups(groups2) {
        if (prefs.values?.homeWatched === "on") return groups2;
        const state = userState();
        const filtered = groups2.map(function(group) {
          return { ...group, shows: group.shows.filter(function(item) {
            return !state.read(item).Played;
          }) };
        }).filter(function(group) {
          return group.shows.length > 0;
        });
        if (this.catalogCache?.groups?.has(groups2)) this.catalogCache.groups.add(filtered);
        return filtered;
      },
      countLabel(n) {
        return n + (n === 1 ? " title" : " titles");
      },
      title(group) {
        return group.key === networks.key ? group.name : "On " + group.name;
      },
      homeRoute() {
        const parts = browse().hashParts();
        if (!parts || !homePaths.has(parts.path) || parts.params.has("tab") && parts.params.get("tab") !== "0") return null;
        parts.params.delete("mq");
        return location.origin + location.pathname + location.search + parts.path + "?" + parts.params.toString();
      },
      ...rows,
      showsTrack(group) {
        return panels.showsTrack(services, group);
      }
    });
    return services;
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/services-entry.ts
  function startServicesChunk() {
    provideIcons([ICON_CLOSE]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.services = { createServicesChunk, createServiceCatalogLoaders };
  }
  startServicesChunk();
})();
