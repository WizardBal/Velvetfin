"use strict";
(function() {
  // velvetfin-chunk-host:data/collections.ts
  function norm() {
    return window.__velvetfinChunks.host.norm.apply(this, arguments);
  }
  function shuffle() {
    return window.__velvetfinChunks.host.shuffle.apply(this, arguments);
  }
  function uniqueBy() {
    return window.__velvetfinChunks.host.uniqueBy.apply(this, arguments);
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
  function requireCurrentSession() {
    return window.__velvetfinChunks.host.requireCurrentSession.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data/genres.ts
  var GENRE_LIFETIME = 5 * 6e4;
  var codeUnitOrder = function(first, second) {
    return Number(first > second) - Number(first < second);
  };
  var hiddenKey = function(visibility) {
    return JSON.stringify(visibility.hidden().slice().sort(codeUnitOrder));
  };
  var readViewStamp = function(visibility) {
    const { views, viewsAt } = visibility;
    return { views, viewsAt };
  };
  var sameViews = function(left, right) {
    return left.views === right.views && left.viewsAt === right.viewsAt && left.viewKey === right.viewKey;
  };
  var currentViews = function(stamp, visibility) {
    return stamp.views === visibility.views && stamp.viewsAt === visibility.viewsAt && stamp.viewKey === JSON.stringify(visibility.views);
  };
  var inFlight = function(next, pending) {
    return pending.signal === next.signal && pending.hidden === next.hidden && pending.generation === next.generation && sameViews(pending, next);
  };
  var genreList = function({ visibility, sessionLifetime }, owner) {
    const scope = owner.scope(), hidden = owner.hiddenGenreKey();
    const { signal } = sessionLifetime.adopt(scope);
    const { views, viewsAt } = readViewStamp(visibility), generation = visibility.viewsGeneration, viewKey = JSON.stringify(views);
    const next = { scope, signal, hidden, views, viewsAt, viewKey, generation, promise: null };
    const pending = owner.genresPending;
    if (pending && inFlight(next, pending)) return pending.promise;
    next.promise = owner.loadGenres(next).catch(function(error) {
      if (signal.aborted) return [];
      throw error;
    }).finally(function() {
      if (owner.genresPending === next) owner.genresPending = null;
    });
    owner.genresPending = next;
    return next.promise;
  };
  var readParent = function(getJSON, view, uid, signal) {
    return getJSON("Genres", {
      userId: uid,
      ParentId: view.Id,
      IncludeItemTypes: "Movie,Series",
      Recursive: true,
      SortBy: "SortName",
      Fields: "ItemCounts",
      StartIndex: 0,
      Limit: 1e5,
      EnableImages: false,
      EnableTotalRecordCount: true
    }, signal);
  };
  var watchedGenres = function(owner, signal) {
    return owner.items({
      Recursive: true,
      IncludeItemTypes: "Movie,Series",
      Filters: "IsPlayed",
      SortBy: "DatePlayed",
      SortOrder: "Descending",
      Limit: 80,
      Fields: "Genres",
      EnableImages: false
    }, void 0, signal).catch(function() {
      return [];
    });
  };
  var validRow = function(genre) {
    return !!genre && typeof genre.Id === "string" && !!genre.Id.trim() && typeof genre.Name === "string" && !!genre.Name.trim();
  };
  var completeResponse = function(res) {
    return Number.isSafeInteger(res.TotalRecordCount) && res.TotalRecordCount >= 0 && res.TotalRecordCount === res.Items.length && (res.StartIndex === void 0 || res.StartIndex === 0);
  };
  function parentCounts(responses, libs) {
    const parents = [], parentIds = /* @__PURE__ */ new Set();
    const idNames = /* @__PURE__ */ new Map(), nameIds = /* @__PURE__ */ new Map();
    let complete = true;
    for (const [index, response] of responses.entries()) {
      const parentId = libs.at(index).Id, counts = /* @__PURE__ */ new Map();
      if (typeof parentId !== "string" || !parentId.trim() || parentIds.has(parentId)) complete = false;
      parentIds.add(parentId);
      if (!completeResponse(response)) {
        complete = false;
        continue;
      }
      for (const genre of response.Items) {
        if (!validRow(genre)) {
          complete = false;
          continue;
        }
        if (counts.has(genre.Id) || idNames.has(genre.Id) && idNames.get(genre.Id) !== genre.Name || nameIds.has(genre.Name) && nameIds.get(genre.Name) !== genre.Id) complete = false;
        counts.set(genre.Id, genre.ChildCount);
        idNames.set(genre.Id, genre.Name);
        nameIds.set(genre.Name, genre.Id);
      }
      parents.push(counts);
    }
    return { complete, parents, ids: nameIds };
  }
  var genreNames = function(responses) {
    return uniqueBy(responses.flatMap(function(response) {
      return response.Items.filter(function(genre) {
        return !!genre;
      });
    }), function(genre) {
      return genre.Id;
    });
  };
  function rankGenres(genres, history2, daySeed) {
    const watched = /* @__PURE__ */ new Map();
    for (const item of history2) {
      for (const name of item.Genres || []) watched.set(name, (watched.get(name) || 0) + 1);
    }
    const skip = /^(tv movie|mini-?series)$/i;
    const names = genres.map(function(genre) {
      return genre.Name;
    }).filter(function(name) {
      return !!name && !skip.test(name);
    });
    const month = (/* @__PURE__ */ new Date()).getMonth();
    return shuffle(names, daySeed()).map(function(name, index) {
      let score = (watched.get(name) || 0) * 3 + (names.length - index) / names.length * 4;
      if (month === 9 && /horror/i.test(name)) score += 100;
      return { name, score };
    }).sort(function(a, b) {
      return b.score - a.score;
    }).map(function(genre) {
      return genre.name;
    });
  }
  var viewActor = function(visibility) {
    return {
      viewOwner: visibility.viewsOwner,
      viewUser: visibility.viewsFor,
      viewServer: visibility.viewsServer
    };
  };
  async function loadGenres(deps, owner, pending) {
    const { visibility, sessionLifetime, getJSON, daySeed, all } = deps;
    const { scope, signal } = pending, request = ++owner.genresRequest;
    await waitForSession(visibility.ready(), signal);
    if (!sessionLifetime.isActive(scope)) return [];
    visibility.requireKnown();
    const hidden = hiddenKey(visibility), libs = await waitForSession(visibility.visibleLibsFor("Movie,Series"), signal);
    if (!sessionLifetime.isActive(scope) || hidden !== hiddenKey(visibility)) return [];
    const { views, viewsAt } = readViewStamp(visibility);
    const stamp = { views, viewsAt, viewKey: JSON.stringify(views) };
    if (owner.genresPending === pending) Object.assign(pending, stamp, { generation: visibility.viewsGeneration });
    const actor = viewActor(visibility);
    const current = function() {
      return sessionLifetime.isActive(scope) && hidden === hiddenKey(visibility) && currentViews(stamp, visibility) && actor.viewOwner === visibility.viewsOwner && actor.viewUser === visibility.viewsFor && actor.viewServer === visibility.viewsServer;
    };
    const [responses, history2] = await all([
      all(libs.map(function(view) {
        return readParent(getJSON, view, scope.uid, signal);
      })),
      watchedGenres(owner, signal)
    ]);
    requireCurrentSession(signal);
    if (!current()) {
      if (sessionLifetime.isActive(scope)) throw new deps.VisibilityChangedError();
      return [];
    }
    const genres = genreNames(responses);
    if (request === owner.genresRequest) {
      const counts = parentCounts(responses, libs);
      owner.genreEvidence = { scope, request, current, at: Date.now(), ...stamp, ...actor, ...counts };
      owner.genreIds = new Map(genres.filter(function(genre) {
        return genre.Name && genre.Id;
      }).map(function(genre) {
        return [genre.Name, genre.Id];
      }));
      owner.genresFor = scope.uid;
      owner.genresOwner = scope.client;
      owner.genresServer = scope.server;
    }
    return rankGenres(genres, history2, daySeed);
  }
  var needsGenreRead = function(owner, scope, name) {
    return owner.genresFor !== scope.uid || owner.genresOwner !== scope.client || owner.genresServer !== scope.server || !owner.genreIds.has(name) || !!(owner.genreEvidence && (!owner.genreEvidence.current() || Date.now() - owner.genreEvidence.at >= GENRE_LIFETIME));
  };
  var currentEvidence = function(owner, visibility, evidence, now) {
    return evidence.request === owner.genresRequest && evidence.current() && evidence.complete && visibility.settingsKnown() && !visibility.unknown.has("*") && Array.isArray(evidence.views) && evidence.viewOwner === evidence.scope.client && evidence.viewUser === evidence.scope.uid && evidence.viewServer === evidence.scope.server && Number.isFinite(evidence.viewsAt) && now - evidence.viewsAt >= 0 && now - evidence.viewsAt < GENRE_LIFETIME && now - evidence.at >= 0 && now - evidence.at < GENRE_LIFETIME;
  };
  function genreTooSmall(deps, owner, name) {
    const evidence = owner.genreEvidence, now = Date.now();
    if (!evidence || !currentEvidence(owner, deps.visibility, evidence, now) || !evidence.ids.has(name)) return false;
    const id = evidence.ids.get(name);
    if (owner.genreIds.get(name) !== id) return false;
    let bound = 0;
    for (const parent of evidence.parents) {
      const count = parent.has(id) ? parent.get(id) : 0;
      if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(bound + count)) return false;
      bound += count;
    }
    return bound < deps.minGenreTitles;
  }
  function createGenreLoaders(deps) {
    return {
      genreList(signal) {
        requireCurrentSession(signal);
        return waitForSession(genreList(deps, this), signal);
      },
      hiddenGenreKey() {
        return hiddenKey(deps.visibility);
      },
      loadGenres(pending) {
        return loadGenres(deps, this, pending);
      },
      async genreId(name, signal) {
        requireCurrentSession(signal);
        const scope = this.scope();
        if (needsGenreRead(this, scope, name)) await this.genreList(signal);
        requireCurrentSession(signal);
        return deps.sessionLifetime.isActive(scope) && (!this.genreEvidence || this.genreEvidence.current()) ? this.genreIds.get(name) : null;
      },
      genreTooSmall(name) {
        return genreTooSmall(deps, this, name);
      },
      async genre(name, signal, unwatched) {
        const scope = this.scope(), id = await this.genreId(name, signal);
        requireCurrentSession(signal);
        if (!id || !deps.sessionLifetime.isActive(scope)) return [];
        return this.items(Object.assign({
          Recursive: true,
          IncludeItemTypes: "Movie,Series",
          GenreIds: id,
          SortBy: "Random",
          Limit: 24
        }, unwatched ? { IsPlayed: false } : null), void 0, signal);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data/item-merge-page.ts
  var SOURCE_LIMIT = 32;
  var CATALOG_LIMIT = 1e5;
  var LIFETIME = 3e5;
  var GUID = /^[a-f\d]{32}$/i;
  var ownsParent = function(visibility, parent, view) {
    return parent.view === view && parent.id === parent.view.Id && parent.type === parent.view.CollectionType && !!visibility.views?.includes(parent.view) && !visibility.hidden().includes(norm(parent.id));
  };
  var guardPage = function(deps, owner, params, scope, state, libs, cancelled, signal) {
    return function() {
      const { visibility, sessionLifetime } = deps;
      requireCurrentSession(signal);
      if (cancelled && !cancelled()) throw new Error("Item page was cancelled");
      if (!sessionLifetime.isActive(scope) || !visibility.isCurrentRevision(state.capture) || visibility.unknown.size) throw new deps.VisibilityChangedError();
      if (params.SortBy.indexOf("DatePlayed") !== -1 && state.playedGeneration !== deps.playedGeneration()) {
        throw owner.mergeRestart("Viewing history changed");
      }
      if (Date.now() < state.startedAt || Date.now() - state.startedAt >= LIFETIME) throw owner.mergeRestart("Item paging expired");
      if (libs.length !== state.parents.length || !state.parents.every(function(parent, index) {
        return ownsParent(visibility, parent, libs.at(index));
      })) {
        throw new deps.VisibilityChangedError();
      }
    };
  };
  async function proveCandidates(deps, work, items) {
    const { owner, requireCurrent, scope, signal } = work;
    requireCurrent();
    const safe = await waitForSession(deps.visibility.verified(items, scope), signal);
    requireCurrent();
    const expected = new Set(items.map(function(item) {
      return norm(item.Id);
    }));
    if (safe.length !== items.length || safe.some(function(item) {
      return !expected.has(norm(item.Id));
    })) throw owner.mergeRestart("Item membership changed");
    const { visibility } = deps, proof = visibility.membershipCache;
    return !!proof && deps.isCurrentProof(proof.scope) && proof.generation === visibility.viewsGeneration && proof.views === visibility.views && proof.hidden === visibility.hidden().join(",") && Date.now() >= proof.startedAt && Date.now() < proof.expires;
  }
  var needsRefill = function(parent) {
    return !parent.done && !parent.buffer.length;
  };
  var completeSourceWindow = function(parent, rows, total) {
    return Array.isArray(rows) && Number.isSafeInteger(total) && total >= 0 && rows.length <= SOURCE_LIMIT && parent.offset + rows.length <= total && (parent.total === null || parent.total === total) && (rows.length === SOURCE_LIMIT || parent.offset + rows.length === total);
  };
  async function refill(deps, work, parent) {
    const { owner, params, requireCurrent, state: { seen }, signal } = work;
    requireCurrent();
    const response = await deps.getJSON("Items", owner.base(Object.assign(
      {},
      params,
      { ParentId: parent.id, StartIndex: parent.offset, Limit: SOURCE_LIMIT, EnableTotalRecordCount: true }
    )), signal);
    requireCurrent();
    const raw = response && response.Items, total = response && response.TotalRecordCount;
    if (!completeSourceWindow(parent, raw, total)) throw owner.mergeRestart("Item inventory changed or was incomplete");
    if (total > CATALOG_LIMIT) return false;
    for (const item of raw) {
      const key = item && typeof item.Id === "string" && norm(item.Id);
      if (!key || !GUID.test(key) || parent.ids.has(key)) throw owner.mergeRestart("Item inventory repeated or omitted identifiers");
      parent.ids.add(key);
      if (!seen.has(key)) parent.buffer.push(item);
    }
    parent.offset += raw.length;
    parent.total = total;
    parent.done = parent.offset === total;
    return true;
  }
  var bufferedCandidates = function(state) {
    const byId = /* @__PURE__ */ new Map();
    state.parents.forEach(function(parent) {
      return parent.buffer.forEach(function(item) {
        const id = norm(item.Id);
        if (!byId.has(id)) byId.set(id, item);
      });
    });
    return byId;
  };
  var rankIds = function(owner, byId, response) {
    const ranked = response && response.Items, found = /* @__PURE__ */ new Set();
    if (!Array.isArray(ranked) || ranked.length !== byId.size || response.TotalRecordCount !== byId.size || ranked.some(function(item) {
      const key = item && typeof item.Id === "string" && norm(item.Id);
      if (!key || !byId.has(key) || found.has(key)) return true;
      found.add(key);
      return false;
    })) throw owner.mergeRestart("Item ranking returned a different identifier set");
    return ranked.map(function(item) {
      return norm(item.Id);
    });
  };
  var consumeRanks = function(owner, state, byId, items, limit) {
    while (state.ranked.length && items.length < limit) {
      const key = state.ranked.shift();
      state.parents.forEach(function(parent) {
        parent.buffer = parent.buffer.filter(function(row) {
          return norm(row.Id) !== key;
        });
      });
      if (!state.seen.has(key)) {
        if (state.seen.size >= CATALOG_LIMIT) throw owner.mergeRestart("Item paging exceeds the supported catalog limit");
        state.seen.add(key);
        items.push(byId.get(key));
      }
      if (state.parents.some(needsRefill)) {
        state.ranked = [];
        break;
      }
    }
  };
  var needParents = function(state, supported, owner, previous) {
    if (supported.includes(false)) {
      if (!previous) return "fallback";
      throw owner.mergeRestart("Item inventory exceeds paging limits");
    }
    state.rawStart = state.parents.reduce(function(sum, parent) {
      return sum + parent.offset;
    }, 0);
    return state.parents.some(needsRefill) ? "refill" : "ready";
  };
  var pageCursor = function(deps, owner, start, limit, scope, signature, libs, previous) {
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1e3) return null;
    if (previous) {
      if (previous.signature !== signature || previous.position !== start) throw owner.mergeRestart("Item paging inputs changed");
      return Object.assign({}, previous, {
        seen: new Set(previous.seen),
        ranked: previous.ranked.slice(),
        parents: previous.parents.map(function(parent) {
          return Object.assign({}, parent, { buffer: parent.buffer.slice(), ids: new Set(parent.ids) });
        })
      });
    }
    if (start !== 0) return null;
    const capture = {};
    deps.visibility.captureRevision(capture, scope);
    return {
      signature,
      capture,
      playedGeneration: deps.playedGeneration(),
      startedAt: Date.now(),
      position: 0,
      rawStart: 0,
      seen: /* @__PURE__ */ new Set(),
      ranked: [],
      parents: libs.map(function(view) {
        return { view, id: view.Id, type: view.CollectionType, offset: 0, total: null, done: false, buffer: [], ids: /* @__PURE__ */ new Set() };
      })
    };
  };
  async function consumeWindow(deps, work, items, limit) {
    const { owner, params, scope, state, requireCurrent, previous, signal } = work;
    const byId = bufferedCandidates(state);
    if (!byId.size) return "done";
    const candidates = Array.from(byId.values());
    if (!await proveCandidates(deps, work, candidates)) {
      if (!previous) return "fallback";
      throw owner.mergeRestart("Item membership proof is unavailable");
    }
    if (!state.ranked.length) {
      requireCurrent();
      const response = await deps.getJSON("Items", {
        userId: scope.uid,
        Ids: candidates.map(function(item) {
          return item.Id;
        }).join(","),
        Recursive: true,
        SortBy: params.SortBy,
        SortOrder: params.SortOrder,
        Fields: "",
        EnableImages: false,
        EnableUserData: false,
        EnableTotalRecordCount: true,
        StartIndex: 0,
        Limit: candidates.length
      }, signal);
      requireCurrent();
      state.ranked = rankIds(owner, byId, response);
    }
    if (!await proveCandidates(deps, work, candidates)) throw owner.mergeRestart("Item membership proof expired");
    consumeRanks(owner, state, byId, items, limit);
    return "continue";
  }
  var finishPage = function(state, items) {
    state.position += items.length;
    const done = state.parents.every(function(parent) {
      return parent.done && !parent.buffer.length;
    });
    return { items, next: state.position, done, total: done ? state.seen.size : null, cursor: state };
  };
  async function mergePage(deps, owner, params, start, limit, libs, previous, cancelled, signal) {
    const signature = owner.mergeSignature(params), scope = owner.scope();
    const state = pageCursor(deps, owner, start, limit, scope, signature, libs, previous);
    if (!state) return null;
    const requireCurrent = guardPage(deps, owner, params, scope, state, libs, cancelled, signal);
    const work = { owner, params, scope, state, requireCurrent, previous, signal };
    const items = [];
    requireCurrent();
    for (let pass = 0; pass < 8 && items.length < limit; pass++) {
      const needing = state.parents.filter(needsRefill);
      if (needing.length) {
        state.ranked = [];
        const supported = await deps.all(needing.map(function(parent) {
          return refill(deps, work, parent);
        }));
        requireCurrent();
        const refillStatus = needParents(state, supported, owner, previous);
        if (refillStatus === "fallback") return null;
        if (refillStatus === "refill") continue;
      }
      const result = await consumeWindow(deps, work, items, limit);
      if (result === "fallback") return null;
      if (result === "done") break;
    }
    requireCurrent();
    return finishPage(state, items);
  }
  function createItemMergePage(deps) {
    return function(owner, params, start, limit, libs, previous, cancelled, signal) {
      return mergePage(deps, owner, params, start, limit, libs, previous, cancelled, signal);
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/data/item-query-page.ts
  var GUID2 = /^[a-f\d]{32}$/i;
  var visibleId = function(views, id) {
    return views.some(function(view) {
      return norm(view.Id) === norm(id);
    });
  };
  var acceptAll = function(deps, items) {
    return items.forEach(function(item) {
      return deps.accept(item);
    });
  };
  var emptyPage = function(start) {
    return { items: [], next: start, done: true, total: 0 };
  };
  var isCurrentQuery = function(deps, scope, signal, scan) {
    requireCurrentSession(signal);
    return deps.sessionLifetime.isActive(scope) && (!scan || deps.visibility.isCurrentRevision(scan));
  };
  var serviceCatalogSupported = function(visibility, owner, params, libs) {
    return libs.length >= 2 && params.SortBy === "DateCreated,SortName" && params.SortOrder === "Descending,Ascending" && !visibility.unknown.size && owner.nativeQueryShape(params) && libs.every(function(view) {
      return view && GUID2.test(norm(view.Id));
    }) && new Set(libs.map(function(view) {
      return norm(view.Id);
    })).size === libs.length;
  };
  var requireSettings = function(deps, unscoped = false) {
    const { visibility } = deps;
    if (!visibility.settingsKnown() || visibility.unknown.has("*") || unscoped && visibility.unknown.size) {
      visibility.retry();
      throw new deps.VisibilityUnknownError();
    }
  };
  var currentPage = function(deps, read, ignoreViews) {
    requireCurrentSession(read.signal);
    if (deps.visibility.isCurrentRevision(read.scan, ignoreViews)) return true;
    if (!deps.sessionLifetime.isActive(read.scope)) return false;
    throw new deps.VisibilityChangedError();
  };
  var directPage = async function(deps, read, parentId, provenParent) {
    const { owner, scope, params, start, limit, scan, empty, signal } = read, { visibility } = deps;
    if (parentId && visibility.unknown.size) {
      const visible2 = await waitForSession(visibility.visibleLibsFor(params.IncludeItemTypes), signal);
      if (!currentPage(deps, read, true) || !visibleId(visible2, parentId)) return empty;
      provenParent = true;
      visibility.captureRevision(scan, scope);
    }
    const res = await deps.getJSON("Items", owner.base(Object.assign(
      {},
      params,
      parentId ? { ParentId: parentId } : null,
      { StartIndex: start, Limit: limit, EnableTotalRecordCount: true }
    )), signal);
    if (!currentPage(deps, read, !visibility.hidden().length)) return empty;
    const visible = visibility.hidden().length && (!provenParent || params.Ids) ? await waitForSession(visibility.verified(res.Items, scope), signal) : res.Items;
    if (!currentPage(deps, read, !visibility.hidden().length)) return empty;
    const total = res && typeof res.TotalRecordCount === "number" ? res.TotalRecordCount : null;
    const next = start + res.Items.length;
    return { items: visible, next, done: res.Items.length < limit || total !== null && next >= total, total };
  };
  var scopedPage = async function(deps, read, cursor, current) {
    const { owner, scope, params, start, limit, scan, empty, signal } = read, { visibility } = deps;
    await waitForSession(visibility.ready(), signal);
    if (!currentPage(deps, read, true)) return empty;
    const libs = await waitForSession(visibility.visibleLibsFor(params.IncludeItemTypes), signal);
    if (!currentPage(deps, read, true)) return empty;
    visibility.captureRevision(scan, scope);
    if (!libs.length) return emptyPage(start);
    if (cursor && !owner.mergeSupported(params, libs)) throw owner.mergeRestart("Item paging visibility changed");
    if (cursor !== void 0 && owner.mergeSupported(params, libs) && (cursor || start === 0)) {
      const merged = await owner.mergePage(params, start, limit, libs, cursor, current, signal);
      if (!currentPage(deps, read, false)) return empty;
      if (merged) {
        acceptAll(deps, merged.items);
        return merged;
      }
    }
    return libs.length === 1 ? directPage(deps, read, libs.at(0).Id, true) : owner.pageFiltered(params, start, limit, scan, signal);
  };
  async function readItemPage(deps, owner, params, start, limit, cursor, current, signal) {
    requireCurrentSession(signal);
    const { visibility, sessionLifetime } = deps, scope = owner.scope();
    await waitForSession(visibility.ready(), signal);
    requireCurrentSession(signal);
    const empty = emptyPage(start);
    if (!sessionLifetime.isActive(scope) || current && !current()) return empty;
    if (cursor && !visibility.isCurrentRevision(cursor.capture)) throw owner.mergeRestart("Item paging visibility changed");
    requireSettings(deps, !params.ParentId);
    const scan = {};
    visibility.captureRevision(scan, scope);
    const parentId = params.ParentId || null;
    if (parentId && visibility.hidden().includes(norm(parentId))) return empty;
    const read = { owner, scope, params, start, limit, scan, empty, signal };
    return !parentId && visibility.hidden().length ? scopedPage(deps, read, cursor, current) : directPage(deps, read, parentId, false);
  }
  var filterBatch = function(raw, visible, kept, limit, deps) {
    const verified = new Map(visible.map(function(item) {
      return [norm(item.Id), item];
    })), added = [];
    let consumed = 0;
    for (; consumed < raw.length && kept.length < limit; consumed++) {
      const key = norm(raw.at(consumed).Id), safe = verified.get(key);
      if (safe) {
        verified.delete(key);
        added.push(safe);
        kept.push(safe);
      }
    }
    acceptAll(deps, added);
    return consumed;
  };
  var checkVerifiedPass = function(deps, scope, scan, signal) {
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope)) return false;
    if (scan && !deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    return true;
  };
  async function pageFiltered(deps, owner, params, start, limit, scan, signal) {
    const scope = owner.scope(), kept = [];
    let next = start;
    for (let pass = 0; pass < 6 && kept.length < limit; pass++) {
      const raw = await owner.query(Object.assign({}, params, { StartIndex: next, Limit: 100 }), null, true, signal);
      if (!checkVerifiedPass(deps, scope, scan, signal)) return emptyPage(start);
      const visible = await waitForSession(deps.visibility.verified(raw, scope), signal);
      if (!checkVerifiedPass(deps, scope, scan, signal)) return emptyPage(start);
      const consumed = filterBatch(raw, visible, kept, limit, deps);
      next += consumed;
      if (consumed < raw.length || raw.length < 100) {
        return { items: kept, next, done: consumed === raw.length && raw.length < 100, total: null };
      }
    }
    return { items: kept, next, done: false, total: null };
  }
  var parentItems = function(deps, owner, read, current, views, single, view) {
    if (!view || typeof view.Id !== "string" || !view.Id.trim()) return Promise.resolve([]);
    const { scope, params, limit, scan, signal } = read, parent = view.Id;
    const currentParent = function() {
      if (!isCurrentQuery(deps, scope, signal)) return false;
      if (!current() || view.Id !== parent || views && !views.includes(view) || deps.visibility.hidden().includes(norm(parent))) {
        throw new deps.VisibilityChangedError();
      }
      return true;
    };
    const queryParent = function() {
      const requested = params.Ids ? String(params.Ids).split(",").length : 0;
      return owner.query(Object.assign({}, params, {
        ParentId: parent,
        StartIndex: single ? params.StartIndex || 0 : 0,
        Limit: single ? limit : Math.max((params.StartIndex || 0) + limit, requested)
      }), null, true, signal).then(function(items) {
        return currentParent() ? items : [];
      });
    };
    return waitForSession(owner.emptyParent(view, params, scope), signal).then(function(empty) {
      return empty || !currentParent() ? [] : queryParent();
    }).catch(function(error) {
      requireCurrentSession(signal);
      if (error instanceof deps.VisibilityChangedError) throw error;
      if (scan?.strictLibraryFailures) {
        scan.invalid = true;
        throw error;
      }
      read.failure = { error };
      return [];
    });
  };
  var explicitParents = async function(deps, owner, read) {
    const { visibility } = deps, { scope, params, libs, hidden, limit, signal } = read;
    const single = libs.length === 1 && !params.Ids;
    const { views, viewsAt, viewsGeneration } = visibility, hiddenKey2 = hidden.join(",");
    const current = function() {
      return isCurrentQuery(deps, scope, signal) && visibility.views === views && visibility.viewsGeneration === viewsGeneration && visibility.hidden().join(",") === hiddenKey2;
    };
    if (views && !viewsAt) throw new deps.VisibilityChangedError();
    const lists = await deps.all(libs.map(function(view) {
      return parentItems(deps, owner, read, current, views, single, view);
    }));
    if (!isCurrentQuery(deps, scope, signal)) return [];
    if (!current()) throw new deps.VisibilityChangedError();
    const merged = uniqueBy([].concat(...lists), function(item) {
      return norm(item.Id);
    });
    const safe = params.Ids ? await waitForSession(visibility.verified(merged, scope), signal) : merged;
    if (!current()) throw new deps.VisibilityChangedError();
    if (!safe.length && read.failure) throw read.failure.error;
    acceptAll(deps, safe);
    return single ? safe : owner.sortMerged(safe, params.SortBy).slice(params.StartIndex || 0, (params.StartIndex || 0) + limit);
  };
  var initializeScan = function(deps, scope, scan, signature) {
    if (!scan.scope) deps.visibility.captureRevision(scan, scope);
    if (!scan.seen) Object.assign(scan, { signature, rawStart: 0, consumed: 0, pending: [], seen: /* @__PURE__ */ new Set(), done: false });
    return scan;
  };
  var activeScan = function(deps, scope, scan, signal) {
    requireCurrentSession(signal);
    if (deps.visibility.isCurrentRevision(scan)) return true;
    scan.invalid = true;
    if (!deps.sessionLifetime.isActive(scope)) return false;
    throw new deps.VisibilityChangedError();
  };
  var filteredItems = async function(deps, owner, read) {
    const { scope, params, scan, limit, signal } = read;
    const want = Math.min(limit * 2 + 12, 1e5), start = params.StartIndex || 0;
    const signatureParams = Object.assign({}, params);
    delete signatureParams.StartIndex;
    const signature = JSON.stringify(signatureParams), state = initializeScan(deps, scope, scan || {}, signature);
    if (!deps.visibility.isCurrentRevision(state) || state.signature !== signature || scan && start !== state.consumed) {
      state.invalid = true;
      throw new deps.VisibilityChangedError();
    }
    const needed = start - state.consumed + limit;
    for (let pass = 0; state.pending.length < needed && !state.done && pass < 10; pass++) {
      const raw = await owner.query(Object.assign({}, params, { StartIndex: state.rawStart, Limit: want }), state, true, signal);
      if (!activeScan(deps, scope, state, signal)) return [];
      const safe = await waitForSession(deps.visibility.verified(raw, scope), signal);
      if (!activeScan(deps, scope, state, signal)) return [];
      acceptAll(deps, safe);
      state.rawStart += raw.length;
      for (const item of safe) {
        const id = norm(item.Id);
        if (!state.seen.has(id)) {
          state.seen.add(id);
          state.pending.push(item);
        }
      }
      state.done = raw.length < want;
    }
    if (state.pending.length < needed && !state.done) console.debug("[Velvetfin] visible item scan reached ten pages");
    const skip = start - state.consumed;
    const result = state.pending.splice(0, skip + limit).slice(skip);
    state.consumed = start + result.length;
    return result;
  };
  var requiresParents = function(deps, owner, params, libs, scan) {
    const nativeScan = scan && libs.length === 2 && owner.nativeScanSupported(params);
    return libs.length <= 2 && (scan?.strictLibraryFailures || !nativeScan && !scan?.mergeUnsupported) || !!deps.visibility.unknown.size;
  };
  var requireMergeInputs = function(owner, params, libs, scan) {
    if (scan?.merge && (!owner.mergeSupported(params, libs) || scan.merge.signature !== owner.mergeSignature(params))) {
      throw owner.mergeRestart("Item scan inputs changed");
    }
  };
  async function scopedItems(deps, owner, read) {
    const { scope, params, scan, libs, limit, signal } = read, { visibility } = deps;
    if (scan?.serviceCatalog && serviceCatalogSupported(visibility, owner, params, libs)) {
      return owner.serviceCatalogPage(params, scan, libs, scope, signal);
    }
    if (scan?.servicePaging) throw new deps.VisibilityChangedError();
    requireMergeInputs(owner, params, libs, scan);
    if (scan && !scan.strictLibraryFailures && !scan.mergeUnsupported && owner.mergeSupported(params, libs)) {
      if (!scan.scope) visibility.captureRevision(scan, scope);
      const previous = scan.merge || null;
      const merged = await owner.mergePage(params, params.StartIndex || 0, limit, libs, previous, void 0, signal);
      if (!isCurrentQuery(deps, scope, signal)) return [];
      if (!visibility.isCurrentRevision(scan) || (scan.merge || null) !== previous) throw new deps.VisibilityChangedError();
      if (merged) {
        Object.assign(scan, { merge: merged.cursor, consumed: merged.next, rawStart: merged.cursor.rawStart, done: merged.done });
        acceptAll(deps, merged.items);
        return merged.items;
      }
      scan.mergeUnsupported = true;
    }
    return requiresParents(deps, owner, params, libs, scan) ? explicitParents(deps, owner, read) : filteredItems(deps, owner, read);
  }
  function createItemPageQueries(deps) {
    return {
      page(owner, params, start, limit, cursor, current, signal) {
        return readItemPage(deps, owner, params, start, limit, cursor, current, signal);
      },
      pageFiltered(owner, params, start, limit, scan, signal) {
        return pageFiltered(deps, owner, params, start, limit, scan, signal);
      },
      scopedItems(owner, read) {
        return scopedItems(deps, owner, read);
      }
    };
  }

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
  function provideIcons(entries) {
    const chunks = window.__velvetfinChunks || (window.__velvetfinChunks = {});
    const icons = chunks.icons || (chunks.icons = /* @__PURE__ */ new Map());
    for (const [name, shapes] of entries) icons.set(name, shapes);
  }

  // velvetfin-chunk-host:router/hash.ts
  function hashParts() {
    return window.__velvetfinChunks.host.hashParts.apply(this, arguments);
  }
  function setUrl() {
    return window.__velvetfinChunks.host.setUrl.apply(this, arguments);
  }
  function urlKey() {
    return window.__velvetfinChunks.host.urlKey.apply(this, arguments);
  }

  // velvetfin-chunk-host:core/scheduler.ts
  function scheduleFrame() {
    return window.__velvetfinChunks.host.scheduleFrame.apply(this, arguments);
  }
  function createDeferredJob() {
    return window.__velvetfinChunks.host.createDeferredJob.apply(this, arguments);
  }
  function monotonicNow() {
    return window.__velvetfinChunks.host.monotonicNow.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/definitions.ts
  var SORT_LABELS = /* @__PURE__ */ new Map([
    ["rating", "Top rated"],
    ["added", "Newest"],
    ["premiere", "Release date"],
    ["name", "A–Z"],
    ["played", "Last watched"],
    ["relevance", "For you"]
  ]);
  var BROWSE_TYPES = [["", "All"], ["Movie", "Movies"], ["Series", "Shows"]];
  function feed(key, title, sorts, mixed, source, options) {
    const definition = {
      key,
      title,
      kind: key === "continue" ? "continue" : "poster",
      sorts: (sorts || []).map(function(id) {
        return [id, SORT_LABELS.get(id)];
      }),
      defaultSort: options?.defaultSort || (sorts ? sorts[0] : null),
      types: mixed ? BROWSE_TYPES : null,
      source
    };
    return Object.assign(definition, options);
  }
  function both(extra) {
    return { query: Object.assign({ IncludeItemTypes: "Movie,Series", Recursive: true }, extra) };
  }
  function builtinFeed(dependencies, key) {
    const { rowNames, data, newEpisodesTag } = dependencies;
    switch (key) {
      case "continue":
        return feed(key, rowNames.continue, null, false, { window: function(signal) {
          return data.continueWatching(signal);
        }, cancelWait: true }, { filterable: false });
      case "recent":
        return feed(
          key,
          rowNames.recent,
          ["premiere", "rating", "name"],
          true,
          { window: function(signal) {
            return data.recent({ movies: 240, episodes: 900, series: 120, out: 400 }, signal);
          }, cancelWait: true }
        );
      case "latestMovies":
        return feed(
          key,
          rowNames.latestMovies,
          ["added", "rating", "premiere", "name"],
          false,
          { query: { IncludeItemTypes: "Movie", Recursive: true } },
          { only: "Movie" }
        );
      case "latestShows":
        return feed(
          key,
          rowNames.latestShows,
          ["added", "rating", "premiere", "name"],
          false,
          { query: { IncludeItemTypes: "Series", Recursive: true } },
          { only: "Series", addedBy: "DateLastContentAdded", tagFor: newEpisodesTag }
        );
      case "because":
        return feed(key, rowNames.because, ["relevance", "rating", "name"], true, { window: function(signal) {
          return data.because(120, signal);
        } }, { filterable: false });
      case "mylist":
        return feed(key, rowNames.mylist, ["added", "rating", "premiere", "name"], true, both({ IsFavorite: true }), { fixedFilters: ["favorite"] });
      case "rewatch":
        return feed(key, rowNames.rewatch, ["played", "rating", "name"], true, both({ Filters: "IsPlayed" }), { fixedFilters: ["played"] });
      case "gems":
        return feed(
          key,
          rowNames.gems,
          ["rating", "added", "premiere", "name"],
          true,
          both({ IsPlayed: false, MinCommunityRating: 7.5 }),
          { fixedFilters: ["played"] }
        );
      default:
        return null;
    }
  }
  function decadeFeed(decades, key, value) {
    const decade = decades.find(function([year]) {
      return String(year) === value;
    });
    if (!decade) return null;
    const [start, title] = decade;
    const years = Array.from({ length: 10 }, function(_, offset) {
      return start + offset;
    });
    return feed(key, title, ["rating", "premiere", "added", "name"], true, both({ Years: years.join(",") }), { fixedFilters: ["year"] });
  }
  function serviceFeed(dependencies, key, value) {
    const settings = dependencies.services.settings(), fingerprint = JSON.stringify(settings);
    const service = dependencies.builtins.concat(settings.custom, [dependencies.other]).find(function(candidate) {
      return candidate.key === value;
    });
    if (!service || settings.hidden.includes(value)) return null;
    return feed(key, dependencies.services.title(service), ["added", "rating", "premiere", "name"], true, {
      window: function(signal) {
        return dependencies.serviceWindow(service, fingerprint, signal);
      }
    });
  }
  var LIBRARY_SPECS = /* @__PURE__ */ new Map([
    ["movies", { title: "Movies", types: "Movie", only: "Movie" }],
    ["tvshows", { title: "TV Shows", types: "Series", only: "Series", addedBy: "DateLastContentAdded", seriesTag: true }],
    ["mixed", { title: "Library", types: "Movie,Series", mixed: true }],
    ["homevideos", { title: "Videos", types: "Video,Movie" }],
    ["musicvideos", { title: "Music Videos", types: "MusicVideo" }]
  ]);
  function pinnedFeed(dependencies, key, id) {
    const pin = dependencies.pinnedRows?.().find(function(entry) {
      return entry.id === id;
    });
    if (!pin) return null;
    if (pin.kind === "tag") return feed(key, pin.name, ["added", "rating", "premiere", "name"], true, both({ Tags: pin.value }));
    return feed(key, pin.name, ["added", "rating", "premiere", "name"], true, {
      window: function(signal) {
        return dependencies.data.pinnedItems(pin, 200, signal);
      }
    });
  }
  function libraryFeed(dependencies, key, value) {
    const sep = value.indexOf(":");
    if (sep <= 0) return null;
    const collectionType = value.slice(0, sep), parentId = value.slice(sep + 1);
    const spec = LIBRARY_SPECS.get(collectionType);
    if (!spec || !parentId) return null;
    const options = {
      only: spec.only,
      defaultSort: "name",
      addedBy: spec.addedBy,
      tagFor: spec.seriesTag ? dependencies.newEpisodesTag : void 0,
      library: { parentId, collectionType }
    };
    return feed(
      key,
      spec.title,
      ["added", "rating", "premiere", "name"],
      !!spec.mixed,
      { query: { ParentId: parentId, IncludeItemTypes: spec.types, Recursive: true } },
      options
    );
  }
  function createBrowseDefinitions(dependencies) {
    return {
      resolve(key) {
        const requested = String(key || "");
        const fixed = builtinFeed(dependencies, requested);
        if (fixed) return fixed;
        const colon = requested.indexOf(":");
        if (colon < 0) return null;
        const kind = requested.slice(0, colon), value = requested.slice(colon + 1);
        if (kind === "decade") return decadeFeed(dependencies.decades, requested, value);
        if (kind === "genre" && value) return feed(requested, value, ["rating", "added", "premiere", "name"], true, both({}), { genreName: value, fixedFilters: ["genre"] });
        if (kind === "service") return serviceFeed(dependencies, requested, value);
        if (kind === "pin" && value) return pinnedFeed(dependencies, requested, value);
        if (kind === "library") return libraryFeed(dependencies, requested, value);
        return null;
      }
    };
  }

  // velvetfin-chunk-host:core/dom.ts
  function el() {
    return window.__velvetfinChunks.host.el.apply(this, arguments);
  }

  // velvetfin-chunk-host:icons/icons.ts
  function icon() {
    return window.__velvetfinChunks.host.icon.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/filter-query.ts
  var FACET_TTL = 5 * 6e4;
  var MAX_FACET_CACHE = 48;
  var facetCache = /* @__PURE__ */ new Map();
  var BROWSE_STORAGE_PREFIX = "velvetfin:browse:";
  var browseStorageKey = function(actor, key) {
    return BROWSE_STORAGE_PREFIX + (typeof actor.server === "string" ? actor.server : "") + ":" + (typeof actor.uid === "string" ? actor.uid : "") + ":" + key;
  };
  var clearBrowseStorage = function() {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const name = sessionStorage.key(i);
        if (name && name.startsWith(BROWSE_STORAGE_PREFIX)) sessionStorage.removeItem(name);
      }
    } catch {
    }
  };
  var clearFilterFacetCache = function() {
    facetCache.clear();
  };
  var byName = function(a, b) {
    return String(a.SortName || a.Name || "").localeCompare(String(b.SortName || b.Name || ""));
  };
  var newest = function(get) {
    return function(a, b) {
      return String(get(b) || "").localeCompare(String(get(a) || "")) || byName(a, b);
    };
  };
  var oldest = function(get) {
    return function(a, b) {
      return String(get(a) || "￿").localeCompare(String(get(b) || "￿")) || byName(a, b);
    };
  };
  function sortFetched(data, list, sort, order = defaultOrderFor(sort)) {
    const out = list.slice();
    const asc = order === "asc";
    switch (sort) {
      case "name":
        return out.sort(function(a, b) {
          return (asc ? 1 : -1) * byName(a, b);
        });
      case "rating":
        return out.sort(function(a, b) {
          return (asc ? (a.CommunityRating || 0) - (b.CommunityRating || 0) : (b.CommunityRating || 0) - (a.CommunityRating || 0)) || byName(a, b);
        });
      case "premiere":
        return out.sort((asc ? oldest : newest)(function(item) {
          return item._released || item.PremiereDate;
        }));
      case "added":
        return out.sort((asc ? oldest : newest)(function(item) {
          return item.DateLastMediaAdded || item.DateCreated;
        }));
      case "played": {
        const sorted = data.sortMerged(out, "DatePlayed");
        return asc ? sorted.slice().reverse() : sorted;
      }
      default:
        return out;
    }
  }
  function emptyFilters() {
    return { played: "", favorite: false, genre: "", year: "", rating: "", letter: "", query: "" };
  }
  function sanitizeFilters(raw) {
    const out = emptyFilters();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    const input = raw;
    if (input.played === "unplayed" || input.played === "played") out.played = input.played;
    if (input.favorite === true) out.favorite = true;
    if (typeof input.genre === "string") out.genre = input.genre.trim();
    if (typeof input.year === "string") out.year = input.year.trim();
    if (typeof input.rating === "string") out.rating = input.rating.trim();
    if (typeof input.letter === "string" && (/^[A-Z]$/.test(input.letter) || input.letter === "#")) out.letter = input.letter;
    if (typeof input.query === "string") out.query = input.query.trim().slice(0, 120);
    return out;
  }
  function hasActiveFilters(filters) {
    return Boolean(filters.played || filters.favorite || filters.genre || filters.year || filters.rating || filters.letter || filters.query);
  }
  function defaultOrderFor(sort) {
    return sort === "name" ? "asc" : "desc";
  }
  function canToggleOrder(sort) {
    return Boolean(sort && sort !== "relevance");
  }
  var mergeCommaTokens = function(existing, extra) {
    const parts = typeof existing === "string" ? existing.split(",").map(function(part) {
      return part.trim();
    }).filter(Boolean) : [];
    for (const token of extra) {
      if (!parts.includes(token)) parts.push(token);
    }
    return parts.join(",");
  };
  var decadeYears = function(decade) {
    const start = Number(decade.slice(0, 4));
    return Array.from({ length: 10 }, function(_, offset) {
      return start + offset;
    }).join(",");
  };
  function applyFiltersToQuery(query, filters) {
    const extra = [];
    if (filters.played === "unplayed") extra.push("IsUnplayed");
    else if (filters.played === "played") extra.push("IsPlayed");
    if (filters.favorite) extra.push("IsFavorite");
    if (extra.length) query.Filters = mergeCommaTokens(query.Filters, extra);
    if (filters.genre) query.Genres = filters.genre;
    if (filters.year === "classic") query.MaxPremiereDate = "1979-12-31";
    else if (/^\d{4}s$/.test(filters.year)) query.Years = decadeYears(filters.year);
    else if (/^\d{4}$/.test(filters.year)) query.Years = filters.year;
    if (filters.rating) query.OfficialRatings = filters.rating;
    if (filters.letter === "#") query.NameLessThan = "A";
    else if (/^[A-Z]$/.test(filters.letter)) query.NameStartsWith = filters.letter;
    if (filters.query) query.SearchTerm = filters.query;
    return query;
  }
  var itemYear = function(item) {
    if (typeof item.ProductionYear === "number" && Number.isFinite(item.ProductionYear)) return item.ProductionYear;
    const raw = item._released || item.PremiereDate;
    if (typeof raw !== "string") return null;
    const year = Number(raw.slice(0, 4));
    return Number.isFinite(year) && year > 0 ? year : null;
  };
  var matchesYearFilter = function(item, yearFilter) {
    const year = itemYear(item);
    if (year === null) return false;
    if (yearFilter === "classic") return year < 1980;
    if (/^\d{4}s$/.test(yearFilter)) {
      const start = Number(yearFilter.slice(0, 4));
      return year >= start && year < start + 10;
    }
    return String(year) === yearFilter;
  };
  var matchesLetterFilter = function(item, letter) {
    const ch = String(item.SortName || item.Name || "").trim().charAt(0).toUpperCase();
    if (!ch) return false;
    return letter === "#" ? !/^[A-Z]$/.test(ch) : ch === letter;
  };
  var matchesUserStateFilter = function(userData, filters) {
    if (filters.played === "unplayed" && userData?.Played) return false;
    if (filters.played === "played" && !userData?.Played) return false;
    return !filters.favorite || Boolean(userData?.IsFavorite);
  };
  var matchesQueryFilter = function(item, query) {
    const needle = query.toLowerCase();
    return [item.Name, item.SeriesName, item.SortName].some(function(text) {
      return typeof text === "string" && text.toLowerCase().includes(needle);
    });
  };
  function matchesFilters(item, filters, readUserData) {
    const userData = readUserData ? readUserData(item) : item.UserData;
    if (!matchesUserStateFilter(userData, filters)) return false;
    if (filters.genre && (!Array.isArray(item.Genres) || !item.Genres.includes(filters.genre))) return false;
    if (filters.year && !matchesYearFilter(item, filters.year)) return false;
    if (filters.rating && item.OfficialRating !== filters.rating) return false;
    if (filters.letter && !matchesLetterFilter(item, filters.letter)) return false;
    if (filters.query && !matchesQueryFilter(item, filters.query)) return false;
    return true;
  }
  var emptyFacets = function() {
    return { genres: [], ratings: [], years: [] };
  };
  var cleanStrings = function(values) {
    if (!Array.isArray(values)) return [];
    const out = [];
    for (const value of values) {
      let text = "";
      if (typeof value === "string") text = value.trim();
      else if (value && typeof value === "object" && typeof value.Name === "string") {
        text = value.Name.trim();
      }
      if (text) out.push(text);
    }
    return out;
  };
  var cleanYears = function(values) {
    return Array.isArray(values) ? values.filter(function(v) {
      return typeof v === "number" && Number.isFinite(v);
    }).slice().sort(function(a, b) {
      return b - a;
    }) : [];
  };
  function facetsFromItems(items) {
    const genres = /* @__PURE__ */ new Set(), ratings = /* @__PURE__ */ new Set(), years = /* @__PURE__ */ new Set();
    for (const item of items) {
      if (Array.isArray(item.Genres)) item.Genres.forEach(function(g) {
        if (typeof g === "string" && g.trim()) genres.add(g.trim());
      });
      if (typeof item.OfficialRating === "string" && item.OfficialRating.trim()) ratings.add(item.OfficialRating.trim());
      const year = itemYear(item);
      if (year !== null) years.add(year);
    }
    return {
      genres: Array.from(genres).sort(function(a, b) {
        return a.localeCompare(b);
      }),
      ratings: Array.from(ratings).sort(function(a, b) {
        return a.localeCompare(b);
      }),
      years: Array.from(years).sort(function(a, b) {
        return b - a;
      })
    };
  }
  var mergeFacetResponses = function(responses) {
    const genres = /* @__PURE__ */ new Set(), ratings = /* @__PURE__ */ new Set(), years = /* @__PURE__ */ new Set();
    for (const raw of responses) {
      if (!raw || typeof raw !== "object") continue;
      cleanStrings(raw.Genres).forEach(function(g) {
        return genres.add(g);
      });
      cleanStrings(raw.OfficialRatings).forEach(function(r) {
        return ratings.add(r);
      });
      cleanYears(raw.Years).forEach(function(y) {
        return years.add(y);
      });
    }
    return {
      genres: Array.from(genres).sort(function(a, b) {
        return a.localeCompare(b);
      }),
      ratings: Array.from(ratings).sort(function(a, b) {
        return a.localeCompare(b);
      }),
      years: Array.from(years).sort(function(a, b) {
        return b - a;
      })
    };
  };
  var resolveFacetScope = async function(actor, parentId, includeItemTypes, visibility, sessionLifetime, signal) {
    if (parentId) return { parentIds: [parentId], hiddenKey: "" };
    if (!visibility.settingsKnown()) return null;
    await waitForView(Promise.resolve(visibility.ready()), signal);
    if (signal.aborted || !sessionLifetime.isActive(actor)) return null;
    if (!visibility.settingsKnown() || visibility.unknown?.has("*")) return null;
    const hidden = visibility.hidden(), hiddenKey2 = hidden.slice().sort(function(a, b) {
      return a.localeCompare(b);
    }).join(",");
    if (!hidden.length) return { parentIds: [""], hiddenKey: hiddenKey2 };
    const visible = await waitForView(visibility.visibleLibsFor(includeItemTypes || null), signal);
    if (signal.aborted || !sessionLifetime.isActive(actor) || !visible) return null;
    const parentIds = visible.map(function(v) {
      return String(v.Id || "").trim();
    }).filter(Boolean);
    return parentIds.length ? { parentIds, hiddenKey: hiddenKey2 } : null;
  };
  async function readFilterFacets(actor, query, visibility, sessionLifetime, signal) {
    const uid = typeof actor.uid === "string" ? actor.uid : "", server = typeof actor.server === "string" ? actor.server : "";
    if (!uid || !actor.client || !sessionLifetime.isActive(actor) || signal.aborted) return emptyFacets();
    const client = actor.client;
    const parentId = typeof query.ParentId === "string" ? query.ParentId : "";
    const includeItemTypes = typeof query.IncludeItemTypes === "string" ? query.IncludeItemTypes : "";
    try {
      const resolved = await resolveFacetScope(actor, parentId, includeItemTypes, visibility, sessionLifetime, signal);
      if (!resolved) return emptyFacets();
      const cacheKey = [server, uid, resolved.parentIds.join(","), includeItemTypes, resolved.hiddenKey].join("|");
      const cached = facetCache.get(cacheKey), now = monotonicNow();
      if (cached && now >= cached.at && now - cached.at < FACET_TTL) return cached.facets;
      const responses = await waitForView(Promise.all(resolved.parentIds.map(function(pid) {
        const params = { userId: uid };
        if (pid) params.parentId = pid;
        if (includeItemTypes) params.includeItemTypes = includeItemTypes;
        return Promise.resolve(client.getJSON(client.getUrl("Items/Filters", params)));
      })), signal);
      if (signal.aborted || !sessionLifetime.isActive(actor) || !responses) return emptyFacets();
      const facets = mergeFacetResponses(responses);
      if (!facetCache.has(cacheKey) && facetCache.size >= MAX_FACET_CACHE) {
        const oldestKey = facetCache.keys().next().value;
        if (oldestKey !== void 0) facetCache.delete(oldestKey);
      }
      facetCache.set(cacheKey, { at: monotonicNow(), facets });
      return facets;
    } catch {
      return emptyFacets();
    }
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/filters.ts
  var DECADES = ["2020s", "2010s", "2000s", "1990s", "1980s"];
  var LETTERS = ["#", ...Array.from({ length: 26 }, function(_, index) {
    return String.fromCharCode(65 + index);
  })];
  var yearLabel = function(value) {
    return value === "classic" ? "Before 1980" : value;
  };
  var buildMenuList = function(items, current, pick) {
    const list = el("div", { class: "mqh-filter-options", role: "listbox" });
    items.forEach(function({ value, text }) {
      const option = el("button", {
        type: "button",
        class: "mqh-filter-option",
        role: "option",
        "aria-selected": String(value === current),
        text
      });
      option.addEventListener("click", function() {
        pick(value);
      });
      list.append(option);
    });
    return list;
  };
  var buildLetterGrid = function(current, pick) {
    const wrap = el("div", { class: "mqh-filter-letters", role: "listbox", "aria-label": "Starting letter" });
    const allBtn = el("button", {
      type: "button",
      class: "mqh-filter-option mqh-filter-letter-all",
      role: "option",
      "aria-selected": String(!current),
      text: "All letters"
    });
    allBtn.addEventListener("click", function() {
      pick("");
    });
    wrap.append(allBtn);
    LETTERS.forEach(function(letter) {
      const btn = el("button", {
        type: "button",
        class: "mqh-filter-letter",
        role: "option",
        "aria-selected": String(letter === current),
        text: letter
      });
      btn.addEventListener("click", function() {
        pick(current === letter ? "" : letter);
      });
      wrap.append(btn);
    });
    return wrap;
  };
  var MENU_SPECS = [
    {
      key: "genre",
      label: "Genre",
      activeLabel: function(value) {
        return "Genre: " + value;
      },
      buildOptions: function(facets, current, pick) {
        const values = facets.genres.slice();
        if (current && !values.includes(current)) values.unshift(current);
        return buildMenuList([{ value: "", text: "All genres" }, ...values.map(function(g) {
          return { value: g, text: g };
        })], current, pick);
      }
    },
    {
      key: "year",
      label: "Year",
      activeLabel: function(value) {
        return "Year: " + yearLabel(value);
      },
      buildOptions: function(facets, current, pick) {
        const items = [
          { value: "", text: "All years" },
          ...DECADES.map(function(decade) {
            return { value: decade, text: decade };
          }),
          { value: "classic", text: "Before 1980" }
        ];
        for (const yr of facets.years.slice(0, 30)) items.push({ value: String(yr), text: String(yr) });
        return buildMenuList(items, current, pick);
      }
    },
    {
      key: "rating",
      label: "Rating",
      activeLabel: function(value) {
        return "Rating: " + value;
      },
      buildOptions: function(facets, current, pick) {
        const values = facets.ratings.slice();
        if (current && !values.includes(current)) values.unshift(current);
        return buildMenuList([{ value: "", text: "All ratings" }, ...values.map(function(r) {
          return { value: r, text: r };
        })], current, pick);
      }
    },
    {
      key: "letter",
      label: "A–Z",
      activeLabel: function(value) {
        return "Letter: " + value;
      },
      buildOptions: function(_facets, current, pick) {
        return buildLetterGrid(current, pick);
      }
    }
  ];
  var addTogglePills = function(bar, fixed, options, closeMenu) {
    const unplayed = !fixed.has("played") ? el("button", { type: "button", class: "mqh-filter-pill", "aria-pressed": "false", text: "Unplayed" }) : null;
    const played = !fixed.has("played") ? el("button", { type: "button", class: "mqh-filter-pill", "aria-pressed": "false", text: "Played" }) : null;
    const favorites = !fixed.has("favorite") ? el("button", { type: "button", class: "mqh-filter-pill", "aria-pressed": "false", text: "Favorites" }) : null;
    unplayed?.addEventListener("click", function() {
      closeMenu();
      options.onChange({ played: options.getFilters().played === "unplayed" ? "" : "unplayed" });
    });
    played?.addEventListener("click", function() {
      closeMenu();
      options.onChange({ played: options.getFilters().played === "played" ? "" : "played" });
    });
    favorites?.addEventListener("click", function() {
      closeMenu();
      options.onChange({ favorite: !options.getFilters().favorite });
    });
    if (unplayed) bar.append(unplayed);
    if (played) bar.append(played);
    if (favorites) bar.append(favorites);
    return { unplayed, played, favorites };
  };
  var syncMenuTriggers = function(triggers, current, facets) {
    for (const [key, entry] of triggers) {
      const value = Reflect.get(current, key);
      const active = Boolean(value);
      entry.label.textContent = active ? entry.spec.activeLabel(value) : entry.spec.label;
      entry.button.classList.toggle("is-active", active);
      entry.button.setAttribute("aria-pressed", String(active));
      if (key === "genre") entry.button.hidden = !active && facets.genres.length === 0 && facets.years.length > 0;
      if (key === "rating") entry.button.hidden = !active && facets.ratings.length === 0;
    }
  };
  var bindMenuDismiss = function(signal, popover, triggers, getOpen, closeMenu) {
    const onDocDown = function(event) {
      if (!getOpen()) return;
      const target = event.target;
      if (target && (popover.contains(target) || Array.from(triggers.values()).some(function(entry) {
        return entry.button.contains(target);
      }))) return;
      closeMenu();
    };
    const onDocKey = function(event) {
      if (getOpen() && event.key === "Escape") {
        event.stopPropagation();
        closeMenu(true);
      }
    };
    document.addEventListener("pointerdown", onDocDown, true);
    document.addEventListener("keydown", onDocKey, true);
    signal.addEventListener("abort", function() {
      closeMenu();
      document.removeEventListener("pointerdown", onDocDown, true);
      document.removeEventListener("keydown", onDocKey, true);
    }, { once: true });
  };
  var addMenuPills = function(bar, fixed, openMenu) {
    const triggers = /* @__PURE__ */ new Map();
    for (const spec of MENU_SPECS) {
      if (fixed.has(spec.key)) continue;
      const wrap = el("div", { class: "mqh-filter-item" });
      const label = el("span", { class: "mqh-filter-pill-label", text: spec.label });
      const button = el("button", {
        type: "button",
        class: "mqh-filter-pill mqh-filter-pill--menu",
        "aria-haspopup": "listbox",
        "aria-expanded": "false"
      }, label, icon("down"));
      button.addEventListener("click", function() {
        return openMenu(spec, wrap, button);
      });
      wrap.append(button);
      bar.append(wrap);
      triggers.set(spec.key, { wrap, button, label, spec });
    }
    return triggers;
  };
  var addQuickFilter = function(bar, fixed, options, closeMenu) {
    if (fixed.has("query")) return null;
    const input = el("input", {
      type: "search",
      class: "mqh-filter-input",
      placeholder: "Filter titles…",
      "aria-label": "Filter titles in this list",
      autocomplete: "off",
      spellcheck: "false"
    });
    let debounce = null;
    const cancelDebounce = function() {
      debounce?.finish();
      debounce = null;
    };
    const flush = function() {
      cancelDebounce();
      const next = input.value.trim().slice(0, 120);
      if (next !== options.getFilters().query) options.onChange({ query: next });
    };
    input.addEventListener("input", function() {
      closeMenu();
      cancelDebounce();
      if (!options.signal.aborted) {
        debounce = createDeferredJob(options.signal);
        debounce.schedule(220, flush);
      }
    });
    input.addEventListener("keydown", function(event) {
      if (event.key === "Enter") flush();
      else if (event.key === "Escape" && input.value) {
        event.stopPropagation();
        input.value = "";
        flush();
      }
    });
    bar.append(el("label", { class: "mqh-filter-search" }, input));
    return {
      reset() {
        cancelDebounce();
        input.value = "";
      },
      sync(query) {
        if (document.activeElement !== input && input.value !== query) input.value = query;
      }
    };
  };
  function buildFilterBar(options) {
    const fixed = new Set(options.fixed || []);
    const bar = el("div", { class: "mqh-browse-filters", role: "group", "aria-label": "Filters" });
    let facets = emptyFacets(), openKey = null;
    const popover = el("div", { class: "mqh-filter-popover", hidden: true });
    let triggers = /* @__PURE__ */ new Map();
    const closeMenu = function(restoreFocus = false) {
      if (!openKey) return;
      const active = triggers.get(openKey);
      openKey = null;
      popover.hidden = true;
      popover.textContent = "";
      popover.classList.remove("mqh-filter-popover--end");
      active.button.setAttribute("aria-expanded", "false");
      if (restoreFocus && active.button.isConnected) active.button.focus();
    };
    const toggles = addTogglePills(bar, fixed, options, closeMenu);
    const openMenu = function(spec, wrap, button) {
      const wasOpen = openKey === spec.key;
      closeMenu();
      if (wasOpen) return;
      openKey = spec.key;
      button.setAttribute("aria-expanded", "true");
      const current = Reflect.get(options.getFilters(), spec.key);
      popover.textContent = "";
      popover.append(spec.buildOptions(facets, current, function(value) {
        closeMenu(true);
        options.onChange({ [spec.key]: value });
      }));
      popover.classList.remove("mqh-filter-popover--end");
      popover.hidden = false;
      wrap.append(popover);
      const rect = popover.getBoundingClientRect();
      const rtl = getComputedStyle(popover).direction === "rtl";
      popover.classList.toggle("mqh-filter-popover--end", rect.width > 0 && (rtl ? rect.left < 8 : rect.right > window.innerWidth - 8));
    };
    triggers = addMenuPills(bar, fixed, openMenu);
    const quickFilter = addQuickFilter(bar, fixed, options, closeMenu);
    const clear = el("button", { type: "button", class: "mqh-filter-clear", hidden: true, text: "Clear" });
    clear.addEventListener("click", function() {
      quickFilter?.reset();
      closeMenu();
      options.onChange(emptyFilters());
    });
    bar.append(clear);
    const sync = function() {
      const current = options.getFilters();
      toggles.unplayed?.setAttribute("aria-pressed", String(current.played === "unplayed"));
      toggles.played?.setAttribute("aria-pressed", String(current.played === "played"));
      toggles.favorites?.setAttribute("aria-pressed", String(current.favorite));
      syncMenuTriggers(triggers, current, facets);
      quickFilter?.sync(current.query);
      clear.hidden = !hasActiveFilters(current);
    };
    bindMenuDismiss(options.signal, popover, triggers, function() {
      return openKey;
    }, closeMenu);
    sync();
    return { node: bar, sync, setFacets(next) {
      facets = next;
      sync();
    } };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/rows/home-root.ts
  function createHomeRoot() {
    const holder = document.createElement("div");
    holder.innerHTML = '<div is="emby-itemscontainer" class="mqh-root itemsContainer" data-multiselect="false"></div>';
    return holder.firstChild;
  }

  // velvetfin-chunk-host:storage/browser-storage.ts
  function storageGet() {
    return window.__velvetfinChunks.host.storageGet.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/library-host.ts
  var LIBRARY_ROUTE_TYPES = /* @__PURE__ */ new Map([
    ["#/movies", "movies"],
    ["#/tv", "tvshows"],
    ["#/mixed", "mixed"],
    ["#/homevideos", "homevideos"],
    ["#/musicvideos", "musicvideos"]
  ]);
  var DEFAULT_LIBRARY_TABS = /* @__PURE__ */ new Set(["", "0", "movies", "series", "shows", "media", "videos"]);
  var parseLibraryRoute = function(hash, makeParams) {
    const parts = hashParts(hash, makeParams);
    if (!parts) return null;
    let end = parts.path.length;
    while (end > 2 && parts.path.charCodeAt(end - 1) === 47) end--;
    const basePath = parts.path.slice(0, end).toLowerCase();
    const collectionType = LIBRARY_ROUTE_TYPES.get(basePath);
    if (!collectionType || parts.params.get("mqClassic") === "1") return null;
    if (!DEFAULT_LIBRARY_TABS.has((parts.params.get("tab") || "").toLowerCase())) return null;
    const parentId = (parts.params.get("topParentId") || parts.params.get("parentId") || "").trim();
    if (!parentId) return null;
    return { path: basePath, parentId, collectionType, key: "library:" + collectionType + ":" + parentId };
  };
  var VISIBLE_LIBRARY_SELECTOR = ".libraryPage:not(.hide):not(#indexPage):not(#itemDetailPage):not(#videoOsdPage)";
  async function readDirectLibraryPage(deps, params, start, limit, signal) {
    requireCurrentSession(signal);
    const scope = deps.data.scope(), uid = typeof scope.uid === "string" ? scope.uid : "";
    if (!uid || !scope.client || !deps.sessionLifetime.isActive(scope)) return { items: [], next: start, done: true, total: 0 };
    const query = deps.data.base(Object.assign({}, params, { StartIndex: start, Limit: limit, EnableTotalRecordCount: true }));
    const res = await deps.data.getJSON("Items", query, signal);
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope)) return { items: [], next: start, done: true, total: 0 };
    const items = res.Items;
    items.forEach(function(item) {
      return deps.acceptItem?.(item);
    });
    const total = typeof res.TotalRecordCount === "number" ? res.TotalRecordCount : null;
    const next = start + items.length;
    return { items, next, done: items.length < limit || total !== null && next >= total, total };
  }
  var visibleLibraryPage = function(candidate) {
    if (candidate && candidate.classList.contains("libraryPage") && candidate.id !== "indexPage" && candidate.id !== "itemDetailPage" && candidate.id !== "videoOsdPage" && candidate.isConnected && !candidate.classList.contains("hide")) {
      return candidate;
    }
    return document.querySelector(VISIBLE_LIBRARY_SELECTOR);
  };
  var unmountLibraryRoot = function(owner, deps, target) {
    const page = target || owner.node?.closest(".libraryPage") || null;
    if (owner.node && (!target || owner.node.closest(".libraryPage") === target)) owner.detach();
    document.querySelectorAll(".libraryPage.mqh-library-mounted").forEach(function(mounted) {
      if (target && mounted !== target) return;
      const root = mounted._mqLibraryRoot;
      if (root) {
        if (deps.pop.root === root) {
          deps.pop.cancel();
          deps.pop.close(true);
          deps.pop.root = null;
        }
        root.remove();
      }
      mounted.classList.remove("mqh-library-mounted");
    });
    if (!document.querySelector(".libraryPage.mqh-library-mounted")) document.documentElement.classList.remove("mqh-library-active");
    if (page && !page.classList.contains("hide") && page.isConnected && deps.libraryHover?.eligible(page)) {
      deps.libraryHover.prepare(page);
      deps.pop.attach(page);
    }
  };
  var applyResolvedTitle = function(owner, deps, key, parentId) {
    const applyFrom = function(views) {
      const match = views?.find(function(view) {
        return norm(view.Id) === norm(parentId);
      });
      if (!match?.Name || owner.key !== key || !owner.state) return false;
      owner.state.title = match.Name;
      owner.setTitle(match.Name);
      return true;
    };
    if (applyFrom(deps.visibility.views)) return;
    void deps.visibility.getViews().then(function(views) {
      applyFrom(views);
    }, function() {
    });
  };
  var createLibraryRoot = function() {
    const root = createHomeRoot();
    root.classList.add("mqh-library-root");
    return root;
  };
  var activeLibraryTabZero = function(page, parentId, uid, explicitTabIndex) {
    if (typeof explicitTabIndex === "number") return explicitTabIndex === 0;
    const activeTab = page.querySelector(".pageTabContent.is-active");
    if (activeTab) {
      const idx = activeTab.getAttribute("data-index");
      if (idx !== null) return idx === "0";
      const tabs = Array.from(page.querySelectorAll(".pageTabContent"));
      if (tabs.length > 1) return tabs.indexOf(activeTab) === 0;
    }
    const tabBtn = document.querySelector(".headerTabs .emby-tab-button-active[data-index]");
    if (tabBtn) return tabBtn.getAttribute("data-index") === "0";
    const tabHost = document.querySelector('.headerTabs [is="emby-tabs"]');
    if (typeof tabHost?.selectedIndex === "number" && tabHost.selectedIndex >= 0) return tabHost.selectedIndex === 0;
    const landing = typeof uid === "string" && uid ? storageGet(uid + "-landing-" + parentId) : null;
    return !(landing && !DEFAULT_LIBRARY_TABS.has(landing.toLowerCase()));
  };
  function createBrowseLibraryHost(deps) {
    const host = {
      syncLibrary(owner, candidate, tabIndex) {
        const route = parseLibraryRoute(location.hash || "", function(query) {
          return deps.parseQuery(query);
        });
        const page = visibleLibraryPage(candidate);
        const uid = deps.userId();
        const eligible = Boolean(route && page && deps.themeOn() && deps.libraryBrowseOn() && !document.documentElement.classList.contains("layout-tv") && uid && activeLibraryTabZero(page, route.parentId, uid, tabIndex));
        if (!eligible || !route || !page) {
          if (owner.def?.library || document.querySelector(".libraryPage.mqh-library-mounted")) {
            unmountLibraryRoot(owner, deps, candidate || void 0);
          }
          return;
        }
        document.querySelectorAll(".libraryPage.mqh-library-mounted").forEach(function(other) {
          if (other !== page) unmountLibraryRoot(owner, deps, other);
        });
        const libRoot = page._mqLibraryRoot || (page._mqLibraryRoot = createLibraryRoot());
        if (libRoot.parentElement !== page) page.append(libRoot);
        page.classList.add("mqh-library-mounted");
        deps.libraryHover?.stopArtwork(page);
        document.documentElement.classList.add("mqh-library-active");
        deps.pop.attach(libRoot);
        if (!owner.node || owner.key !== route.key || owner.node.parentElement !== libRoot) {
          owner.open(route.key, { fromUrl: true, targetRoot: libRoot });
        }
        applyResolvedTitle(owner, deps, route.key, route.parentId);
      },
      detachLibrary(owner, target) {
        if (!owner.def?.library && !document.querySelector(".libraryPage.mqh-library-mounted")) return;
        unmountLibraryRoot(owner, deps, target);
      },
      openClassic(owner) {
        const parts = hashParts(location.hash || "", function(query2) {
          return deps.parseQuery(query2);
        });
        if (!parts) return;
        parts.params.set("mqClassic", "1");
        const query = parts.params.toString();
        try {
          history.pushState(null, "", location.pathname + location.search + parts.path + "?" + query);
        } catch {
        }
        host.syncLibrary(owner);
      }
    };
    return host;
  }

  // velvetfin-chunk-host:core/lazy-style.ts
  function ensureStylesheet() {
    return window.__velvetfinChunks.host.ensureStylesheet.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/home-return.ts
  var interruptionEvents = ["wheel", "touchstart", "keydown", "pointerdown"];
  var routeEvents = ["hashchange", "popstate"];
  function openHomeReturn(previous, root, capture) {
    if (!capture) return previous?.root === root ? previous : null;
    const active = document.activeElement;
    return { root, opener: active && root.contains(active) ? active : null, scrollY: window.scrollY };
  }
  var queueHistoryScroll = function(deps, owner, root, y) {
    const signal = root._mqHome?.lifetime?.signal, actor = root._mqActor, url = location.href;
    if (!signal || signal.aborted || !actor || !deps.sessionLifetime.isActive(actor)) return;
    let frame = null;
    const cancel = function() {
      if (owner.stopHomeReturn !== cancel) return;
      owner.stopHomeReturn = null;
      signal.removeEventListener("abort", cancel);
      interruptionEvents.forEach(function(type) {
        window.removeEventListener(type, cancel, true);
      });
      routeEvents.forEach(function(type) {
        window.removeEventListener(type, routeChanged);
      });
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
    const routeChanged = function() {
      if (location.href !== url) cancel();
    };
    const restore = function() {
      if (owner.stopHomeReturn !== cancel) return;
      frame = null;
      cancel();
      if (deps.home.root === root && deps.homeVisible(root) && deps.sessionLifetime.isActive(actor) && location.href === url && Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    };
    owner.stopHomeReturn = cancel;
    signal.addEventListener("abort", cancel, { once: true });
    interruptionEvents.forEach(function(type) {
      window.addEventListener(type, cancel, { passive: true, capture: true });
    });
    routeEvents.forEach(function(type) {
      window.addEventListener(type, routeChanged);
    });
    frame = scheduleFrame(restore);
  };
  function restoreHomeReturn(deps, owner, host, target, historyTraversal) {
    if (!host?.isConnected || host !== deps.home.root) return;
    const owned = target?.root === host ? target : null, opener = owned?.opener;
    if (opener && host.contains(opener)) opener.focus({ preventScroll: true });
    window.scrollTo(0, owned?.scrollY || 0);
    if (historyTraversal && owned) queueHistoryScroll(deps, owner, host, owned.scrollY);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/navigation.ts
  var canRestore = function(deps, last, root, key, ctx, opts) {
    return !!(opts.fromUrl && !opts.fresh && last?.actor && last.root === root && deps.sessionLifetime.isActive(last.actor) && last.key === key && last.ctx === ctx && Date.now() - last.at < 5 * 6e4 && last.state.items.length && !last.state.error && !last.state._favoriteInvalid && !last.state._playedInvalid && !last.state.all?._mqPartial);
  };
  var restoredState = function(last) {
    const { state } = last;
    return { ...state, items: state.items.slice(), seen: new Set(state.seen || state.items.map(function(item) {
      return norm(item.Id);
    })), loading: false };
  };
  var openContent = function(deps, owner, node, def, state, y, restore, replay) {
    if (restore) {
      if (state.title) owner.setTitle(state.title);
      state.titles = deps.cardTitles();
      node._ui.grid.append(...deps.cardsFor(state.items, def.kind, { tagFor: def.tagFor, poster: def.kind !== "continue", caption: true }));
      owner.paint();
      owner.restoreScroll(y, state);
      if (!state.done && !state._libraryInvalid) owner.watch();
      return;
    }
    owner.frozen = !!replay;
    owner.paint();
    if (replay) void owner.restoreLibrarySnapshot(replay, state);
    else void owner.load();
  };
  var attachFeed = function(deps, owner, root, key, def, state) {
    owner.key = key;
    owner.def = def;
    owner.state = state;
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(deps.data.scope()).signal);
    const node = owner.build(key, def, state);
    owner.node = node;
    root.append(node);
    if (root === deps.home.root) {
      root.classList.add("is-browsing");
      (root._mqhHero || deps.home.hero)?.pause(true);
    }
    deps.pop.cancel();
    deps.pop.close(true);
  };
  var showFeed = function(deps, owner, root, key, def, refresh, replay, swapping, opts) {
    const ctx = owner.context(key), last = owner.last;
    const restore = canRestore(deps, last, root, key, ctx, opts);
    const state = restore ? restoredState(last) : owner.fresh(key, def);
    if (replay) Object.assign(state, { sort: replay.sort, order: replay.order, type: replay.type, filters: replay.filters, title: replay.title });
    const y = owner.refreshScrollY(restore, last, !!replay, refresh);
    attachFeed(deps, owner, root, key, def, state);
    let inUrl = false;
    if (!opts.targetRoot) inUrl = opts.fromUrl ? true : owner.setUrl(key, !swapping);
    owner.inUrl = inUrl;
    owner.routeUrl = location.href;
    owner.path = owner.hashParts()?.path ?? null;
    owner.last = { root, key, ctx, actor: deps.data.scope(), state, scrollY: y, at: Date.now() };
    if (replay) owner.reserveRefreshHeight(replay);
    else owner.prepareNewFeed(refresh, opts.preserveScroll);
    const node = owner.node;
    if (!opts.preserveFocus) node._ui.title.focus({ preventScroll: true });
    openContent(deps, owner, node, def, state, y, restore, replay);
  };
  var openFeed = function(deps, owner, key, opts) {
    if (opts.fresh) deps.data.emptyParents.clear();
    const root = opts.targetRoot || deps.home.root;
    if (!root?.isConnected) return;
    const isHomeRoot = root === deps.home.root;
    const refresh = isHomeRoot ? owner.refreshForRoot(root) : null;
    const replay = isHomeRoot && opts.fromUrl && owner.validRefresh(refresh) ? refresh : null;
    const def = deps.resolveFeed(key);
    if (!def) {
      if (isHomeRoot && owner.urlKey() === key) owner.setUrl(null, false);
      return;
    }
    ensureStylesheet("browse.css", "velvetfin-browse");
    if (owner.isOpenIn(root) && owner.key === key) return;
    const swapping = isHomeRoot && owner.isOpenIn(root);
    if (isHomeRoot) {
      owner.homeReturn = openHomeReturn(owner.homeReturn, root, !swapping && !opts.fromUrl);
      owner.detachLibrary?.();
    }
    owner.detach();
    showFeed(deps, owner, root, key, def, refresh, replay, swapping, opts);
  };
  var browseHistory = function() {
    const state = history.state;
    return !!(state && typeof state === "object" && "mqBrowse" in state && state.mqBrowse);
  };
  var closeAfterNativeBack = function(owner) {
    const { node, key, lifetime } = owner;
    if (!lifetime || lifetime.signal.aborted || owner.backPending) return;
    owner.backPending = true;
    const fallback = createDeferredJob(lifetime.signal);
    fallback.schedule(700, function() {
      fallback.finish();
      owner.backPending = false;
      if (owner.node === node && owner.urlKey() === key) owner.close({ fromUrl: true });
    });
    history.back();
  };
  var closeFeed = function(deps, owner, fromUrl, historyTraversal) {
    owner.cancelRefresh(owner.refreshPosition, false);
    if (!owner.node) return;
    if (!fromUrl && browseHistory() && owner.urlKey()) {
      closeAfterNativeBack(owner);
      return;
    }
    const target = owner.homeReturn, host = owner.detach();
    owner.homeReturn = null;
    restoreHomeReturn(deps, owner, host, target, historyTraversal);
    if (owner.urlKey()) owner.setUrl(null, false);
    owner.inUrl = false;
    deps.services.resumeRows(host);
    if (host && host === deps.home.root && deps.homeVisible(host)) {
      deps.home.refreshLive?.();
      deps.home.updateFeeds?.();
    }
  };
  var plainClick = function(event) {
    return !(event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  };
  var isNativeHome = function(deps, url) {
    const [path, query] = url.hash.split("?"), params = deps.parseQuery(query || "");
    const homePaths = ["#/", "#/home", "#/home/", "#/home.html", "#/home.html/"];
    return homePaths.includes(path) && (!params.has("tab") || params.get("tab") === "0");
  };
  var navigateHeader = function(deps, owner, event) {
    if (!plainClick(event)) return;
    const link = event.target.closest?.(".MuiAppBar-root a[href], .skinHeader a[href]");
    if (!owner.node || !link || link.target && link.target !== "_self") return;
    let url;
    try {
      url = deps.parseUrl(link.href, location.href);
    } catch {
      return;
    }
    if (url.origin !== location.origin) return;
    const nativeHome = isNativeHome(deps, url);
    const page = deps.home.root?.closest("#indexPage");
    if (!owner.urlKey() || !owner.isOpen() || !page || page.classList.contains("hide") || !nativeHome) {
      if (owner.def?.library && owner.detachLibrary) owner.detachLibrary();
      else owner.detach();
      return;
    }
    const ownEntry = !owner.backPending && browseHistory() && owner.urlKey();
    event.preventDefault();
    event.stopImmediatePropagation();
    owner.close({ fromUrl: true });
    owner.setUrl(null, false);
    if (ownEntry) history.back();
  };
  var syncFeedRoute = function(deps, owner, key, opts) {
    owner.setDialogHold(null);
    const root = deps.home.root;
    if (!deps.homeOn() || !root?.isConnected) return;
    const options = { fromUrl: true, fresh: opts.fresh, preserveFocus: opts.preserveFocus, preserveScroll: opts.preserveScroll };
    if (!owner.isOpen() || owner.key !== key) {
      owner.open(key, options);
      return;
    }
    const actor = owner.owner(), last = owner.last;
    if (owner.routeUrl !== location.href || !actor || !deps.sessionLifetime.isActive(actor) || !last || last.ctx !== owner.context(key)) {
      owner.detach();
      owner.open(key, options);
      return;
    }
    const state = owner.state;
    if ((state?._favoriteInvalid || state?._playedInvalid) && !owner.activeDialog() && deps.homeVisible(root)) {
      owner.change({}, true);
      return;
    }
    if (!opts.shown) return;
    owner.restoreScroll(last.state === state ? last.scrollY : 0, state);
    if (state?.all?._mqPartial && deps.sessionLifetime.isActive(last.actor)) owner.retryPartial(state, last.actor);
  };
  var holdDialog = function(deps, owner, dialog, actor) {
    if (owner.dialogHold?.dialog === dialog) return;
    const current = function() {
      return deps.sessionLifetime.isActive(held.actor) && owner.state === held.state && owner.isOpen();
    };
    const observer = new MutationObserver(function() {
      if (owner.dialogHold !== held) return;
      if (!current()) {
        owner.setDialogHold(null);
        return;
      }
      if (held.dialog.isConnected) return;
      const remaining = owner.activeDialog();
      if (remaining) {
        held.dialog = remaining;
        return;
      }
      owner.setDialogHold(null);
      const parts = owner.hashParts();
      if (current() && parts && parts.path === owner.path && !owner.urlKey()) {
        owner.setUrl(held.key, false);
        owner.sync();
      }
    });
    const held = { state: owner.state, key: owner.key, dialog, actor, observer };
    observer.observe(document.body, { childList: true, subtree: true });
    owner.setDialogHold(held);
  };
  var syncNativeRoute = function(deps, owner, historyTraversal) {
    if (owner.node && owner.routeUrl !== location.href) {
      owner.stopScrollRestore?.();
      owner.routeUrl = null;
    }
    if (!owner.node || !owner.inUrl) return;
    const actor = owner.owner();
    if (!actor || !deps.sessionLifetime.isActive(actor)) {
      owner.setDialogHold(null);
      return;
    }
    const dialog = owner.activeDialog();
    if (dialog) {
      holdDialog(deps, owner, dialog, actor);
      return;
    }
    const parts = owner.hashParts(), menu = deps.pop.menu;
    if (menu && menu.browseState === owner.state && menu.browseKey === owner.key && parts && parts.path === menu.browsePath) return;
    if (parts && owner.path && parts.path !== owner.path) return;
    owner.close({ fromUrl: true, historyTraversal });
  };
  var detachFeed = function(deps, owner) {
    owner.stopHomeReturn?.();
    owner.stopScrollRestore?.();
    owner.lifetime?.abort();
    owner.lifetime = null;
    owner.backPending = false;
    if (owner.io) {
      owner.io.disconnect();
      owner.io = null;
    }
    const { node, state } = owner;
    if (state?._serviceCatalogExpired && owner.last?.state === state) owner.last = null;
    owner.setDialogHold(null);
    owner.node = null;
    owner.routeUrl = null;
    owner.key = null;
    owner.def = null;
    owner.state = null;
    if (!node) return null;
    const host = node.parentElement;
    node._ui?.cleanup?.();
    deps.releaseTracks(node);
    node.remove();
    if (host && host === deps.home.root) {
      host.classList.remove("is-browsing");
      host._mqhHero?.pause(host._mqhHero.shouldPause());
    }
    return host;
  };
  function createBrowseNavigation(deps) {
    return {
      context(key) {
        const k = String(key || this.key || "");
        return deps.userId() + "|" + (k.startsWith("library:") ? "" : deps.hidden().join(",")) + "|" + (deps.infiniteScrollOn() ? "1" : "0") + "|" + deps.cardTitles() + (k.startsWith("service:") ? "|" + deps.services.fingerprint() : "");
      },
      isOpenIn(root) {
        return !!(this.node && root && this.node.parentElement === root);
      },
      isOpen() {
        return !!(deps.home.root?.isConnected && this.isOpenIn(deps.home.root));
      },
      owner() {
        return this.last && this.last.state === this.state ? this.last.actor : null;
      },
      open(key, opts) {
        openFeed(deps, this, key, opts || {});
      },
      close(opts) {
        closeFeed(deps, this, opts?.fromUrl, opts?.historyTraversal);
      },
      homeClick(event) {
        navigateHeader(deps, this, event);
      },
      setDialogHold(next) {
        if (this.dialogHold === next) return;
        this.dialogHold?.observer.disconnect();
        this.dialogHold = next;
      },
      activeDialog() {
        return document.querySelector('.dialogContainer .dialog:not(.hide), .MuiModal-root:not([aria-hidden="true"]):not(.MuiModal-hidden)');
      },
      sync(opts) {
        const key = this.urlKey();
        if (key) syncFeedRoute(deps, this, key, opts || {});
        else syncNativeRoute(deps, this, opts?.historyTraversal);
        deps.onSync?.(this);
      },
      detach() {
        return detachFeed(deps, this);
      },
      reset(preserveRefresh) {
        if (preserveRefresh && this.def?.library) return;
        deps.onReset?.(this, preserveRefresh);
        if (!preserveRefresh) this.cancelRefresh(this.refreshPosition, false);
        this.detach();
        this.inUrl = false;
        this.path = null;
        this.homeReturn = null;
        this.frozen = false;
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/paging.ts
  var PAGE_SIZE = 48;
  function pageParams(def, state) {
    const query = Object.assign({}, def.source.query);
    const primaryOrder = state.order === "asc" ? "Ascending" : "Descending";
    const fields = {
      rating: ["CommunityRating,SortName", true],
      added: [(def.addedBy || "DateCreated") + ",SortName", true],
      premiere: ["PremiereDate,SortName", true],
      name: ["SortName", false],
      played: ["DatePlayed,SortName", true]
    };
    const spec = Reflect.get(fields, state.sort);
    if (spec) {
      query.SortBy = spec[0];
      query.SortOrder = spec[1] ? primaryOrder + ",Ascending" : primaryOrder;
    }
    if (state.type) query.IncludeItemTypes = state.type;
    return applyFiltersToQuery(query, state.filters);
  }
  var retired = function(state) {
    return state._favoriteInvalid || state._playedInvalid || state._libraryInvalid;
  };
  var stopped = function(state) {
    return state.loading || state.done || state.error || retired(state);
  };
  var pagedStart = function(state) {
    return state.pageOffsets && typeof state.pageOffsets[state.page - 1] === "number" ? state.pageOffsets[state.page - 1] : Math.max(0, state.page - 1) * PAGE_SIZE;
  };
  var publishPage = function(deps, owner, ui, state, def, cursor, batch, paged, current) {
    if (!batch) return false;
    const seen = paged ? /* @__PURE__ */ new Set() : new Set(state.seen || state.items.map(function(item) {
      return norm(item.Id);
    }));
    const visible = batch.filter(function(item) {
      const id = item && norm(item.Id);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const cards = deps.cardsFor(visible, def.kind, { tagFor: def.tagFor, poster: def.kind !== "continue", caption: true });
    if (!current()) return false;
    if (paged) {
      deps.releaseImages(ui.grid);
      ui.grid.textContent = "";
    }
    const items = paged ? visible : state.items.concat(visible);
    const pageOffsets = paged ? (state.pageOffsets || [0]).slice() : state.pageOffsets;
    const pageCursors = paged ? (state.pageCursors || [null]).slice() : state.pageCursors;
    if (paged && pageOffsets) pageOffsets[state.page] = cursor.next;
    if (paged && pageCursors) pageCursors[state.page] = cursor.cursor || null;
    Object.assign(state, cursor, { seen, items, paged, titles: deps.cardTitles(), pageOffsets, pageCursors });
    if (cursor.title) owner.setTitle(cursor.title);
    ui.grid.append(...cards);
    if (state._reconcileFocus) {
      if (document.activeElement === ui.title) deps.restoreCardFocus(ui.grid, state._reconcileFocus);
      state._reconcileFocus = null;
    }
    return true;
  };
  var finishPage2 = function(owner, ui, state) {
    state.loading = false;
    if (owner.last?.state === state) owner.last.at = Date.now();
    owner.paint();
    if (!state.done && !state.error) owner.watch();
    else if (owner.io) owner.io.unobserve(ui.sentinel);
  };
  var canLoad = function(deps, owner, actor, state, context, key, url) {
    return deps.sessionLifetime.isActive(actor) && context === owner.context(key) && owner.routeUrl === url && !stopped(state);
  };
  var ownedPage = function(deps, owner, node, state, actor, context, key, url) {
    return function() {
      return state === owner.state && node === owner.node && node.isConnected && deps.sessionLifetime.isActive(actor) && context === owner.context(key) && url === location.href && !retired(state);
    };
  };
  var acceptedLoad = function(deps, owner) {
    const state = owner.state, def = owner.def;
    const node = owner.node, ui = node?._ui, actor = owner.owner(), key = owner.key;
    const context = owner.last && owner.last.ctx, url = location.href, signal = owner.lifetime?.signal;
    const home = node?.parentElement;
    if (home?._mqHome?.awaitingPreferences) return null;
    if (!state || !ui || !actor || !signal || signal.aborted || !canLoad(deps, owner, actor, state, context, key, url)) return null;
    const owned = ownedPage(deps, owner, node, state, actor, context, key, url);
    return { state, def, ui, actor, signal, current: function() {
      return !signal.aborted && owned();
    } };
  };
  var readWindowBatch = async function(deps, state, def, cursor, actor, signal, current) {
    const readWindow = def.source.window;
    if (!cursor.all) {
      const result = await readFirstWindow(deps, readWindow, actor, signal, def.source.cancelWait);
      return revealReadWindow(deps, state, cursor, result, current);
    }
    return revealWindow(deps, state, cursor, cursor.all);
  };
  var readQueryBatch = async function(deps, owner, def, cursor, actor, signal, current) {
    const params = owner.params();
    if (def.library && deps.libraryPage) {
      const result2 = await deps.retryVisibility(
        function() {
          return signal.aborted ? void 0 : waitForView(deps.libraryPage(params, cursor.next, PAGE_SIZE, signal), signal);
        },
        actor
      );
      return finishNativePage(cursor, result2, current);
    }
    let missingGenre = false;
    if (def.genreName) {
      const genreId = await deps.data.genreId(def.genreName, signal);
      params.GenreIds = genreId;
      missingGenre = !genreId;
    }
    if (!current()) return null;
    const result = missingGenre ? missingGenrePage(cursor) : await readNativePage(deps, params, cursor, actor, current, signal);
    return finishNativePage(cursor, result, current);
  };
  var initialCursor = function(state, paged) {
    const start = paged ? pagedStart(state) : state.next;
    const savedCursor = paged && state.pageCursors && state.page > 1 && state.page - 1 < state.pageCursors.length ? state.pageCursors[state.page - 1] : void 0;
    const fallbackCursor = !paged || start === state.next && state.page > 1 ? state.cursor : null;
    return {
      all: state.all,
      view: state.view,
      next: start,
      done: paged ? false : state.done,
      total: state.total,
      title: state.title,
      cursor: savedCursor !== void 0 ? savedCursor : fallbackCursor
    };
  };
  async function loadPage(deps, owner) {
    const accepted = acceptedLoad(deps, owner);
    if (!accepted) return;
    const { state, def, ui, actor, signal, current } = accepted;
    const paged = !deps.infiniteScrollOn();
    state.loading = true;
    owner.paint();
    try {
      const cursor = initialCursor(state, paged);
      const batch = def.source.window ? await readWindowBatch(deps, state, def, cursor, actor, signal, current) : await readQueryBatch(deps, owner, def, cursor, actor, signal, current);
      if (!publishPage(deps, owner, ui, state, def, cursor, batch, paged, current)) return;
      if (cursor.all) ui.setFacets?.(facetsFromItems(cursor.all));
      retryPartialWindow(owner, state, cursor, actor);
    } catch (err) {
      if (!current()) return;
      console.warn("[Velvetfin] browse " + owner.key, err);
      state.error = true;
      state._restartPaging = !!err.restartPaging;
      state.done = false;
    }
    finishPage2(owner, ui, state);
  }
  var missingGenrePage = function(cursor) {
    return { items: [], next: cursor.next, done: true, total: 0 };
  };
  var readFirstWindow = function(deps, readWindow, actor, signal, cancelWait) {
    return deps.retryVisibility(function() {
      if (signal.aborted) return;
      const pending = readWindow(signal);
      return cancelWait ? waitForView(Promise.resolve(pending), signal) : pending;
    }, actor);
  };
  var readNativePage = function(deps, params, cursor, actor, current, signal) {
    return deps.retryVisibility(function() {
      return signal.aborted ? void 0 : waitForView(deps.data.page(params, cursor.next, PAGE_SIZE, cursor.cursor, current, signal), signal);
    }, actor);
  };
  var finishNativePage = function(cursor, result, current) {
    return result && current() ? recordPage(cursor, result) : null;
  };
  var revealReadWindow = function(deps, state, cursor, result, current) {
    if (!current()) return null;
    cursor.all = Array.isArray(result) ? result : result?.items || [];
    if (result?.title) cursor.title = result.title;
    return revealWindow(deps, state, cursor, cursor.all);
  };
  var retryPartialWindow = function(owner, state, cursor, actor) {
    if (cursor.all?._mqPartial && owner.key === "continue") owner.retryPartial(state, actor);
  };
  function revealWindow(deps, state, cursor, all) {
    cursor.view ||= sortFetched(deps.data, all.filter(function(item) {
      return (!state.type || item.Type === state.type) && matchesFilters(item, state.filters, function(row) {
        return deps.userState.read(row);
      });
    }), state.sort, state.order);
    const batch = cursor.view.slice(cursor.next, cursor.next + PAGE_SIZE);
    cursor.next += batch.length;
    cursor.total = cursor.view.length;
    cursor.done = cursor.next >= cursor.total;
    return batch;
  }
  function recordPage(cursor, result) {
    cursor.next = result.next;
    cursor.done = result.done;
    cursor.cursor = result.cursor || null;
    if (typeof result.total === "number") cursor.total = result.total;
    return result.items;
  }
  function paintContinue(deps, owner, state, items) {
    state.all = items;
    state.view = sortFetched(deps.data, items.filter(function(item) {
      return (!state.type || item.Type === state.type) && matchesFilters(item, state.filters, function(row) {
        return deps.userState.read(row);
      });
    }), state.sort, state.order);
    state.items = state.view.slice(0, Math.max(state.next, PAGE_SIZE));
    state.seen = new Set(state.items.map(function(item) {
      return norm(item.Id);
    }));
    state.next = state.items.length;
    state.total = state.view.length;
    state.done = state.next >= state.total;
    state.error = false;
    const ui = owner.node._ui, focus = deps.cardFocus(ui.grid);
    deps.releaseImages(ui.grid);
    ui.grid.textContent = "";
    ui.grid.append(...deps.cardsFor(state.items, owner.def.kind, { tagFor: owner.def.tagFor, poster: false, caption: true }));
    state.titles = deps.cardTitles();
    deps.restoreCardFocus(ui.grid, focus);
    owner.paint();
    if (!state.done) owner.watch();
  }
  async function readPartialContinue(deps, owner, state, actor, signal, current) {
    state._mqPartialPending = true;
    let retry = true;
    const scan = {};
    deps.visibility.captureRevision(scan, actor);
    try {
      const items = await deps.retryVisibility(function() {
        return signal.aborted ? void 0 : waitForView(deps.data.continueWatching(signal), signal);
      }, actor);
      if (!items || !current() || !deps.visibility.isCurrentRevision(scan)) return;
      paintContinue(deps, owner, state, items);
      retry = !!items._mqPartial;
    } catch {
    } finally {
      state._mqPartialPending = false;
      if (retry && current()) owner.retryPartial(state, actor);
    }
  }
  function retryContinue(deps, owner, state, actor) {
    if (state._mqPartialJob?.pending || state._mqPartialPending) return;
    const node = owner.node, url = owner.routeUrl, context = owner.last && owner.last.ctx, signal = owner.lifetime?.signal;
    if (!signal) return;
    const current = function() {
      return !signal.aborted && !state._libraryInvalid && owner.state === state && owner.node === node && !!node?.isConnected && owner.key === "continue" && !!actor && deps.sessionLifetime.isActive(actor) && !!url && owner.routeUrl === url && location.href === url && context === owner.context("continue") && deps.homeVisible();
    };
    if (!current()) return;
    const job = createDeferredJob(signal);
    state._mqPartialJob = job;
    job.schedule(3e4, function() {
      job.finish();
      state._mqPartialJob = null;
      if (current()) void readPartialContinue(deps, owner, state, actor, signal, current);
    });
  }
  function watchPage(deps, owner) {
    const ui = owner.node?._ui;
    if (!ui || !owner.state || owner.state._libraryInvalid) return;
    if (!deps.infiniteScrollOn()) {
      if (owner.io) owner.io.unobserve(ui.sentinel);
      return;
    }
    if (!deps.observerAvailable()) {
      const signal = owner.lifetime?.signal;
      if (!signal || signal.aborted) return;
      const job = createDeferredJob(signal);
      job.schedule(0, function() {
        job.finish();
        void owner.load();
      });
      return;
    }
    owner.io ||= deps.createObserver(function(entries, observer) {
      if (owner.io !== observer) return;
      if (entries.some(function(entry) {
        return entry.isIntersecting;
      })) void owner.load();
    });
    owner.io.unobserve(ui.sentinel);
    owner.io.observe(ui.sentinel);
  }
  function freshPage(scope, get, titles, key, def) {
    let saved;
    try {
      saved = scope.uid ? JSON.parse(get(browseStorageKey(scope, key)) || "null") : null;
    } catch {
      saved = null;
    }
    saved ||= {};
    const sort = def.sorts.some(function(option) {
      return option[0] === saved.sort;
    }) ? saved.sort : def.defaultSort;
    const order = saved.order === "asc" || saved.order === "desc" ? saved.order : defaultOrderFor(sort);
    const type = def.types?.some(function(option) {
      return option[0] === saved.type;
    }) ? saved.type : "";
    const filters = def.filterable === false ? emptyFilters() : sanitizeFilters(saved.filters);
    return {
      sort,
      order,
      type,
      filters,
      page: 1,
      titles,
      items: [],
      seen: /* @__PURE__ */ new Set(),
      cursor: null,
      next: 0,
      done: false,
      total: null,
      all: null,
      view: null,
      loading: false,
      error: false,
      title: null
    };
  }
  function createBrowsePaging(deps) {
    return {
      sortItems: function(list, sort) {
        return sortFetched(deps.data, list, sort);
      },
      fresh: function(key, def) {
        return freshPage(deps.data.scope(), deps.sessionGet, deps.cardTitles(), key, def);
      },
      params() {
        return pageParams(this.def, this.state);
      },
      load() {
        return loadPage(deps, this);
      },
      retryPartial(state, actor) {
        retryContinue(deps, this, state, actor);
      },
      watch() {
        watchPage(deps, this);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/presentation.ts
  function buildSegmented(label, options, value, select) {
    const group = el("div", { class: "mqh-seg", role: "radiogroup", "aria-label": label });
    options.forEach(function([id, text]) {
      const button = el("button", { type: "button", role: "radio", "aria-checked": String(id === value), text });
      button.addEventListener("click", function() {
        if (button.getAttribute("aria-checked") === "true") return;
        group.querySelectorAll("button").forEach(function(option) {
          return option.setAttribute("aria-checked", String(option === button));
        });
        select(id);
      });
      group.append(button);
    });
    return group;
  }
  var sortLabelFor = function(id, baseLabel, active, order) {
    return id === "name" && active && order === "desc" ? "Z–A" : baseLabel;
  };
  var buildSortControl = function(owner, def, initial) {
    const group = el("div", { class: "mqh-seg", role: "radiogroup", "aria-label": "Sort" });
    const entries = def.sorts.map(function([id, baseLabel]) {
      const label = el("span", { class: "mqh-sort-label", text: baseLabel });
      const dir = el("span", { class: "mqh-sort-dir", "aria-hidden": "true" });
      const button = el("button", { type: "button", role: "radio", "aria-checked": "false", "data-sort": id }, label, dir);
      button.addEventListener("click", function() {
        const current = owner.state;
        if (!current) return;
        if (current.sort === id) {
          if (!canToggleOrder(id)) return;
          owner.change({ order: current.order === "asc" ? "desc" : "asc" });
          return;
        }
        owner.change({ sort: id, order: defaultOrderFor(id) });
      });
      group.append(button);
      return { id, baseLabel, label, dir, button };
    });
    const sync = function(current) {
      for (const entry of entries) {
        const active = entry.id === current.sort;
        const visibleLabel = sortLabelFor(entry.id, entry.baseLabel, active, current.order);
        entry.label.textContent = visibleLabel;
        entry.button.setAttribute("aria-checked", String(active));
        if (active && canToggleOrder(entry.id)) {
          entry.button.dataset.order = current.order;
          entry.dir.textContent = current.order === "asc" ? "↑" : "↓";
          entry.dir.hidden = false;
          entry.button.setAttribute("aria-label", `${visibleLabel}, ${current.order === "asc" ? "ascending" : "descending"}. Select to reverse order`);
        } else {
          delete entry.button.dataset.order;
          entry.dir.textContent = "";
          entry.dir.hidden = true;
          entry.button.setAttribute("aria-label", visibleLabel);
        }
      }
    };
    sync(initial);
    return { group, sync };
  };
  var browseTools = function(owner, def, state) {
    if (!def.sorts.length && !def.types) return { node: null, sync: null };
    const sortControl = def.sorts.length ? buildSortControl(owner, def, state) : null;
    const typeGroup = def.types ? owner.segmented("Show", def.types, state.type, function(type) {
      return owner.change({ type });
    }) : null;
    const sync = function() {
      const current = owner.state;
      sortControl?.sync(current);
      if (typeGroup) {
        typeGroup.querySelectorAll("button").forEach(function(button, index) {
          const option = Reflect.get(def.types, index);
          button.setAttribute("aria-checked", String(option?.[0] === current.type));
        });
      }
    };
    return { node: el("div", { class: "mqh-browse-tools" }, sortControl?.group, typeGroup), sync };
  };
  var PAGE_SIZE2 = 48;
  var buildPager = function(owner) {
    const prev = el("button", {
      type: "button",
      class: "mqh-pager-btn",
      text: "Previous",
      onclick: function() {
        if (owner.state && owner.state.page > 1) owner.goToPage(owner.state.page - 1);
      }
    });
    const status = el("span", { class: "mqh-pager-status" });
    const next = el("button", {
      type: "button",
      class: "mqh-pager-btn",
      text: "Next",
      onclick: function() {
        if (owner.state && !owner.state.done) owner.goToPage(owner.state.page + 1);
      }
    });
    const node = el("nav", { class: "mqh-browse-pager", "aria-label": "Pagination", hidden: true }, prev, status, next);
    return { node, prev, next, status };
  };
  var paintPager = function(ui, state, paged, count) {
    const { node, prev, next, status } = ui.pager;
    const hidePager = !paged || state.error || !count && state.page <= 1;
    node.hidden = hidePager;
    if (hidePager) return;
    const totalPages = typeof state.total === "number" && state.total > 0 ? Math.max(1, Math.ceil(state.total / PAGE_SIZE2)) : null;
    status.textContent = totalPages ? "Page " + state.page + " of " + totalPages : "Page " + state.page;
    prev.disabled = state.loading || state.page <= 1;
    next.disabled = state.loading || state.done;
  };
  var browseBackButton = function(owner, def) {
    return def.library ? el("button", {
      type: "button",
      class: "mqh-browse-classic",
      "aria-label": "Switch to classic Jellyfin library view",
      onclick: function() {
        owner.openClassic();
      }
    }, icon("tune"), el("span", { text: "Classic view" })) : el("button", {
      type: "button",
      class: "mqh-browse-back",
      "aria-label": "Back to home",
      onclick: function() {
        owner.close();
      }
    }, icon("left"), el("span", { text: "Home" }));
  };
  function buildBrowse(deps, owner, key, def, state) {
    const name = state.title || def.title;
    const title = el("h1", { class: "mqh-browse-title", tabindex: "-1", text: name });
    const sub = el("span", { class: "mqh-browse-sub", text: "Loading…" });
    const back = browseBackButton(owner, def);
    const tools = browseTools(owner, def, state);
    const uiLifetime = new AbortController();
    const { signal } = uiLifetime;
    const filtersBar = def.filterable === false ? null : buildFilterBar({
      fixed: def.fixedFilters,
      signal,
      getFilters: function() {
        return owner.state.filters;
      },
      onChange: function(patch) {
        return owner.change({
          filters: { ...owner.state.filters, ...patch }
        });
      }
    });
    if (filtersBar && "query" in def.source) {
      void readFilterFacets(deps.data.scope(), def.source.query, deps.visibility, deps.sessionLifetime, signal).then(function(facets) {
        if (!signal.aborted && owner.node === section) filtersBar.setFacets(facets);
      });
    }
    const gridClass = "mqh-grid" + (def.kind === "continue" ? "" : " mqh-grid--poster");
    const grid = el("div", { class: gridClass, role: "list" });
    const skel = el("div", { class: gridClass + " mqh-skel", "aria-hidden": "true" });
    for (let i = 0; i < 12; i++) {
      skel.append(el("div", { class: "mqh-card mqh-card--" + def.kind }, el("div", { class: "mqh-art" })));
    }
    const sentinel = el("div", { class: "mqh-browse-sentinel", "aria-hidden": "true" });
    const pager = buildPager(owner);
    const end = el("p", { class: "mqh-browse-end", hidden: true });
    const section = el("section", { class: "mqh-browse", "data-browse": key, "aria-label": name });
    const update = el(
      "div",
      { class: "mqh-browse-update", role: "status", hidden: true },
      el("button", {
        type: "button",
        class: "mqh-refresh-action",
        text: "Library updated · Refresh",
        "aria-label": "Refresh this list with the latest library changes",
        onclick: function() {
          if (owner.node !== section || owner.state !== state || !owner.hasLibraryUpdate()) return;
          owner.change({}, true);
          owner.node._ui.title.focus({ preventScroll: true });
        }
      })
    );
    section.append(
      el("header", { class: "mqh-browse-head" }, back, el("div", { class: "mqh-browse-titles" }, title, sub), tools.node, filtersBar?.node),
      grid,
      update,
      el("div", { class: "mqh-browse-foot" }, skel, sentinel, pager.node, end)
    );
    const ui = {
      title,
      sub,
      grid,
      skel,
      sentinel,
      pager,
      end,
      update,
      filtersBar: filtersBar?.node || null,
      syncControls: function() {
        tools.sync?.();
        filtersBar?.sync();
      },
      setFacets: filtersBar ? function(facets) {
        return filtersBar.setFacets(facets);
      } : void 0,
      cleanup: function() {
        uiLifetime.abort();
      }
    };
    section._ui = ui;
    return section;
  }
  var labelCount = function(services, def, state, count) {
    let type = state.type || def.only || "";
    const pool = state.view || (state.done ? state.items : null);
    if (!type && pool?.length && pool.every(function(item) {
      return item.Type === pool[0].Type;
    })) type = pool[0].Type || "";
    if (type === "Series") return services.countLabel(count);
    const noun = type === "Movie" ? "movie" : "title";
    return count + " " + noun + (count === 1 ? "" : "s");
  };
  var visibleCount = function(owner, state, count) {
    if (state.error) return count ? "Showing " + count : "";
    if (state.done) return count ? owner.countLabel(count) : "";
    if (typeof state.total === "number") return owner.countLabel(state.total);
    return count ? "Showing " + count : "Loading…";
  };
  var retryButton = function(sessionLifetime, owner, node, state) {
    const actor = owner.owner(), key = owner.key, context = owner.last && owner.last.ctx, url = owner.routeUrl;
    return el("button", { type: "button", text: "Retry", onclick: function() {
      if (owner.node !== node || owner.state !== state || !node.isConnected || !actor || !sessionLifetime.isActive(actor) || context !== owner.context(key) || owner.routeUrl !== url || url !== location.href) return;
      if (state._restartPaging) {
        owner.change({}, true);
        return;
      }
      state.error = false;
      void owner.load();
    } });
  };
  function paintBrowse(deps, owner) {
    const state = owner.state, def = owner.def, node = owner.node;
    const ui = node?._ui;
    if (!state || !ui) return;
    const count = state.items.length, paged = !deps.infiniteScrollOn();
    const label = visibleCount(owner, state, count);
    ui.sub.textContent = [def.sub, label].filter(Boolean).join(" · ");
    ui.update.hidden = !state._libraryInvalid;
    if (state._libraryInvalid) ui.sub.textContent = [def.sub, count ? "Showing " + count : ""].filter(Boolean).join(" · ");
    ui.skel.hidden = !state.loading;
    paintPager(ui, state, paged, count);
    ui.end.hidden = !state.error && (!state.done || paged && count > 0);
    if (state.error) {
      ui.end.textContent = "Couldn’t load this list. ";
      ui.end.append(retryButton(deps.sessionLifetime, owner, node, state));
    } else if (state.done && (!paged || !count)) ui.end.textContent = count ? "That’s everything." : "Nothing here yet.";
  }
  function createBrowsePresentation(deps) {
    return {
      build(key, def, state) {
        return buildBrowse(deps, this, key, def, state);
      },
      segmented: buildSegmented,
      setTitle(text) {
        if (!this.node) return;
        this.node._ui.title.textContent = text;
        this.node.setAttribute("aria-label", text);
      },
      countLabel(count) {
        return labelCount(deps.services, this.def, this.state, count);
      },
      paint() {
        paintBrowse(deps, this);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/refresh.ts
  var inputEvents = ["wheel", "touchstart", "keydown", "pointerdown"];
  var routeEvents2 = ["hashchange", "popstate"];
  function rememberSnapshot(deps, owner, height) {
    const prior = owner.refreshPosition;
    if (prior && owner.validRefresh(prior)) {
      prior.generation = deps.visibility.viewsGeneration;
      return;
    }
    if (prior) owner.cancelRefresh(prior);
    const root = deps.home.root;
    if (!root || !owner.isOpen() || !owner.state?.items.length) return;
    const state = owner.state;
    const token = {
      root,
      key: owner.key,
      ctx: owner.context(),
      actor: owner.owner(),
      url: location.href,
      y: owner.frozen && owner.last ? owner.last.scrollY : window.scrollY,
      height,
      items: state.items.slice(),
      sort: state.sort,
      order: state.order,
      type: state.type,
      filters: state.filters,
      title: state.title,
      generation: deps.visibility.viewsGeneration,
      cancelled: false,
      interacted: false,
      input() {
        token.interacted = true;
      },
      stop() {
        owner.cancelRefresh(token);
      }
    };
    if (!token.actor || !deps.sessionLifetime.isActive(token.actor)) return;
    owner.refreshPosition = token;
    inputEvents.forEach(function(type) {
      return window.addEventListener(type, token.input, { passive: true, capture: true });
    });
    routeEvents2.forEach(function(type) {
      return window.addEventListener(type, token.stop, true);
    });
  }
  var currentSnapshot = function(deps, owner, token) {
    return !!(token && !token.cancelled && owner.refreshPosition === token && token.root === deps.home.root && deps.sessionLifetime.isActive(token.actor) && token.ctx === owner.context(token.key) && token.url === location.href && owner.urlKey() === token.key);
  };
  var releaseSnapshot = function(owner, token) {
    if (!token || owner.refreshPosition !== token) return;
    token.cancelled = true;
    inputEvents.forEach(function(type) {
      return window.removeEventListener(type, token.input, true);
    });
    routeEvents2.forEach(function(type) {
      return window.removeEventListener(type, token.stop, true);
    });
    if (owner.node?.parentElement === token.root) owner.node.style.minHeight = "";
    owner.frozen = false;
    owner.refreshPosition = null;
  };
  var retainedUpdate = function(deps, owner) {
    return !!(owner.isOpen() && owner.state && owner.state._libraryInvalid && owner.owner() && deps.sessionLifetime.isActive(owner.owner()) && owner.last.ctx === owner.context() && owner.urlKey() === owner.key);
  };
  var retainUntilRefresh = function(deps, owner) {
    if (!owner.isOpen() || !owner.state || !owner.owner() || !deps.sessionLifetime.isActive(owner.owner()) || owner.last.ctx !== owner.context() || owner.urlKey() !== owner.key || !deps.visibility.settingsKnown() || deps.visibility.hidden().length) return false;
    owner.state._libraryInvalid = true;
    owner.lifetime?.abort();
    owner.state.loading = false;
    if (owner.io) {
      owner.io.disconnect();
      owner.io = null;
    }
    owner.paint();
    return true;
  };
  var sameFeed = function(owner, node, state) {
    return owner.state === state && owner.node === node && node.isConnected;
  };
  var snapshotCheck = function(deps, owner, node, state, token, generation) {
    return function() {
      if (!owner.validRefresh(token)) {
        owner.cancelRefresh(token);
        return false;
      }
      return sameFeed(owner, node, state) && deps.visibility.settingsKnown() && generation === deps.visibility.viewsGeneration && generation === token.generation;
    };
  };
  var snapshotError = function(owner, token, state) {
    owner.cancelRefresh(token);
    state.loading = false;
    state.error = true;
    owner.paint();
  };
  var publishSnapshot = function(deps, owner, node, state, token, items, current) {
    Object.assign(state, {
      sort: token.sort,
      order: token.order,
      type: token.type,
      filters: token.filters,
      title: token.title,
      items,
      titles: deps.cardTitles(),
      seen: new Set(items.map(function(item) {
        return norm(item.Id);
      })),
      loading: false,
      _libraryInvalid: true
    });
    const def = owner.def;
    const cards = deps.cardsFor(items, def.kind, { tagFor: def.tagFor, poster: def.kind !== "continue", caption: true });
    if (!current()) return;
    node._ui.grid.append(...cards);
    if (state.title) owner.setTitle(state.title);
    owner.paint();
    owner.cancelRefresh(token);
    if (!token.interacted) window.scrollTo(0, token.y);
    if (owner.last?.state === state) owner.last.scrollY = token.interacted ? window.scrollY : token.y;
  };
  async function restoreSnapshot(deps, owner, token, state) {
    const node = owner.node, signal = owner.lifetime.signal, generation = token.generation;
    const ownsSnapshot = snapshotCheck(deps, owner, node, state, token, generation);
    const current = function() {
      return !signal.aborted && ownsSnapshot();
    };
    state.loading = true;
    owner.paint();
    try {
      await waitForSession(deps.visibility.ready(), signal);
      if (!current()) return;
      const items = await waitForSession(deps.visibility.verified(token.items, token.actor), signal);
      if (!current()) return;
      publishSnapshot(deps, owner, node, state, token, items, current);
    } catch {
      if (current()) snapshotError(owner, token, state);
    } finally {
      if (!signal.aborted && sameFeed(owner, node, state) && state.loading && generation === token.generation) {
        snapshotError(owner, token, state);
      }
    }
  }
  var reserveRefreshHeight = function(node, token) {
    if (token.height > 0) node.style.minHeight = Math.ceil(token.height) + "px";
  };
  var prepareNewFeed = function(owner, token, preserveScroll) {
    if (!token && !preserveScroll) window.scrollTo(0, 0);
    if (token) owner.cancelRefresh(token);
  };
  function createBrowseRefresh(deps) {
    return {
      rememberRefresh(height) {
        rememberSnapshot(deps, this, height);
      },
      refreshForRoot(root) {
        const token = this.refreshPosition;
        if (token && token.root !== root) {
          this.cancelRefresh(token);
          return null;
        }
        return token;
      },
      validRefresh(token) {
        return currentSnapshot(deps, this, token);
      },
      cancelRefresh(token) {
        releaseSnapshot(this, token);
      },
      hasLibraryUpdate() {
        return retainedUpdate(deps, this);
      },
      queueLibraryRefresh() {
        return retainUntilRefresh(deps, this);
      },
      restoreLibrarySnapshot(token, state) {
        return restoreSnapshot(deps, this, token, state);
      },
      reserveRefreshHeight(token) {
        reserveRefreshHeight(this.node, token);
      },
      prepareNewFeed(token, preserveScroll = false) {
        prepareNewFeed(this, token, preserveScroll);
      },
      refreshScrollY(restore, last, replay, token) {
        if (restore) return last.scrollY;
        return replay ? token.y : 0;
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/browse/chunk.ts
  var ownedServiceCache = function(home, deps, fingerprint) {
    return home.cache && home.cache.actor && deps.sessionLifetime.isActive(home.cache.actor) && home.cache.serviceFingerprint === fingerprint ? home.cache : null;
  };
  var refreshBrowsePreferences = function(owner, deps) {
    const targetPaged = !deps.prefs.infiniteScrollOn(), targetTitles = deps.prefs.values?.cardTitles || "browse";
    if (!owner.isOpen() && !owner.node?.isConnected || !owner.state) return;
    if (owner.state.paged !== void 0 && owner.state.paged !== targetPaged) {
      owner.change({ page: 1 }, false);
      return;
    }
    if (owner.state.titles === targetTitles || !owner.def) return;
    if (owner.state.loading) {
      owner.change({}, false);
      return;
    }
    owner.state.titles = targetTitles;
    if (owner.last?.state === owner.state) owner.last.ctx = owner.context();
    const ui = owner.node?._ui;
    if (!ui || !owner.state.items.length) return;
    deps.releaseImages(ui.grid);
    ui.grid.textContent = "";
    ui.grid.append(...deps.cardsFor(owner.state.items, owner.def.kind, { tagFor: owner.def.tagFor, poster: owner.def.kind !== "continue", caption: true }));
  };
  function browseServiceTitles(groups, service) {
    const group = groups.find(function(candidate) {
      return candidate.key === service.key;
    });
    return group ? group.shows : [];
  }
  async function serviceWindow(deps, service, fingerprint, signal) {
    requireCurrentSession(signal);
    const { data, home, services, visibility, sessionLifetime, VisibilityChangedError } = deps;
    const scope = data.scope();
    if (fingerprint !== services.fingerprint()) throw new VisibilityChangedError();
    const groups = ownedServiceCache(home, deps, fingerprint)?.rows.services;
    if (groups) return browseServiceTitles(groups, service);
    const hidden = visibility.settingsKnown() ? visibility.hidden().join(",") : null;
    const readiness = visibility.ready(), generation = visibility.viewsGeneration;
    await waitForSession(readiness, signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    if (generation !== visibility.viewsGeneration || hidden !== null && hidden !== visibility.hidden().join(",") || fingerprint !== services.fingerprint()) throw new VisibilityChangedError();
    const scan = {};
    visibility.captureRevision(scan, scope);
    const loaded = await services.groups(signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    if (fingerprint !== services.fingerprint() || !visibility.isCurrentRevision(scan)) throw new VisibilityChangedError();
    const retained = ownedServiceCache(home, deps, fingerprint);
    if (retained && !retained.rows.services) retained.rows.services = loaded;
    return browseServiceTitles(loaded, service);
  }
  function browseFavoriteChanged(owner, actor, deps) {
    if (!deps.sessionLifetime.isActive(actor)) return;
    const last = owner.last;
    if (last && (last.key === "mylist" || last.state.filters?.favorite) && last.actor && deps.sessionLifetime.isActive(last.actor)) {
      last.state._favoriteInvalid = true;
      last.at = 0;
    }
    if (!owner.state || !owner.node || owner.key !== "mylist" && !owner.state.filters?.favorite) return;
    owner.state._favoriteInvalid = true;
    const shown = owner.def?.library ? owner.node.isConnected && !owner.node.closest(".hide, [hidden]") && owner.node.offsetParent !== null : deps.homeVisible(deps.home.root);
    if (owner.routeUrl === location.href && (!owner.inUrl || owner.urlKey() === owner.key) && !owner.activeDialog() && shown) owner.change({}, true);
  }
  function browsePlayedChanged(owner, actor, deps) {
    if (!deps.sessionLifetime.isActive(actor)) return;
    const last = owner.last;
    if (last && last.actor && deps.sessionLifetime.isActive(last.actor) && (last.state.sort === "played" || last.state.filters?.played)) {
      last.state._playedInvalid = true;
      last.at = 0;
    }
    if (!owner.state || !owner.node || owner.state.sort !== "played" && !owner.state.filters?.played) return;
    owner.state._playedInvalid = true;
    const shown = owner.def?.library ? owner.node.isConnected && !owner.node.closest(".hide, [hidden]") && owner.node.offsetParent !== null : deps.homeVisible(deps.home.root);
    if (owner.routeUrl === location.href && (!owner.inUrl || owner.urlKey() === owner.key) && !owner.activeDialog() && shown) owner.change({}, true);
  }
  function restartBrowsePaging(owner, state, focus, actor, deps) {
    const ui = owner.node._ui;
    if (owner.io) owner.io.unobserve(ui.sentinel);
    deps.pop.cancel();
    deps.pop.close(true);
    deps.releaseImages(ui.grid);
    ui.grid.textContent = "";
    if (focus) ui.title.focus({ preventScroll: true });
    const top = Math.max(0, ui.grid.getBoundingClientRect().top + window.scrollY - 24);
    if (window.scrollY > top) window.scrollTo(0, top);
    owner.paint();
    void owner.load();
    if (state.all && state.all._mqPartial) owner.retryPartial(state, actor);
  }
  function browseChange(owner, patch, reconcile, deps) {
    owner.cancelRefresh(owner.refreshPosition, false);
    const old = owner.state;
    if (!old || !owner.node) return;
    const actor = owner.last && owner.last.actor;
    if (!actor || !deps.sessionLifetime.isActive(actor)) {
      owner.last = null;
      owner.detach();
      if (deps.userId()) deps.home.refreshAll();
      else if (deps.home.root) deps.home.unmount(deps.home.root.parentElement);
      return;
    }
    if (owner.routeUrl !== location.href) return;
    const focus = reconcile && deps.cardFocus(owner.node._ui.grid);
    const nextPatch = patch.sort && patch.sort !== old.sort && !patch.order ? { ...patch, order: defaultOrderFor(patch.sort) } : patch;
    const state = Object.assign({}, old, nextPatch, {
      page: typeof patch.page === "number" ? patch.page : 1,
      pageOffsets: void 0,
      pageCursors: void 0,
      items: [],
      seen: /* @__PURE__ */ new Set(),
      cursor: null,
      next: 0,
      done: false,
      total: null,
      view: null,
      loading: false,
      error: false,
      _restartPaging: false,
      _favoriteInvalid: false,
      _playedInvalid: false,
      _libraryInvalid: false,
      _reconcileFocus: focus,
      _mqPartialJob: null,
      _mqPartialPending: false
    });
    if (old.error || old._libraryInvalid) state.all = null;
    deps.sessionSet(browseStorageKey(actor, owner.key), JSON.stringify({ sort: state.sort, order: state.order, type: state.type, filters: state.filters }));
    owner.stopScrollRestore?.();
    owner.lifetime?.abort();
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    owner.state = state;
    owner.last = { root: owner.node.parentElement, key: owner.key, ctx: owner.context(), actor, state, scrollY: 0, at: Date.now() };
    owner.node._ui.syncControls?.();
    restartBrowsePaging(owner, state, focus, actor, deps);
  }
  function restoreBrowseScroll(owner, y, state, deps) {
    owner.stopScrollRestore?.();
    const node = owner.node, actor = owner.owner(), url = owner.routeUrl, context = owner.last && owner.last.ctx;
    if (!actor || !deps.sessionLifetime.isActive(actor) || !url) return;
    const lifetime = createViewLifetime(deps.sessionLifetime.adopt(actor).signal), { signal } = lifetime;
    let frame = null;
    const input = ["wheel", "touchstart", "keydown", "pointerdown"], route = ["hashchange", "popstate"];
    const stop = function() {
      if (owner.stopScrollRestore !== stop) return;
      input.forEach(function(type) {
        window.removeEventListener(type, stop);
      });
      route.forEach(function(type) {
        window.removeEventListener(type, stop);
      });
      signal.removeEventListener("abort", stop);
      if (frame !== null) window.cancelAnimationFrame(frame);
      owner.stopScrollRestore = null;
      if (owner.state === state) owner.frozen = false;
      lifetime.abort();
    };
    const attempt = function() {
      if (signal.aborted) return;
      if (owner.state !== state || owner.node !== node || !node || !node.isConnected || node.offsetParent === null || !deps.sessionLifetime.isActive(actor) || owner.routeUrl !== url || location.href !== url || context !== owner.context()) {
        stop();
        return;
      }
      if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    };
    owner.stopScrollRestore = stop;
    owner.frozen = true;
    signal.addEventListener("abort", stop, { once: true });
    input.forEach(function(type) {
      window.addEventListener(type, stop, { passive: true });
    });
    route.forEach(function(type) {
      window.addEventListener(type, stop);
    });
    attempt();
    if (signal.aborted) return;
    frame = deps.frame(function() {
      frame = null;
      attempt();
    });
    const schedule = function(ms, run) {
      const job = createDeferredJob(signal);
      job.schedule(ms, function() {
        job.finish();
        run();
      });
    };
    [80, 250, 600].forEach(function(ms) {
      schedule(ms, attempt);
    });
    schedule(800, stop);
  }
  function browseGoToPage(owner, page, deps) {
    const old = owner.state;
    if (!old || !owner.node || page < 1 || owner.routeUrl !== location.href) return;
    const actor = owner.last && owner.last.actor;
    if (!actor || !deps.sessionLifetime.isActive(actor)) return;
    owner.cancelRefresh(owner.refreshPosition, false);
    owner.stopScrollRestore?.();
    owner.lifetime?.abort();
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    const state = Object.assign({}, old, { page, done: false, loading: false, error: false, _restartPaging: false });
    owner.state = state;
    owner.last = { root: owner.node.parentElement, key: owner.key, ctx: owner.context(), actor, state, scrollY: 0, at: Date.now() };
    const ui = owner.node._ui;
    const top = Math.max(0, ui.grid.getBoundingClientRect().top + window.scrollY - 24);
    if (window.scrollY > top) window.scrollTo(0, top);
    owner.paint();
    void owner.load();
  }
  function browseOwner(deps, navigation, paging, refresh, presentation) {
    const { fresh, params, load, retryPartial, watch } = paging;
    const { rememberRefresh, refreshForRoot, validRefresh, cancelRefresh, hasLibraryUpdate, queueLibraryRefresh, restoreLibrarySnapshot, reserveRefreshHeight: reserveRefreshHeight2, prepareNewFeed: prepareNewFeed2, refreshScrollY } = refresh;
    const { build, segmented, setTitle, countLabel, paint } = presentation;
    const { context, isOpenIn, isOpen, owner, open, close, homeClick, setDialogHold, activeDialog, sync, detach, reset } = navigation;
    return {
      node: null,
      key: null,
      def: null,
      state: null,
      lifetime: null,
      backPending: false,
      io: null,
      inUrl: false,
      path: null,
      routeUrl: null,
      homeReturn: null,
      last: null,
      dialogHold: null,
      frozen: false,
      stopHomeReturn: null,
      stopScrollRestore: null,
      refreshPosition: null,
      rememberRefresh,
      refreshForRoot,
      validRefresh,
      cancelRefresh,
      hasLibraryUpdate,
      queueLibraryRefresh,
      restoreLibrarySnapshot,
      reserveRefreshHeight: reserveRefreshHeight2,
      prepareNewFeed: prepareNewFeed2,
      refreshScrollY,
      hashParts: function() {
        return hashParts(location.hash || "", function(query) {
          return deps.parseQuery(query);
        });
      },
      urlKey,
      setUrl,
      context,
      isOpenIn,
      isOpen,
      owner,
      open,
      close,
      homeClick,
      setDialogHold,
      activeDialog,
      sync,
      detach,
      reset,
      fresh,
      favoriteChanged: function(actor) {
        browseFavoriteChanged(this, actor, deps);
      },
      playedChanged: function(actor) {
        browsePlayedChanged(this, actor, deps);
      },
      build,
      segmented,
      setTitle,
      change: function(patch, reconcile) {
        browseChange(this, patch, reconcile, deps);
      },
      goToPage: function(page) {
        browseGoToPage(this, page, deps);
      },
      refreshPagingMode: function() {
        refreshBrowsePreferences(this, deps);
      },
      retryPartial,
      params,
      load,
      watch,
      countLabel,
      paint,
      onScroll: function() {
        const last = this.last;
        if (!this.node || !last || last.state !== this.state || this.frozen || this.node.offsetParent === null) return;
        last.scrollY = window.scrollY;
        last.at = Date.now();
      },
      freeze: function() {
        if (!this.node) return;
        if (this.last && this.last.state === this.state && !this.frozen && this.node.offsetParent !== null) this.last.scrollY = window.scrollY;
        this.frozen = true;
      },
      onClick: function(event) {
        const target = event.target;
        const inSurface = this.node?.contains(target) || this.isOpen() && deps.home.root?.contains(target);
        if (!inSurface || !target || !target.closest || !target.closest(".itemAction")) return;
        if (target.closest(".itemAction").getAttribute("data-action") === "menu") return;
        this.freeze();
      },
      restoreScroll: function(y, state) {
        restoreBrowseScroll(this, y, state, deps);
      }
    };
  }
  function createBrowseChunk(deps) {
    const { data, visibility, services, home, cardsFor, cardFocus, restoreCardFocus, sessionGet, retryVisibility, releaseImages, pop } = deps;
    const infiniteScrollOn = function() {
      return deps.prefs.infiniteScrollOn();
    };
    const cardTitles = function() {
      return deps.prefs.values?.cardTitles || "browse";
    };
    const acceptItem = function(item) {
      return deps.userState.accept(item);
    };
    const definitions = createBrowseDefinitions({
      rowNames: deps.rowNames,
      decades: deps.decades,
      data,
      services,
      builtins: deps.builtins,
      other: deps.other,
      pinnedRows: function() {
        return deps.prefs.values?.pinnedRows || [];
      },
      serviceWindow: function(service, fingerprint, signal) {
        return serviceWindow(deps, service, fingerprint, signal);
      },
      newEpisodesTag: deps.newEpisodesTag
    });
    const paging = createBrowsePaging({
      sessionLifetime: deps.sessionLifetime,
      visibility,
      data,
      userState: deps.userState,
      retryVisibility,
      cardsFor,
      cardFocus,
      restoreCardFocus,
      sessionGet,
      releaseImages,
      libraryPage: function(params, start, size, signal) {
        return readDirectLibraryPage({ data, acceptItem, sessionLifetime: deps.sessionLifetime }, params, start, size, signal);
      },
      infiniteScrollOn,
      cardTitles,
      homeVisible: function() {
        return deps.homeVisible(home.root);
      },
      observerAvailable: deps.observerAvailable,
      createObserver: deps.createObserver
    });
    const refresh = createBrowseRefresh({ sessionLifetime: deps.sessionLifetime, home, visibility, cardsFor, cardTitles });
    const presentation = createBrowsePresentation({ data, sessionLifetime: deps.sessionLifetime, infiniteScrollOn, services, visibility });
    const libraryHost = createBrowseLibraryHost({
      sessionLifetime: deps.sessionLifetime,
      data,
      acceptItem,
      visibility,
      pop,
      libraryHover: deps.libraryHover,
      themeOn: function() {
        return deps.prefs.themeOn();
      },
      libraryBrowseOn: function() {
        return deps.prefs.libraryBrowseOn();
      },
      userId: deps.userId,
      parseQuery: deps.parseQuery
    });
    const navigation = createBrowseNavigation({
      data,
      home,
      pop,
      services,
      sessionLifetime: deps.sessionLifetime,
      homeOn: deps.homeOn,
      infiniteScrollOn,
      cardTitles,
      homeVisible: deps.homeVisible,
      resolveFeed: function(key) {
        return definitions.resolve(key);
      },
      parseUrl: deps.parseUrl,
      parseQuery: deps.parseQuery,
      userId: deps.userId,
      hidden: function() {
        return visibility.hidden();
      },
      releaseTracks: deps.releaseTracks,
      cardsFor,
      onSync: function(owner) {
        libraryHost.syncLibrary(owner);
      },
      onReset: function(owner, preserveRefresh) {
        libraryHost.detachLibrary(owner);
        if (!preserveRefresh) {
          clearFilterFacetCache();
          clearBrowseStorage();
        }
      }
    });
    const browse = browseOwner(deps, navigation, paging, refresh, presentation);
    browse.syncLibrary = function(page, tabIndex) {
      this.refreshPagingMode();
      libraryHost.syncLibrary(this, page, tabIndex);
    };
    browse.detachLibrary = function(page) {
      libraryHost.detachLibrary(this, page);
    };
    browse.openClassic = function() {
      libraryHost.openClassic(this);
    };
    return { browse, definitions, sortItems: paging.sortItems };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/browse-entry.ts
  function startBrowseChunk() {
    provideIcons([ICON_DOWN]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.browse = { createBrowseChunk, createGenreLoaders, createItemMergePage, createItemPageQueries };
  }
  startBrowseChunk();
})();
