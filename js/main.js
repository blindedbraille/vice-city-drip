import { getAll, getPublishedOutfits } from "./database.js";
import { initRollingCtas } from "./cta-roll.mjs";
import { imageAdjustmentStyle } from "./image-adjustments.mjs";
import {
  escapeHtml,
  initPublicShell,
  initSaveButtons,
  imageSource,
  outfitCard,
  recordEntries,
  featuredCollections
} from "./public-utils.mjs";

const carousel = document.querySelector("#outfit-carousel");
const carouselRegion = carousel.closest(".editorial-section");
const carouselState = document.querySelector("#carousel-state");
const carouselControls = document.querySelector("#carousel-controls");
const collectionsContainer = document.querySelector("#featured-collections");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let outfits = [];
let order = [];
let startIndex = 0;
let timer = 0;
let pausedByUser = reducedMotion.matches;
let pointerInside = false;
let focusInside = false;
let manualPauseUntil = 0;

initPublicShell();

function visibleCount() {
  if (matchMedia("(max-width: 700px)").matches) return 2;
  if (matchMedia("(max-width: 900px)").matches) return 3;
  return 4;
}

let carouselVisibleCount = visibleCount();
let carouselResizeFrame = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(carouselResizeFrame);
  carouselResizeFrame = requestAnimationFrame(() => {
    const count = visibleCount();
    if (count === carouselVisibleCount) return;
    carouselVisibleCount = count;
    renderCarousel();
    scheduleCarousel();
  });
}, { passive: true });

function shuffle(items) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled;
}

function carouselItems() {
  const count = Math.min(visibleCount(), order.length);
  if (startIndex + count > order.length) startIndex = 0;
  return order.slice(startIndex, startIndex + count).map((index) => outfits[index]);
}

function renderCarousel(animate = false) {
  if (!outfits.length) {
    carouselState.className = "empty-state";
    carouselState.textContent = "No published outfits yet. New looks will appear here when they are ready.";
    carousel.replaceChildren();
    carouselControls.hidden = true;
    syncMotionPreference();
    return;
  }

  const displayItems = carouselItems();
  carousel.innerHTML = displayItems.map((outfit) => outfitCard(outfit)).join("");
  if (animate) {
    carousel.classList.add("is-changing");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      carousel.classList.remove("is-changing");
    }));
  }
  initSaveButtons(carousel);
  carouselState.hidden = true;
  carouselControls.hidden = order.length <= displayItems.length;
  carousel.style.setProperty("--visible-count", String(displayItems.length));
  document.querySelector("#carousel-previous").disabled = order.length <= displayItems.length;
  document.querySelector("#carousel-next").disabled = order.length <= displayItems.length;
  syncMotionPreference();
}

function syncMotionPreference() {
  const pauseButton = document.querySelector("#carousel-pause");
  if (reducedMotion.matches) pausedByUser = true;
  pauseButton.hidden = reducedMotion.matches || outfits.length <= visibleCount();
  const pauseIcon = pauseButton.querySelector("i");
  pauseIcon.classList.toggle("fa-play", pausedByUser);
  pauseIcon.classList.toggle("fa-pause", !pausedByUser);
  pauseButton.setAttribute("aria-label", `${pausedByUser ? "Play" : "Pause"} lookbook carousel`);
  pauseButton.querySelector("span").textContent = `${pausedByUser ? "Play" : "Pause"} lookbook carousel`;
  pauseButton.setAttribute("aria-pressed", String(pausedByUser));
}

function startNewCycle() {
  order = shuffle(outfits.map((_, index) => index));
  startIndex = 0;
}

function advance(direction = 1) {
  if (order.length <= visibleCount()) return;
  if (direction > 0) {
    if (startIndex + visibleCount() >= order.length) startNewCycle();
    else startIndex += 1;
  } else if (startIndex > 0) {
    startIndex -= 1;
  } else {
    startNewCycle();
    startIndex = Math.max(0, order.length - visibleCount());
  }
  renderCarousel(true);
  manualPauseUntil = Date.now() + 4500;
  scheduleCarousel();
}

function isPaused() {
  return pausedByUser || pointerInside || focusInside || reducedMotion.matches;
}

function scheduleCarousel() {
  clearTimeout(timer);
  if (!outfits.length || order.length <= visibleCount() || isPaused()) return;
  const manualPause = manualPauseUntil - Date.now();
  if (manualPause > 0) {
    timer = setTimeout(scheduleCarousel, manualPause);
    return;
  }
  timer = setTimeout(() => {
    advance(1);
    scheduleCarousel();
  }, 5000);
}

function renderCollections(categories) {
  const featured = featuredCollections(categories);
  if (!featured.length) {
    collectionsContainer.innerHTML = '<p class="empty-state">No collections are currently featured.</p>';
    return;
  }
  collectionsContainer.innerHTML = featured.map((category) => {
    const source = imageSource(category.image);
    const image = source
      ? `<img class="public-image" src="${escapeHtml(source)}" alt="" style="${imageAdjustmentStyle(category)}" loading="lazy" width="1000" height="700">`
      : '<span class="image-placeholder" aria-hidden="true"></span>';
    return `
      <a class="collection-feature" href="collection.html?category=${encodeURIComponent(category.id)}">
        <div class="collection-feature__image">${image}</div>
        <div class="collection-feature__copy">
          <h3>${escapeHtml(category.name || "Untitled collection")}</h3>
          <p>${escapeHtml(category.description || "")}</p>
          <span class="collection-feature__action" data-roll-text>Explore collection <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></span>
        </div>
      </a>`;
  }).join("");
  initRollingCtas(collectionsContainer);
}

async function initializeHome() {
  try {
    outfits = recordEntries(await getPublishedOutfits())
      .filter((outfit) => outfit.published === true);
    startNewCycle();
    renderCarousel();
    scheduleCarousel();
  } catch (error) {
    carouselState.className = "error-state";
    carouselState.textContent = error?.code === "PERMISSION_DENIED"
      ? "Published outfits are currently unavailable because Firebase denied public access."
      : "Published outfits could not be loaded. Please try again later.";
    carousel.replaceChildren();
    carouselControls.hidden = true;
  }

  try {
    renderCollections(await getAll("categories"));
  } catch {
    collectionsContainer.innerHTML = '<p class="error-state">Collections could not be loaded.</p>';
  }
}

document.querySelector("#carousel-next").addEventListener("click", () => advance(1));
document.querySelector("#carousel-previous").addEventListener("click", () => advance(-1));
document.querySelector("#carousel-pause").addEventListener("click", () => {
  pausedByUser = !pausedByUser;
  syncMotionPreference();
  scheduleCarousel();
});
carouselRegion.addEventListener("pointerenter", () => {
  pointerInside = true;
  scheduleCarousel();
});
carouselRegion.addEventListener("pointerleave", () => {
  pointerInside = false;
  scheduleCarousel();
});
carouselRegion.addEventListener("focusin", () => {
  focusInside = true;
  scheduleCarousel();
});
carouselRegion.addEventListener("focusout", (event) => {
  if (!carouselRegion.contains(event.relatedTarget)) {
    focusInside = false;
    scheduleCarousel();
  }
});
carousel.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "touch") carousel.dataset.touchStart = String(event.clientX);
});
carousel.addEventListener("pointerup", (event) => {
  if (event.pointerType !== "touch" || !carousel.dataset.touchStart) return;
  const distance = event.clientX - Number(carousel.dataset.touchStart);
  delete carousel.dataset.touchStart;
  if (Math.abs(distance) > 40) advance(distance < 0 ? 1 : -1);
});
reducedMotion.addEventListener("change", () => {
  syncMotionPreference();
  scheduleCarousel();
});
window.addEventListener("resize", () => {
  renderCarousel();
  syncMotionPreference();
  scheduleCarousel();
});

syncMotionPreference();
initializeHome();
