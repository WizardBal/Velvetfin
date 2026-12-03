"use strict";
(function() {
  // velvetfin-chunk-host:core/dom.ts
  function el() {
    return window.__velvetfinChunks.host.el.apply(this, arguments);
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

  // velvetfin-chunk-host:icons/icons.ts
  function icon() {
    return window.__velvetfinChunks.host.icon.apply(this, arguments);
  }

  // velvetfin-chunk-host:core/scheduler.ts
  function scheduleFrame() {
    return window.__velvetfinChunks.host.scheduleFrame.apply(this, arguments);
  }

  // velvetfin-chunk-host:ui/customize/history.ts
  function watchPanelRoute() {
    return window.__velvetfinChunks.host.watchPanelRoute.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/details/collection-modal.ts
  var nativeDialogOpen = function() {
    return document.querySelector('.dialogContainer .dialog:not(.hide), .MuiModal-root:not([aria-hidden="true"]):not(.MuiModal-hidden)');
  };
  var collectionMounted = function(page, { overlay, panel, sections }) {
    return overlay.parentNode === page && panel.parentNode === overlay && sections.every(function(node) {
      return panel.contains(node);
    });
  };
  var trapTab = function(panel, closeButton, event) {
    const nodes = Array.from(panel.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter(function(node) {
      return node.offsetParent !== null;
    });
    const first = nodes[0] || closeButton, last = nodes[nodes.length - 1] || closeButton;
    const index = nodes.indexOf(document.activeElement);
    const outside = event.shiftKey ? last : first, step = event.shiftKey ? -1 : 1;
    const next = index < 0 ? outside : nodes[(index + step + nodes.length) % nodes.length];
    next.focus();
    event.preventDefault();
  };
  var bindCollectionModal = function(entry, close) {
    const { closeButton, overlay, panel } = entry;
    let artworkBox = null;
    let focusFrame = null;
    const setArtworkBox = function(box) {
      if (box === artworkBox) return;
      artworkBox?.classList.remove("mq-detail-artwork-focus");
      artworkBox = box;
      artworkBox?.classList.add("mq-detail-artwork-focus");
    };
    const focusedArtwork = function() {
      const node = document.activeElement;
      return node?.tagName === "A" && node.classList.contains("cardImageContainer") && panel.contains(node) ? node : null;
    };
    const syncArtworkFocus = function() {
      const artwork = focusedArtwork();
      setArtworkBox(artwork?.matches(":focus-visible") ? artwork.closest(".cardBox") : null);
    };
    const queueArtworkFocus = function() {
      if (focusFrame !== null || !focusedArtwork()) return;
      focusFrame = scheduleFrame(function() {
        focusFrame = null;
        syncArtworkFocus();
      });
    };
    const onKey = function(event) {
      if (nativeDialogOpen()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === "Tab") trapTab(panel, closeButton, event);
      else queueArtworkFocus();
    };
    const onFocus = function(event) {
      if (!panel.contains(event.target) && !nativeDialogOpen()) closeButton.focus({ preventScroll: true });
      syncArtworkFocus();
    };
    const onBlur = function() {
      return setArtworkBox(null);
    };
    let outsideDown = false;
    const onDown = function(event) {
      outsideDown = event.target === overlay;
      queueArtworkFocus();
    };
    const onClick = function(event) {
      if (event.target === overlay && outsideDown) close();
    };
    overlay.addEventListener("pointerdown", onDown);
    overlay.addEventListener("click", onClick);
    closeButton.addEventListener("click", close);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus, true);
    panel.addEventListener("focusout", onBlur);
    return function() {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus, true);
      panel.removeEventListener("focusout", onBlur);
      overlay.removeEventListener("pointerdown", onDown);
      overlay.removeEventListener("click", onClick);
      closeButton.removeEventListener("click", close);
      if (focusFrame !== null) window.cancelAnimationFrame(focusFrame);
      setArtworkBox(null);
    };
  };
  var revealCollection = function(section) {
    section.querySelectorAll("[data-src]").forEach(function(node) {
      const src = node.getAttribute("data-src");
      if (!src) return;
      if (node.tagName === "IMG") node.src = src;
      else node.style.backgroundImage = "url(" + JSON.stringify(src) + ")";
    });
  };
  var openMountedCollection = function(deps, owner, page, entry, opener) {
    deps.pop.cancel();
    deps.pop.close(true);
    const { section, sections, closeButton, overlay, panel } = entry;
    const modal = { page, section, sections, panel, opener, overlay, inert: [], cleanup() {
    } };
    overlay.hidden = false;
    panel.hidden = false;
    for (const child of Array.from(page.children)) {
      if (child === overlay) continue;
      modal.inert.push({ node: child, value: child.inert });
      child.inert = true;
    }
    owner.modal = modal;
    page.classList.add("mq-detail-modal-active");
    document.documentElement.classList.add("mq-detail-modal-open");
    opener.setAttribute("aria-expanded", "true");
    const releaseBindings = bindCollectionModal(entry, function() {
      owner.closeModal();
    });
    const ownership = new MutationObserver(function() {
      if (owner.modal === modal && (!page.isConnected || !page.classList.contains("mq-detail-layout") || !collectionMounted(page, modal))) {
        owner.closeModal(false);
      }
    });
    ownership.observe(document.documentElement, { childList: true, subtree: true });
    ownership.observe(page, { attributes: true, attributeFilter: ["class"] });
    modal.cleanup = function() {
      ownership.disconnect();
      releaseBindings();
    };
    modal.releaseHistory = deps.history.enter(function() {
      if (owner.modal === modal) owner.closeModal();
    });
    sections.forEach(revealCollection);
    closeButton.focus({ preventScroll: true });
  };
  function createCollectionHistoryWait(history) {
    let selection = null;
    const retire = function() {
      const previous = selection;
      selection = null;
      previous?.route.close();
    };
    const finish = async function(queued) {
      await history.wait(queued.route.signal);
      if (selection !== queued) return;
      const active = queued.route.current();
      retire();
      if (active) queued.resume();
    };
    return function(owner, page, section, opener, signal) {
      if (!history.pending) {
        retire();
        return false;
      }
      const resume = function() {
        owner.openCollection(page, section, opener);
      };
      if (selection?.signal === signal) {
        selection.resume = resume;
        return true;
      }
      retire();
      selection = { signal, route: watchPanelRoute(retire, signal), resume };
      void finish(selection);
      return true;
    };
  }
  function createCollectionModal(deps) {
    const waitForHistory = createCollectionHistoryWait(deps.history);
    return {
      openCollection(page, section, opener) {
        const actor = page._mqDetailActor;
        if (!actor?.uid || !deps.data.sessionLifetime.isActive(actor)) {
          this.invalidate(page);
          return;
        }
        const signal = this.lifetime?.signal;
        if (this.page !== page || !signal || signal.aborted || !page.contains(opener)) return;
        if (waitForHistory(this, page, section, opener, signal)) return;
        const entry = page._mqDetailLayout?.collections.find(function(value) {
          return value.section === section;
        });
        if (!page.isConnected || !entry || !collectionMounted(page, entry)) return;
        const visible = entry.sections.filter(function(node) {
          return !node.classList.contains("hide");
        });
        if (!visible.length) return;
        this.closeModal(false);
        if (waitForHistory(this, page, section, opener, signal)) return;
        openMountedCollection(deps, this, page, entry, opener);
      },
      closeModal(restoreFocus) {
        const modal = this.modal;
        if (!modal) return;
        this.modal = null;
        modal.cleanup();
        modal.releaseHistory?.(modal.page.isConnected);
        modal.inert.forEach(function(entry) {
          entry.node.inert = entry.value;
        });
        modal.panel.hidden = true;
        modal.overlay.hidden = true;
        modal.page.classList.remove("mq-detail-modal-active");
        document.documentElement.classList.remove("mq-detail-modal-open");
        modal.opener.setAttribute("aria-expanded", "false");
        if (restoreFocus !== false && modal.opener.isConnected) modal.opener.focus({ preventScroll: true });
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

  // velvetfin-chunk-host:media/specs.ts
  function extractMediaSpecs() {
    return window.__velvetfinChunks.host.extractMediaSpecs.apply(this, arguments);
  }
  function createSpecBadge() {
    return window.__velvetfinChunks.host.createSpecBadge.apply(this, arguments);
  }

  // velvetfin-chunk-host:session/lifetime.ts
  function createViewLifetime() {
    return window.__velvetfinChunks.host.createViewLifetime.apply(this, arguments);
  }

  // velvetfin-chunk-host:core/drag-scroll.ts
  function bindDragScroll() {
    return window.__velvetfinChunks.host.bindDragScroll.apply(this, arguments);
  }
  function hasHorizontalOverflow() {
    return window.__velvetfinChunks.host.hasHorizontalOverflow.apply(this, arguments);
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/details/dossier.ts
  var cleanTitle = function(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    return trimmed.toLowerCase().endsWith(" - default") ? trimmed.slice(0, -10).trim() : trimmed;
  };
  function buildCreditNodes(people, role, serverId, makeEl) {
    const matched = people.filter(function(person) {
      return person.Type === role && typeof person.Name === "string" && Boolean(person.Name.trim());
    }).slice(0, 3);
    const nodes = [];
    matched.forEach(function(person, index) {
      if (index) nodes.push(", ");
      const name = String(person.Name).trim();
      const id = typeof person.Id === "string" && person.Id ? person.Id : "";
      if (!id) {
        nodes.push(makeEl("span", { text: name }));
        return;
      }
      nodes.push(makeEl("a", {
        class: "button-link itemAction mq-detail-person",
        href: "#",
        "data-action": "link",
        "data-type": "Person",
        "data-id": id,
        "data-isfolder": "false",
        ...serverId ? { "data-serverid": serverId } : {},
        text: name
      }));
    });
    return nodes;
  }
  function summarizeStreams(item) {
    const firstSource = item.MediaSources?.[0];
    const streams = firstSource?.MediaStreams ?? [];
    const video = cleanTitle(streams.find(function(stream) {
      return stream.Type === "Video";
    })?.DisplayTitle);
    const audio = cleanTitle(streams.find(function(stream) {
      return stream.Type === "Audio";
    })?.DisplayTitle);
    const seen = /* @__PURE__ */ new Set();
    const langs = [];
    for (const stream of streams) {
      if (stream.Type !== "Subtitle") continue;
      const label = (typeof stream.Language === "string" ? stream.Language.trim() : "") || cleanTitle(stream.DisplayTitle);
      const key = label.toLowerCase();
      if (label && !seen.has(key)) {
        seen.add(key);
        langs.push(label);
      }
    }
    const extra = langs.length > 3 ? " +" + String(langs.length - 3) : "";
    return {
      stream: [video, audio].filter(Boolean).join(" · "),
      subtitles: langs.slice(0, 3).join(" · ") + extra
    };
  }
  function createDossierRow(makeEl, label, content) {
    return makeEl(
      "div",
      { class: "mq-detail-dossier-row" },
      makeEl("dt", { class: "mq-detail-dossier-label", text: label }),
      makeEl("dd", { class: "mq-detail-dossier-value" }, ...content)
    );
  }
  function syncDetailEyebrow(eyebrow, item) {
    const source = item.Type !== "Episode" ? item.Genres ?? [] : [];
    const genres = source.filter(function(genre) {
      return typeof genre === "string" && Boolean(genre.trim());
    }).slice(0, 3);
    eyebrow.textContent = genres.join(" · ");
    eyebrow.hidden = !genres.length;
  }
  function syncDetailDossier(dossier, item, makeEl) {
    const people = item.People ?? [];
    const serverId = typeof item.ServerId === "string" && item.ServerId ? item.ServerId : "";
    const studios = (item.Studios ?? []).map(function(studio) {
      return typeof studio.Name === "string" ? studio.Name.trim() : "";
    }).filter(Boolean).slice(0, 2);
    const { stream, subtitles } = summarizeStreams(item);
    const directors = buildCreditNodes(people, "Director", serverId, makeEl);
    const writers = buildCreditNodes(people, "Writer", serverId, makeEl);
    const rows = [];
    if (directors.length) rows.push(createDossierRow(makeEl, "Directed by", directors));
    if (writers.length) rows.push(createDossierRow(makeEl, "Written by", writers));
    if (studios.length) rows.push(createDossierRow(makeEl, "Studio", [studios.join(" · ")]));
    if (stream) rows.push(createDossierRow(makeEl, "Stream", [stream]));
    if (subtitles) rows.push(createDossierRow(makeEl, "Subtitles", [subtitles]));
    if (!rows.length) {
      dossier.replaceChildren();
      dossier.hidden = true;
      return;
    }
    dossier.replaceChildren(makeEl("dl", { class: "mq-detail-dossier-list" }, ...rows));
    dossier.hidden = false;
  }
  function neutralizeInlineScroller(section) {
    section.querySelectorAll(".itemsContainer, .scrollSlider").forEach(function(slider) {
      slider.style.transform = "";
      slider.style.transition = "";
    });
  }
  var inlineScrollBehavior = function() {
    return document.documentElement.classList.contains("mqh-still") || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  };
  var RAIL_OVERFLOW_PX = 8;
  var observeInlineRail = function(container, onResize, onMutate, isCurrentLayout) {
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(function() {
      if (!isCurrentLayout()) return;
      if (!container.isConnected) {
        observer?.disconnect();
        return;
      }
      onResize();
    }) : null;
    observer?.observe(container);
    const mutations = typeof MutationObserver === "function" ? new MutationObserver(function() {
      if (!isCurrentLayout()) return;
      if (!container.isConnected) {
        mutations?.disconnect();
        return;
      }
      onMutate();
    }) : null;
    mutations?.observe(container, { childList: true });
    return function() {
      observer?.disconnect();
      mutations?.disconnect();
    };
  };
  function mountInlineRail(section, make, icon2, isCurrentLayout) {
    const container = section.querySelector(".itemsContainer");
    if (!container) return null;
    const prev = make("button", { type: "button", class: "mq-detail-rail-btn mq-detail-rail-btn--prev", "aria-label": "Scroll back", hidden: true });
    const next = make("button", { type: "button", class: "mq-detail-rail-btn mq-detail-rail-btn--next", "aria-label": "Scroll forward", hidden: true });
    prev.append(icon2("left"));
    next.append(icon2("right"));
    section.append(prev, next);
    const drag = bindDragScroll(container, { isolateNative: true, scrollableClass: "mq-detail-rail-scrollable" });
    const syncControls = function() {
      const max = (container.scrollWidth || 0) - (container.clientWidth || 0);
      const overflows = hasHorizontalOverflow(container);
      drag.sync();
      if (!overflows) {
        prev.hidden = true;
        next.hidden = true;
        return;
      }
      const pos = Math.abs(container.scrollLeft || 0);
      prev.hidden = pos < RAIL_OVERFLOW_PX;
      next.hidden = pos >= max - RAIL_OVERFLOW_PX;
    };
    const sync = function() {
      neutralizeInlineScroller(section);
      syncControls();
    };
    const scrollStep = function(dir) {
      const rtl = getComputedStyle(container).direction === "rtl" ? -1 : 1;
      container.scrollBy({ left: Math.max(container.clientWidth * 0.85, 200) * dir * rtl, behavior: inlineScrollBehavior() });
    };
    const onPrev = function() {
      return scrollStep(-1);
    };
    const onNext = function() {
      return scrollStep(1);
    };
    prev.addEventListener("click", onPrev);
    next.addEventListener("click", onNext);
    container.addEventListener("scroll", syncControls, { passive: true });
    const stopObservers = observeInlineRail(container, syncControls, sync, isCurrentLayout);
    sync();
    return {
      sync,
      cleanup: function() {
        prev.removeEventListener("click", onPrev);
        next.removeEventListener("click", onNext);
        drag.cleanup();
        container.removeEventListener("scroll", syncControls);
        stopObservers();
      }
    };
  }
  function bindInlineRails(sections, make, icon2, isCurrentLayout = function() {
    return true;
  }) {
    const syncers = [];
    const cleanups = [];
    try {
      for (const section of sections) {
        const mounted = mountInlineRail(section, make, icon2, isCurrentLayout);
        if (!mounted) continue;
        syncers.push(mounted.sync);
        cleanups.push(mounted.cleanup);
      }
    } catch (err) {
      cleanups.forEach(function(cleanup) {
        return cleanup();
      });
      throw err;
    }
    return { syncRails: function() {
      return syncers.forEach(function(sync) {
        return sync();
      });
    }, cleanups };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/details/controller.ts
  var waitingForDetailsStyles = /* @__PURE__ */ new WeakSet();
  function detailsStyleReady(owner, page) {
    const stylesheet = document.getElementById("velvetfin-details");
    if (!stylesheet || stylesheet.sheet && !stylesheet.disabled) return true;
    const signal = owner.lifetime?.signal;
    if (owner.page !== page || !signal || signal.aborted || waitingForDetailsStyles.has(signal)) return false;
    const release = function() {
      waitingForDetailsStyles.delete(signal);
      stylesheet.removeEventListener("load", loaded);
      stylesheet.removeEventListener("error", release);
      signal.removeEventListener("abort", release);
    };
    const loaded = function() {
      release();
      if (!signal.aborted && stylesheet.sheet && !stylesheet.disabled) owner.syncLayout(page);
    };
    waitingForDetailsStyles.add(signal);
    stylesheet.addEventListener("load", loaded);
    stylesheet.addEventListener("error", release);
    signal.addEventListener("abort", release);
    return false;
  }
  var hideDetailPage = function(page) {
    if (this.page !== page) return;
    this.lifetime?.abort();
    this.lifetime = null;
  };
  function sweepDetails() {
    const { page } = this;
    if (!page || page.isConnected) return;
    this.invalidate(page);
    this.page = null;
    this.id = null;
    this.uid = null;
    this.server = null;
    this.actor = null;
  }
  function publishNativeDetail(item, watch, client, actor, requestedUid, started, view, deps) {
    try {
      const current = watch.active && actor.uid && requestedUid === actor.uid && client === actor.client && deps.userState.isCurrentRevision(started);
      if (item && typeof item === "object") deps.stampState(item, current ? started : {});
      if (current && view && !view.aborted) deps.current().apply(item);
    } catch (err) {
      console.warn("[Velvetfin] details enhancement failed; native page retained", err);
    }
    return item;
  }
  function wrapNativeDetail(watch, deps) {
    const { client, original } = watch;
    return function(...args) {
      if (!watch.active || this !== client || client !== deps.getClient()) return original.apply(this, args);
      const actor = deps.data.scope(), requestedUid = args[0], started = deps.userState.begin(actor);
      const view = deps.current().lifetime?.signal;
      return original.apply(this, args).then(function(item) {
        return publishNativeDetail(item, watch, client, actor, requestedUid, started, view, deps);
      });
    };
  }
  function watchDetailClient(owner, deps) {
    const client = deps.getClient(), previous = owner.itemWatch;
    if (previous && previous.client === client && Object.is(client.getItem, previous.wrapper)) return;
    if (previous) {
      previous.active = false;
      if (Object.is(previous.client.getItem, previous.wrapper)) previous.client.getItem = previous.original;
      owner.itemWatch = null;
    }
    if (!client || typeof client.getItem !== "function") return;
    const copied = client.getItem._mqDetails;
    const original = copied && copied.wrapper === client.getItem && typeof copied.original === "function" ? copied.original : client.getItem;
    const watch = { client, original, wrapper: null, active: true };
    const getItem = wrapNativeDetail(watch, deps);
    watch.wrapper = getItem;
    getItem._mqDetails = watch;
    owner.itemWatch = watch;
    client.getItem = getItem;
  }
  function prepareDetailPage(owner, page, params, deps) {
    if (owner.modal) owner.closeModal(false);
    if (owner.page) owner.hide(owner.page);
    owner.page = page;
    owner.id = norm(params && params.id);
    owner.actor = deps.data.scope();
    owner.uid = owner.actor.uid;
    owner.server = owner.actor.server;
    if (page._mqDetailId !== owner.id || !page._mqDetailActor || !deps.sessionLifetime.isActive(page._mqDetailActor)) owner.invalidate(page);
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(owner.actor).signal);
    page._mqDetailId = owner.id;
    page._mqDetailUser = owner.uid;
    page._mqDetailServer = owner.server;
    page._mqDetailActor = owner.actor;
    const item = deps.items.get(owner.id);
    if (item && (!item.ServerId || norm(item.ServerId) === norm(owner.server))) {
      try {
        owner.apply(item);
      } catch (err) {
        console.warn("[Velvetfin] cached details enhancement failed; native page retained", err);
      }
    }
    owner.watchClient();
  }
  function syncDetailTrailer(owner, page, slot, item, actor, signal, sessionLifetime) {
    if (!slot) return;
    slot.replaceChildren();
    slot.hidden = true;
    if (!hasLocalTrailers(item) || !signal || signal.aborted) return;
    void loadLocalTrailer(item, actor, sessionLifetime, signal).then(function(found) {
      if (!found || signal.aborted || owner.page !== page || page._mqDetailItem !== item || !sessionLifetime.isActive(actor) || !slot.isConnected) return;
      const serverId = found.ServerId || (typeof actor.server === "string" ? actor.server : "");
      const button = el("button", {
        type: "button",
        class: "mq-detail-collection-button mq-detail-trailer-button itemAction",
        "data-action": "play",
        "data-id": found.Id,
        "data-serverid": serverId,
        "data-type": found.Type || "Trailer",
        "data-mediatype": found.MediaType || "Video",
        "data-isfolder": String(!!found.IsFolder)
      }, icon("trailer"), el("span", { text: "Trailer" }));
      signal.addEventListener("abort", function() {
        button.classList.remove("itemAction");
      }, { once: true });
      slot.replaceChildren(button);
      slot.hidden = false;
    });
  }
  function syncDetailSpecs(slot, item) {
    if (!slot) return;
    const badges = extractMediaSpecs(item);
    slot.replaceChildren(...badges.map(function(spec) {
      return createSpecBadge(slot.ownerDocument, "mq-detail-spec", spec);
    }));
    slot.hidden = !badges.length;
  }
  function syncDetailLayoutContent(owner, page, actor, deps) {
    const record = page._mqDetailLayout, item = page._mqDetailItem;
    if (!record || !item) return;
    page.classList.toggle("mq-detail-episode", item.Type === "Episode");
    const url = deps.backdropUrl(item, Math.min(2560, window.innerWidth));
    record.background.style.backgroundImage = url ? "url(" + JSON.stringify(url) + ")" : "";
    syncDetailEyebrow(record.eyebrow, item);
    syncDetailSpecs(record.specs, item);
    syncDetailDossier(record.dossier, item, el);
    record.syncRails();
    syncDetailTrailer(owner, page, record.trailerSlot, item, actor, owner.lifetime?.signal, deps.sessionLifetime);
  }
  function createDetailsController(deps) {
    return {
      page: null,
      id: null,
      uid: null,
      server: null,
      actor: null,
      lifetime: null,
      modal: null,
      itemWatch: null,
      hide: hideDetailPage,
      sweep: sweepDetails,
      invalidate(page) {
        this.hide(page);
        this.restore(page);
        page._mqDetailVideo = false;
        page._mqDetailItem = null;
        page._mqDetailActor = null;
        page.classList.remove("mq-detail-hero", "mq-detail-known");
      },
      apply(item) {
        const { page, actor, lifetime } = this;
        if (!lifetime || lifetime.signal.aborted) return;
        if (!page?.isConnected || !item || norm(item.Id) !== this.id || !actor?.uid || !deps.sessionLifetime.isActive(actor)) return;
        const video = ["Movie", "Series", "Season", "Episode", "Video", "Trailer", "MusicVideo"].includes(item.Type);
        const backdrop = item.BackdropImageTags?.length || item.ParentBackdropImageTags?.length;
        page.classList.toggle("mq-detail-hero", Boolean(video && backdrop));
        page.classList.add("mq-detail-known");
        page._mqDetailVideo = video;
        page._mqDetailItem = item;
        page._mqDetailActor = actor;
        this.syncLayout(page);
        deps.logoTone.background(page.querySelector(".detailLogo"), lifetime.signal);
      },
      syncLayout(page) {
        document.documentElement.classList.toggle("mq-look-on", deps.prefs.displayThemeOn());
        const actor = page._mqDetailActor;
        if (!actor?.uid || !deps.sessionLifetime.isActive(actor)) {
          this.invalidate(page);
          return;
        }
        if (!page._mqDetailVideo || !deps.prefs.displayThemeOn() || document.documentElement.classList.contains("layout-tv") || !detailsStyleReady(this, page)) {
          this.restore(page);
          return;
        }
        this.arrange(page);
        syncDetailLayoutContent(this, page, actor, deps);
      },
      refreshTheme() {
        document.querySelectorAll("#itemDetailPage").forEach(function(page) {
          deps.current().syncLayout(page);
        });
        deps.libraryHover.refresh();
      },
      prepare(page, params) {
        prepareDetailPage(this, page, params, deps);
      },
      watchClient() {
        watchDetailClient(this, deps);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/details/layout.ts
  function sectionMover(record, details) {
    return function(node, parent) {
      if (!node?.parentNode) return;
      details.prepareMovedScrollers(node);
      record.moves.push({ node, parent: node.parentNode, next: node.nextSibling });
      parent.append(node);
    };
  }
  function layoutBuilder(record, createElement) {
    return function(tag, attrs) {
      const node = createElement(tag, attrs);
      record.created.push(node);
      return node;
    };
  }
  function attachSections(page, sections, record, make, move, tracks) {
    const { primary, wrapper, ribbon, content } = sections;
    const intro = make("div", { class: "mq-detail-intro" });
    const next = make("aside", { class: "mq-detail-next", "aria-label": "Next episode" });
    const episodes = make("div", { class: "mq-detail-episodes" });
    const extraBody = make("div", { class: "mq-detail-extra-body" });
    const synopsis = make("div", { class: "mq-detail-synopsis", hidden: true });
    const preview = make("p", { class: "mq-detail-synopsis-preview" });
    const background = make("div", { class: "mq-detail-backdrop", "aria-hidden": "true" });
    const eyebrow = make("div", { class: "mq-detail-eyebrow", hidden: true });
    const specs = make("div", { class: "mq-detail-specs", hidden: true });
    const collections = make("div", { class: "mq-detail-collections", "aria-label": "Explore this title" });
    const trailerSlot = make("div", { class: "mq-detail-trailer-slot", hidden: true });
    const lineBreak = make("div", { class: "mq-detail-break", "aria-hidden": "true" });
    const dossier = make("aside", { class: "mq-detail-dossier", "aria-label": "Credits and stream details", hidden: true });
    const inline = make("div", { class: "mq-detail-inline", hidden: true });
    const inlineCast = make("div", { class: "mq-detail-inline-cast" });
    const inlineSimilar = make("div", { class: "mq-detail-inline-similar" });
    const storage = make("div", { class: "mq-detail-storage mq-detail-overlay", hidden: true });
    record.background = background;
    record.eyebrow = eyebrow;
    record.specs = specs;
    record.trailerSlot = trailerSlot;
    record.inline = inline;
    record.dossier = dossier;
    page.prepend(background);
    page.append(storage);
    primary.prepend(intro);
    primary.append(next, dossier);
    wrapper.insertBefore(episodes, primary.nextSibling);
    wrapper.insertBefore(inline, episodes.nextSibling);
    inline.append(inlineCast, inlineSimilar);
    move(page.querySelector(".detailLogo"), intro);
    move(ribbon, intro);
    intro.append(specs, collections, trailerSlot, eyebrow, lineBreak);
    move(page.querySelector(".trackSelections"), intro);
    const nativeTracks = intro.querySelector(".trackSelections");
    if (nativeTracks) record.trackCleanup = tracks.mount(nativeTracks);
    move(content, intro);
    synopsis.append(preview);
    content.prepend(synopsis);
    for (const selector of [".itemGenres", "#seriesAirTime", ".itemTags", ".itemExternalLinks", ".itemDetailsGroup"]) {
      move(page.querySelector(selector), extraBody);
    }
    move(page.querySelector(".nextUpSection"), next);
    move(page.querySelector("#childrenCollapsible"), episodes);
    move(page.querySelector("#listChildrenCollapsible"), episodes);
    move(page.querySelector(".moreFromSeasonSection"), episodes);
    return { episodes, next, inline, inlineCast, inlineSimilar, extraBody, synopsis, preview, collections, storage };
  }
  function bindSynopsis(content, synopsis, preview, observers, ownsLayout, readText) {
    const sync = function() {
      if (!ownsLayout()) return;
      const overview = content.querySelector(".overview");
      overview?.querySelectorAll("style").forEach(function(style) {
        style.replaceWith(document.createTextNode(style.textContent ?? ""));
      });
      const text = readText(overview).trim();
      preview.textContent = text;
      synopsis.hidden = !text;
    };
    const synopsisObserver = new MutationObserver(sync);
    let nativeOverview = null;
    const bind = function() {
      const current = content.querySelector(".overview");
      if (current !== nativeOverview) {
        synopsisObserver.disconnect();
        nativeOverview = current;
        if (current) synopsisObserver.observe(current, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["class"] });
      }
      sync();
    };
    const containerObserver = new MutationObserver(bind);
    containerObserver.observe(content, { childList: true });
    observers.push(synopsisObserver, containerObserver);
    bind();
  }
  function attachCollection(context, section, title, kind, layoutId) {
    const { page, record, controls, overlay, make, deps } = context;
    const sections = [section];
    const dialogId = "mq-detail-" + layoutId + "-" + kind;
    const button = make("button", { type: "button", class: "mq-detail-collection-button", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": dialogId });
    const closeButton = make("button", { type: "button", class: "mq-detail-modal-close", "aria-label": "Close " + title, title: "Close" });
    closeButton.append(deps.icon("close"));
    const body = make("div", { class: "mq-detail-modal-body" });
    const panel = make("section", { id: dialogId, class: "mq-detail-modal mq-detail-modal--" + kind, role: "dialog", "aria-modal": "true", "aria-labelledby": dialogId + "-title", tabindex: "-1", hidden: true });
    panel.append(deps.el("header", { class: "mq-detail-modal-head" }, deps.el("h2", { id: dialogId + "-title", text: title }), closeButton), body);
    overlay.append(panel);
    button.append(deps.icon("info"), title);
    button.addEventListener("click", function() {
      return deps.details.openCollection(page, section, button);
    });
    controls.append(button);
    body.append(section);
    record.collections.push({ section, sections, panel, overlay, closeButton });
  }
  function arrangeDetailsLayout(page, deps) {
    if (page._mqDetailLayout) return;
    const primary = page.querySelector(".detailPagePrimaryContainer");
    const wrapper = page.querySelector(".detailPageWrapperContainer");
    const ribbon = page.querySelector(".detailRibbon");
    const content = page.querySelector(".detailSectionContent");
    if (!primary || !wrapper || !ribbon || !content) return;
    const record = { moves: [], created: [], observers: [], collections: [], railCleanups: [], syncRails: function() {
    }, actor: page._mqDetailActor || deps.data.scope() };
    page._mqDetailLayout = record;
    const isCurrentLayout = function() {
      if (deps.data.sessionLifetime.isActive(record.actor)) return true;
      deps.details.invalidate(page);
      return false;
    };
    const logo = page.querySelector(".detailLogo");
    if (logo) {
      const observer = new MutationObserver(function() {
        if (!isCurrentLayout()) return;
        const { page: currentPage, lifetime } = deps.details;
        if (currentPage === page && lifetime) deps.logoTone.background(logo, lifetime.signal);
      });
      observer.observe(logo, { attributes: true, attributeFilter: ["style"] });
      record.observers.push(observer);
    }
    try {
      const make = layoutBuilder(record, deps.el);
      const move = sectionMover(record, deps.details);
      const layout = attachSections(page, { primary, wrapper, ribbon, content }, record, make, move, deps.tracks);
      deps.artwork.start(record, [layout.episodes, layout.next, layout.inline, layout.storage]);
      const layoutId = page._mqDetailUiId || (page._mqDetailUiId = Math.random().toString(36).slice(2));
      bindSynopsis(content, layout.synopsis, layout.preview, record.observers, isCurrentLayout, function(node) {
        return deps.details.synopsisText(node);
      });
      const castSections = [page.querySelector("#castCollapsible"), page.querySelector("#guestCastCollapsible")].filter(Boolean);
      for (const section of castSections) move(section, layout.inlineCast);
      const similar = page.querySelector("#similarCollapsible");
      if (similar) move(similar, layout.inlineSimilar);
      const inlineSections = similar ? [...castSections, similar] : castSections;
      const rails = bindInlineRails(inlineSections, make, deps.icon, isCurrentLayout);
      record.syncRails = rails.syncRails;
      record.railCleanups.push(...rails.cleanups);
      layout.inline.hidden = !inlineSections.length;
      const context = { page, record, controls: layout.collections, overlay: layout.storage, make, deps };
      attachCollection(context, layout.extraBody, "Details", "details", layoutId);
      page._mqDetailLayout = record;
      page.classList.add("mq-detail-layout");
    } catch (error) {
      deps.details.restore(page);
      page.classList.remove("mq-detail-hero", "mq-detail-known");
      throw error;
    }
  }
  function restoreDetailsLayout(page, details) {
    const record = page._mqDetailLayout;
    if (!record) return;
    if (details.modal?.page === page) details.closeModal(false);
    record.railCleanups.forEach(function(cleanup) {
      return cleanup();
    });
    if (record.trackCleanup) record.trackCleanup();
    record.observers.forEach(function(observer) {
      return observer.disconnect();
    });
    if (record.restoreArtwork) record.restoreArtwork();
    record.moves.slice().reverse().forEach(function({ node, parent, next }) {
      details.prepareMovedScrollers(node);
      parent.insertBefore(node, next?.parentNode === parent ? next : null);
    });
    record.created.slice().reverse().forEach(function(node) {
      return node.remove();
    });
    page._mqDetailLayout = null;
    page.classList.remove("mq-detail-layout", "mq-detail-episode");
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/ui/details/track-selects.ts
  function bindControl(controller, entry) {
    const { button } = entry;
    const isOpen = function() {
      return controller.active?.entry === entry;
    };
    const click = function() {
      if (isOpen()) controller.close();
      else controller.open(entry);
    };
    const keyUp = function(event) {
      if (event.key === " ") event.preventDefault();
    };
    const keyDown = function(event) {
      if (event.key === " " && !isOpen()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        controller.open(entry);
        return;
      }
      if (["ArrowDown", "ArrowUp", "Home", "End"].indexOf(event.key) === -1) return;
      event.preventDefault();
      if (!isOpen()) controller.open(entry);
      if (controller.active) controller.active.move(event.key);
    };
    button.addEventListener("click", click);
    button.addEventListener("keyup", keyUp);
    button.addEventListener("keydown", keyDown);
    return function() {
      button.removeEventListener("click", click);
      button.removeEventListener("keyup", keyUp);
      button.removeEventListener("keydown", keyDown);
    };
  }
  function createEntry(dependencies, select, field) {
    const { el: el2, icon: icon2 } = dependencies;
    const id = "mq-track-" + Math.random().toString(36).slice(2);
    const label = el2("span", { class: "mq-track-label" });
    const value = el2("span", { class: "mq-track-value" });
    const button = el2("button", { type: "button", class: "mq-track-ui mq-track-control", role: "combobox", "aria-haspopup": "listbox", "aria-expanded": "false", "aria-controls": id });
    const menu = el2("div", { class: "mq-track-ui mq-track-menu", id, role: "listbox", hidden: true });
    button.append(label, value, icon2("down"));
    return { select, field, button, menu, label, value };
  }
  function syncEntry(entry) {
    const { select, field, button, label, value } = entry;
    const nativeLabel = field.querySelector(".selectLabel");
    const labelText = nativeLabel ? nativeLabel.textContent : select.getAttribute("label") || select.getAttribute("aria-label") || "Track";
    const selected = select.selectedOptions[0];
    const text = selected ? selected.textContent : "—";
    if (label.textContent !== labelText) label.textContent = labelText;
    if (value.textContent !== text) value.textContent = text;
    button.setAttribute("aria-label", labelText + ": " + text);
    button.title = text;
    button.disabled = select.disabled || !select.options.length;
  }
  function removeEntry(entry) {
    const { button, menu, field } = entry;
    entry.unbind();
    button.remove();
    menu.remove();
    field.classList.remove("mq-track-enhanced");
  }
  function isNativeMutation(mutation) {
    const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
    return !target || !target.closest(".mq-track-ui");
  }
  function mountTracks(dependencies, controller, tracks) {
    const entries = /* @__PURE__ */ new Map();
    const closeActiveEntry = function() {
      if (controller.active && entries.has(controller.active.entry.select)) controller.close();
    };
    const sync = function() {
      closeActiveEntry();
      tracks.querySelectorAll("select").forEach(function(select) {
        let entry = entries.get(select);
        if (!entry) {
          const field = select.closest(".trackSelectionFieldContainer");
          if (!field) return;
          const created = createEntry(dependencies, select, field);
          entry = Object.assign(created, { unbind: bindControl(controller, created) });
          entries.set(select, entry);
          field.classList.add("mq-track-enhanced");
          field.append(entry.button, entry.menu);
        }
        syncEntry(entry);
      });
      for (const [select, entry] of entries) {
        if (tracks.contains(select)) continue;
        removeEntry(entry);
        entries.delete(select);
      }
    };
    sync();
    const observer = new MutationObserver(function(mutations) {
      if (mutations.some(isNativeMutation)) sync();
    });
    observer.observe(tracks, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["disabled", "selected", "label", "aria-label", "class", "hidden"] });
    tracks.addEventListener("change", sync);
    return function() {
      closeActiveEntry();
      observer.disconnect();
      tracks.removeEventListener("change", sync);
      for (const entry of entries.values()) removeEntry(entry);
    };
  }
  function isEnabled(option) {
    const parent = option.parentElement;
    return !option.disabled && !(parent?.tagName === "OPTGROUP" && parent.disabled);
  }
  function optionRows(dependencies, menu, options, enabled) {
    const { el: el2, icon: icon2 } = dependencies;
    const rows = /* @__PURE__ */ new Map();
    options.forEach(function(option, index) {
      const disabled = enabled.indexOf(option) === -1;
      const row = el2("div", { class: "mq-track-option", id: menu.id + "-" + index, role: "option", "aria-selected": String(option.selected), "aria-disabled": String(disabled) }, el2("span", { text: option.textContent }), icon2("check"));
      rows.set(option, row);
      menu.append(row);
    });
    return rows;
  }
  function placeMenu(entry) {
    const { button, menu } = entry;
    const rect = button.getBoundingClientRect();
    const mode = window.getComputedStyle(button).writingMode;
    const vertical = mode.startsWith("vertical-") || mode.startsWith("sideways-");
    let direction = "down";
    if (vertical) direction = mode.endsWith("-rl") ? "left" : "right";
    let before = rect.top;
    let after = window.innerHeight - rect.bottom;
    if (direction === "left") {
      before = window.innerWidth - rect.right;
      after = rect.left;
    } else if (direction === "right") {
      before = rect.left;
      after = window.innerWidth - rect.right;
    }
    const content = vertical ? menu.scrollWidth : menu.scrollHeight;
    const flip = after - 12 < Math.min(288, content + 2) && before > after;
    menu.classList.toggle("mq-track-menu-above", flip);
    menu.style.maxBlockSize = Math.max(80, Math.min(288, (flip ? before : after) - 12)) + "px";
    if (!vertical) {
      const rtl = window.getComputedStyle(button).direction === "rtl";
      const menuWidth = Math.max(rect.width, Math.min(256, Math.max(0, window.innerWidth - 32)));
      const overflowsEnd = rtl ? rect.right - menuWidth < 8 : rect.left + menuWidth > window.innerWidth - 8;
      const startHasMore = rtl ? window.innerWidth - rect.left > rect.right : rect.right > window.innerWidth - rect.left;
      menu.classList.toggle("mq-track-menu-end", overflowsEnd && startHasMore);
    } else {
      menu.classList.remove("mq-track-menu-end");
    }
    return direction;
  }
  function bindMenu(controller, entry, chooseCurrent, chooseClick) {
    const { button, field, menu } = entry;
    const onKey = function(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        controller.close();
      } else if (event.key === "Tab") controller.close();
      else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        chooseCurrent();
      }
    };
    const outside = function(event) {
      if (!field.contains(event.target)) controller.close();
    };
    const scroll = function(event) {
      if (!menu.contains(event.target)) controller.close();
    };
    const onResize = function() {
      return controller.close();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", onResize);
    button.addEventListener("keydown", onKey);
    menu.addEventListener("click", chooseClick);
    return function() {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", onResize);
      button.removeEventListener("keydown", onKey);
      menu.removeEventListener("click", chooseClick);
    };
  }
  function openMenu(dependencies, controller, entry) {
    controller.close();
    const { select, button, menu } = entry;
    if (select.disabled || !select.isConnected) return;
    const options = Array.from(select.options).filter(function(option) {
      return !option.hidden;
    });
    const enabled = options.filter(isEnabled);
    if (!enabled.length) return;
    const lifetime = new AbortController();
    menu.replaceChildren();
    let current = Math.max(0, enabled.indexOf(select.selectedOptions[0]));
    const currentOption = function() {
      return enabled[current];
    };
    const choose = function(option) {
      if (lifetime.signal.aborted) return;
      const changed = select.value !== option.value;
      controller.close();
      select.value = option.value;
      if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
      button.focus({ preventScroll: true });
    };
    const rows = optionRows(dependencies, menu, options, enabled);
    const chooseClick = function(event) {
      if (!(event.target instanceof Element)) return;
      const row = event.target.closest(".mq-track-option");
      if (!row) return;
      const option = enabled.find(function(candidate) {
        return rows.get(candidate) === row;
      });
      if (option) choose(option);
    };
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const direction = placeMenu(entry);
    const highlight = function() {
      const option = currentOption();
      rows.forEach(function(row2, nativeOption) {
        row2.classList.toggle("mq-track-current", nativeOption === option);
      });
      const row = rows.get(option);
      button.setAttribute("aria-activedescendant", row.id);
      if (direction === "left") menu.scrollLeft = Math.min(0, row.offsetLeft);
      else if (direction === "right") menu.scrollLeft = Math.max(0, row.offsetLeft + row.offsetWidth - menu.clientWidth);
      else menu.scrollTop = Math.max(0, row.offsetTop + row.offsetHeight - menu.clientHeight);
    };
    const move = function(key) {
      if (key === "Home") current = 0;
      else if (key === "End") current = enabled.length - 1;
      else current = (current + (key === "ArrowUp" ? -1 : 1) + enabled.length) % enabled.length;
      highlight();
    };
    const unbind = bindMenu(controller, entry, function() {
      return choose(currentOption());
    }, chooseClick);
    controller.active = { entry, move, cleanup() {
      lifetime.abort();
      unbind();
    } };
    highlight();
  }
  function createTrackSelects(dependencies) {
    return {
      active: null,
      close() {
        const active = this.active;
        if (!active) return;
        this.active = null;
        active.cleanup();
        active.entry.menu.hidden = true;
        active.entry.menu.replaceChildren();
        active.entry.button.setAttribute("aria-expanded", "false");
        active.entry.button.removeAttribute("aria-activedescendant");
      },
      mount(tracks) {
        return mountTracks(dependencies, this, tracks);
      },
      open(entry) {
        openMenu(dependencies, this, entry);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/details-entry.ts
  var paragraphs = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|TR)$/i;
  var scrollButtonMarkup = /\bis=["']emby-scrollbuttons["']/;
  var scrollButtons = '[is="emby-scrollbuttons"], .emby-scrollbuttons';
  var guardMovedScroller = function(scroller) {
    const insert = scroller.insertAdjacentHTML;
    if (insert._mqScrollButtons) return;
    const guarded = function(...args) {
      const [position, markup] = args;
      if (String(position).toLowerCase() === "beforebegin" && scrollButtonMarkup.test(String(markup))) {
        const previous = this.previousElementSibling;
        if (previous?.matches(scrollButtons)) {
          if (typeof previous.detachedCallback === "function" && typeof previous.attachedCallback === "function") {
            previous.detachedCallback();
            previous.attachedCallback();
          }
          return;
        }
      }
      return insert.apply(this, args);
    };
    guarded._mqScrollButtons = true;
    scroller.insertAdjacentHTML = guarded;
  };
  var readSynopsisText = function(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.textContent || "";
    const tagName = String(node.tagName);
    if (tagName.toUpperCase() === "BR") return "\n";
    const children = Array.from(node.childNodes || []);
    const text = children.length ? children.map(readSynopsisText).join("") : node.textContent || "";
    return text + (paragraphs.test(tagName) ? "\n" : "");
  };
  function createDetailsChunk(deps) {
    const { history, pop, owner, tracks: trackOwner, artwork, ...controllerDeps } = deps;
    const { data, logoTone } = controllerDeps;
    const nativeTracks = createTrackSelects({ el, icon });
    const tracks = Object.assign(trackOwner, nativeTracks);
    const modal = createCollectionModal({ data, history, pop });
    const controller = createDetailsController({ ...controllerDeps, current: function() {
      return owner;
    } });
    return {
      details: {
        ...controller,
        synopsisText: readSynopsisText,
        prepareMovedScrollers(section) {
          section.querySelectorAll('[is="emby-scroller"]').forEach(guardMovedScroller);
        },
        arrange(page) {
          arrangeDetailsLayout(page, { el, icon, data, details: owner, tracks, artwork, logoTone });
        },
        ...modal,
        restore(page) {
          restoreDetailsLayout(page, owner);
        }
      },
      tracks
    };
  }
  function startDetailsChunk() {
    provideIcons([ICON_CLOSE, ICON_DOWN]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.details = createDetailsChunk;
  }
  startDetailsChunk();
})();
