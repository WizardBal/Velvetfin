"use strict";
(function() {
  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility/metadata-tree.ts
  var expandIcon = ".jstree-ocl[aria-expanded]";
  var repairExpandedState = function(tree, target) {
    if (target.nodeType !== 1 || !tree.isConnected || !tree.contains(target)) return;
    const root = target;
    const icons = root.matches(expandIcon) ? [root] : root.querySelectorAll(expandIcon);
    icons.forEach(function(icon) {
      const branch = icon.parentElement;
      const item = branch.querySelector(':scope > .jstree-anchor[role="treeitem"]');
      if (!item) return;
      item.setAttribute("aria-expanded", String(branch.classList.contains("jstree-open")));
      icon.removeAttribute("aria-expanded");
    });
  };
  function createMetadataTree() {
    return {
      active: null,
      stop(page) {
        const active = this.active;
        if (!active || page && active.page !== page) return;
        active.observer.disconnect();
        this.active = null;
      },
      mount(page) {
        const tree = page?.isConnected && !page.classList.contains("hide") && page.matches(".metadataEditorPage") ? page.querySelector(".libraryTree") : null;
        if (this.active && this.active.tree === tree) return;
        this.stop();
        if (!tree || !page) return;
        const repair = function(node) {
          repairExpandedState(tree, node);
        };
        const observer = new MutationObserver(function(records) {
          records.forEach(function(record) {
            if (record.type === "attributes") repair(record.target);
            else record.addedNodes.forEach(repair);
          });
        });
        this.active = { page, tree, observer };
        observer.observe(tree, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded"] });
        repair(tree);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility/native-admin-controls.ts
  var DEVICE_SELECTOR = "#devicesPage button.MuiIconButton-root.MuiIconButton-colorError";
  var DRAWER_SELECTOR = ".MuiDrawer-root";
  var CARD_SELECTOR = ".MuiCard-root";
  var PROGRESS_SELECTOR = ".MuiListItemText-root";
  var PATH_SELECTOR = ".MuiFormControl-root";
  var TASK_SELECTOR = ".MuiListItem-root";
  var CONTROL_ALTERNATIVES = '[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])';
  var CARD_ALTERNATIVES = CONTROL_ALTERNATIVES + ', [role="img"][title]:not([title=""])';
  var DELETE_ICON = "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z";
  var SEARCH_ICON = "M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14";
  var PLAY_ICON = "M8 5v14l11-7z";
  var STOP_ICON = "M6 6h12v12H6z";
  var PATH_ROUTES = /* @__PURE__ */ new Map([
    ["#/dashboard/settings", ["CachePath", "MetadataPath"]],
    ["#/dashboard/networking", ["CertificatePath"]],
    ["#/dashboard/playback/transcoding", ["TranscodingTempPath", "FallbackFontPath"]],
    ["#/dashboard/livetv/recordings", ["RecordingPath", "MovieRecordingPath", "SeriesRecordingPath", "RecordingPostProcessor"]]
  ]);
  var SESSION_ACTIONS = /* @__PURE__ */ new Map([
    ["M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4zM18 14H6v-2h12zm0-3H6V9h12zm0-3H6V6h12z", "Send message"],
    [PLAY_ICON, "Resume playback"],
    ["M6 19h4V5H6zm8-14v14h4V5z", "Pause playback"],
    [STOP_ICON, "Stop playback"],
    ["M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2m1 15h-2v-6h2zm0-8h-2V7h2z", "Playback information"]
  ]);
  var onDashboard = function() {
    return /^#\/dashboard\/?(?:\?|$)/.test(location.hash);
  };
  var onCards = function() {
    return /^#\/dashboard\/(?:libraries|plugins)\/?(?:\?|$)/.test(location.hash);
  };
  var onDevices = function() {
    return /^#\/dashboard\/devices\/?(?:\?|$)/.test(location.hash);
  };
  var onTasks = function() {
    return /^#\/dashboard\/tasks\/?(?:\?|$)/.test(location.hash);
  };
  var pathFields = function() {
    return PATH_ROUTES.get(location.hash.split("?")[0].replace(/\/$/, ""));
  };
  function focusAdminLog() {
    if (!/^#\/dashboard\/logs\/[^/?#]+\/?(?:\?|$)/.test(location.hash)) return;
    const output = document.querySelector("#logPage:not(.hide) code > pre");
    if (output && !output.hasAttribute("tabindex")) output.tabIndex = 0;
  }
  function adminIcon(button) {
    return button.querySelector("svg.MuiSvgIcon-root path")?.getAttribute("d");
  }
  function adminLabelContent(button) {
    const content = button.cloneNode(true);
    content.querySelectorAll('[aria-hidden="true"]').forEach(function(node) {
      node.remove();
    });
    return content;
  }
  function nameAdminDevices(buttons, names) {
    if (!onDevices()) return;
    buttons.forEach(function(node) {
      if (!node.isConnected || !node.matches(DEVICE_SELECTOR)) return;
      const button = node;
      const remove = adminIcon(button) === DELETE_ICON;
      const content = adminLabelContent(button);
      const named = content.textContent.trim() || content.querySelector(CONTROL_ALTERNATIVES);
      names.name(button, remove && !named ? "Delete device" : null);
    });
  }
  function nameAdminTasks(rows, names) {
    if (!onTasks()) return;
    rows.forEach(function(row) {
      if (!row.isConnected) return;
      const title = row.querySelector('a.MuiListItemButton-root[href^="#/dashboard/tasks/"] .MuiTypography-h3');
      const text = title?.textContent?.trim();
      row.querySelectorAll(":scope > .MuiListItemSecondaryAction-root button.MuiIconButton-root").forEach(function(button) {
        const shape = adminIcon(button);
        let action = "";
        if (shape === PLAY_ICON) action = "Run task: ";
        if (shape === STOP_ICON) action = "Stop task: ";
        const content = adminLabelContent(button);
        const named = content.textContent.trim() || content.querySelector(CONTROL_ALTERNATIVES);
        names.name(button, action && text && !named ? action + text : null);
      });
    });
  }
  function nameAdminPaths(groups, names) {
    const fields = pathFields();
    if (!fields) return;
    groups.forEach(function(group) {
      if (!group.isConnected) return;
      const input = group.querySelector("input[name]"), known = input && fields.includes(input.name);
      const text = known && Array.from(input.labels || []).map(function(label) {
        return label.textContent.trim();
      }).filter(Boolean).join(" ");
      group.querySelectorAll(".MuiInputAdornment-root button.MuiIconButton-root").forEach(function(button) {
        const shape = adminIcon(button), content = adminLabelContent(button);
        const named = content.textContent.trim() || content.querySelector(CONTROL_ALTERNATIVES);
        const browse = known && shape === SEARCH_ICON;
        const label = text ? "Browse: " + text : "Browse for a path";
        names.name(button, browse && !named ? label : null);
      });
    });
  }
  function nameAdminProgress(groups, names) {
    if (!onDashboard()) return;
    groups.forEach(function(group) {
      const heading = group.querySelector(":scope > .MuiTypography-root");
      const label = heading?.textContent?.trim() || "";
      group.querySelectorAll('.MuiLinearProgress-root[role="progressbar"]').forEach(function(bar) {
        if (bar.closest(PROGRESS_SELECTOR) === group) names.name(bar, label);
      });
    });
  }
  function updateAdminCardLabel(button, labels, owned, name) {
    if (!name) {
      if (owned) button.removeAttribute("aria-label");
      labels.delete(button);
      return;
    }
    button.setAttribute("aria-label", name);
    labels.set(button, name);
  }
  function nameAdminCards(cards, labels) {
    if (!onCards()) return;
    cards.forEach(function(card) {
      const title = card.querySelector(".MuiCardContent-root .MuiTypography-gutterBottom");
      if (!title?.textContent?.trim()) return;
      card.querySelectorAll(".MuiCardActionArea-root, .MuiCardContent-root .MuiIconButton-root").forEach(function(button) {
        const current = button.getAttribute("aria-label");
        const owned = current !== null && current === labels.get(button);
        if (current && !owned) return;
        const content = adminLabelContent(button);
        const named = button.title || button.getAttribute("aria-labelledby") || content.textContent.trim() || content.querySelector(CARD_ALTERNATIVES);
        if (named) {
          updateAdminCardLabel(button, labels, owned);
          return;
        }
        const label = (button.classList.contains("MuiIconButton-root") ? "More options for " : "") + title.textContent.trim();
        updateAdminCardLabel(button, labels, owned, label);
      });
    });
  }
  function repairSessionBackdrop(media) {
    if (media.getAttribute("role") === "img" && media.style.backgroundImage && media.style.backgroundImage !== "none" && media.textContent.trim() && !media.title && !media.getAttribute("aria-label") && !media.getAttribute("aria-labelledby")) media.removeAttribute("role");
  }
  function repairAdminSessions(cards, labels, names) {
    if (!onDashboard()) return;
    cards.forEach(function(card) {
      const media = card.querySelector(".MuiCardMedia-root");
      if (!media?.querySelector("img[alt]")) return;
      repairSessionBackdrop(media);
      card.querySelectorAll(':scope > .MuiLinearProgress-root[role="progressbar"]').forEach(function(bar) {
        names.name(bar, "Playback progress");
      });
      card.querySelectorAll(".MuiCardActions-root .MuiIconButton-root").forEach(function(button) {
        const current = button.getAttribute("aria-label");
        const owned = current !== null && current === labels.get(button);
        if (current && !owned) return;
        const shape = adminIcon(button);
        const name = shape ? SESSION_ACTIONS.get(shape) : void 0;
        const content = adminLabelContent(button);
        if (!name || button.title || button.getAttribute("aria-labelledby") || content.textContent.trim()) {
          updateAdminCardLabel(button, labels, owned);
          return;
        }
        updateAdminCardLabel(button, labels, owned, name);
      });
    });
  }
  function drawerControl(event) {
    const target = event.target;
    return target.matches && target.matches(".MuiListItemButton-root") ? target : null;
  }
  var customButton = function(node) {
    return node.getAttribute("role") === "button" && node.tagName !== "BUTTON";
  };
  function bindAdminDrawer(drawer, keyed) {
    if (!drawer.classList.contains("MuiDrawer-modal")) return;
    const box = drawer.querySelector('.MuiDrawer-paper > [role="presentation"]');
    if (!box || keyed.has(box)) return;
    keyed.add(box);
    const pressed = /* @__PURE__ */ new WeakSet();
    box.addEventListener("keydown", function(event) {
      const node = drawerControl(event);
      if (!node || event.key === "Escape" || event.key === "Enter" && customButton(node)) return;
      if (event.key === " " && customButton(node)) {
        event.preventDefault();
        pressed.add(node);
      }
      event.stopPropagation();
    });
    box.addEventListener("keyup", function(event) {
      const node = drawerControl(event);
      if (!node || event.key !== " " || !customButton(node)) return;
      event.preventDefault();
      event.stopPropagation();
      if (pressed.has(node)) {
        pressed.delete(node);
        node.click();
      }
    });
    box.addEventListener("focusout", function(event) {
      const node = drawerControl(event);
      if (node) pressed.delete(node);
    });
  }
  function groupAdminDrawer(list, grouped) {
    if (!grouped.has(list)) {
      if (list.hasAttribute("role") || Array.from(list.children).every(function(child) {
        return /^(LI|SCRIPT|TEMPLATE)$/.test(child.tagName);
      })) return;
      const named = list.getAttribute("aria-labelledby").trim().split(/\s+/).some(function(id) {
        const label = document.getElementById(id);
        return label && list.contains(label) && label.classList.contains("MuiListSubheader-root") && label.textContent.trim();
      });
      if (!named) return;
      list.setAttribute("role", "group");
      grouped.add(list);
    }
    if (list.getAttribute("role") !== "group") return;
    Array.from(list.children).forEach(function(child) {
      if (child.tagName === "LI" && !child.hasAttribute("role")) child.setAttribute("role", "none");
    });
  }
  function collectAdminElements(node, added, selector, found) {
    if (!found) return;
    const closest = node.closest(selector);
    if (closest) found.add(closest);
    else if (added) node.querySelectorAll(selector).forEach(function(child) {
      found.add(child);
    });
  }
  function createNativeAdminControls(names) {
    const labels = /* @__PURE__ */ new WeakMap(), keyed = /* @__PURE__ */ new WeakSet(), grouped = /* @__PURE__ */ new WeakSet();
    const repair = function(drawers) {
      drawers.forEach(function(drawer) {
        bindAdminDrawer(drawer, keyed);
        drawer.querySelectorAll("ul.MuiList-root[aria-labelledby]").forEach(function(list) {
          groupAdminDrawer(list, grouped);
        });
        drawer.querySelectorAll('a.MuiListItemButton-root[href="#/"] .MuiListItemIcon-root img:not([alt])').forEach(function(image) {
          const label = image.closest("a").querySelector(".MuiListItemText-primary");
          if (label && label.textContent.trim() && !image.hasAttribute("aria-label") && !image.hasAttribute("aria-labelledby") && !image.title) image.alt = "";
        });
      });
    };
    return {
      deviceSelector: DEVICE_SELECTOR,
      focusLog: focusAdminLog,
      nameDevices: function(buttons) {
        nameAdminDevices(buttons, names);
      },
      nameTasks: function(rows) {
        nameAdminTasks(rows, names);
      },
      namePaths: function(groups) {
        nameAdminPaths(groups, names);
      },
      nameProgress: function(groups) {
        nameAdminProgress(groups, names);
      },
      repairSessions: function(cards) {
        repairAdminSessions(cards, labels, names);
      },
      nameCards: function(cards) {
        nameAdminCards(cards, labels);
      },
      repair,
      changed(records) {
        const drawers = /* @__PURE__ */ new Set();
        const cards = onCards() || onDashboard() ? /* @__PURE__ */ new Set() : null;
        const progress = onDashboard() ? /* @__PURE__ */ new Set() : null;
        const paths = pathFields() ? /* @__PURE__ */ new Set() : null;
        const tasks = onTasks() ? /* @__PURE__ */ new Set() : null;
        const devices = onDevices() ? /* @__PURE__ */ new Set() : null;
        const collect = function(node, added) {
          if (node.nodeType !== 1 || !node.isConnected) return;
          const element = node;
          collectAdminElements(element, added, DRAWER_SELECTOR, drawers);
          collectAdminElements(element, added, CARD_SELECTOR, cards);
          collectAdminElements(element, added, PROGRESS_SELECTOR, progress);
          collectAdminElements(element, added, PATH_SELECTOR, paths);
          collectAdminElements(element, added, TASK_SELECTOR, tasks);
          collectAdminElements(element, added, DEVICE_SELECTOR, devices);
        };
        records.forEach(function(record) {
          collect(record.target, false);
          record.addedNodes.forEach(function(node) {
            collect(node, true);
          });
        });
        this.repair(drawers);
        if (cards) {
          this.nameCards(cards);
          this.repairSessions(cards);
        }
        if (progress) this.nameProgress(progress);
        if (paths) this.namePaths(paths);
        if (tasks) this.nameTasks(tasks);
        if (devices) this.nameDevices(devices);
        this.focusLog();
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility/native-card-labels.ts
  var cardSelector = ".card[data-id], .card[data-userid]";
  var hiddenContent = '[hidden], .hide, [aria-hidden="true"]';
  var controlAlternatives = '[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])';
  var userAlternatives = controlAlternatives + ', [role="img"][title]:not([title=""])';
  var visibleText = function(node) {
    return node && !node.closest(hiddenContent) ? node.textContent?.trim() || "" : "";
  };
  var controlHasName = function(control, alternatives) {
    const content = control.cloneNode(true);
    content.querySelectorAll('[aria-hidden="true"]').forEach(function(node) {
      node.remove();
    });
    return !!(content.textContent?.trim() || content.querySelector(alternatives));
  };
  var nameUserCard = function(card, names) {
    if (!/^#\/dashboard\/users\/?(?:\?|$)/.test(location.hash)) return;
    const name = visibleText(card.querySelector(".cardFooter > .cardText:not(.cardText-secondary)"));
    card.querySelectorAll("a.cardContent, button.btnUserMenu").forEach(function(control) {
      if (control.closest(cardSelector) !== card) return;
      const prefix = control.classList.contains("btnUserMenu") ? "More options for " : "";
      names.name(control, !controlHasName(control, userAlternatives) && name ? prefix + name : null);
    });
  };
  var nameWizardMenu = function(card, names) {
    const footer = card.querySelector(":scope > .visualCardBox > .visualCardBox-cardFooter");
    const menu = footer?.querySelector('button.btnCardMenu[is="paper-icon-button-light"]');
    if (!menu) return;
    const name = visibleText(footer.querySelector(".cardText:not(.cardText-secondary)"));
    names.name(menu, name && !controlHasName(menu, controlAlternatives) ? "More options for " + name : null);
  };
  var isNativeCardContent = function(card, element) {
    return element.closest(".card[data-id]") === card;
  };
  var repairMediaCard = function(card, names) {
    const titled = Array.from(card.querySelectorAll(".cardText")).some(function(title) {
      return !!visibleText(title);
    });
    if (titled) {
      card.querySelectorAll(".cardContent .cardImageContainer img:not([alt]):not([role]):not([tabindex])").forEach(function(image) {
        if (isNativeCardContent(card, image) && !image.closest("a, button") && !image.hasAttribute("aria-label") && !image.hasAttribute("aria-labelledby") && !image.title) image.alt = "";
      });
    }
    card.querySelectorAll('.cardContent .itemLinearProgress[role="progressbar"]').forEach(function(bar) {
      if (isNativeCardContent(card, bar)) names.name(bar, "Playback progress");
    });
  };
  var repairCards = function(cards, names) {
    const wizardLibrary = /^#\/wizard\/library\/?(?:\?|$)/.test(location.hash);
    cards.forEach(function(card) {
      if (!card.isConnected || card.closest(".mqh-root")) return;
      if (card.hasAttribute("data-userid")) {
        nameUserCard(card, names);
        return;
      }
      if (wizardLibrary && card.closest("#wizardLibraryPage #divVirtualFolders")) nameWizardMenu(card, names);
      repairMediaCard(card, names);
    });
  };
  var affectedCards = function(records) {
    const cards = /* @__PURE__ */ new Set();
    const collect = function(target, added) {
      if (target.nodeType !== 1 || !target.isConnected) return;
      const node = target;
      if (node.closest(".mqh-root")) return;
      const card = node.closest(cardSelector);
      if (card) cards.add(card);
      else if (added) node.querySelectorAll(cardSelector).forEach(function(child) {
        cards.add(child);
      });
    };
    records.forEach(function(record) {
      collect(record.target, false);
      record.addedNodes.forEach(function(node) {
        collect(node, true);
      });
    });
    return cards;
  };
  function createNativeCardLabels(names) {
    return {
      selector: cardSelector,
      repair(cards) {
        repairCards(cards, names);
      },
      changed(records) {
        this.repair(affectedCards(records));
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility/native-editor-controls.ts
  var GUIDE_LOGIN = "#liveTvGuideProviderPage .formLogin";
  var EDITOR_SELECTOR = ".editItemMetadataForm, .dlg-libraryeditor, .page#userProfilePage, .xmltvForm, " + GUIDE_LOGIN;
  var EDITOR_HOSTS = ".page, .metadataEditorPage, .dialogContainer, .dialog, #userProfilePage";
  function isAutofillTrap(trap) {
    if (trap.style.height !== "0px" || trap.style.overflow !== "hidden" || trap.children.length !== 2) return false;
    const [username, password] = Array.from(trap.children);
    return username.matches('input[type="text"][name="fakeusernameremembered"]') && password.matches('input[type="password"][name="fakepasswordremembered"]') && username.tabIndex < 0 && password.tabIndex < 0;
  }
  function hideAutofillTraps(form, owned) {
    if (!form.matches(GUIDE_LOGIN)) return;
    form.querySelectorAll(":scope > div").forEach(function(trap) {
      if (!isAutofillTrap(trap)) {
        if (!owned.has(trap)) return;
        if (trap.getAttribute("aria-hidden") === "true") trap.removeAttribute("aria-hidden");
        owned.delete(trap);
        return;
      }
      if (!trap.hasAttribute("aria-hidden")) {
        trap.setAttribute("aria-hidden", "true");
        owned.add(trap);
      }
    });
  }
  function nameUploads(form, names) {
    form.querySelectorAll('#userProfilePage .imagePlaceHolder > input[type="file"]#uploadImage').forEach(function(input) {
      const named = Array.from(input.labels || []).some(function(label) {
        return label.textContent?.trim();
      });
      const action = form.querySelector("#btnAddImage");
      const text = (action?.title || action?.textContent)?.trim();
      names.name(input, named ? null : text || "Upload image");
    });
  }
  function providerLabelText(label) {
    const content = label.cloneNode(true);
    content.querySelectorAll('input, [aria-hidden="true"]').forEach(function(node) {
      return node.remove();
    });
    return content.textContent?.trim();
  }
  function nameProvider(input, labels) {
    const current = input.getAttribute("aria-label");
    const owned = current !== null && current === labels.get(input);
    if (current && !owned) return;
    const implicit = Array.from(input.labels || []).some(providerLabelText);
    if (input.title || input.getAttribute("aria-labelledby") || implicit) {
      if (owned) input.removeAttribute("aria-label");
      labels.delete(input);
      return;
    }
    const value = input.closest(".listItem")?.querySelector(".listItemBodyText")?.textContent?.trim();
    if (!value) return;
    const previous = input.closest(".checkboxList")?.previousElementSibling;
    const heading = previous?.matches(".checkboxListLabel") ? previous : previous?.querySelector(".checkboxListLabel");
    const context = heading?.textContent?.trim();
    const label = (context ? context + ": " : "") + value;
    input.setAttribute("aria-label", label);
    labels.set(input, label);
  }
  function nameRemoval(button, labels) {
    const current = button.getAttribute("aria-label");
    if (current && current !== labels.get(button) || button.getAttribute("aria-labelledby") || button.title) return;
    const path = button.classList.contains("btnRemovePath");
    const text = button.closest(".listItem")?.querySelector(path ? ".listItemBodyText" : ".textValue")?.textContent?.trim();
    const folder = text ? "Remove folder " + text : "Remove folder";
    const label = path ? folder : "Remove " + (text || "entry");
    button.setAttribute("aria-label", label);
    labels.set(button, label);
  }
  function nameXmltvBrowse(button, names) {
    const content = button.cloneNode(true);
    content.querySelectorAll('[aria-hidden="true"]').forEach(function(node) {
      return node.remove();
    });
    const named = content.textContent?.trim() || content.querySelector('[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])');
    names.name(button, named ? null : "Browse XMLTV file");
  }
  function changedForms(records) {
    const forms = /* @__PURE__ */ new Set();
    const collect = function(node) {
      if (node.nodeType !== 1 || !node.isConnected) return;
      const element = node;
      const form = element.closest(EDITOR_SELECTOR);
      if (form) forms.add(form);
      else if (element.closest(EDITOR_HOSTS)) element.querySelectorAll(EDITOR_SELECTOR).forEach(function(child) {
        return forms.add(child);
      });
    };
    records.forEach(function(record) {
      collect(record.target);
      record.addedNodes.forEach(collect);
    });
    return forms;
  }
  function createNativeEditorControls(names) {
    const labels = /* @__PURE__ */ new WeakMap();
    const autofillTraps = /* @__PURE__ */ new WeakSet();
    const name = function(forms) {
      return forms.forEach(function(form) {
        form.querySelectorAll("button.btnRemoveFromEditorList, button.btnDeletePerson, button.btnRemovePath").forEach(function(button) {
          return nameRemoval(button, labels);
        });
        form.querySelectorAll('.libraryOptions .listItemCheckboxContainer input[type="checkbox"][data-pluginname]').forEach(function(input) {
          return nameProvider(input, labels);
        });
        nameUploads(form, names);
        hideAutofillTraps(form, autofillTraps);
        form.querySelectorAll(".xmltvForm button#btnSelectPath.emby-input-iconbutton").forEach(function(button) {
          return nameXmltvBrowse(button, names);
        });
      });
    };
    return {
      selector: EDITOR_SELECTOR,
      name,
      changed(records) {
        name(changedForms(records));
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility/native-library-controls.ts
  var GUIDE_SELECTOR = ".timeslotHeaders.scrollX.guideScroller";
  var PAGING_SELECTOR = ".listPaging, .emby-scrollbuttons";
  var ACTION_NAMES = /* @__PURE__ */ new Map([
    ["M14 10H3v2h11zm0-4H3v2h11zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2zM3 16h7v-2H3z", "New playlist"],
    ["M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z", "New collection"]
  ]);
  function guideRoute() {
    return /^#\/livetv\/?(?:\?|$)/.test(location.hash);
  }
  function focusGuide(groups) {
    if (!guideRoute()) return;
    groups.forEach(function(group) {
      if (group.isConnected && group.matches(GUIDE_SELECTOR) && !group.hasAttribute("tabindex")) {
        group.tabIndex = 0;
      }
    });
  }
  function hasButtonContent(button) {
    const content = button.cloneNode(true);
    content.querySelectorAll('[aria-hidden="true"]').forEach(function(node) {
      return node.remove();
    });
    return Boolean(content.textContent?.trim() || content.querySelector('[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])'));
  }
  function pagingLabel(button, row) {
    const previous = row ? button.matches(".emby-scrollbuttons-button.btnPrev") : button.classList.contains("btnPreviousPage");
    const next = row ? button.matches(".emby-scrollbuttons-button.btnNext") : button.classList.contains("btnNextPage");
    if (previous) return row ? "Previous items" : "Previous page";
    if (next) return row ? "Next items" : "Next page";
    return null;
  }
  function namePaging(groups, names) {
    groups.forEach(function(group) {
      if (!group.isConnected || !group.closest(".page.libraryPage") || group.closest(".mqh-root")) return;
      group.querySelectorAll("button").forEach(function(button) {
        const named = hasButtonContent(button);
        const label = pagingLabel(button, group.classList.contains("emby-scrollbuttons"));
        names.name(button, named ? null : label);
      });
    });
  }
  function nameHeaders(headers, names) {
    if (!/^#\/(?:books|boxsets|movies|music|tv|homevideos|musicvideos|playlists|mixed)\/?(?:\?|$)/.test(location.hash)) return;
    headers.forEach(function(header) {
      if (!header.isConnected || !header.classList.contains("MuiAppBar-root")) return;
      header.querySelectorAll(".MuiToolbar-root.padded-left.padded-right button.MuiButton-contained").forEach(function(button) {
        const icon = button.querySelector("svg.MuiSvgIcon-root path");
        const named = hasButtonContent(button);
        names.name(button, !named && icon ? ACTION_NAMES.get(icon.getAttribute("d")) : null);
      });
    });
  }
  function changedGroups(records, guide) {
    const groups = /* @__PURE__ */ new Set();
    const selector = PAGING_SELECTOR + (guide ? ", " + GUIDE_SELECTOR : "");
    const collect = function(node, added) {
      if (node.nodeType !== 1) return;
      const element = node;
      if (element.closest(".mqh-root")) return;
      const group = element.closest(selector);
      if (group) groups.add(group);
      else if (added) element.querySelectorAll(selector).forEach(function(child) {
        return groups.add(child);
      });
    };
    records.forEach(function(record) {
      collect(record.target, false);
      record.addedNodes.forEach(function(node) {
        return collect(node, true);
      });
    });
    return groups;
  }
  function createNativeLibraryControls(names) {
    return {
      guideSelector: GUIDE_SELECTOR,
      pagingSelector: PAGING_SELECTOR,
      focusGuide,
      namePaging: function(groups) {
        return namePaging(groups, names);
      },
      name: function(headers) {
        return nameHeaders(headers, names);
      },
      changed(records) {
        const guide = guideRoute();
        const groups = changedGroups(records, guide);
        namePaging(groups, names);
        if (guide) focusGuide(groups);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility/native-name.ts
  function createNativeAccessibleName() {
    const labels = /* @__PURE__ */ new WeakMap();
    return {
      name(control, label) {
        const current = control.getAttribute("aria-label");
        const owned = current !== null && current === labels.get(control);
        if (current && !owned) return;
        if (!label || control.title || control.getAttribute("aria-labelledby")) {
          if (owned) control.removeAttribute("aria-label");
          labels.delete(control);
          return;
        }
        control.setAttribute("aria-label", label);
        labels.set(control, label);
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/accessibility/native-playback.ts
  var SELECTOR = ".page#videoOsdPage, .page#nowPlayingPage, .nowPlayingBar, .slideshowDialog, #bookPlayer, #dialogToc";
  var PHOTO_ACTIONS = /* @__PURE__ */ new Map([
    ["btnSlideshowPrevious", "Previous photo"],
    ["btnSlideshowNext", "Next photo"],
    ["btnSlideshowPause", "Play or pause slideshow"],
    ["btnDownload", "Download photo"],
    ["btnShare", "Share photo"],
    ["btnFullscreen", "Enter fullscreen"],
    ["btnFullscreenExit", "Exit fullscreen"],
    ["btnSlideshowExit", "Close photo viewer"]
  ]);
  var BOOK_ACTIONS = /* @__PURE__ */ new Map([["btnBookplayerTocClose", "Close table of contents"]]);
  var VIDEO_ACTIONS = /* @__PURE__ */ new Map([["btnPause", "Play or pause"]]);
  function restoreBackground(page) {
    const host = window;
    if (page?.id !== "videoOsdPage" || host.NativeShell || !document.documentElement.classList.contains("transparentDocument") || document.querySelector(".videoPlayerContainer, .youtubePlayerContainer, video")) return;
    const dashboard = host.Dashboard;
    if (typeof dashboard?.setBackdropTransparency === "function") dashboard.setBackdropTransparency("none");
  }
  function hasButtonContent2(button) {
    const content = button.cloneNode(true);
    content.querySelectorAll('[aria-hidden="true"]').forEach(function(node) {
      return node.remove();
    });
    return Boolean(content.textContent?.trim() || content.querySelector('[aria-label]:not([aria-label=""]), [aria-labelledby]:not([aria-labelledby=""]), img[alt]:not([alt=""])'));
  }
  function nameQueueArtwork(page, names) {
    const title = page.querySelector(".nowPlayingSongName")?.textContent?.trim();
    const label = title ? "Open " + title : "Open playing item";
    page.querySelectorAll(".nowPlayingPageImageContainer button").forEach(function(button) {
      const named = hasButtonContent2(button);
      const link = button.matches('.nowPlayingPageImageContainerNoAlbum > button.cardImageContainer[data-action="link"]');
      names.name(button, !named && link ? label : null);
    });
  }
  function photoLabel(slide) {
    const id = slide.getAttribute("data-itemid"), server = slide.getAttribute("data-serverid");
    const card = id && server && /^[a-f\d]{32}$/i.test(id) && /^[a-f\d]{32}$/i.test(server) && document.querySelector('.card[data-id="' + id + '"][data-serverid="' + server + '"] .cardImageContainer[aria-label]');
    const caption = slide.querySelector(".slideTitle");
    return caption?.textContent?.trim() || card && card.getAttribute("aria-label")?.trim() || "Photo";
  }
  function nameImages(page, labels) {
    page.querySelectorAll(".swiper-slide[data-itemid] img.swiper-slide-img").forEach(function(image) {
      const current = image.getAttribute("alt"), owned = current !== null && current === labels.get(image);
      if (current !== null && !owned) return;
      if (image.title || image.getAttribute("aria-label") || image.getAttribute("aria-labelledby")) {
        if (owned) image.removeAttribute("alt");
        labels.delete(image);
        return;
      }
      const label = photoLabel(image.closest(".swiper-slide"));
      image.setAttribute("alt", label);
      labels.set(image, label);
    });
  }
  function nameActions(page, actions, names) {
    const keys = Array.from(actions.keys());
    page.querySelectorAll("button").forEach(function(button) {
      const action = keys.find(function(key) {
        return button.classList.contains(key);
      });
      const named = hasButtonContent2(button);
      names.name(button, named || !action ? null : actions.get(action));
    });
  }
  function nameSliders(page, names) {
    page.querySelectorAll('input[type="range"]').forEach(function(input) {
      const named = Array.from(input.labels || []).some(function(label2) {
        return label2.textContent?.trim();
      });
      let label = null;
      if (input.matches(".osdPositionSlider, .nowPlayingPositionSlider, .nowPlayingBarPositionSlider")) label = "Playback position";
      else if (input.matches(".osdVolumeSlider, .nowPlayingVolumeSlider, .nowPlayingBarVolumeSlider")) label = "Volume";
      names.name(input, named ? null : label);
    });
  }
  function namePage(page, names, labels) {
    if (!page.isConnected) return;
    if (page.matches("#bookPlayer")) {
      const title = page.querySelector("#bookOsdMount .bookOsdTitle")?.textContent?.trim();
      const label = title ? "Book content: " + title : "Book content";
      page.querySelectorAll("#bookPlayerContainer iframe").forEach(function(frame) {
        return names.name(frame, label);
      });
    }
    if (page.matches(".page#nowPlayingPage")) nameQueueArtwork(page, names);
    if (page.matches(".slideshowDialog")) {
      nameImages(page, labels);
      nameActions(page, PHOTO_ACTIONS, names);
    } else if (page.matches("#dialogToc")) nameActions(page, BOOK_ACTIONS, names);
    else if (page.matches(".page#videoOsdPage")) nameActions(page, VIDEO_ACTIONS, names);
    nameSliders(page, names);
  }
  function changedPages(records) {
    const pages = /* @__PURE__ */ new Set();
    const collect = function(node, added) {
      if (node.nodeType !== 1 || !node.isConnected) return;
      const element = node;
      const page = element.closest(SELECTOR);
      if (page) pages.add(page);
      else if (added) element.querySelectorAll(SELECTOR).forEach(function(child) {
        return pages.add(child);
      });
    };
    records.forEach(function(record) {
      collect(record.target, false);
      record.addedNodes.forEach(function(node) {
        return collect(node, true);
      });
    });
    return pages;
  }
  function createNativePlaybackControls(names) {
    let videoPage = null;
    const labels = /* @__PURE__ */ new WeakMap();
    const name = function(pages) {
      pages.forEach(function(page) {
        return namePage(page, names, labels);
      });
    };
    return {
      selector: SELECTOR,
      restoreBackground(page) {
        if (page?.id === "videoOsdPage" && videoPage === page) videoPage = null;
        restoreBackground(page);
      },
      shown(page) {
        if (!page.isConnected || page.classList.contains("hide")) return;
        const previous = videoPage;
        videoPage = page.id === "videoOsdPage" ? page : null;
        if (previous && previous !== page) restoreBackground(previous);
      },
      name,
      changed: function(records) {
        return name(changedPages(records));
      }
    };
  }

  // plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/repairs-entry.ts
  function createRepairsChunk() {
    const names = createNativeAccessibleName();
    return {
      playback: createNativePlaybackControls(names),
      library: createNativeLibraryControls(names),
      cards: createNativeCardLabels(names),
      admin: createNativeAdminControls(names),
      editor: createNativeEditorControls(names),
      metadataTree: createMetadataTree()
    };
  }
  function startRepairsChunk() {
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.repairs = createRepairsChunk;
  }
  startRepairsChunk();
})();
