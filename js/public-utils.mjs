import { imagePreviewSource } from "./image-paths.mjs";
import { imageAdjustmentStyle } from "./image-adjustments.mjs";
import { calculateOutfitPrices } from "./outfit-pricing.mjs";
import { initRollingCtas } from "./cta-roll.mjs";

let announceTimeout = 0;

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function recordEntries(value = {}) {
  return Object.entries(value || {}).map(([id, record]) => ({
    ...record,
    id: record?.id || id
  }));
}

export function featuredCollections(categories) {
  return recordEntries(categories)
    .filter((category) => category.featured === true)
    .sort((a, b) => (Number(a.display_order) || 0) - (Number(b.display_order) || 0));
}

export function relationshipIds(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value && typeof value === "object") return Object.keys(value);
  return [];
}

export function tagsOf(value) {
  if (Array.isArray(value)) return value.map(String).map((tag) => tag.trim()).filter(Boolean);
  if (typeof value === "string") {
    return value.split(",").map((tag) => tag.trim()).filter(Boolean);
  }
  return [];
}

export function filterPublishedOutfits(outfits, filters = {}, categories = {}) {
  const query = String(filters.query || "").trim().toLocaleLowerCase();
  const style = String(filters.style || "").trim().toLocaleLowerCase();
  const minPrice = Number.isFinite(filters.minPrice) ? filters.minPrice : null;
  const maxPrice = Number.isFinite(filters.maxPrice) ? filters.maxPrice : null;
  const hasPriceRange = minPrice !== null || maxPrice !== null;
  let excludedIncomplete = 0;
  let results = outfits.filter((outfit) => {
    if (outfit.published !== true) return false;
    const categoryNames = relationshipIds(outfit.category_ids)
      .map((id) => categories[id]?.name || "")
      .join(" ");
    const searchable = [
      outfit.name,
      outfit.character,
      categoryNames,
      ...tagsOf(outfit.tags)
    ].join(" ").toLocaleLowerCase();
    return !query || searchable.includes(query);
  });
  if (filters.character) {
    results = results.filter((outfit) => outfit.character === filters.character);
  }
  if (filters.categoryId) {
    results = results.filter((outfit) => relationshipIds(outfit.category_ids).includes(filters.categoryId));
  }
  if (style) {
    results = results.filter((outfit) =>
      tagsOf(outfit.tags).some((tag) => tag.toLocaleLowerCase() === style)
    );
  }
  if (hasPriceRange) {
    results = results.filter((outfit) => {
      if (!Number.isFinite(outfit.total_price) || outfit.total_price < 0) {
        excludedIncomplete += 1;
        return false;
      }
      return (minPrice === null || outfit.total_price >= minPrice) &&
        (maxPrice === null || outfit.total_price <= maxPrice);
    });
  }

  switch (filters.sort || "recent") {
    case "name":
      results.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      break;
    case "price-low":
      results.sort((a, b) => {
        const aKnown = Number.isFinite(a.total_price) && a.total_price >= 0;
        const bKnown = Number.isFinite(b.total_price) && b.total_price >= 0;
        if (aKnown !== bKnown) return aKnown ? -1 : 1;
        return aKnown ? a.total_price - b.total_price : (a.name || "").localeCompare(b.name || "");
      });
      break;
    case "price-high":
      results.sort((a, b) => {
        const aKnown = Number.isFinite(a.total_price) && a.total_price >= 0;
        const bKnown = Number.isFinite(b.total_price) && b.total_price >= 0;
        if (aKnown !== bKnown) return aKnown ? -1 : 1;
        return aKnown ? b.total_price - a.total_price : (a.name || "").localeCompare(b.name || "");
      });
      break;
    default:
      results.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }
  return { results, excludedIncomplete };
}

export function imageSource(value) {
  const source = String(value ?? "").trim();
  if (!source || source.startsWith("//")) return "";
  if (/^https?:\/\//i.test(source)) {
    try {
      return ["http:", "https:"].includes(new URL(source).protocol) ? source : "";
    } catch {
      return "";
    }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(source)) return "";
  const [pathname, suffix = ""] = source.split(/(?=[?#])/, 2);
  const normalizedPath = pathname.replace(/^(?:\.\/|\/)+/, "");
  if (!normalizedPath || normalizedPath.split("/").includes("..")) return "";
  return imagePreviewSource(`${normalizedPath}${suffix}`);
}

export function externalUrl(value) {
  const source = String(value ?? "").trim();
  if (!source) return "";
  try {
    const url = new URL(source);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export function money(value) {
  return Number.isFinite(value) && value >= 0
    ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 2
      }).format(value)
    : "Price unavailable";
}

export function priceBreakdown(outfit, clothing = {}, hairstyles = {}, tattoos = {}) {
  const prices = calculateOutfitPrices({
    clothing_ids: relationshipIds(outfit.clothing_ids),
    hairstyle_ids: relationshipIds(outfit.hairstyle_ids),
    tattoo_ids: relationshipIds(outfit.tattoo_ids)
  }, clothing, hairstyles, tattoos, outfit);
  return prices;
}

export function itemPriceLabel(item) {
  return money(item?.price);
}

export function outfitCard(outfit, { categories = {}, showSave = true } = {}) {
  const id = escapeHtml(outfit.id);
  const name = escapeHtml(outfit.name || "Untitled outfit");
  const character = escapeHtml(outfit.character || "");
  const src = imageSource(outfit.image);
  const categoryNames = relationshipIds(outfit.category_ids)
    .map((categoryId) => categories[categoryId]?.name)
    .filter(Boolean)
    .map(escapeHtml);
  const price = Number.isFinite(outfit.total_price) && outfit.total_price >= 0
    ? money(outfit.total_price)
    : "Price incomplete";

  return `
    <article class="outfit-card" data-outfit-id="${id}">
      <a class="outfit-card__media" href="outfit.html?id=${encodeURIComponent(outfit.id)}"
        aria-label="View ${name}">
        ${src
          ? `<img class="public-image" src="${escapeHtml(src)}" alt="${name}" style="${imageAdjustmentStyle(outfit)}" loading="lazy" width="800" height="1000">`
          : `<span class="image-placeholder" role="img" aria-label="Image unavailable">Image unavailable</span>`}
      </a>
      <div class="outfit-card__meta">
        <div>
          <h3><a href="outfit.html?id=${encodeURIComponent(outfit.id)}">${name}</a></h3>
          <p>${character}${character && categoryNames.length ? " · " : ""}${categoryNames.join(", ")}</p>
        </div>
        ${showSave ? `<button class="save-button" type="button" data-save-id="${id}" aria-pressed="false" aria-label="Save ${name}">
          <i class="fa-regular fa-bookmark" aria-hidden="true"></i>
        </button>` : ""}
      </div>
      <p class="outfit-card__price">${escapeHtml(price)}</p>
    </article>`;
}

function savedIds() {
  const value = localStorage.getItem("vcd:saved-outfits");
  if (!value) return [];
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== "string")) {
    throw new Error("Saved outfits are stored in an unreadable format.");
  }
  return [...new Set(parsed)];
}

export function getSavedOutfitIds() {
  return savedIds();
}

export function toggleSavedOutfit(id) {
  const current = new Set(savedIds());
  if (current.has(String(id))) current.delete(String(id));
  else current.add(String(id));
  localStorage.setItem("vcd:saved-outfits", JSON.stringify([...current]));
  window.dispatchEvent(new CustomEvent("vcd:saved-changed"));
  return current.has(String(id));
}

export function announce(message, type = "polite") {
  const status = document.querySelector("#site-status");
  if (!status) return;
  clearTimeout(announceTimeout);
  status.setAttribute("aria-live", type);
  status.textContent = message;
  announceTimeout = setTimeout(() => {
    status.textContent = "";
  }, 5500);
}

export function refreshSaveButtons(root = document) {
  const saved = new Set(savedIds());
  document.querySelectorAll('.header-action[href="saved.html"] .fa-bookmark').forEach((bookmark) => {
    bookmark.classList.toggle("fa-regular", saved.size === 0);
    bookmark.classList.toggle("fa-solid", saved.size > 0);
  });
  root.querySelectorAll("[data-save-id]").forEach((button) => {
    const isSaved = saved.has(button.dataset.saveId);
    button.setAttribute("aria-pressed", String(isSaved));
    button.setAttribute("aria-label", `${isSaved ? "Remove" : "Save"} ${button.dataset.outfitName || "outfit"}`);
    const bookmark = button.querySelector(".fa-bookmark");
    if (bookmark) {
      bookmark.classList.toggle("fa-regular", !isSaved);
      bookmark.classList.toggle("fa-solid", isSaved);
    }
    const text = button.querySelector(".save-label");
    if (text) text.textContent = isSaved ? "Saved" : "Save outfit";
  });
}

export function initSaveButtons(root = document) {
  initRollingCtas(root);
  root.querySelectorAll("[data-save-id]").forEach((button) => {
    if (button.dataset.saveBound) return;
    button.dataset.saveBound = "true";
    button.dataset.outfitName = button.getAttribute("aria-label")?.replace(/^(Save|Remove) /, "") || "outfit";
    button.addEventListener("click", () => {
      try {
        const saved = toggleSavedOutfit(button.dataset.saveId);
        announce(saved ? `${button.dataset.outfitName} saved.` : `${button.dataset.outfitName} removed from saved outfits.`);
      } catch (error) {
        announce(error.message || "Unable to update saved outfits.", "assertive");
      }
    });
  });
  try {
    refreshSaveButtons(root);
  } catch (error) {
    announce(error.message || "Unable to read saved outfits.", "assertive");
  }
}

function initMobileNavigation() {
  const toggle = document.querySelector("#menu-toggle");
  const panel = document.querySelector("#mobile-navigation");
  const close = document.querySelector("#menu-close");
  if (!toggle || !panel) return;
  if (panel.dataset.infiniteMenu === "true") return;

  const linksContainer = panel.querySelector(".mobile-nav__links");
  if (!linksContainer) return;
  const links = [...linksContainer.querySelectorAll("a[href]")];
  if (!links.length) return;

  const list = document.createElement("ul");
  list.className = "mobile-nav__links";
  links.forEach((link, index) => {
    const item = document.createElement("li");
    link.classList.add("scroll-menu__link");
    link.dataset.menuIndex = String(index);
    item.append(link);
    list.append(item);
  });

  const navigation = document.createElement("nav");
  navigation.className = "scroll-menu";
  navigation.setAttribute("aria-label", "Primary navigation");
  const indicator = document.createElement("span");
  indicator.className = "scroll-menu__indicator";
  indicator.setAttribute("aria-hidden", "true");
  indicator.innerHTML = '<i class="fa-solid fa-arrow-right"></i>';
  const instructions = document.createElement("span");
  instructions.className = "sr-only";
  instructions.id = "menu-instructions";
  instructions.textContent = "Use the up and down arrow keys, mouse wheel, or a vertical swipe to move through the menu.";
  navigation.setAttribute("aria-describedby", instructions.id);
  navigation.append(indicator, instructions, list);
  linksContainer.replaceWith(navigation);
  panel.dataset.infiniteMenu = "true";
  document.body.classList.add("has-fullscreen-menu");

  const pageElements = [...document.body.children].filter((element) => element !== panel);
  const previousInert = new Map();
  const items = [...list.querySelectorAll("li")];
  const itemCount = items.length;
  let activeIndex = -1;
  let scrollPosition = 0;
  let itemSpacing = 76;
  let velocity = 0;
  let snapTarget = null;
  let dragTarget = 0;
  let dragging = false;
  let dragStartY = 0;
  let dragStartPosition = 0;
  let lastPointerY = 0;
  let lastPointerTime = 0;
  let dragDistance = 0;
  let inputUntil = 0;
  let frameId = 0;
  let previousFrameTime = 0;
  let closingTimer = 0;
  let suppressClick = false;
  let clickSuppressTimer = 0;
  let programmaticFocus = false;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const modulo = (value, divisor) => ((value % divisor) + divisor) % divisor;
  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const measureSpacing = () => {
    const responsiveSpacing = window.innerWidth <= 700
      ? clamp(window.innerHeight * 0.12, 72, 104)
      : clamp(window.innerHeight * 0.12, 76, 142);
    const tallestItem = Math.max(...links.map((link) => link.getBoundingClientRect().height));
    itemSpacing = Math.max(responsiveSpacing, Math.ceil(tallestItem + 16));
  };

  const opacityFor = (distance) => {
    if (distance <= 1) return 1 - distance * 0.55;
    if (distance <= 2) return 0.45 - (distance - 1) * 0.33;
    const fadeRange = Math.max(0.5, itemCount / 2 - 2);
    return 0.12 * clamp(1 - (distance - 2) / fadeRange, 0, 1);
  };

  const renderMenu = () => {
    const center = modulo(scrollPosition, itemCount);
    const nearestIndex = Math.round(center) % itemCount;
    activeIndex = nearestIndex;
    items.forEach((item, index) => {
      let offset = (index - center) % itemCount;
      if (offset > itemCount / 2) offset -= itemCount;
      if (offset < -itemCount / 2) offset += itemCount;
      const distance = Math.abs(offset);
      const indent = 24 * Math.max(0, 1 - distance / (itemCount / 2));
      item.classList.toggle("is-active", index === nearestIndex);
      item.style.transform =
        `translate3d(${indent.toFixed(2)}px, calc(-50% + ${(offset * itemSpacing).toFixed(2)}px), 0)`;
      item.style.opacity = opacityFor(distance).toFixed(3);
    });
  };

  const normalizePosition = () => {
    const cycleOffset = Math.trunc(scrollPosition / itemCount) * itemCount;
    if (cycleOffset) scrollPosition -= cycleOffset;
  };

  const stopAnimation = () => {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    previousFrameTime = 0;
  };

  const animate = (time) => {
    frameId = 0;
    if (panel.hidden || panel.classList.contains("is-closing")) {
      previousFrameTime = 0;
      return;
    }
    if (reducedMotion()) {
      scrollPosition = dragging
        ? dragTarget
        : snapTarget === null ? Math.round(scrollPosition) : snapTarget;
      velocity = 0;
      if (!dragging) {
        snapTarget = null;
        inputUntil = 0;
      }
      renderMenu();
      if (dragging && Math.abs(dragTarget - scrollPosition) > 0.001) {
        frameId = requestAnimationFrame(animate);
      } else {
        previousFrameTime = 0;
        normalizePosition();
      }
      return;
    }

    const elapsed = previousFrameTime
      ? Math.min((time - previousFrameTime) / 1000, 0.05)
      : 1 / 60;
    previousFrameTime = time;

    if (dragging) {
      scrollPosition += (dragTarget - scrollPosition) * (1 - Math.exp(-24 * elapsed));
    } else if (snapTarget !== null) {
      scrollPosition += (snapTarget - scrollPosition) * (1 - Math.exp(-17 * elapsed));
      if (Math.abs(snapTarget - scrollPosition) < 0.001) {
        scrollPosition = snapTarget;
        snapTarget = null;
      }
    } else {
      const acceptingInput = time < inputUntil;
      if (acceptingInput || Math.abs(velocity) > 0.02) {
        scrollPosition += velocity * elapsed;
        velocity *= Math.exp(-4.8 * elapsed);
        if (!acceptingInput && Math.abs(velocity) < 0.08) {
          velocity = 0;
          snapTarget = Math.round(scrollPosition);
        }
      } else {
        velocity = 0;
        snapTarget = Math.round(scrollPosition);
        if (Math.abs(snapTarget - scrollPosition) < 0.001) snapTarget = null;
      }
    }

    renderMenu();
    const continueAnimating = dragging
      ? Math.abs(dragTarget - scrollPosition) > 0.001
      : snapTarget !== null || time < inputUntil || Math.abs(velocity) > 0.02;
    if (continueAnimating) {
      frameId = requestAnimationFrame(animate);
    } else {
      previousFrameTime = 0;
      normalizePosition();
    }
  };

  const requestAnimation = () => {
    if (!frameId && !panel.hidden && !reducedMotion()) {
      previousFrameTime = 0;
      frameId = requestAnimationFrame(animate);
    }
  };

  const moveTo = (target) => {
    velocity = 0;
    inputUntil = 0;
    dragging = false;
    dragTarget = scrollPosition;
    snapTarget = target;
    if (reducedMotion()) {
      stopAnimation();
      scrollPosition = target;
      snapTarget = null;
      renderMenu();
      normalizePosition();
    } else {
      requestAnimation();
    }
  };

  const moveToLink = (index) => {
    let distance = index - modulo(scrollPosition, itemCount);
    if (distance > itemCount / 2) distance -= itemCount;
    if (distance < -itemCount / 2) distance += itemCount;
    moveTo(scrollPosition + distance);
  };

  const moveBy = (direction) => {
    const base = snapTarget === null ? Math.round(scrollPosition) : snapTarget;
    const target = base + direction;
    moveTo(target);
    const nextIndex = modulo(Math.round(target), itemCount);
    programmaticFocus = true;
    links[nextIndex].focus({ preventScroll: true });
    programmaticFocus = false;
  };

  const applyWheel = (event) => {
    let delta = event.deltaY;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) delta *= 16;
    if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) delta *= window.innerHeight;
    const deltaInItems = delta / itemSpacing;
    if (!deltaInItems) return;

    if (reducedMotion()) {
      stopAnimation();
      scrollPosition = Math.round(scrollPosition + deltaInItems);
      velocity = 0;
      snapTarget = null;
      renderMenu();
      normalizePosition();
      return;
    }

    const impulse = Math.sign(deltaInItems) * Math.pow(Math.abs(deltaInItems), 0.8) * 4.2;
    velocity = clamp(velocity + impulse, -12, 12);
    snapTarget = null;
    inputUntil = performance.now() + 110;
    requestAnimation();
  };

  const restorePage = () => {
    for (const [element, wasInert] of previousInert) element.inert = wasInert;
    previousInert.clear();
  };

  const finishClose = () => {
    panel.hidden = true;
    panel.inert = false;
    panel.classList.remove("is-open", "is-closing", "is-hovering");
    panel.removeAttribute("aria-modal");
    panel.setAttribute("aria-label", "Mobile navigation");
    panel.removeAttribute("role");
    document.body.classList.remove("menu-open");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Open navigation");
    restorePage();
    toggle.focus();
  };

  const closeMenu = () => {
    if (panel.hidden || panel.classList.contains("is-closing")) return;
    stopAnimation();
    velocity = 0;
    snapTarget = null;
    inputUntil = 0;
    dragging = false;
    panel.classList.remove("is-open", "is-hovering");
    panel.classList.add("is-closing");
    panel.setAttribute("aria-hidden", "true");
    panel.inert = true;
    const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280;
    if (!duration) {
      finishClose();
      return;
    }
    window.clearTimeout(closingTimer);
    closingTimer = window.setTimeout(finishClose, duration);
  };

  toggle.addEventListener("click", () => {
    if (!panel.hidden) {
      closeMenu();
      return;
    }
    window.clearTimeout(closingTimer);
    scrollPosition = Math.round(scrollPosition);
    velocity = 0;
    snapTarget = null;
    dragging = false;
    pageElements.forEach((element) => {
      previousInert.set(element, element.inert);
      element.inert = true;
    });
    panel.hidden = false;
    panel.inert = false;
    panel.removeAttribute("aria-hidden");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Site navigation");
    document.body.classList.add("menu-open");
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-label", "Close navigation");
    measureSpacing();
    renderMenu();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      panel.classList.add("is-open");
    } else {
      requestAnimationFrame(() => panel.classList.add("is-open"));
    }
    programmaticFocus = true;
    links[activeIndex].focus({ preventScroll: true });
    programmaticFocus = false;
  });

  close?.addEventListener("click", closeMenu);

  links.forEach((link) => {
    link.addEventListener("focus", () => {
      if (!programmaticFocus) moveToLink(Number(link.dataset.menuIndex));
    });
    link.addEventListener("click", (event) => {
      if (suppressClick) {
        event.preventDefault();
        suppressClick = false;
        window.clearTimeout(clickSuppressTimer);
        return;
      }
      closeMenu();
    });
  });

  panel.addEventListener("pointermove", (event) => {
    const link = event.target.closest(".scroll-menu__link");
    panel.classList.toggle("is-hovering", event.pointerType === "mouse" && Boolean(link));
    if (!dragging || event.pointerType === "mouse") return;

    const time = performance.now();
    const elapsed = (time - lastPointerTime) / 1000;
    const deltaInItems = (lastPointerY - event.clientY) / itemSpacing;
    dragDistance = Math.max(dragDistance, Math.abs(dragStartY - event.clientY));
    dragTarget = dragStartPosition + (dragStartY - event.clientY) / itemSpacing;
    if (elapsed > 0) {
      velocity = clamp(velocity * 0.65 + (deltaInItems / elapsed) * 0.35, -12, 12);
    }
    lastPointerY = event.clientY;
    lastPointerTime = time;
    if (reducedMotion()) {
      scrollPosition = dragTarget;
      renderMenu();
    } else {
      requestAnimation();
    }
  });
  panel.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" ||
        (event.target instanceof Element && event.target.closest("button"))) return;
    dragging = true;
    dragStartY = event.clientY;
    dragStartPosition = scrollPosition;
    dragTarget = scrollPosition;
    lastPointerY = event.clientY;
    lastPointerTime = performance.now();
    dragDistance = 0;
    velocity = 0;
    inputUntil = 0;
    snapTarget = null;
  });
  panel.addEventListener("pointerup", (event) => {
    if (!dragging) return;
    dragging = false;
    scrollPosition = dragTarget;
    if (dragDistance > 36) {
      suppressClick = true;
      window.clearTimeout(clickSuppressTimer);
      clickSuppressTimer = window.setTimeout(() => { suppressClick = false; }, 400);
    }
    if (reducedMotion()) {
      scrollPosition = Math.round(scrollPosition);
      velocity = 0;
      renderMenu();
      normalizePosition();
      return;
    }
    inputUntil = performance.now() + 60;
    requestAnimation();
  });
  panel.addEventListener("pointercancel", () => {
    if (!dragging) return;
    dragging = false;
    velocity = 0;
    inputUntil = 0;
    moveTo(Math.round(scrollPosition));
  });

  panel.addEventListener("wheel", (event) => {
    if (panel.hidden || panel.classList.contains("is-closing")) return;
    event.preventDefault();
    applyWheel(event);
  }, { passive: false });

  document.addEventListener("keydown", (event) => {
    if (panel.hidden || panel.classList.contains("is-closing")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "PageDown" ||
        (event.key === " " && !event.shiftKey)) {
      event.preventDefault();
      moveBy(1);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "PageUp" ||
        (event.key === " " && event.shiftKey)) {
      event.preventDefault();
      moveBy(-1);
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...panel.querySelectorAll("a[href], button:not([disabled])")];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  });

  panel.addEventListener("pointerleave", () => {
    panel.classList.remove("is-hovering");
  });

  window.addEventListener("resize", () => {
    if (panel.hidden) return;
    measureSpacing();
    renderMenu();
  });

  renderMenu();
}

function initHeroVideo() {
  const video = document.querySelector("#hero-video");
  const toggle = document.querySelector("#hero-motion-toggle");
  if (!video || !toggle) return;
  const isMobile = matchMedia("(max-width: 700px)").matches;
  const poster = imageSource(isMobile
    ? video.dataset.mobilePosterSrc || video.dataset.posterSrc
    : video.dataset.posterSrc);
  const posterImage = document.querySelector("#hero-poster");
  if (poster) {
    video.poster = poster;
    if (posterImage) posterImage.src = poster;
  }
  const source = isMobile
    ? video.dataset.mobileSrc || video.dataset.desktopSrc
    : video.dataset.desktopSrc;
  if (!source) return;

  const videoSource = imageSource(source);
  if (!videoSource) return;
  const setVideoControl = (playing) => {
    toggle.querySelector("i").classList.toggle("fa-play", !playing);
    toggle.querySelector("i").classList.toggle("fa-pause", playing);
    toggle.querySelector("span").textContent = playing ? "Pause video" : "Play video";
  };
  video.src = videoSource;
  toggle.hidden = false;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  if (!reducedMotion.matches) {
    video.autoplay = true;
    video.play().catch(() => {
      setVideoControl(false);
    });
  } else {
    setVideoControl(false);
  }
  toggle.addEventListener("click", async () => {
    if (video.paused) {
      try {
        await video.play();
        setVideoControl(true);
      } catch {
        setVideoControl(false);
        announce("The hero video could not be played.");
      }
    } else {
      video.pause();
      setVideoControl(false);
    }
  });
  video.addEventListener("error", () => {
    video.hidden = true;
    toggle.hidden = true;
    announce("The hero video could not be loaded; showing the poster instead.");
  });
}

export function initPublicShell() {
  initRollingCtas();
  initMobileNavigation();
  initHeroVideo();
  initSaveButtons();
  window.addEventListener("storage", (event) => {
    if (event.key === "vcd:saved-outfits") {
      try {
        refreshSaveButtons();
      } catch (error) {
        announce(error.message || "Unable to read saved outfits.", "assertive");
      }
    }
  });
  window.addEventListener("vcd:saved-changed", () => {
    try {
      refreshSaveButtons();
    } catch (error) {
      announce(error.message || "Unable to read saved outfits.", "assertive");
    }
  });
  document.addEventListener("error", (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || image.dataset.fallbackApplied) return;
    image.dataset.fallbackApplied = "true";
    const placeholder = document.createElement("span");
    placeholder.className = "image-placeholder";
    placeholder.setAttribute("role", "img");
    placeholder.setAttribute("aria-label", `Image unavailable${image.alt ? `: ${image.alt}` : ""}`);
    placeholder.textContent = "Image unavailable";
    if (image.id === "gallery-image") {
      image.hidden = true;
      image.after(placeholder);
      image.addEventListener("load", () => {
        image.hidden = false;
        placeholder.remove();
        delete image.dataset.fallbackApplied;
      }, { once: true });
    } else {
      image.replaceWith(placeholder);
    }
  }, true);
}
