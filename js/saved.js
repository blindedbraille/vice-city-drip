import { getPublishedOutfits } from "./database.js";
import {
  announce,
  getSavedOutfitIds,
  initPublicShell,
  initSaveButtons,
  outfitCard,
  recordEntries
} from "./public-utils.mjs";

const list = document.querySelector("#saved-outfits");
const count = document.querySelector("#saved-count");
const notice = document.querySelector("#saved-notice");

let publishedOutfits = [];

initPublicShell();

function renderSaved() {
  let savedIds;
  try {
    savedIds = new Set(getSavedOutfitIds());
  } catch (error) {
    count.textContent = "Saved looks unavailable";
    list.innerHTML = '<p class="error-state">Saved outfits could not be read from this browser.</p>';
    announce(error.message || "Unable to read saved outfits.", "assertive");
    return;
  }
  const saved = publishedOutfits.filter((outfit) => savedIds.has(outfit.id));
  const unavailableCount = savedIds.size - saved.length;
  count.textContent = `${saved.length} ${saved.length === 1 ? "look" : "looks"}`;
  if (!saved.length) {
    list.innerHTML = '<p class="empty-state">No saved outfits yet. Explore the archive and bookmark the looks you want to keep.</p>';
  } else {
    list.innerHTML = saved.map((outfit) => outfitCard(outfit)).join("");
    initSaveButtons(list);
  }
  notice.textContent = unavailableCount > 0
    ? `${unavailableCount} saved look${unavailableCount === 1 ? "" : "s"} no longer appear because they are unpublished or unavailable.`
    : "Saved in this browser only. No account is needed.";
}

async function initialize() {
  try {
    const data = await getPublishedOutfits();
    publishedOutfits = recordEntries(data).filter((outfit) => outfit.published === true);
    renderSaved();
  } catch (error) {
    count.textContent = "Saved looks unavailable";
    list.innerHTML = `<p class="error-state">${error?.code === "PERMISSION_DENIED"
      ? "Firebase denied public access to published outfits."
      : "Published outfits could not be loaded. Please try again later."}</p>`;
  }
}

window.addEventListener("vcd:saved-changed", renderSaved);
window.addEventListener("storage", (event) => {
  if (event.key === "vcd:saved-outfits") renderSaved();
});

initialize();
