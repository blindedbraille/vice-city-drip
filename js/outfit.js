import { getAll, getPublishedOutfits } from "./database.js";
import { applyImageAdjustment, imageAdjustmentStyle } from "./image-adjustments.mjs";
import { outfitItemPrice } from "./outfit-pricing.mjs";
import {
  announce,
  escapeHtml,
  externalUrl,
  imageSource,
  initPublicShell,
  initSaveButtons,
  itemPriceLabel,
  money,
  outfitCard,
  priceBreakdown,
  recordEntries,
  relationshipIds,
  tagsOf
} from "./public-utils.mjs";

const detail = document.querySelector("#outfit-detail");
const relatedSection = document.querySelector("#related-section");
const relatedContainer = document.querySelector("#related-outfits");

initPublicShell();

function selectedItems(ids, records, field, outfit) {
  return relationshipIds(ids).map((id) => records[id]
    ? { ...records[id], id: records[id].id || id, price: outfitItemPrice(records[id], id, field, outfit) }
    : { id, name: "Item unavailable", price: outfitItemPrice(null, id, field, outfit), image: "" });
}

function imageMarkup(value, alt, className = "", adjustment = null) {
  const src = imageSource(value);
  return src
    ? `<img class="public-image ${className}" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" style="${imageAdjustmentStyle(adjustment)}" loading="lazy" width="800" height="1000">`
    : `<span class="image-placeholder ${className}" role="img" aria-label="Image unavailable${alt ? `: ${escapeHtml(alt)}` : ""}">Image unavailable</span>`;
}

function componentItem(item, detailText = "") {
  return `
    <article class="component-item">
      <div class="component-item__image">${imageMarkup(item.image, item.name || "Customization item", "", item)}</div>
      <div>
        <h3>${escapeHtml(item.name || "Unnamed item")}</h3>
        ${detailText ? `<p>${escapeHtml(detailText)}</p>` : ""}
      </div>
      <span class="component-item__price">${escapeHtml(itemPriceLabel(item))}</span>
    </article>`;
}

function componentAccordion(title, items, itemText, prices) {
  if (!items.length) return "";
  const iconByTitle = {
    "Clothing & accessories": "fa-shirt",
    "Hair & facial grooming": "fa-scissors",
    Makeup: "fa-wand-magic-sparkles",
    Tattoos: "fa-pen-nib"
  };
  const subtotal = prices.complete ? money(prices.value) : `Incomplete · known ${money(prices.knownValue)}`;
  return `
    <details>
      <summary>
        <i class="fa-solid ${iconByTitle[title] || "fa-shirt"} component-summary-icon" aria-hidden="true"></i>
        <span>${escapeHtml(title)}</span>
        <span class="component-summary-total">${escapeHtml(subtotal)}</span>
        <i class="fa-solid fa-chevron-down component-summary-chevron" aria-hidden="true"></i>
      </summary>
      <div class="component-list">${items.map((item) => componentItem(item, itemText(item))).join("")}</div>
    </details>`;
}

function relationNames(ids, records) {
  return relationshipIds(ids)
    .map((id) => records[id]?.name)
    .filter(Boolean);
}

function totalLabel(prices) {
  return prices.total.complete
    ? money(prices.total.value)
    : `Incomplete · known ${money(prices.total.knownValue)}`;
}

function priceBreakdownMarkup(prices) {
  const lines = [
    ["Clothing", prices.clothing],
    ["Hair & grooming", prices.hair],
    ["Makeup", prices.makeup],
    ["Tattoos", prices.tattoo]
  ];
  return `
    <section class="price-breakdown" aria-labelledby="price-breakdown-title">
      <h2 id="price-breakdown-title">In-game cost</h2>
      <dl>
        ${lines.map(([label, subtotal]) => `
          <dt>${label}</dt>
          <dd>${escapeHtml(subtotal.complete ? money(subtotal.value) : `Incomplete · known ${money(subtotal.knownValue)}`)}</dd>
        `).join("")}
        <dt class="price-breakdown__total">Total</dt>
        <dd class="price-breakdown__total">${escapeHtml(totalLabel(prices))}</dd>
      </dl>
    </section>`;
}

function scoreRelated(current, candidates) {
  const currentCategories = new Set(relationshipIds(current.category_ids));
  const currentTags = new Set(tagsOf(current.tags).map((tag) => tag.toLocaleLowerCase()));
  return candidates
    .filter((candidate) => candidate.id !== current.id && candidate.published === true)
    .map((candidate) => {
      const categories = relationshipIds(candidate.category_ids);
      const tags = tagsOf(candidate.tags).map((tag) => tag.toLocaleLowerCase());
      const score = categories.filter((id) => currentCategories.has(id)).length * 3 +
        tags.filter((tag) => currentTags.has(tag)).length * 2 +
        (candidate.character && candidate.character === current.character ? 1 : 0);
      return { candidate, score };
    })
    .sort((a, b) => b.score - a.score ||
      (b.candidate.created_at || 0) - (a.candidate.created_at || 0))
    .slice(0, 4)
    .map(({ candidate }) => candidate);
}

function bindGallery(images, outfitName) {
  const mainImage = detail.querySelector("#gallery-image");
  const count = detail.querySelector("#gallery-count");
  const buttons = [...detail.querySelectorAll("[data-gallery-index]")];
  if (!mainImage || !images.length) return;
  let current = 0;
  const showImage = (index) => {
    current = (index + images.length) % images.length;
    mainImage.src = images[current].source;
    applyImageAdjustment(mainImage, images[current].adjustment);
    mainImage.alt = `${outfitName}${current ? `, image ${current + 1}` : ""}`;
    count.textContent = `${current + 1} / ${images.length}`;
    buttons.forEach((button, buttonIndex) => {
      button.setAttribute("aria-current", String(buttonIndex === current));
    });
  };
  buttons.forEach((button, index) => {
    button.addEventListener("click", () => showImage(index));
  });
  detail.querySelector("#gallery-previous")?.addEventListener("click", () => showImage(current - 1));
  detail.querySelector("#gallery-next")?.addEventListener("click", () => showImage(current + 1));
  if (images.length < 2) {
    detail.querySelector(".gallery-controls")?.setAttribute("hidden", "");
    detail.querySelector(".gallery-thumbnails")?.setAttribute("hidden", "");
  }
}

async function loadOutfit() {
  const id = new URLSearchParams(location.search).get("id");
  if (!id) {
    detail.innerHTML = '<p class="error-state">Outfit ID is missing.</p>';
    return;
  }

  try {
    const published = await getPublishedOutfits();
    const outfitData = published?.[id];
    if (!outfitData || outfitData.published !== true) {
      detail.innerHTML = '<p class="error-state">This outfit is unavailable or has not been published.</p>';
      document.title = "Outfit unavailable — Vice City Drip";
      return;
    }
    const outfit = { ...outfitData, id: outfitData.id || id };
    const [clothing, hairstyles, categories, allOutfits] = await Promise.all([
      getAll("clothing"),
      getAll("hairstyles"),
      getAll("categories"),
      getPublishedOutfits()
    ]);

    let tattoos = {};
    let tattooAccessError = null;
    if (relationshipIds(outfit.tattoo_ids).length) {
      try {
        tattoos = await getAll("tattoos");
      } catch (error) {
        tattooAccessError = error;
      }
    }

    const clothingItems = selectedItems(outfit.clothing_ids, clothing, "clothing_ids", outfit);
    const groomingItems = selectedItems(outfit.hairstyle_ids, hairstyles, "hairstyle_ids", outfit);
    const hairItems = groomingItems.filter((item) => item.type !== "Makeup");
    const makeupItems = groomingItems.filter((item) => item.type === "Makeup");
    const tattooItems = selectedItems(outfit.tattoo_ids, tattoos, "tattoo_ids", outfit);
    const prices = priceBreakdown(outfit, clothing, hairstyles, tattoos);
    const collectionNames = relationNames(outfit.category_ids, categories);
    const galleryValues = outfit.gallery_images && typeof outfit.gallery_images === "object"
      ? Object.entries(outfit.gallery_images) : [];
    const gallery = [
      { source: imageSource(outfit.image), adjustment: outfit },
      ...galleryValues.map(([index, value]) => ({
        source: imageSource(value), adjustment: outfit.gallery_image_adjustments?.[index] || {}
      }))
    ].filter((entry) => entry.source);
    const firstImage = gallery[0]?.source || "";
    const tags = tagsOf(outfit.tags);
    const source = externalUrl(outfit.source_url);

    document.title = `${outfit.name || "Outfit"} — Vice City Drip`;
    detail.innerHTML = `
      <div class="outfit-detail-grid editorial-grid-12">
        <div class="outfit-gallery">
          <div class="outfit-gallery__main">
            ${firstImage
              ? `<img class="public-image" id="gallery-image" src="${escapeHtml(firstImage)}" alt="${escapeHtml(outfit.name || "Outfit")}" style="${imageAdjustmentStyle(gallery[0].adjustment)}" width="1200" height="1500" fetchpriority="high">`
              : '<span class="image-placeholder" role="img" aria-label="Image unavailable">Image unavailable</span>'}
            ${gallery.length ? `<span class="gallery-count" id="gallery-count">1 / ${gallery.length}</span>` : ""}
          </div>
          ${gallery.length > 1 ? `
            <div class="gallery-controls">
              <button id="gallery-previous" type="button" aria-label="Previous outfit image">
                <i class="fa-solid fa-arrow-left" aria-hidden="true"></i><span class="sr-only">Previous image</span>
              </button>
              <button id="gallery-next" type="button" aria-label="Next outfit image">
                <i class="fa-solid fa-arrow-right" aria-hidden="true"></i><span class="sr-only">Next image</span>
              </button>
            </div>
            <div class="gallery-thumbnails" aria-label="Outfit image gallery">
              ${gallery.map((image, index) => `
                <button class="gallery-thumbnail" type="button" data-gallery-index="${index}"
                  aria-label="Show image ${index + 1}" aria-current="${index === 0}">
                  ${imageMarkup(image.source, `${outfit.name || "Outfit"} thumbnail`, "", image.adjustment)}
                </button>
              `).join("")}
            </div>` : ""}
        </div>
        <div class="outfit-info">
          <p class="eyebrow">${escapeHtml(outfit.character || "Vice City")} / Outfit</p>
          <h1 class="outfit-info__title">${escapeHtml(outfit.name || "Untitled outfit")}</h1>
          <p class="outfit-info__price">Total in-game cost · ${escapeHtml(totalLabel(prices))}</p>
          ${outfit.description ? `<p class="outfit-info__description">${escapeHtml(outfit.description)}</p>` : ""}
          <dl class="outfit-facts">
            <dt>Character</dt><dd>${escapeHtml(outfit.character || "Not specified")}</dd>
            <dt>Collections</dt><dd>${escapeHtml(collectionNames.join(", ") || "Not specified")}</dd>
            ${outfit.creator ? `<dt>Creator</dt><dd>${escapeHtml(outfit.creator)}</dd>` : ""}
            ${outfit.attribution ? `<dt>Attribution</dt><dd>${escapeHtml(outfit.attribution)}</dd>` : ""}
          </dl>
          ${tags.length ? `<div class="outfit-tags" aria-label="Outfit tags">${tags.map((tag) => `<span class="outfit-tag">${escapeHtml(tag)}</span>`).join("")}</div>` : ""}
          <button class="save-primary cta-animated" type="button" data-save-id="${escapeHtml(outfit.id)}"
            aria-pressed="false" aria-label="Save ${escapeHtml(outfit.name || "outfit")}">
            <i class="fa-regular fa-bookmark" aria-hidden="true"></i>
            <span class="save-label">Save outfit</span>
          </button>
          ${source ? `<p class="outfit-source"><a href="${escapeHtml(source)}" target="_blank" rel="noopener noreferrer">Original source</a></p>` : ""}
          ${tattooAccessError
            ? `<p class="outfit-source" role="status">Tattoo details are unavailable because Firebase denied access. The archive rules may need administrator review.</p>`
            : ""}
          ${priceBreakdownMarkup(prices)}
          <section class="component-section" aria-label="Outfit customization">
            ${componentAccordion("Clothing & accessories", clothingItems, (item) =>
              [item.type, item.color].filter(Boolean).join(" · "), prices.clothing)}
            ${componentAccordion("Hair & facial grooming", hairItems, (item) => item.type || "", prices.hair)}
            ${componentAccordion("Makeup", makeupItems, (item) => item.type || "Makeup", prices.makeup)}
            ${componentAccordion("Tattoos", tattooItems, (item) => item.type || "", prices.tattoo)}
          </section>
        </div>
      </div>`;

    bindGallery(gallery, outfit.name || "Outfit");
    initSaveButtons(detail);

    const related = scoreRelated(outfit, recordEntries(allOutfits));
    if (related.length) {
      relatedContainer.innerHTML = related.map((item) => outfitCard(item)).join("");
      relatedSection.hidden = false;
      initSaveButtons(relatedContainer);
    }
  } catch (error) {
    detail.innerHTML = `<p class="error-state">${error?.code === "PERMISSION_DENIED"
      ? "Firebase denied access to outfit details."
      : "This outfit could not be loaded. Please try again later."}</p>`;
    announce(error.message || "Unable to load outfit data.", "assertive");
  }
}

loadOutfit();
