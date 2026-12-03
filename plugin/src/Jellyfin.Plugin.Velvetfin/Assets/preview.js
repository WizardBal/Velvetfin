"use strict";
(function() {
  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/icons/chunk-icons.ts
  var ICON_MORE = [
    "more",
    [
      ["circle", { cx: "5", cy: "12", r: "1.8", fill: "currentColor" }],
      ["circle", { cx: "12", cy: "12", r: "1.8", fill: "currentColor" }],
      ["circle", { cx: "19", cy: "12", r: "1.8", fill: "currentColor" }]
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
  var ICON_CAST = [
    "cast",
    [
      ["circle", { cx: "9", cy: "8.5", r: "3.5", fill: "none", stroke: "currentColor", "stroke-width": "1.9" }],
      [
        "path",
        {
          d: "M2.8 19.5c.6-3.5 3.1-5.4 6.2-5.4s5.6 1.9 6.2 5.4",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.9",
          "stroke-linecap": "round"
        }
      ],
      [
        "path",
        {
          d: "M15.4 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14.6c2 .7 3.2 2.4 3.7 4.9",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.9",
          "stroke-linecap": "round"
        }
      ]
    ]
  ];
  function provideIcons(entries) {
    const chunks = window.__velvetfinChunks || (window.__velvetfinChunks = {});
    const icons = chunks.icons || (chunks.icons = /* @__PURE__ */ new Map());
    for (const [name, shapes] of entries) icons.set(name, shapes);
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

  // velvetfin-chunk-host:core/dom.ts
  function el() {
    return window.__velvetfinChunks.host.el.apply(this, arguments);
  }
  function bindClick() {
    return window.__velvetfinChunks.host.bindClick.apply(this, arguments);
  }

  // velvetfin-chunk-host:icons/icons.ts
  function icon() {
    return window.__velvetfinChunks.host.icon.apply(this, arguments);
  }

  // velvetfin-chunk-host:session/lifetime.ts
  function createViewLifetime() {
    return window.__velvetfinChunks.host.createViewLifetime.apply(this, arguments);
  }
  function waitForView() {
    return window.__velvetfinChunks.host.waitForView.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/cast.ts
  var castHref = function(personId, scope, personServerId) {
    let serverId = "";
    if (typeof personServerId === "string" && personServerId) serverId = personServerId;
    else if (typeof scope.server === "string") serverId = scope.server;
    const href = "#/details?id=" + encodeURIComponent(personId) + (serverId ? "&serverId=" + encodeURIComponent(serverId) : "");
    return { href, serverId };
  };
  var nextCastFocus = function(button, list, shiftKey) {
    const links = Array.from(list.querySelectorAll(".mqh-cast-link"));
    const targets = links.length ? [button, ...links] : [button, list];
    const index = targets.indexOf(document.activeElement);
    if (index === -1) return (shiftKey ? targets.at(-1) : targets.at(0)) || button;
    const step = shiftKey ? -1 : 1;
    return targets.at((index + step + targets.length) % targets.length) || button;
  };
  var castPerson = function(person, deps, scope, onNavigate) {
    const face = deps.img(deps.imageUrl(person.Id, "Primary", person.PrimaryImageTag, 120), "mqh-cast-face", "") || el("span", { class: "mqh-cast-face", "aria-hidden": "true", text: (person.Name || "?").charAt(0) });
    const name = el("strong", { text: person.Name || "" });
    const role = person.Role ? el("span", { class: "mqh-cast-role", text: person.Role }) : null;
    const personId = typeof person.Id === "string" ? person.Id : "";
    if (!personId) return el("li", { class: "mqh-cast-person" }, face, name, role);
    const { href, serverId } = castHref(personId, scope, person.ServerId);
    const link = el("a", {
      href,
      class: "mqh-cast-link itemAction",
      "data-action": "link",
      "data-id": personId,
      "data-serverid": serverId || void 0,
      "data-type": "Person",
      "data-isfolder": "false"
    }, face, name, role);
    link.addEventListener("click", onNavigate);
    return el("li", { class: "mqh-cast-person has-link" }, link);
  };
  var bindCastDismissal = function(scrim, button, list, close) {
    let outsideDown = false;
    const onPointerDown = function(event) {
      outsideDown = event.target === scrim;
    };
    const onOutsideClick = function(event) {
      if (event.target === scrim && outsideDown) close();
    };
    const onWheel = function(event) {
      if (!list.contains(event.target)) event.preventDefault();
    };
    const onKey = function(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Tab") {
        event.preventDefault();
        nextCastFocus(button, list, event.shiftKey).focus({ preventScroll: true });
      }
    };
    button.addEventListener("click", close);
    scrim.addEventListener("pointerdown", onPointerDown);
    scrim.addEventListener("click", onOutsideClick);
    scrim.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("keydown", onKey, true);
    return function() {
      button.removeEventListener("click", close);
      scrim.removeEventListener("pointerdown", onPointerDown);
      scrim.removeEventListener("click", onOutsideClick);
      scrim.removeEventListener("wheel", onWheel);
      document.removeEventListener("keydown", onKey, true);
    };
  };
  function filterCastPeople(full) {
    return (full && full.People || []).filter(function(person) {
      return person.Type === "Actor" || person.Type === "GuestStar";
    }).slice(0, 24);
  }
  async function readCastPeople(item, scope, current, signal, deps) {
    const primaryId = item.Type === "Season" && item.SeriesId ? item.SeriesId : item.Id;
    const read = function(targetId) {
      return function() {
        return current() ? scope.client.getItem(scope.uid, targetId) : void 0;
      };
    };
    const people = filterCastPeople(await waitForView(deps.defer(read(primaryId)), signal));
    if (people.length || !current() || item.Type !== "Episode" || !item.SeriesId || item.SeriesId === primaryId) return people;
    return filterCastPeople(await waitForView(deps.defer(read(item.SeriesId)), signal));
  }
  function createPreviewCast(deps) {
    return {
      node: null,
      undo: null,
      open(item, opener) {
        var _this = this;
        const scope = deps.data.scope();
        if (this.node || !deps.pop().node || !scope.uid || !scope.client) return;
        const view = createViewLifetime(deps.sessionLifetime.adopt(scope).signal);
        const current = function() {
          return !view.signal.aborted && deps.sessionLifetime.isActive(scope);
        };
        let shouldRestoreFocus = true;
        const close = function(restoreFocus = true) {
          shouldRestoreFocus = restoreFocus;
          _this.close();
        };
        const name = item.Type === "Episode" ? item.SeriesName || item.Name : item.Name;
        const button = el("button", { type: "button", class: "mqh-cast-close", "aria-label": "Close cast", title: "Close" }, icon("close"));
        const list = el("ul", { class: "mqh-cast-list", tabindex: "0" });
        const status = el("p", { class: "mqh-cast-status", role: "status", text: "Loading…" });
        const panel = el(
          "section",
          { class: "mqh-cast", role: "dialog", "aria-modal": "true", "aria-label": "Cast of " + name },
          el("header", { class: "mqh-cast-head" }, el("h2", { text: "Cast" }), el("span", { text: name }), button),
          status,
          list
        );
        const scrim = el("div", { class: "mqh-cast-scrim" }, panel);
        const unbind2 = bindCastDismissal(scrim, button, list, close);
        const hold = deps.pop().holdFor(close);
        const release = deps.history.enter(close);
        this.node = scrim;
        this.undo = function() {
          view.abort();
          unbind2();
          scrim.remove();
          release();
          if (shouldRestoreFocus) opener.focus({ preventScroll: true });
          deps.pop().releaseHold(hold);
        };
        document.body.append(scrim);
        button.focus({ preventScroll: true });
        void readCastPeople(item, scope, current, view.signal, deps).then(function(people) {
          if (!current()) return;
          status.hidden = people.length > 0;
          status.textContent = "No cast listed";
          const activeScope = deps.data.scope();
          const onNavigate = function() {
            close(false);
            deps.pop().close(true);
          };
          people.forEach(function(person) {
            list.append(castPerson(person, deps, activeScope, onNavigate));
          });
        }).catch(function(err) {
          if (!current()) return;
          console.debug("[Velvetfin] cast unavailable", err);
          status.textContent = "The cast could not be loaded.";
        });
      },
      close() {
        const undo = this.undo;
        if (!undo) return;
        this.undo = null;
        this.node = null;
        undo();
      }
    };
  }

  // velvetfin-chunk-host:data/collections.ts
  function norm() {
    return window.__velvetfinChunks.host.norm.apply(this, arguments);
  }

  // velvetfin-chunk-host:data/local-trailers.ts
  function hasLocalTrailers() {
    return window.__velvetfinChunks.host.hasLocalTrailers.apply(this, arguments);
  }
  function loadLocalTrailer() {
    return window.__velvetfinChunks.host.loadLocalTrailer.apply(this, arguments);
  }

  // velvetfin-chunk-host:media/playback.ts
  function duration() {
    return window.__velvetfinChunks.host.duration.apply(this, arguments);
  }
  function episodeLabel() {
    return window.__velvetfinChunks.host.episodeLabel.apply(this, arguments);
  }

  // velvetfin-chunk-host:media/specs.ts
  function extractMediaSpecs() {
    return window.__velvetfinChunks.host.extractMediaSpecs.apply(this, arguments);
  }
  function createSpecBadge() {
    return window.__velvetfinChunks.host.createSpecBadge.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/content.ts
  var sourceAttributes = [
    "data-context",
    "data-parentid",
    "data-playlistid",
    "data-playlistitemid",
    "data-collectionid",
    "data-serverid",
    "data-isfolder",
    "data-mediatype",
    "data-seriesid"
  ];
  var previewTitle = function(item) {
    return item.Type === "Episode" ? item.SeriesName || item.Name : item.Name;
  };
  var previewDestination = function(item, source, deps) {
    const attrs = deps.shortcutAttrs(item);
    for (const key of sourceAttributes) {
      const value = source?.getAttribute(key);
      if (value !== null && value !== void 0) Reflect.set(attrs, key, value);
    }
    const sourceLink = source && (source.querySelector(".cardImageContainer[href]") || Array.from(source.querySelectorAll(".cardScalable > a[href]")).find(function(link) {
      return deps.pop().touchArtworkFor(link) === source;
    }));
    const href = sourceLink?.getAttribute("href") || "#/details?" + deps.searchParams({ id: item.Id, serverId: attrs["data-serverid"] }).toString();
    return { attrs, href };
  };
  var isTitledArtwork = function(item, poster, backdrop, portrait, pictureTitled) {
    if (poster) return item.Type !== "Episode" || !!portrait && !!(item.SeriesId && item.SeriesPrimaryImageTag);
    if (!backdrop) return false;
    if (item.Type === "Episode") return pictureTitled;
    const hasBackdrop = !!(item.BackdropImageTags?.length || item.ParentBackdropItemId && item.ParentBackdropImageTags?.length);
    return !hasBackdrop && (pictureTitled || !!item.ImageTags?.Primary);
  };
  var previewBodyTitle = function(item) {
    if (item.Type === "Episode") {
      return item.SeriesName && item.Name && item.SeriesName !== item.Name ? item.SeriesName + " · " + item.Name : item.Name || item.SeriesName;
    }
    return item.Name;
  };
  var previewArtwork = function(item, source, portrait, name, deps, signal) {
    const art = el("div", { class: "mqh-art" });
    const picture = deps.landscapeArt(item, 560);
    const nativePoster = source && item.ImageTags && item.ImageTags.Primary;
    const poster = portrait ? deps.posterUrl(item, 560) : nativePoster && deps.imageUrl(item.Id, "Primary", nativePoster, 560 * deps.dpr());
    const backdrop = poster || (item.Type === "Episode" ? picture.url : deps.backdropUrl(item, 560) || picture.url);
    art.append(deps.img(backdrop, "mqh-img", "", signal) || "");
    if (!isTitledArtwork(item, poster, backdrop, portrait, picture.titled)) {
      const logo = deps.logoUrl(item, 340);
      if (logo) {
        art.classList.add("has-logo");
        art.append(deps.img(logo, "mqh-art-logo mqh-img", name, signal));
      } else if (!backdrop) {
        art.classList.add("has-text");
        art.append(el("div", { class: "mqh-art-text", text: name }));
      }
    }
    return art;
  };
  var setPreviewProgress = function(art, bar, value) {
    if (value > 0) {
      art.classList.add("has-progress");
      if (!bar) {
        bar = el("div", { class: "mqh-bar" }, el("i"));
        art.append(bar);
      }
      bar.children[0].style.width = value.toFixed(1) + "%";
    } else {
      art.classList.remove("has-progress");
      if (bar) bar.remove();
    }
  };
  var previewDetailsLink = function(destination, name, className, child, signal) {
    const { attrs, href } = destination;
    const link = el("a", Object.assign({
      href,
      class: className + " itemAction",
      "data-action": "link",
      "aria-label": "Open details for " + name,
      title: "Open details"
    }, attrs), child);
    const retire = function() {
      link.classList.remove("itemAction");
      link.removeAttribute("href");
    };
    if (signal?.aborted) retire();
    else signal?.addEventListener("abort", retire, { once: true });
    return link;
  };
  var previewActions = function(item, name, play, destination, deps, signal) {
    const more = el("button", Object.assign({
      type: "button",
      class: "mqh-icon",
      "data-action": "menu",
      "aria-label": "More options for " + name,
      title: "More options",
      "aria-haspopup": "dialog"
    }, destination.attrs), icon("more"));
    if (!signal?.aborted) {
      more.classList.add("itemAction");
      bindClick(more, function() {
        deps.pop().holdForMenu();
      }, signal);
      signal?.addEventListener("abort", function() {
        more.classList.remove("itemAction");
      }, { once: true });
    }
    const cast = ["Movie", "Series", "Season", "Episode"].includes(item.Type) ? el("button", { type: "button", class: "mqh-icon", "aria-label": "Cast of " + name, title: "Cast", "aria-haspopup": "dialog" }, icon("cast")) : null;
    if (cast) bindClick(cast, function(event) {
      event.preventDefault();
      event.stopPropagation();
      deps.openCast(item, cast);
    }, signal);
    return el(
      "div",
      { class: "mqh-pop-actions" },
      play,
      deps.favButton(item, "mqh-icon", false, true, false, signal),
      deps.watchedButton(item, signal),
      cast,
      more
    );
  };
  var previewMeta = function(item, runtimeText) {
    const episode = item.Type === "Episode" ? el("span", { text: episodeLabel(item) }) : null;
    const year = item.ProductionYear && item.Type !== "Episode" ? el("span", { text: String(item.ProductionYear) }) : null;
    const rating = item.OfficialRating ? el("span", { class: "mqh-badge", text: item.OfficialRating }) : null;
    let length = runtimeText;
    if (item.Type === "Series") {
      length = item.ChildCount ? el("span", { text: item.ChildCount + (item.ChildCount === 1 ? " season" : " seasons") }) : null;
    }
    return el(
      "div",
      { class: "mqh-meta" },
      episode,
      year,
      rating,
      length,
      item.CommunityRating ? el("span", { class: "mqh-star", text: item.CommunityRating.toFixed(1) }) : null
    );
  };
  var pendingPreviewTrailers = /* @__PURE__ */ new WeakSet();
  var fillPreviewSpecs = function(node, item) {
    const specs = extractMediaSpecs(item);
    node.textContent = "";
    specs.forEach(function(spec) {
      node.append(createSpecBadge(node.ownerDocument, "mqh-pop-spec", spec));
    });
    node.hidden = !specs.length;
  };
  var attachPreviewTrailer = function(actions, play, item, name, deps, signal) {
    if (!hasLocalTrailers(item) || signal?.aborted || actions.querySelector(".mqh-icon--trailer") || pendingPreviewTrailers.has(actions)) return;
    const actor = deps.data.scope();
    pendingPreviewTrailers.add(actions);
    void loadLocalTrailer(item, actor, deps.data.sessionLifetime, signal).then(function(found) {
      if (!found || signal?.aborted || !deps.data.sessionLifetime.isActive(actor) || !actions.isConnected || actions.querySelector(".mqh-icon--trailer")) return;
      const button = el("button", Object.assign({
        type: "button",
        class: "mqh-icon mqh-icon--trailer itemAction",
        "data-action": "play",
        "aria-label": "Play trailer for " + name,
        title: "Play trailer"
      }, deps.shortcutAttrs(found)), icon("trailer"));
      signal?.addEventListener("abort", function() {
        button.classList.remove("itemAction");
      }, { once: true });
      actions.insertBefore(button, play.nextSibling);
    }).finally(function() {
      pendingPreviewTrailers.delete(actions);
    });
  };
  function createPreviewContent(deps) {
    return function buildPreview(item, source, portrait, signal) {
      deps.userState.refreshOnOpen(item);
      item.UserData = deps.userState.read(item);
      const name = previewTitle(item), destination = previewDestination(item, source, deps);
      const node = el("div", Object.assign({ class: "mqh-pop", role: "dialog", "aria-label": name }, destination.attrs));
      const art = previewArtwork(item, source, portrait, name, deps, signal);
      const pct = deps.progress(item);
      if (pct > 0) setPreviewProgress(art, null, pct);
      const play = el("button", Object.assign({
        type: "button",
        class: "mqh-icon mqh-icon--play itemAction",
        "data-action": pct > 0 ? "resume" : "play",
        "aria-label": (pct > 0 ? "Resume " : "Play ") + name
      }, deps.shortcutAttrs(item)), icon("play"));
      const specs = el("div", { class: "mqh-pop-specs", "aria-label": "Technical details", hidden: true });
      fillPreviewSpecs(specs, item);
      node._mqUpdateSpecs = function(candidate) {
        if (extractMediaSpecs(candidate).length || !specs.childElementCount) fillPreviewSpecs(specs, candidate);
      };
      if (item.Type === "Series") {
        const nextUpScope = deps.data.scope();
        const nextUp = signal ? createViewLifetime(signal) : void 0;
        void deps.data.nextUpFor(item.Id, nextUp?.signal).then(function(episode) {
          if (!episode || nextUp?.signal.aborted || !deps.data.sessionLifetime.isActive(nextUpScope)) return;
          deps.remember(episode);
          usePlayback(episode);
          if (node.isConnected) fillPreviewSpecs(specs, episode);
        }).finally(function() {
          nextUp?.abort();
        });
      }
      const actions = previewActions(item, name, play, destination, deps, signal);
      node._mqAttachTrailer = function(candidate) {
        attachPreviewTrailer(actions, play, candidate, name, deps, signal);
      };
      node._mqAttachTrailer(item);
      const runtimeText = item.Type !== "Series" && item.RunTimeTicks ? el("span", { text: pct > 0 ? deps.remaining(item) : duration(item.RunTimeTicks) }) : null;
      const meta = previewMeta(item, runtimeText);
      const genres = el(
        "div",
        { class: "mqh-pop-genres", hidden: !(item.Genres || []).length },
        (item.Genres || []).slice(0, 3).map(function(genre) {
          return el("span", { text: genre });
        })
      );
      const overview = el("p", { class: "mqh-pop-overview", text: item.Overview || "", hidden: !item.Overview });
      const titleText = previewBodyTitle(item);
      const title = titleText ? el("p", { class: "mqh-pop-title", text: titleText }) : null;
      const artLink = previewDetailsLink(destination, name, "mqh-hit mqh-pop-art", art, signal);
      node.append(artLink, el("div", { class: "mqh-pop-body" }, actions, title, meta, specs, genres, overview));
      const usePlayback = deps.playback.attach(play, item, function(target) {
        deps.setShortcutAttrs(play, target);
        const value = deps.progress(target);
        play.setAttribute("data-action", value > 0 ? "resume" : "play");
        const action = value > 0 ? "Resume " : "Play ";
        play.setAttribute("aria-label", target === item ? action + name : "Play " + episodeLabel(target));
        if (target !== item) return;
        setPreviewProgress(art, art.querySelector(".mqh-bar"), value);
        if (runtimeText) runtimeText.textContent = value > 0 ? deps.remaining(item) : duration(item.RunTimeTicks);
      }, false, signal);
      return node;
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/holds.ts
  function holdNativeMenu(owner, deps) {
    const { data, browse } = deps;
    if (owner.menu) return;
    const feed = browse();
    if (!owner.node && !feed.isOpen()) return;
    const browseState = feed.isOpen() ? feed.state : null;
    const actor = browseState ? feed.owner() : data.scope();
    if (!actor || !data.sessionLifetime.isActive(actor)) return;
    owner.cancel();
    owner.cancelClose();
    const hold = {
      node: owner.node,
      dialog: null,
      timeout: createDeferredJob(),
      cleanup: null,
      browseState,
      browseKey: feed.key,
      browsePath: feed.path,
      actor
    };
    const release = function() {
      if (owner.menu !== hold) return;
      owner.menu = null;
      hold.cleanup();
      const parts = feed.hashParts();
      if (hold.browseState && data.sessionLifetime.isActive(hold.actor) && feed.state === hold.browseState && feed.isOpen() && parts && parts.path === hold.browsePath && !feed.urlKey()) {
        if (feed.activeDialog()) feed.sync();
        else {
          feed.setUrl(hold.browseKey, false);
          feed.sync();
        }
      }
      if (hold.browseState && (hold.browseState._favoriteInvalid || hold.browseState._playedInvalid) && data.sessionLifetime.isActive(hold.actor) && feed.state === hold.browseState) feed.sync();
      if (owner.card && !owner.card.isConnected) {
        owner.close(true);
        return;
      }
      if (!owner.touchMode && hold.node && owner.node === hold.node && !hold.node.matches(":hover") && !hold.node.contains(document.activeElement)) owner.scheduleClose();
    };
    const onOpen = function(e) {
      const dialog = e.target;
      if (!dialog.classList || !dialog.classList.contains("actionSheet")) return;
      hold.dialog = dialog;
      hold.timeout.finish();
      hold.timeout = createDeferredJob();
      hold.timeout.schedule(6e4, release);
      hold.observer = new MutationObserver(function() {
        if (!dialog.isConnected) release();
      });
      hold.observer.observe(document.body, { childList: true, subtree: true });
      document.removeEventListener("open", onOpen, true);
      dialog.addEventListener("close", release);
    };
    hold.cleanup = function() {
      hold.timeout.finish();
      document.removeEventListener("open", onOpen, true);
      if (hold.dialog) hold.dialog.removeEventListener("close", release);
      if (hold.observer) hold.observer.disconnect();
    };
    owner.menu = hold;
    document.addEventListener("open", onOpen, true);
    hold.timeout.schedule(15e3, release);
  }
  function createPreviewHolds(deps) {
    return {
      holdForMenu: function() {
        holdNativeMenu(this, deps);
      },
      holdFor: function(close) {
        this.cancel();
        this.cancelClose();
        const hold = { node: this.node, cleanup: close };
        this.menu = hold;
        return hold;
      },
      releaseHold: function(hold) {
        this.menu = null;
        if (!this.touchMode && !hold.node.matches(":hover") && !hold.node.contains(document.activeElement)) this.scheduleClose();
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/placement.ts
  var artFor = function(card, native) {
    return card.querySelector(native ? ".cardImageContainer" : ".mqh-art") || card;
  };
  var localOrigin = function(element, rect) {
    return {
      left: rect.left + (element.clientLeft || 0) - (element.scrollLeft || 0),
      top: rect.top + (element.clientTop || 0) - (element.scrollTop || 0)
    };
  };
  var clipsHorizontally = function(style) {
    return ["hidden", "clip", "scroll", "auto"].includes(style.overflowX);
  };
  var containsFixedDescendants = function(style) {
    return [style.transform, style.perspective, style.filter].some(function(value) {
      return value && value !== "none";
    }) || /layout|paint|strict|content/.test(style.contain || "") || /transform|perspective|filter/.test(style.willChange || "");
  };
  function fixedOrigin(host) {
    for (let parent = host; parent && parent !== document.documentElement; parent = parent.parentElement) {
      if (containsFixedDescendants(getComputedStyle(parent))) return localOrigin(parent, parent.getBoundingClientRect());
    }
    return { left: 0, top: 0 };
  }
  function previewHorizontalBounds(root, native) {
    let left = 0, right = window.innerWidth;
    if (native) return { left, right };
    for (let parent = root; parent && parent !== document.documentElement; parent = parent.parentElement) {
      if (!clipsHorizontally(getComputedStyle(parent))) continue;
      const edge = parent.getBoundingClientRect().left + (parent.clientLeft || 0);
      left = Math.max(left, edge);
      right = Math.min(right, edge + parent.clientWidth);
    }
    return { left, right: Math.max(left, right) };
  }
  function measurePreviewSource(card, root, native, measureBounds) {
    const art = artFor(card, native), rect = art.getBoundingClientRect();
    if (rect.right < 0 || rect.left > window.innerWidth) return;
    const portrait = !native && !!card.closest(".mqh-row--poster, .mqh-grid--poster");
    let preferred = Math.round(Math.min(Math.max(rect.width * 1.5, 330), Math.max(rect.width * 1.25, 560)));
    if (native || portrait) {
      const maxArtHeight = Math.max(240, window.innerHeight - 260);
      const heightFit = Math.round(maxArtHeight * 2 / 3);
      const compact = Math.min(Math.max(rect.width * 1.25, 280), Math.max(rect.width * 1.12, 310));
      preferred = Math.round(Math.min(preferred, Math.max(rect.width + 20, Math.min(compact, heightFit))));
    }
    const bounds = measureBounds(root, native), available = bounds.right - bounds.left;
    if (available <= 0) return null;
    const margin = Math.min(8, available / 2);
    const width = Math.min(preferred, Math.max(1, available - 2 * margin));
    return { art, rect, portrait, width };
  }
  var clamp = function(value, min, max) {
    return Math.max(min, Math.min(value, max));
  };
  function positionPreview(node, card, host, native, width) {
    if (!node.isConnected || !card.isConnected || !this.root || !this.root.contains(card)) return;
    const root = this.root, rootRect = root.getBoundingClientRect();
    const origin = native ? this.fixedOrigin(host) : localOrigin(root, rootRect);
    const rect = artFor(card, native).getBoundingClientRect();
    const bounds = this.previewHorizontalBounds(root, native);
    const marginX = Math.min(8, Math.max(0, (bounds.right - bounds.left) / 2));
    const marginY = Math.min(8, Math.max(0, window.innerHeight / 2));
    node.style.maxHeight = Math.max(0, window.innerHeight - 2 * marginY) + "px";
    node.style.overflowY = "auto";
    const side = parseFloat(getComputedStyle(root).getPropertyValue("--mqh-side")) || 24;
    const rootLeft = native ? 0 : rootRect.left;
    const rootWidth = native ? window.innerWidth : rootRect.width;
    const portrait = node.classList.contains("mqh-pop--portrait");
    const center = rect.left + rect.width / 2;
    const insideRoot = clamp(center - width / 2, rootLeft + side * 0.5, rootLeft + rootWidth - width - side * 0.5);
    const left = clamp(insideRoot, bounds.left + marginX, bounds.right - width - marginX);
    const artHeight = width * (native || portrait ? 3 / 2 : 9 / 16);
    const desiredTop = rect.top + rect.height / 2 - artHeight / 2;
    const top = clamp(desiredTop, marginY, window.innerHeight - node.offsetHeight - marginY);
    node.style.left = left - origin.left + "px";
    node.style.top = top - origin.top + "px";
    const originX = Math.max(0, Math.min(width, center - left));
    node.style.setProperty("--pop-origin", originX + "px " + Math.min(artHeight / 2, node.offsetHeight) + "px");
    if (this.node === node && this.card === card) this.refreshLabelRects();
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/lifecycle.ts
  function clearPreviewEntryPress(node, value = null) {
    if (!node) return;
    if (node._mqEntryPress) node._mqEntryPress.release.finish();
    node._mqEntryPress = value;
  }
  var previewPageKey = function(searchParams) {
    const parts = (location.hash || "").split("?");
    const params = searchParams(parts.slice(1).join("?"));
    params.delete("mq");
    return (location.pathname || "") + (location.search || "") + parts[0] + "?" + params.toString();
  };
  function watchPreviewNavigation(owner) {
    owner.navigationTimer?.finish();
    const job = createDeferredJob();
    owner.navigationTimer = job;
    const key = owner.pageKey();
    const check = function() {
      if (!owner.node) {
        job.finish();
        owner.navigationTimer = null;
        return;
      }
      const page = owner.root && owner.root.closest(".page");
      if (!owner.node.isConnected || key !== owner.pageKey() || !owner.root || !owner.root.isConnected || page && page.classList.contains("hide")) {
        owner.cancel();
        owner.close(true);
        return;
      }
      job.schedule(100, check);
    };
    job.schedule(100, check);
  }
  function bindPreviewEntry(node, card, native, getPop, signal) {
    node.classList.add("is-entering");
    const deadline = createDeferredJob(signal);
    const entered = function(event) {
      if (event && event.target !== node) return;
      deadline.finish();
      node.removeEventListener("animationend", entered);
      node._mqFinishEntry = void 0;
      node.classList.remove("is-entering");
    };
    node._mqFinishEntry = entered;
    node.addEventListener("animationend", entered);
    deadline.schedule(260, entered);
    const beginPress = function(event) {
      if (event.pointerType === "mouse" && event.button === 0 && node.classList.contains("is-entering")) {
        clearPreviewEntryPress(node);
        node._mqEntryPress = { id: event.pointerId, release: createDeferredJob(signal) };
      }
    };
    node.addEventListener("pointerdown", beginPress, true);
    signal.addEventListener("abort", function() {
      node.removeEventListener("pointerdown", beginPress, true);
    }, { once: true });
    node.addEventListener("click", function(event) {
      if (!event.detail || !node._mqEntryPress && !node.classList.contains("is-entering")) return;
      const pop = getPop();
      if (pop.node !== node) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      clearPreviewEntryPress(node, false);
      const artwork = card.querySelector(native ? ".cardImageContainer" : ".mqh-hit");
      const target = artwork && (artwork.closest("a, button, [data-action]") || native && card.querySelector(".cardImageContainer[href], .cardScalable > a[href]") || artwork);
      if (!target) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      pop.cancel();
      pop.close(true);
      pop.touchClick = null;
      target.dispatchEvent(new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        view: window,
        button: event.button,
        detail: event.detail,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey
      }));
    }, true);
  }
  function addTouchClose(node, getPop, signal) {
    node.classList.add("mqh-pop--touch");
    const button = el("button", { type: "button", class: "mqh-pop-close", "aria-label": "Close preview", title: "Close preview", text: "×" });
    bindClick(button, function(event) {
      event.preventDefault();
      event.stopPropagation();
      getPop().dismissTouch();
    }, signal);
    node.append(button);
    return button;
  }
  function addNativeIndicators(node, card) {
    const badges = el("div", { class: "mqh-native-indicators" });
    const played = card.querySelector(".playedIndicator"), count = card.querySelector(".countIndicator");
    badges.append(el("span", { class: "mqh-native-indicator mqh-native-watched", "aria-label": "Watched", hidden: !played }, icon("check")));
    if (count) badges.append(el("span", { class: "mqh-native-indicator mqh-native-count", text: count.textContent }));
    node.querySelector(".mqh-art").append(badges);
    const watched = node.querySelector(".mqh-watched");
    if (watched) watched._mqPaint();
  }
  function showPreview(owner, card, item, native, mode, deps) {
    if (mode === "touch") owner.touchPending = false;
    if (!card.isConnected || !owner.root || !owner.root.contains(card) || native && !deps.libraryHover.eligible(owner.root)) return null;
    closePreview(owner, true, deps.reducedMotion, true);
    const host = native ? deps.libraryHover.host(card) : owner.root;
    if (!host) return null;
    const placement = measurePreviewSource(card, owner.root, native, function(root, isNative) {
      return owner.previewHorizontalBounds(root, isNative);
    });
    if (!placement) return placement;
    const { art, rect, portrait, width } = placement;
    owner.timer?.finish();
    const lifetime = deps.contentLifetime();
    let node;
    try {
      node = owner.build(item, native ? card : null, portrait, lifetime.signal);
    } catch (error) {
      lifetime.abort();
      throw error;
    }
    node._mqContentLifetime = lifetime;
    owner.touchPending = false;
    owner.touchMode = mode === "touch";
    if (!owner.touchMode && !deps.reducedMotion.matches) bindPreviewEntry(node, card, native, deps.pop, lifetime.signal);
    const touchClose = owner.touchMode ? addTouchClose(node, deps.pop, lifetime.signal) : null;
    if (portrait) {
      node.classList.add("mqh-pop--portrait");
      art.classList.add("mqh-preview-source");
      node._mqSourceArt = art;
    }
    if (native) node.classList.add("mqh-pop--library");
    node.style.setProperty("--pop-w", width + "px");
    node.style.setProperty("--pop-from", String(Math.min(1, Math.max(0.5, rect.width / width))));
    owner.node = node;
    owner.card = card;
    host.append(node);
    if (native) addNativeIndicators(node, card);
    node._mqPlacement = { card, host, native, width };
    owner.positionPreview(node, card, host, native, width);
    owner.watchNavigation();
    if (touchClose) touchClose.focus({ preventScroll: true });
    node.addEventListener("pointerleave", function(event) {
      if (owner.node !== node || event.pointerType !== "mouse" || owner.touchMode) return;
      if (event.relatedTarget && card.contains(event.relatedTarget)) return;
      owner.scheduleClose();
    });
    node.addEventListener("pointerenter", function() {
      if (owner.node === node) owner.cancelClose();
    });
    return node;
  }
  function updateInfo(node, item) {
    const overview = node.querySelector(".mqh-pop-overview"), genres = node.querySelector(".mqh-pop-genres");
    if (overview) {
      overview.textContent = item.Overview || "";
      overview.hidden = !item.Overview;
    }
    if (genres) {
      genres.textContent = "";
      (item.Genres || []).slice(0, 3).forEach(function(genre) {
        genres.append(el("span", { text: genre }));
      });
      genres.hidden = !(item.Genres || []).length;
    }
    node._mqAttachTrailer?.(item);
    node._mqUpdateSpecs?.(item);
    const placement = node._mqPlacement;
    if (this.node === node && placement) this.positionPreview(node, placement.card, placement.host, placement.native, placement.width);
  }
  function closePreview(owner, immediate, reducedMotion, keepLeaving = false) {
    owner.cancelPointerFrame();
    owner.labelRects = null;
    owner.cancelClose();
    if (owner.menu) {
      if (!immediate) return;
      owner.menu.cleanup();
      owner.menu = null;
    }
    owner.navigationTimer?.finish();
    owner.navigationTimer = null;
    const node = owner.node;
    owner.node = null;
    owner.card = null;
    owner.touchMode = false;
    if (immediate && !keepLeaving) {
      for (const finish2 of owner.leavingPreviews) finish2();
    }
    if (!node) return;
    node._mqContentLifetime?.abort();
    node._mqNativeMetadataLifetime?.abort();
    const remove = function() {
      node._mqFinishEntry?.();
      clearPreviewEntryPress(node);
      if (node._mqSourceArt && (!owner.node || owner.node._mqSourceArt !== node._mqSourceArt)) node._mqSourceArt.classList.remove("mqh-preview-source");
      node.remove();
    };
    if (immediate || reducedMotion.matches) {
      remove();
      return;
    }
    node.classList.add("is-leaving");
    const job = createDeferredJob();
    const finish = function() {
      job.finish();
      owner.leavingPreviews.delete(finish);
      remove();
    };
    owner.leavingPreviews.add(finish);
    job.schedule(170, finish);
  }
  function createPreviewLifecycle(deps) {
    return {
      pageKey() {
        return previewPageKey(deps.searchParams);
      },
      watchNavigation() {
        watchPreviewNavigation(this);
      },
      show(card, item, native, mode) {
        return showPreview(this, card, item, native, mode, deps);
      },
      updateInfo,
      close(immediate) {
        closePreview(this, immediate, deps.reducedMotion);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/opening.ts
  var supportedPreviewTypes = ["Movie", "Series", "Season", "Episode", "Video", "Trailer", "MusicVideo"];
  function cancelPendingPreviewLookup(owner) {
    owner.pendingLookup?.abort();
    owner.pendingLookup = null;
  }
  var nativeActorStillOwns = function(deps, actor) {
    return actor.uid === deps.userId() && actor.client === deps.api() && actor.server === actor.client.serverId();
  };
  var matchingPointer = function(owner, card) {
    if (!owner.pointer) return false;
    const hit = document.elementFromPoint(owner.pointer.x, owner.pointer.y);
    return !!hit && owner.hoverCardFor(hit) === card;
  };
  var ownsMountedNativePreview = function(owner, source, shown) {
    const { root, card, route, id } = source;
    return shown.isConnected && route === owner.pageKey() && owner.node === shown && root === owner.root && card.isConnected && root.contains(card) && card.getAttribute("data-id") === id;
  };
  function applyNativePreview(owner, source, actor, deps, shown, item, mode) {
    const { root, card, route, id } = source;
    if (shown) {
      if (ownsMountedNativePreview(owner, source, shown) && deps.libraryHover.eligible(root) && nativeActorStillOwns(deps, actor) && item) {
        owner.updateInfo(shown, item);
      }
      return;
    }
    if (!item || supportedPreviewTypes.indexOf(item.Type) === -1 || route !== owner.pageKey() || owner.menu || owner.scrolling || owner.root !== root || !root || !root.isConnected || !root.contains(card) || !card.isConnected || card.getAttribute("data-id") !== id || !nativeActorStillOwns(deps, actor) || !deps.libraryHover.eligible(root) || document.hidden) return;
    if (matchingPointer(owner, card)) owner.show(card, item, true, mode);
  }
  function openNativePreview(owner, card, mode, deps) {
    const root = owner.root, route = owner.pageKey();
    const uid = deps.userId(), client = deps.api(), server = client && client.serverId(), id = card.getAttribute("data-id");
    const snapshot = deps.libraryHover.peek(card);
    const shown = snapshot ? owner.show(card, snapshot, true, mode) : null;
    if (mode === "touch" && !shown) return null;
    const lifetime = createViewLifetime(deps.sessionLifetime.adopt(deps.data.scope()).signal);
    if (shown) shown._mqNativeMetadataLifetime = lifetime;
    else owner.pendingLookup = lifetime;
    void waitForView(deps.libraryHover.load(card), lifetime.signal).then(function(item) {
      if (!lifetime.signal.aborted) applyNativePreview(owner, { root, card, route, id }, { uid, client, server }, deps, shown, item, mode);
    }).catch(function(err) {
      console.debug("[Velvetfin] preview item unavailable", err);
    }).finally(function() {
      lifetime.abort();
      if (shown) delete shown._mqNativeMetadataLifetime;
      if (owner.pendingLookup === lifetime) owner.pendingLookup = null;
    });
    return shown;
  }
  var ownsHomeCard = function(owner, source) {
    const { root, card, id } = source;
    return owner.root === root && root.isConnected && card.isConnected && root.contains(card) && card.getAttribute("data-id") === id;
  };
  function reopenHomePreview(owner, card, mode, actor, deps) {
    const root = owner.root, route = owner.pageKey();
    const id = card.getAttribute("data-id"), pointerRequest = !!owner.pointer;
    const source = { root, id, card };
    const lookup = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    owner.pendingLookup = lookup;
    void waitForView(deps.userState.load({ Id: id }), lookup.signal).then(function(full) {
      if (!full || lookup.signal.aborted || !deps.sessionLifetime.isActive(actor) || !ownsHomeCard(owner, source) || route !== owner.pageKey() || owner.menu || owner.scrolling || document.hidden) return;
      if (pointerRequest && !matchingPointer(owner, card)) return;
      full._mqFull = true;
      deps.remember(full);
      owner.open(card, mode);
    }).catch(function(err) {
      console.debug("[Velvetfin] preview item unavailable", err);
    }).finally(function() {
      lookup.abort();
      if (owner.pendingLookup === lookup) owner.pendingLookup = null;
    });
  }
  function enrichMountedHomePreview(owner, shown, item, actor) {
    const route = owner.pageKey();
    void waitForView(owner.loadPreviewMetadata(item, actor), shown._mqContentLifetime.signal).then(function(enriched) {
      if (enriched && shown.isConnected && owner.node === shown && route === owner.pageKey()) owner.updateInfo(shown, item);
    }).catch(function(err) {
      console.debug("[Velvetfin] preview metadata unavailable", err);
    });
  }
  function openHomePreview(owner, card, mode, deps) {
    const actor = deps.data.scope();
    if (!actor.uid || !actor.client || owner.root && owner.root._mqActor && !deps.sessionLifetime.isActive(owner.root._mqActor)) return;
    const item = deps.items.get(norm(card.getAttribute("data-id")));
    if (!card.isConnected || !owner.root) return;
    if (!item) {
      if (mode === "touch") return null;
      reopenHomePreview(owner, card, mode, actor, deps);
      return;
    }
    const shown = owner.show(card, item, false, mode);
    if (shown && !item._mqFull && (!item.Overview || item.Type !== "Series" && !item.MediaSources)) enrichMountedHomePreview(owner, shown, item, actor);
    return shown;
  }
  function createPreviewOpening(deps) {
    const homeMetadata = /* @__PURE__ */ new WeakMap();
    return {
      open(card, mode) {
        if (mode === "touch") this.touchPending = false;
        if (this.menu) return;
        cancelPendingPreviewLookup(this);
        return card.classList.contains("mqh-card") ? openHomePreview(this, card, mode, deps) : openNativePreview(this, card, mode, deps);
      },
      loadPreviewMetadata(item, actor) {
        if (!deps.sessionLifetime.isActive(actor)) return Promise.resolve(false);
        const { signal } = deps.sessionLifetime.adopt(actor);
        const active = homeMetadata.get(item);
        if (active?.signal === signal) return active.result;
        const result = waitForView(deps.userState.load(item), signal).then(function(full) {
          if (!full || signal.aborted || !deps.sessionLifetime.isActive(actor)) return false;
          Object.assign(item, full);
          item._mqFull = true;
          return true;
        }).finally(function() {
          if (homeMetadata.get(item)?.result === result) homeMetadata.delete(item);
        });
        homeMetadata.set(item, { signal, result });
        return result;
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/surface-bindings.ts
  var resetInteractions = function() {
    this.cancel();
    this.close(true);
    for (const finish of this.leavingPreviews) finish();
    this.touchGesture = null;
    this.touchClick = null;
    this.pressing = null;
    this.touchReturnFocus = null;
    this.pointer = null;
    this.hoverResumeJob?.finish();
    this.hoverResumeJob = null;
    this.scrollTimer?.job.finish();
    this.scrollTimer = null;
    this.scrolling = false;
  };
  var clearMouseHover = function(root) {
    if (!root._mqPopMouseHover) return;
    delete root._mqPopMouseHover;
    root.querySelectorAll(".mq-mouse-hover").forEach(function(card) {
      return card.classList.remove("mq-mouse-hover");
    });
  };
  var unbind = function(root) {
    if (!root) return;
    for (const [type, listener, capture] of root._mqPopBindings || []) root.removeEventListener(type, listener, capture);
    clearMouseHover(root);
    delete root._mqPopBindings;
    delete root._mqPopBound;
    if (root._mqPopInput) {
      delete root.dataset.input;
      root.classList.toggle("mqh-mouse-input", false);
      delete root._mqPopInput;
    }
  };
  var transition = function(root) {
    if (this._root === root && root) return;
    this.resetInteractions();
    this.unbind(this._root);
    this._root = root;
    if (!root) {
      for (const release of this.globalBindings || []) release();
      delete this.globalBindings;
    }
  };
  var detach = function(root) {
    if (!root) return;
    if (this.root === root) {
      this.root = null;
      return;
    }
    this.unbind(root);
    const belongs = function(node) {
      return !!(node && (node === root || root.contains(node)));
    };
    if (this.touchGesture && (belongs(this.touchGesture.target) || belongs(this.touchGesture.card))) this.touchGesture = null;
    if (this.touchClick && (belongs(this.touchClick.target) || belongs(this.touchClick.card))) this.touchClick = null;
    if (this.pressing && belongs(this.pressing.card)) this.pressing = null;
    if (belongs(this.touchReturnFocus)) this.touchReturnFocus = null;
    if (belongs(this.pendingCard)) {
      this.timer?.finish();
      this.timer = null;
      this.pendingCard = null;
    }
    if (this.labelRects && belongs(this.labelRects.root)) this.labelRects = null;
  };
  var bindRoot = function(owner, root, finePointer) {
    root._mqPopBound = true;
    const bindings = [];
    root._mqPopBindings = bindings;
    const bind = function(type, listener, capture) {
      root.addEventListener(type, listener, capture);
      bindings.push([type, listener, capture]);
    };
    if (root.classList.contains("mqh-root")) {
      root._mqPopInput = true;
      const input = function(event) {
        const { pointerType } = event;
        if (pointerType === root.dataset.input) return;
        if (pointerType === "mouse" || pointerType === "touch" || pointerType === "pen") {
          root.dataset.input = pointerType;
          root.classList.toggle("mqh-mouse-input", pointerType === "mouse");
        }
      };
      bind("pointermove", input, true);
      bind("pointerdown", input, true);
    }
    bind("pointerover", function(event) {
      if (owner.root !== root || event.pointerType !== "mouse" || !finePointer.matches || owner.menu) return;
      const target = event.target;
      const card = owner.hoverCardFor(target);
      if (card) {
        card.classList.add("mq-mouse-hover");
        root._mqPopMouseHover = true;
      } else owner.cardFor(target)?.classList.remove("mq-mouse-hover");
      owner.pointer = { x: event.clientX, y: event.clientY };
      owner.queueHover(target);
    });
    bind("pointerdown", function(event) {
      if (event.pointerType !== "mouse") clearMouseHover(root);
    });
    bind("pointerout", function(event) {
      if (owner.root !== root || event.pointerType !== "mouse" || owner.touchMode) return;
      const to = event.relatedTarget;
      if (owner.node && to && owner.node.contains(to)) return;
      const fromCard = owner.cardFor(event.target);
      if (fromCard && to && fromCard.contains(to)) return;
      if (fromCard) fromCard.classList.remove("mq-mouse-hover");
      owner.cancel();
      if (owner.node && !(to && owner.node.contains(to))) owner.scheduleClose();
    });
    bind("contextmenu", function(event) {
      if (owner.root !== root) return;
      const target = event.target;
      const item = owner.cardFor(target) || owner.node?.contains(target);
      if (!item) return;
      owner.touchGesture = null;
      owner.touchClick = null;
      owner.cancel();
      if (owner.node && !owner.node.contains(target) && !owner.card?.contains(target)) owner.close(true);
      owner.holdForMenu();
    }, true);
  };
  var pointerDown = function(owner, event) {
    const target = event.target;
    if (event.pointerType === "mouse") {
      if (!owner.menu && (owner.touchPending || owner.touchMode && owner.node) && !owner.node?.contains(target)) {
        owner.cancel();
        owner.close(true);
      }
      if (event.button === 0 && owner.root?.contains(target)) {
        const card2 = owner.hoverCardFor(target);
        if (card2) owner.pressing = { card: card2, id: event.pointerId };
        owner.cancel();
      }
      return;
    }
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    owner.touchClick = null;
    const card = owner.root?.contains(target) ? owner.touchArtworkFor(target) : null;
    const control = target.closest && target.closest("button:not(.mqh-hit):not(.cardImageContainer), input, select, textarea, [contenteditable], .itemAction[data-action=menu], .selectionPanel, .multiSelectCheckbox");
    owner.touchGesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      at: monotonicNow(),
      pressTimestamp: event.timeStamp,
      card,
      target,
      control
    };
  };
  var queueHoverResume = function(owner) {
    owner.hoverResumeJob?.finish();
    const job = owner.hoverResumeJob = createDeferredJob();
    job.schedule(0, function() {
      job.finish();
      owner.hoverResumeJob = null;
      owner.resumeHover();
    });
  };
  var pointerCancel = function(owner, event) {
    if (owner.touchGesture?.id === event.pointerId) owner.touchGesture = null;
    if (owner.node?._mqEntryPress && owner.node._mqEntryPress.id === event.pointerId) clearPreviewEntryPress(owner.node);
    if (owner.pressing?.id === event.pointerId) {
      owner.pressing = null;
      queueHoverResume(owner);
    }
  };
  var pointerUp = function(owner, event) {
    const entry = owner.node;
    const entryPress = entry && entry._mqEntryPress;
    if (entry && entryPress && entryPress.id === event.pointerId) {
      entryPress.release.schedule(0, function() {
        if (entry._mqEntryPress === entryPress) clearPreviewEntryPress(entry);
      });
    }
    if (owner.pressing?.id === event.pointerId) {
      owner.pressing = null;
      queueHoverResume(owner);
    }
    const gesture = owner.touchGesture;
    owner.touchGesture = null;
    if (!gesture || gesture.id !== event.pointerId) return;
    const pressDuration = event.timeStamp - gesture.pressTimestamp;
    if (pressDuration >= 0 && pressDuration < 500) owner.touchClick = gesture;
  };
  var bindGlobal = function(target, releases) {
    return function(type, listener, options) {
      const handler = listener;
      target.addEventListener(type, handler, options);
      releases.push(function() {
        target.removeEventListener(type, handler, options);
      });
    };
  };
  var bindDocument = function(pop, bind) {
    bind("pointerdown", function(event) {
      return pointerDown(pop(), event);
    }, true);
    bind("mousedown", function(event) {
      const target = event.target;
      if (target.closest && target.closest(".mqh-library-page .cardOverlayContainer > a.cardImageContainer")) event.preventDefault();
    }, true);
    bind("pointermove", function(event) {
      const owner = pop(), gesture = owner.touchGesture;
      if (gesture && gesture.id === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) owner.touchGesture = null;
    }, true);
    bind("pointercancel", function(event) {
      return pointerCancel(pop(), event);
    }, true);
    bind("dragend", function() {
      const owner = pop();
      clearPreviewEntryPress(owner.node);
      owner.pressing = null;
    }, true);
    bind("mqdragstart", function() {
      const owner = pop();
      owner.cancel();
      if (owner.node || owner.closeJob || owner.navigationTimer) owner.close(true);
    }, true);
    bind("pointerup", function(event) {
      return pointerUp(pop(), event);
    }, true);
    bind("click", function(event) {
      const owner = pop(), target = event.target;
      if (!owner.node || !owner.card || !owner.card.contains(target) || owner.node.contains(target)) return;
      owner.cancel();
      owner.close(true);
    }, true);
  };
  var SCROLL_QUIET_MS = 160;
  var onScroll = function(owner, event) {
    if (owner.menu || owner.node && event.target instanceof Node && owner.node.contains(event.target)) return;
    owner.touchGesture = null;
    owner.touchClick = null;
    owner.cancel();
    if (owner.node || owner.closeJob || owner.navigationTimer) owner.close(true);
    owner.scrolling = true;
    const quietUntil = monotonicNow() + SCROLL_QUIET_MS;
    if (owner.scrollTimer) {
      owner.scrollTimer.quietUntil = quietUntil;
      return;
    }
    const job = createDeferredJob();
    const scrolling = { job, quietUntil };
    owner.scrollTimer = scrolling;
    job.schedule(SCROLL_QUIET_MS, function settle() {
      const remaining = Math.ceil(scrolling.quietUntil - monotonicNow());
      if (remaining > 0) {
        job.schedule(remaining, settle);
        return;
      }
      job.finish();
      owner.scrolling = false;
      owner.scrollTimer = null;
      owner.resumeHover();
    });
  };
  var bindWindow = function(pop, bind, bindKey) {
    bind("scroll", function(event) {
      return onScroll(pop(), event);
    }, { passive: true, capture: true });
    bind("pointermove", function(event) {
      const owner = pop();
      if (event.pointerType !== "mouse") {
        owner.pointer = null;
        owner.cancelPointerFrame();
        owner.cancel();
        return;
      }
      owner.pointer = { x: event.clientX, y: event.clientY };
      if (owner.node && owner.labelAtPoint(event.clientX, event.clientY)) {
        owner.cancel();
        owner.close(true);
        return;
      }
      if (owner.node) owner.queuePointerFrame();
      owner.queueHover(event.target);
    }, { passive: true });
    bind("pointerout", function(event) {
      if (event.relatedTarget) return;
      const owner = pop();
      owner.cancelPointerFrame();
      owner.pressing = null;
      clearPreviewEntryPress(owner.node);
      owner.pointer = null;
      owner.cancel();
    });
    bindKey("keydown", function(event) {
      return pop().touchKeydown(event);
    }, true);
    bind("blur", function() {
      const owner = pop();
      owner.pressing = null;
      clearPreviewEntryPress(owner.node, false);
      owner.pointer = null;
      owner.cancel();
      owner.close(true);
    });
    bind("resize", function() {
      const owner = pop();
      owner.cancel();
      owner.close(true);
    });
  };
  function createPreviewSurfaceBindings(dependencies) {
    const { finePointer, pop } = dependencies;
    return {
      resetInteractions,
      unbind,
      transition,
      detach,
      attach(root) {
        this.root = root;
        if (!root._mqPopBound) bindRoot(this, root, finePointer);
        if (this.globalBindings) return;
        const releases = this.globalBindings = [];
        const bindInput = bindGlobal(document, releases);
        bindDocument(pop, bindInput);
        bindWindow(pop, bindGlobal(window, releases), bindInput);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/controller.ts
  function canActivateTouch(e, gesture) {
    return !(!gesture || e.detail === 0 || e.defaultPrevented || e.button > 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || monotonicNow() - gesture.at > 900);
  }
  function exactTouchArtwork(card, link, deps) {
    const scalable = link && link.parentElement;
    const action = link && link.getAttribute("data-action");
    if (!scalable || !scalable.classList.contains("cardScalable") || !card.contains(scalable) || !scalable.querySelector(":scope > .cardContent > .cardImageContainer") || action && action !== "link") return null;
    try {
      const url = deps.parseUrl(link.getAttribute("href"), window.location.href);
      const parts = url.hash.split("?");
      const id = deps.searchParams(parts.slice(1).join("?")).get("id");
      return url.origin === window.location.origin && parts[0].toLowerCase() === "#/details" && id && norm(id) === norm(card.getAttribute("data-id")) ? card : null;
    } catch {
      return null;
    }
  }
  function openTouchPreview(owner, card, gesture) {
    owner.cancel();
    owner.close(true);
    owner.pointer = null;
    owner.touchReturnFocus = gesture.target.closest("button, a, [tabindex]");
    let shown;
    try {
      shown = owner.open(card, "touch");
    } catch (err) {
      owner.cancel();
      owner.close(true);
      console.debug("[Velvetfin] touch preview unavailable", err);
    }
    if (!shown) {
      owner.touchReturnFocus = null;
      return false;
    }
    return true;
  }
  function ownedTouchCard(owner, target, gesture) {
    const card = owner.touchArtworkFor(target);
    if (!card || card !== gesture.card || gesture.control || !owner.root || !owner.root.contains(card)) {
      if ((owner.touchPending || owner.touchMode && owner.node) && !owner.menu) {
        owner.cancel();
        owner.close(true);
      }
      return null;
    }
    return card;
  }
  function previewTouch(deps) {
    return {
      touchActivate: function(e) {
        const gesture = this.touchClick;
        this.touchClick = null;
        if (!canActivateTouch(e, gesture)) return false;
        const target = e.target;
        if (this.node && this.node.contains(target)) return false;
        const link = target.closest && target.closest("a[href]");
        if (link && (link.hasAttribute("download") || link.target && link.target.toLowerCase() !== "_self")) return false;
        const card = ownedTouchCard(this, target, gesture);
        if (!card) return false;
        if (this.touchMode && this.card === card && this.node) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const details = this.node.querySelector(".mqh-pop-art");
          if (details) details.click();
          return true;
        }
        if (!openTouchPreview(this, card, gesture)) return false;
        e.preventDefault();
        e.stopImmediatePropagation();
        return true;
      },
      cardFor: function(target) {
        if (!target || !target.closest) return null;
        const home = target.closest(".mqh-card[data-id]");
        if (home) return home.classList.contains("mqh-card--library") ? null : home;
        if (!deps.libraryHover.eligible(this.root)) return null;
        const card = target.closest(".card[data-id]");
        if (!card || card.closest(".withMultiSelect, .multiSelectActive, .selectionPanel")) return null;
        return ["Movie", "Series", "Season", "Episode", "Video", "Trailer", "MusicVideo"].indexOf(card.getAttribute("data-type")) !== -1 ? card : null;
      },
      touchArtworkFor: function(target) {
        const card = this.cardFor(target);
        if (!card || !target.closest || target.closest(".cardText, .cardFooter, .mqh-meta-line")) return null;
        const artwork = target.closest(".mqh-hit, .cardImageContainer");
        if (artwork && card.contains(artwork)) return card;
        const link = target.closest("a[href]");
        return exactTouchArtwork(card, link, deps);
      },
      touchKeydown: function(e) {
        if (e.key !== "Escape" || this.menu || !(this.touchPending || this.touchMode && this.node)) return;
        e.preventDefault();
        e.stopPropagation();
        this.dismissTouch();
      },
      dismissTouch: function() {
        const returnFocus = this.touchReturnFocus;
        this.cancel();
        this.close(true);
        this.touchReturnFocus = null;
        if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === "function") returnFocus.focus({ preventScroll: true });
      }
    };
  }
  function previewPointer(deps) {
    return {
      hoverCardFor: function(target) {
        const card = this.cardFor(target);
        if (!card) return null;
        const label = target.closest(".cardText, .cardFooter, .mqh-meta-line");
        return label && card.contains(label) ? null : card;
      },
      cancelPointerFrame: function() {
        this.pointerFrameGeneration++;
        if (this.pointerFrame !== null) deps.cancelFrame(this.pointerFrame);
        this.pointerFrame = null;
      },
      queuePointerFrame: function() {
        var _this = this;
        if (this.pointerFrame !== null || !this.node) return;
        const node = this.node, card = this.card, root = this.root;
        const generation = this.pointerFrameGeneration;
        this.pointerFrame = deps.frame(function() {
          if (generation !== _this.pointerFrameGeneration) return;
          _this.pointerFrame = null;
          if (_this.node !== node || _this.card !== card || _this.root !== root || !node.isConnected || !root || !root.isConnected || !_this.pointer) return;
          _this.refreshLabelRects();
          if (_this.labelAtPoint(_this.pointer.x, _this.pointer.y)) {
            _this.cancel();
            _this.close(true);
          }
        });
      },
      refreshLabelRects: function() {
        const node = this.node, card = this.card, root = this.root;
        if (!node || !card || !card.isConnected || !root || !root.isConnected) {
          this.labelRects = null;
          return;
        }
        const rects = Array.from(card.querySelectorAll(".cardText, .cardFooter, .mqh-meta-line")).map(function(label) {
          const rect = label.getBoundingClientRect(), style = getComputedStyle(label);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null;
        }).filter(function(rect) {
          return rect !== null;
        });
        const box = node.getBoundingClientRect();
        this.labelRects = { node, card, root, rects, preview: { left: box.left, right: box.right, top: box.top, bottom: box.bottom } };
      },
      labelAtPoint: function(x, y) {
        const cache = this.labelRects, inside = function(rect) {
          return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
        };
        return !!(cache && cache.node === this.node && cache.card === this.card && cache.root === this.root && !inside(cache.preview) && cache.rects.some(inside));
      }
    };
  }
  function previewHover(deps) {
    return {
      cancel: function() {
        this.touchPending = false;
        cancelPendingPreviewLookup(this);
        this.timer?.finish();
        this.timer = null;
        this.pendingCard = null;
      },
      queueHover: function(target) {
        var _this = this;
        if (this.menu || this.scrolling || this.pressing || !deps.finePointer.matches || document.hidden) return;
        if (this.node && this.node.contains(target)) {
          this.cancel();
          this.cancelClose();
          return;
        }
        if (!target || !this.root || !this.root.isConnected || !this.root.contains(target)) {
          this.cancel();
          return;
        }
        const card = this.hoverCardFor(target);
        if (!card) {
          this.cancel();
          if (this.node) this.scheduleClose();
          return;
        }
        if (card === this.card && this.node) {
          this.cancel();
          this.cancelClose();
          return;
        }
        if (card === this.pendingCard) return;
        this.cancel();
        this.pendingCard = card;
        const job = createDeferredJob();
        this.timer = job;
        job.schedule(480, function() {
          _this.cancel();
          if (_this.menu || _this.scrolling || _this.pressing || document.hidden || !_this.pointer || !_this.root || !_this.root.isConnected) return;
          const hit = document.elementFromPoint(_this.pointer.x, _this.pointer.y);
          if (hit && _this.root.contains(hit) && _this.hoverCardFor(hit) === card) _this.open(card);
        });
      },
      /** Scrolling moves cards under a stationary pointer without necessarily emitting pointerover. */
      resumeHover: function() {
        if (!this.pointer || this.menu || this.scrolling || !deps.finePointer.matches || document.hidden) return;
        this.queueHover(document.elementFromPoint(this.pointer.x, this.pointer.y));
      },
      cancelClose: function() {
        this.closeJob?.finish();
        this.closeJob = null;
      },
      scheduleClose: function() {
        var _this = this;
        if (this.menu || this.closeJob) return;
        const job = createDeferredJob();
        job.schedule(120, function() {
          _this.close();
        });
        this.closeJob = job;
      }
    };
  }
  function createPreviewController(deps) {
    const { libraryHover, userState, data, items } = deps;
    const getPop = function() {
      return pop;
    };
    const opening = createPreviewOpening({
      libraryHover,
      userState,
      data,
      items,
      sessionLifetime: deps.sessionLifetime,
      // These adapters are runtime functions without their own receiver.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      userId: deps.userId,
      api: deps.api,
      remember: deps.remember
    });
    const lifecycle = createPreviewLifecycle({
      libraryHover,
      reducedMotion: deps.reducedMotion,
      pop: getPop,
      searchParams: deps.searchParams,
      contentLifetime: function() {
        return createViewLifetime(deps.sessionLifetime.adopt(data.scope()).signal);
      }
    });
    const surface = createPreviewSurfaceBindings({ finePointer: deps.finePointer, pop: getPop });
    const holds = createPreviewHolds({ browse: deps.browse, data });
    const build = createPreviewContent({ ...deps.content, pop: getPop });
    const pop = {
      timer: null,
      closeJob: null,
      node: null,
      card: null,
      _root: null,
      get root() {
        return this._root;
      },
      set root(value) {
        this.transition(value);
      },
      menu: null,
      pointer: null,
      labelRects: null,
      pointerFrame: null,
      pointerFrameGeneration: 0,
      pendingLookup: null,
      hoverResumeJob: null,
      leavingPreviews: /* @__PURE__ */ new Set(),
      pendingCard: null,
      scrolling: false,
      scrollTimer: null,
      navigationTimer: null,
      touchGesture: null,
      touchClick: null,
      touchMode: false,
      touchPending: false,
      pressing: null,
      fixedOrigin,
      previewHorizontalBounds,
      positionPreview,
      build,
      ...opening,
      ...lifecycle,
      ...surface,
      ...previewTouch(deps),
      ...previewPointer(deps),
      ...previewHover(deps),
      ...holds
    };
    return pop;
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/chunk.ts
  function createPreviewChunk(deps) {
    const {
      api,
      userId,
      data,
      userState,
      items,
      remember,
      browse,
      finePointer,
      reducedMotion,
      playback,
      shortcutAttrs,
      setShortcutAttrs,
      posterUrl,
      landscapeArt,
      backdropUrl,
      logoUrl,
      imageUrl,
      dpr,
      img,
      progress,
      remaining,
      favButton,
      watchedButton,
      sessionLifetime,
      libraryHover,
      panelHistory
    } = deps;
    const Pop = createPreviewController({
      libraryHover,
      userState,
      data,
      items,
      userId,
      api,
      remember,
      finePointer,
      reducedMotion,
      browse,
      sessionLifetime,
      // Keep the platform URL parser used by the native preview path.
      searchParams: function(query) {
        return new URLSearchParams(query);
      },
      parseUrl: function(href, base) {
        return new URL(href, base);
      },
      frame: scheduleFrame,
      cancelFrame: function(id) {
        cancelAnimationFrame(id);
      },
      content: {
        data,
        userState,
        playback,
        remember,
        shortcutAttrs,
        setShortcutAttrs,
        posterUrl,
        landscapeArt,
        backdropUrl,
        logoUrl,
        imageUrl,
        dpr,
        img,
        progress,
        remaining,
        favButton,
        watchedButton,
        openCast: function(item, opener) {
          Cast.open(item, opener);
        },
        searchParams: function(query) {
          return new URLSearchParams(query);
        }
      }
    });
    const Cast = createPreviewCast({
      data,
      history: panelHistory,
      pop: function() {
        return Pop;
      },
      imageUrl,
      img,
      sessionLifetime,
      // Jellyfin Web already relies on native promises for item loading.
      defer: function(read) {
        return Promise.resolve().then(read);
      }
    });
    return { Pop, Cast };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/types.ts
  var PREVIEW_TYPES = ["Movie", "Series", "Season", "Episode", "Video", "Trailer", "MusicVideo"];

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/preview/library-hover.ts
  var rewriteArtwork = function(deps, byId, match, tag, original) {
    const src = /\bdata-src="([^"]+)"/.exec(original)?.[1];
    const id = src && /\/Items\/([^/?]+)\/Images\//i.exec(src)?.[1];
    const item = id && byId.get(norm(id));
    if (!item || !src) return match;
    const poster = item.ImageTags?.Primary;
    const url = (poster ? deps.imageUrl(item.Id, "Primary", poster, 400 * Math.max(1, deps.cardSizeFactor(deps.librarySize()) || 1) * deps.dpr()) : deps.landscapeArt(item, 400).url) || deps.uncroppedCardUrl(src.replace(/&amp;/g, "&"));
    if (!url) return match;
    const safeUrl = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    let attrs = original.replace(
      /\bdata-src="[^"]*"/,
      function() {
        return 'data-mqh-native-src="' + src + '" data-mqh-landscape-src="' + safeUrl + '" data-src="' + safeUrl + '"';
      }
    ).replace(/\sdata-blurhash="[^"]*"/g, "");
    if (/\/Images\/Primary(?:[/?]|$)/i.test(url) && item.Type !== "Episode") attrs = attrs.replace(/\bclass="/, 'class="mqh-library-poster-fallback ');
    return "<" + tag + attrs + ">";
  };
  var rewriteCards = function(deps, owner, html, items) {
    if (typeof html !== "string" || !Array.isArray(items) || !items.length) return html;
    const titles = items;
    if (!titles.every(function(item) {
      return PREVIEW_TYPES.includes(item.Type);
    }) || !html.includes("cardImageContainer")) return html;
    owner.capture(titles);
    const byId = new Map(titles.map(function(item) {
      return [norm(item.Id), item];
    }));
    const cards = html.replace(/\bclass="([^"]*)"/g, function(_match, classes) {
      return 'class="' + classes.replace(/\bbackdropCard\b/g, "portraitCard").replace(/\boverflowBackdropCard\b/g, "overflowPortraitCard").replace(/\bcardPadder-backdrop\b/g, "cardPadder-portrait") + '"';
    });
    return cards.replace(
      /<(a|div)\b([^>]*\bclass="[^"]*\bcardImageContainer\b[^"]*"[^>]*)>/g,
      function(match, tag, attrs) {
        return rewriteArtwork(deps, byId, match, tag, attrs);
      }
    );
  };
  var createArtworkRecord = function(deps, owner, page, actor, width) {
    const record = { actor, observers: [], watchStyle: false, libraryWidth: width, onStop() {
      record.cleanup?.();
      if (page._mqCardArtwork === record) page._mqCardArtwork = null;
    } };
    deps.startArtwork(record, [page]);
    page._mqCardArtwork = record;
    let resizeJob;
    const onResize = function() {
      resizeJob?.finish();
      const job = createDeferredJob();
      resizeJob = job;
      job.schedule(150, function() {
        job.finish();
        resizeJob = void 0;
        if (page._mqCardArtwork === record && deps.data.sessionLifetime.isActive(record.actor) && page.isConnected) owner.prepare(page);
      });
    };
    window.addEventListener("resize", onResize);
    record.cleanup = function() {
      resizeJob?.finish();
      window.removeEventListener?.("resize", onResize);
    };
  };
  var prepareArtwork = function(deps, owner, page) {
    const size = deps.librarySize(), viewport = window.innerWidth;
    let columns = 0;
    try {
      columns = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue("--mq-library-columns"));
    } catch {
    }
    const columnsToMeasure = columns > 0 ? columns : 1;
    const width = size === "large" || size === "x-large" ? Math.min(1600, Math.ceil(viewport / columnsToMeasure * deps.dpr())) : 0;
    const prior = page._mqCardArtwork;
    if (prior && (!deps.data.sessionLifetime.isActive(prior.actor) || prior.libraryWidth !== width)) owner.stopArtwork(page);
    const actor = deps.data.scope();
    if (!page._mqCardArtwork && actor.uid && actor.client) createArtworkRecord(deps, owner, page, actor, width);
  };
  var wrapFetch = function(deps, owner, container) {
    let fetching = container.fetchData, wrapped, wrappedFor;
    Object.defineProperty(container, "fetchData", {
      configurable: true,
      get() {
        if (typeof fetching !== "function") return fetching;
        if (wrappedFor !== fetching) {
          wrappedFor = fetching;
          const original = fetching;
          wrapped = function(...args) {
            const actor = deps.data.scope();
            return original.apply(this, args).then(function(result) {
              const items = result && (result.Items || result);
              if (Array.isArray(items)) owner.renderActors.set(items, actor);
              return result;
            });
          };
        }
        return wrapped;
      },
      set(value) {
        fetching = value;
      }
    });
  };
  var renderCards = function(deps, owner, actor, page, container, receiver, original, args) {
    const items = args[0];
    const nativeActor = Array.isArray(items) ? owner.renderActors.get(items) : void 0;
    const enhance = deps.data.sessionLifetime.isActive(actor) && (!nativeActor || deps.data.sessionLifetime.isActive(nativeActor)) && owner.eligible(page, true);
    if (enhance) {
      const pop = deps.pop();
      if (pop.root === page && pop.card && container.contains(pop.card) && !pop.menu) {
        pop.cancel();
        pop.close(true);
      }
    }
    const html = original.apply(receiver, args);
    return enhance ? owner.cardsHtml(html, items) : html;
  };
  var wrapRenderer = function(deps, owner, page, container) {
    let current = container.getItemsHtml, wrapped, wrappedFor, wrappedActor;
    Object.defineProperty(container, "getItemsHtml", {
      configurable: true,
      get() {
        if (typeof current !== "function") return current;
        if (wrappedFor !== current || !deps.data.sessionLifetime.isActive(wrappedActor)) {
          wrappedFor = current;
          const actor = wrappedActor = deps.data.scope(), original = current;
          wrapped = function(...args) {
            return renderCards(deps, owner, actor, page, container, this, original, args);
          };
        }
        return wrapped;
      },
      set(value) {
        current = value;
      }
    });
  };
  var prepareContainer = function(deps, owner, page, container) {
    if (owner.containers.has(container)) return;
    const descriptor = Object.getOwnPropertyDescriptor(container, "getItemsHtml");
    if (descriptor && !descriptor.configurable) return;
    const fetchDescriptor = Object.getOwnPropertyDescriptor(container, "fetchData");
    if (fetchDescriptor && !fetchDescriptor.configurable) return;
    wrapFetch(deps, owner, container);
    wrapRenderer(deps, owner, page, container);
    owner.containers.add(container);
  };
  var rememberLibraryEntry = function(items, id, value, max) {
    items.delete(id);
    items.set(id, value);
    if (items.size > max) items.delete(items.keys().next().value);
  };
  var readCardState = function(card, item, userState) {
    const played = card.querySelector('button[is="emby-playstatebutton"]')?.getAttribute("data-played");
    const favorite = card.querySelector('button[is="emby-ratingbutton"]')?.getAttribute("data-isfavorite");
    return {
      ...item,
      UserData: userState.copyPreviewState(
        item.UserData,
        played === null || played === void 0 ? void 0 : played === "true",
        favorite === null || favorite === void 0 ? void 0 : favorite === "true"
      )
    };
  };
  var loadMetadata = function(deps, owner, card) {
    const client = deps.api(), uid = deps.userId(), id = card.getAttribute("data-id");
    if (!client || !uid || !id) return Promise.resolve(null);
    const server = client.serverId(), cardServer = card.getAttribute("data-serverid");
    if (cardServer && norm(cardServer) !== norm(server)) return Promise.resolve(null);
    const key = server + ":" + uid + ":" + id;
    owner.scope();
    const cached = owner.cache.get(key);
    if (cached && Date.now() - cached.at < 6e4) return Promise.resolve(cached.item);
    const snapshot = owner.lists.get(id);
    if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, "Overview")) return Promise.resolve(snapshot);
    const pending = owner.requests.get(key);
    if (pending) return pending;
    const request = deps.userState.load({ Id: id }).then(function(item) {
      if (client !== deps.api() || uid !== deps.userId() || server !== client.serverId() || !item || norm(item.Id) !== norm(id)) return null;
      rememberLibraryEntry(owner.cache, key, { at: Date.now(), item }, 100);
      return item;
    }).catch(function() {
      return null;
    }).finally(function() {
      if (owner.requests.get(key) === request) owner.requests.delete(key);
    });
    owner.requests.set(key, request);
    return request;
  };
  var syncLibraryArtwork = function(page, enabled) {
    const source = enabled ? "data-mqh-landscape-src" : "data-mqh-native-src";
    page.querySelectorAll(".cardImageContainer[data-mqh-native-src]").forEach(function(image) {
      const url = image.getAttribute(source);
      if (!url || image.getAttribute("data-src") === url) return;
      image.setAttribute("data-src", url);
      if (image.style.backgroundImage) image.style.backgroundImage = "url(" + JSON.stringify(url) + ")";
    });
  };
  var refreshLibrary = function(deps, owner) {
    const pages = document.querySelectorAll(".libraryPage:not(#itemDetailPage,#indexPage)");
    let page;
    pages.forEach(function(candidate) {
      if (!candidate.classList.contains("hide")) page = candidate;
    });
    deps.browse().syncLibrary(page);
    pages.forEach(function(candidate) {
      const mounted = candidate.classList.contains("mqh-library-mounted");
      const enabled = owner.eligible(candidate, true);
      candidate.classList.toggle("mqh-library-page", enabled);
      if (!mounted) owner.syncArtwork(candidate, enabled);
      if (!enabled || mounted) owner.stopArtwork(candidate);
    });
    const pop = deps.pop();
    if (pop.root && !pop.root.classList.contains("mqh-root") && !owner.eligible(pop.root)) {
      pop.cancel();
      pop.close(true);
      pop.root = null;
    }
    if (page && owner.eligible(page)) {
      owner.prepare(page);
      pop.attach(page);
    }
  };
  function createLibraryHover(deps) {
    return {
      cache: /* @__PURE__ */ new Map(),
      requests: /* @__PURE__ */ new Map(),
      lists: /* @__PURE__ */ new Map(),
      containers: /* @__PURE__ */ new WeakSet(),
      renderActors: /* @__PURE__ */ new WeakMap(),
      identity: null,
      owner: null,
      eligible(page, preparing) {
        return !!(page && !["itemDetailPage", "indexPage", "videoOsdPage"].includes(page.id) && !page.classList.contains("mqh-library-mounted") && deps.libraryRoute() && (preparing || !page.classList.contains("hide")) && page.classList.contains("libraryPage") && deps.themeOn() && !document.documentElement.classList.contains("layout-tv"));
      },
      scope() {
        const client = deps.api(), key = client && client.serverId() + ":" + deps.userId();
        if (this.owner !== client || this.identity !== key) {
          this.cache.clear();
          this.requests.clear();
          this.lists.clear();
          this.owner = client;
          this.identity = key;
        }
        return key;
      },
      capture(items) {
        this.scope();
        for (const item of items) {
          if (!item?.Id) continue;
          rememberLibraryEntry(this.lists, item.Id, { ...item, UserData: deps.userState.read(item) }, 1e3);
        }
      },
      peek(card) {
        this.scope();
        if (!deps.api() || !deps.userId()) return null;
        const server = card.getAttribute("data-serverid");
        if (server && norm(server) !== norm(deps.api().serverId())) return null;
        const id = card.getAttribute("data-id"), item = id && this.lists.get(id);
        return item ? readCardState(card, item, deps.userState) : null;
      },
      cardsHtml(html, items) {
        return rewriteCards(deps, this, html, items);
      },
      prepare(page) {
        var _this = this;
        if (!this.eligible(page, true)) return;
        deps.userState.watchLists(deps.api());
        page.classList.add("mqh-library-page");
        prepareArtwork(deps, this, page);
        page.querySelectorAll(".itemsContainer").forEach(function(container) {
          prepareContainer(deps, _this, page, container);
        });
      },
      load(card) {
        return loadMetadata(deps, this, card);
      },
      host(card) {
        return card.closest(".itemsContainer");
      },
      syncArtwork: syncLibraryArtwork,
      stopArtwork(page) {
        const record = page?._mqCardArtwork;
        if (!page || !record) return;
        record.cleanup?.();
        record.observers.forEach(function(observer) {
          observer.disconnect();
        });
        record.restoreArtwork();
        page._mqCardArtwork = null;
      },
      refresh() {
        refreshLibrary(deps, this);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/preview-entry.ts
  function startPreviewChunk() {
    provideIcons([ICON_MORE, ICON_CAST, ICON_CLOSE]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.preview = { createPreviewChunk, createLibraryHover };
  }
  startPreviewChunk();
})();
