import { getAll, getPublishedOutfits } from "./database.js";
import {
  announce,
  initPublicShell,
  initSaveButtons,
  outfitCard,
  recordEntries,
  relationshipIds,
  tagsOf
} from "./public-utils.mjs";

const form = document.querySelector("#search-form");
const input = document.querySelector("#search-query");
const resultsNode = document.querySelector("#search-results");
const notice = document.querySelector("#search-notice");
const moreButton = document.querySelector("#search-more");
const batchSize = 48;

let outfits = [];
let index = [];
let visibleLimit = batchSize;
let dataWarnings = [];
let searchReady = false;
let announceWhenReady = false;
let searchError = "";

initPublicShell();
input.value = new URLSearchParams(location.search).get("q") || "";

function relatedNames(ids, records) {
  return relationshipIds(ids).map((id) => records[id]?.name || "").filter(Boolean);
}

function makeSearchIndex(outfit, categories, clothing, hairstyles, tattoos) {
  const categoryNames = relatedNames(outfit.category_ids, categories);
  const componentNames = [
    ...relatedNames(outfit.clothing_ids, clothing),
    ...relatedNames(outfit.hairstyle_ids, hairstyles),
    ...relatedNames(outfit.tattoo_ids, tattoos)
  ];
  return [
    outfit.name,
    outfit.character,
    ...categoryNames,
    ...tagsOf(outfit.tags),
    ...componentNames
  ].join(" ").toLocaleLowerCase();
}

function render() {
  const query = input.value.trim().toLocaleLowerCase();
  const matches = outfits.filter((_, position) => !query || index[position].includes(query));
  const visible = matches.slice(0, visibleLimit);
  resultsNode.innerHTML = visible.length
    ? visible.map((outfit) => outfitCard(outfit)).join("")
    : '<p class="empty-state">No published outfits match that search. Try another name, character or style.</p>';
  initSaveButtons(resultsNode);
  moreButton.hidden = matches.length <= visible.length;
  moreButton.textContent = `Load more results (${Math.min(batchSize, matches.length - visible.length)} remaining)`;
  const warning = dataWarnings.length
    ? ` Some component names could not be included: ${dataWarnings.join(", ")}.`
    : "";
  notice.textContent = `${matches.length} published ${matches.length === 1 ? "look" : "looks"}${query ? ` matching “${input.value.trim()}”` : " in the archive"}.${warning}`;
}

async function optionalNode(node) {
  try {
    return await getAll(node);
  } catch {
    dataWarnings.push(node);
    return {};
  }
}

async function initialize() {
  try {
    const [published, categories, clothing, hairstyles] = await Promise.all([
      getPublishedOutfits(),
      optionalNode("categories"),
      optionalNode("clothing"),
      optionalNode("hairstyles")
    ]);
    const tattoos = await optionalNode("tattoos");
    outfits = recordEntries(published).filter((outfit) => outfit.published === true);
    index = outfits.map((outfit) => makeSearchIndex(outfit, categories, clothing, hairstyles, tattoos));
    render();
    searchReady = true;
    if (announceWhenReady) announce(notice.textContent);
  } catch (error) {
    notice.textContent = error?.code === "PERMISSION_DENIED"
      ? "Firebase denied public access to the published archive."
      : "Search is unavailable because the published archive could not be loaded.";
    searchError = notice.textContent;
    resultsNode.innerHTML = '<p class="error-state">Please try again later.</p>';
    announce(error.message || "Unable to load public search data.", "assertive");
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  visibleLimit = batchSize;
  const params = new URLSearchParams(location.search);
  if (input.value.trim()) params.set("q", input.value.trim());
  else params.delete("q");
  const queryString = params.toString();
  history.replaceState(null, "", `${location.pathname}${queryString ? `?${queryString}` : ""}`);
  if (searchReady) {
    render();
    announce(notice.textContent);
  } else if (searchError) {
    announce(searchError, "assertive");
  } else {
    announceWhenReady = true;
  }
});
input.addEventListener("input", () => {
  visibleLimit = batchSize;
  if (searchReady) render();
});
moreButton.addEventListener("click", () => {
  visibleLimit += batchSize;
  render();
});
initialize();
