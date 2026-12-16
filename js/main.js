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
let timer = 0;
let animationFrame = 0;
let lastFrameTime = 0;
let position = 0;
let cycleWidth = 0;
let pausedByUser = false;
let pointerInside = false;
let focusInside = false;
let touching = false;
let interactionPauseUntil = 0;

initPublicShell();

function visibleCount() {
  if (matchMedia("(max-width: 700px)").matches) return 2;
  if (matchMedia("(max-width: 900px)").matches) return 3;
  return 4;
}

let carouselResizeFrame = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(carouselResizeFrame);
  carouselResizeFrame = requestAnimationFrame(() => {
    sizeCarousel();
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

function renderCarousel() {
  if (!outfits.length) {
    carouselState.hidden = false;
    carouselState.className = "empty-state";
    carouselState.textContent = "No published outfits yet. New looks will appear here when they are ready.";
    carousel.replaceChildren();
    carouselControls.hidden = true;
    return;
  }

  const group = document.createElement("div");
  group.className = "carousel-group";
  group.innerHTML = shuffle(outfits).map((outfit) => outfitCard(outfit)).join("");
  const clone = group.cloneNode(true);
  clone.classList.add("carousel-group--clone");
  clone.setAttribute("aria-hidden", "true");
  clone.querySelectorAll("a, button").forEach((element) => { element.tabIndex = -1; });
  carousel.replaceChildren(group, clone);
  initSaveButtons(carousel);
  carouselState.hidden = true;
  sizeCarousel();
}

function syncMotionPreference() {
  const pauseButton = document.querySelector("#carousel-pause");
  pauseButton.hidden = reducedMotion.matches || outfits.length <= visibleCount();
  const pauseIcon = pauseButton.querySelector("i");
  pauseIcon.classList.toggle("fa-play", pausedByUser);
  pauseIcon.classList.toggle("fa-pause", !pausedByUser);
  pauseButton.setAttribute("aria-label", `${pausedByUser ? "Play" : "Pause"} lookbook carousel`);
  pauseButton.querySelector("span").textContent = `${pausedByUser ? "Play" : "Pause"} lookbook carousel`;
  pauseButton.setAttribute("aria-pressed", String(pausedByUser));
}

function sizeCarousel() {
  const group = carousel.querySelector(".carousel-group");
  if (!group) return;
  const oldWidth = cycleWidth;
  const oldPosition = carousel.scrollLeft;
  const count = visibleCount();
  const gap = parseFloat(getComputedStyle(carousel).columnGap);
  carousel.style.setProperty("--carousel-card-width", `${(carousel.clientWidth - gap * (count - 1)) / count}px`);
  const looping = outfits.length > count;
  carousel.classList.toggle("is-looping", looping);
  cycleWidth = looping ? group.getBoundingClientRect().width + gap : 0;
  position = oldWidth && cycleWidth ? (oldPosition / oldWidth) * cycleWidth : 0;
  carousel.scrollLeft = position;
  carouselControls.hidden = !looping;
  syncMotionPreference();
  scheduleCarousel();
}

function isPaused() {
  return pausedByUser || pointerInside || focusInside || touching || reducedMotion.matches;
}

function scheduleCarousel() {
  clearTimeout(timer);
  cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  lastFrameTime = 0;
  if (!cycleWidth || isPaused()) return;
  const remaining = interactionPauseUntil - Date.now();
  if (remaining > 0) {
    timer = setTimeout(scheduleCarousel, remaining);
    return;
  }
  position = carousel.scrollLeft % cycleWidth;
  animationFrame = requestAnimationFrame(animateCarousel);
}

function animateCarousel(time) {
  if (lastFrameTime) {
    position = (position + Math.min(time - lastFrameTime, 50) * 0.035) % cycleWidth;
    carousel.scrollLeft = position;
  }
  lastFrameTime = time;
  animationFrame = requestAnimationFrame(animateCarousel);
}

function pauseAfterInteraction() {
  interactionPauseUntil = Date.now() + 1500;
  scheduleCarousel();
}

function advance(direction) {
  if (!cycleWidth) return;
  const gap = parseFloat(getComputedStyle(carousel).columnGap);
  const distance = parseFloat(getComputedStyle(carousel).getPropertyValue("--carousel-card-width")) + gap;
  if (direction < 0 && carousel.scrollLeft < distance) carousel.scrollLeft += cycleWidth;
  if (direction > 0 && carousel.scrollLeft >= cycleWidth) carousel.scrollLeft -= cycleWidth;
  carousel.scrollBy({ left: direction * distance, behavior: reducedMotion.matches ? "auto" : "smooth" });
  pauseAfterInteraction();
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
    renderCarousel();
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
carouselRegion.addEventListener("pointerenter", (event) => {
  if (event.pointerType === "touch") return;
  pointerInside = true;
  scheduleCarousel();
});
carouselRegion.addEventListener("pointerleave", (event) => {
  if (event.pointerType === "touch") return;
  pointerInside = false;
  scheduleCarousel();
});
carouselRegion.addEventListener("focusin", (event) => {
  focusInside = event.target.matches(":focus-visible");
  scheduleCarousel();
});
carouselRegion.addEventListener("focusout", (event) => {
  if (!carouselRegion.contains(event.relatedTarget)) {
    focusInside = false;
    scheduleCarousel();
  }
});
carousel.addEventListener("touchstart", () => {
  touching = true;
  if (cycleWidth && carousel.scrollLeft < 1) carousel.scrollLeft += cycleWidth;
  scheduleCarousel();
}, { passive: true });
carousel.addEventListener("touchend", () => {
  touching = false;
  pauseAfterInteraction();
}, { passive: true });
carousel.addEventListener("touchcancel", () => {
  touching = false;
  pauseAfterInteraction();
}, { passive: true });
carousel.addEventListener("scroll", () => {
  if (!touching && Date.now() < interactionPauseUntil) {
    pauseAfterInteraction();
  }
}, { passive: true });
reducedMotion.addEventListener("change", () => {
  syncMotionPreference();
  scheduleCarousel();
});
syncMotionPreference();
initializeHome();
