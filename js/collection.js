import { getAll, getPublishedOutfits } from "./database.js";
import {
  escapeHtml,
  initPublicShell,
  initSaveButtons,
  outfitCard,
  filterPublishedOutfits,
  recordEntries,
  tagsOf
} from "./public-utils.mjs";

const list = document.querySelector("#outfit-list");
const searchForm = document.querySelector("#archive-search");
const searchInput = document.querySelector("#search");
const characterFilter = document.querySelector("#character-filter");
const categoryFilter = document.querySelector("#category-filter");
const styleFilter = document.querySelector("#style-filter");
const minPrice = document.querySelector("#price-min");
const maxPrice = document.querySelector("#price-max");
const sortInput = document.querySelector("#sort");
const count = document.querySelector("#outfit-count");
const note = document.querySelector("#archive-note");
const filterDialog = document.querySelector("#filter-dialog");
const filterForm = document.querySelector("#filter-form");
const loadMore = document.querySelector("#archive-load-more");

let outfits = [];
let categories = {};
let visibleLimit = 48;

initPublicShell();

function isPriceRangeActive() {
  return minPrice.value !== "" || maxPrice.value !== "";
}

function activeFilterCount() {
  return [
    characterFilter.value,
    categoryFilter.value,
    styleFilter.value,
    minPrice.value,
    maxPrice.value
  ].filter(Boolean).length;
}

function updateFilterCount() {
  const active = activeFilterCount();
  document.querySelector("#active-filter-count").textContent = active ? `(${active})` : "";
}

function render() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const character = characterFilter.value;
  const categoryId = categoryFilter.value;
  const style = styleFilter.value.toLocaleLowerCase();
  const hasPriceRange = isPriceRangeActive();
  const low = minPrice.value === "" ? null : Number(minPrice.value);
  const high = maxPrice.value === "" ? null : Number(maxPrice.value);
  const { results, excludedIncomplete } = filterPublishedOutfits(outfits, {
    query,
    character,
    categoryId,
    style,
    minPrice: low,
    maxPrice: high,
    sort: sortInput.value
  }, categories);

  count.textContent = `${results.length} ${results.length === 1 ? "look" : "looks"}`;
  if (hasPriceRange && excludedIncomplete) {
    note.textContent = `${excludedIncomplete} look${excludedIncomplete === 1 ? "" : "s"} with incomplete prices excluded from this price range.`;
  } else {
    note.textContent = "";
  }
  const visible = results.slice(0, visibleLimit);
  list.innerHTML = visible.length
    ? visible.map((outfit) => outfitCard(outfit, { categories })).join("")
    : '<p class="empty-state">No published looks match these filters.</p>';
  initSaveButtons(list);
  loadMore.hidden = results.length <= visible.length;
  loadMore.textContent = `Load more looks (${Math.min(visibleLimit, results.length - visible.length)} remaining)`;
  updateFilterCount();
}

function populateFilters() {
  const categoryOptions = Object.entries(categories)
    .map(([id, category]) => `<option value="${escapeHtml(id)}">${escapeHtml(category.name || "Untitled collection")}</option>`)
    .join("");
  categoryFilter.innerHTML = '<option value="">All collections</option>' + categoryOptions;
  const styles = [...new Set(outfits.flatMap((outfit) => tagsOf(outfit.tags)))].sort((a, b) => a.localeCompare(b));
  styleFilter.innerHTML = '<option value="">All styles</option>' +
    styles.map((style) => `<option value="${escapeHtml(style)}">${escapeHtml(style)}</option>`).join("");
}

async function initialize() {
  try {
    const [outfitData, categoryData] = await Promise.all([
      getPublishedOutfits(),
      getAll("categories")
    ]);
    outfits = recordEntries(outfitData).filter((outfit) => outfit.published === true);
    categories = categoryData || {};
    populateFilters();

    const params = new URLSearchParams(location.search);
    searchInput.value = params.get("q") || "";
    if (params.get("category") && categories[params.get("category")]) {
      categoryFilter.value = params.get("category");
    }
    render();
  } catch (error) {
    count.textContent = "Archive unavailable";
    list.innerHTML = `<p class="error-state">${error?.code === "PERMISSION_DENIED"
      ? "Firebase denied public access to the published archive."
      : "Published outfits could not be loaded. Please try again later."}</p>`;
  }
}

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  visibleLimit = 48;
  render();
});
searchInput.addEventListener("input", () => {
  visibleLimit = 48;
  render();
});
sortInput.addEventListener("change", render);

document.querySelectorAll(".grid-control").forEach((button) => {
  button.addEventListener("click", () => {
    const columns = button.dataset.columns;
    list.dataset.columns = columns;
    document.querySelectorAll(".grid-control").forEach((control) => {
      control.setAttribute("aria-pressed", String(control === button));
    });
  });
});

document.querySelector("#filter-open").addEventListener("click", () => filterDialog.showModal());
document.querySelector("#filter-close").addEventListener("click", () => filterDialog.close());
const filterError = document.querySelector("#filter-error");
maxPrice.addEventListener("input", () => {
  maxPrice.removeAttribute("aria-invalid");
  filterError.hidden = true;
});
filterDialog.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    filterDialog.close();
  }
});
filterDialog.addEventListener("click", (event) => {
  if (event.target === filterDialog) filterDialog.close();
});
filterForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (minPrice.value && maxPrice.value && Number(maxPrice.value) < Number(minPrice.value)) {
    maxPrice.setAttribute("aria-invalid", "true");
    filterError.hidden = false;
    maxPrice.focus();
    return;
  }
  maxPrice.removeAttribute("aria-invalid");
  filterError.hidden = true;
  visibleLimit = 48;
  render();
  filterDialog.close();
});
document.querySelector("#filter-clear").addEventListener("click", () => {
  filterForm.reset();
  searchInput.value = "";
  visibleLimit = 48;
  render();
  characterFilter.focus();
});
loadMore.addEventListener("click", () => {
  visibleLimit += 48;
  render();
});

initialize();
