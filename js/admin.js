import { observeAuth, isAdministrator, logout } from "./auth.js";
import {
  getAll,
  getRecord,
  createRecord,
  updateRecord,
  deleteRecord,
  canDeleteRecord,
  keyedIds,
  validateRelationships,
  writeRecordsBatch,
  updateStoreAssociationsBatch,
  RECORD_UPDATE_BATCH_SIZE
} from "./database.js";
import {
  IMPORT_NODES,
  IMPORT_BATCH_SIZE,
  analyzeImport,
  getImportSummary,
  selectImportEntries,
  getImportErrorLabel
} from "./importer.js";
import { calculateOutfitPrices, outfitItemPrice } from "./outfit-pricing.mjs";
import { imagePreviewSource } from "./image-paths.mjs";
import { initRollingCtas, setRollingCtaText } from "./cta-roll.mjs";
import { bindImageEditor } from "./image-editor.mjs";
import { imageAdjustmentStyle, normalizeImageAdjustment } from "./image-adjustments.mjs";
import { imageSource } from "./public-utils.mjs";

const content = document.querySelector("#cms-content");
const status = document.querySelector("#cms-status");
const logoutButton = document.querySelector("#logout-button");
const adminShell = document.querySelector("#admin-shell");
const mobileMenuButton = document.querySelector("#mobile-menu-button");
const deleteDialog = document.querySelector("#delete-dialog");
const deleteCancel = document.querySelector("#delete-cancel");
const deleteConfirm = document.querySelector("#delete-confirm");
const quickAddDialog = document.querySelector("#quick-add-dialog");
const quickAddContent = document.querySelector("#quick-add-content");
const outfitPreviewDialog = document.querySelector("#outfit-preview-dialog");
const editableNodes = ["outfits", "clothing", "hairstyles", "tattoos", "stores", "categories"];
let activeSection = "dashboard";
let recordsCache = {};
let outfitViewMode = "grid";
const optionalNodeErrors = new Map();
let storeAssignmentNode = "clothing";
let pendingDelete = null;
let importPlan = null;
let importFileJson = null;
let importPreviewPage = 0;
let importRunState = null;
let bulkStorePreview = null;
let bulkStoreRunState = null;

outfitPreviewDialog.querySelector("[data-preview-close]").addEventListener("click", () =>
  outfitPreviewDialog.close()
);

const sectionNodes = {
  outfits: "outfits",
  clothing: "clothing",
  hair_grooming: "hairstyles",
  tattoos: "tattoos",
  stores: "stores",
  collections: "categories"
};

function setStatus(message, type = "") {
  status.textContent = message;
  status.className = type ? type : "";
}

function isDatabasePermissionDenied(error) {
  const detail = `${String(error?.code || "")} ${String(error?.message || "")}`;
  return /PERMISSION_DENIED|permission denied/i.test(detail);
}

function getDatabaseErrorMessage(error, action, node = "") {
  const detail = `${String(error?.code || "")} ${String(error?.message || "")}`;
  node = error?.databaseNode || node;
  if (isDatabasePermissionDenied(error)) {
    const nodeLabel = node ? ` to ${node}` : "";
    const ruleNote = node === "tattoos"
      ? " The deployed rules may not include the local tattoos schema; an administrator must review any rules update."
      : " Check deployed Realtime Database read/write rules.";
    return `Firebase denied access${nodeLabel} while ${action}.${ruleNote}`;
  }
  if (/NETWORK|offline|unavailable/i.test(detail)) {
    return `A network error interrupted ${action}. Check the connection and try again.`;
  }
  return `Unable to complete ${action}. Check Firebase configuration and deployed database rules.`;
}

async function loadOptionalRecords(node) {
  try {
    await loadRecords(node);
    optionalNodeErrors.delete(node);
  } catch (error) {
    optionalNodeErrors.set(node, error);
  }
}

function showOptionalDataWarning(nodes, sectionLabel) {
  const unavailable = nodes.find((node) => optionalNodeErrors.has(node));
  if (!unavailable) return;
  const message = getDatabaseErrorMessage(
    optionalNodeErrors.get(unavailable),
    `loading optional ${unavailable} data for ${sectionLabel}`,
    unavailable
  );
  setStatus(`${sectionLabel} loaded with limited data. ${message}`, "error");
}

function setActiveNavigation(section) {
  document.querySelectorAll("[data-section]").forEach((button) => {
    if (button.dataset.section === section) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  });
  if (["stores", "store_assignments", "import_data"].includes(section)) {
    document.querySelector(".nav-secondary").open = true;
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function splitTags(value) {
  return value.split(",").map((tag) => tag.trim()).filter(Boolean);
}

function splitLines(value) {
  return value.split(/\n|,/).map((item) => item.trim()).filter(Boolean);
}

function options(records, selected = {}) {
  return Object.entries(records).map(([id, record]) => `
    <option value="${escapeHtml(id)}"${selected[id] ? " selected" : ""}>
      ${escapeHtml(record.name || record.username || id)}
    </option>`).join("");
}

function selectedRecordIds(value = {}) {
  if (Array.isArray(value)) return value.map(String);
  return Object.keys(value || {});
}

function getStoreKind(record) {
  if (record?.store_kind === "physical" || record?.store_kind === "internal") {
    return record.store_kind;
  }
  return record?.location_status === "verified" || record?.location_status === "unverified"
    ? "physical"
    : "internal";
}

function storePickerMarkup(fieldName, selected = {}, additionalIds = []) {
  const stores = recordsCache.stores || {};
  const selectedIds = new Set(selectedRecordIds(selected));
  const physicalStores = Object.entries(stores).filter(([, store]) => getStoreKind(store) === "physical");
  const internalStores = Object.entries(stores).filter(([, store]) => getStoreKind(store) === "internal");
  const missingIds = [...new Set([...selectedIds, ...additionalIds.map(String)])]
    .filter((id) => !stores[id]).map((id) => [
    id,
    { name: `Missing store record (${id})`, location_status: "unresolved" }
  ]);
  const renderGroup = (groupName, label, entries) => `
    <fieldset class="store-picker-group" data-store-group>
      <legend>${label}</legend>
      ${entries.length ? entries.map(([id, store]) => {
        const status = store.location_status || "unresolved";
        const metadata = [
          store.brand,
          store.district,
          store.source_id,
          `Location ${status}`
        ].filter(Boolean).join(" · ");
        return `<label class="store-picker-option" data-store-option>
          <input type="checkbox" name="${escapeHtml(fieldName)}" value="${escapeHtml(id)}"${selectedIds.has(id) ? " checked" : ""}>
          <span><strong>${escapeHtml(store.name || id)}</strong>
            <small>${escapeHtml(metadata || `${groupName} store`)}</small></span>
        </label>`;
      }).join("") : '<p class="empty-state">No matching records.</p>'}
    </fieldset>`;

  return `
    <div class="form-field full-width">
      <p class="store-picker-label">Stores</p>
      <div class="store-picker" data-store-picker>
      <label class="sr-only" for="${escapeHtml(fieldName)}-search">Search stores</label>
        <input id="${escapeHtml(fieldName)}-search" type="search" data-store-search placeholder="Search by name, brand, district or source ID">
        <div class="store-picker-groups">
          ${renderGroup("physical", "Physical stores", physicalStores)}
          ${renderGroup("internal", "Internal catalogue shops", internalStores)}
          ${missingIds.length ? renderGroup("missing", "Missing store records", missingIds) : ""}
        </div>
      </div>
    </div>`;
}

function bindStorePickerSearch(root) {
  const search = root.querySelector("[data-store-search]");
  if (!search) return;
  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    root.querySelectorAll("[data-store-group]").forEach((group) => {
      const options = [...group.querySelectorAll("[data-store-option]")];
      let matches = 0;
      options.forEach((option) => {
        option.hidden = !option.textContent.toLowerCase().includes(query);
        if (!option.hidden) matches += 1;
      });
      group.hidden = matches === 0;
    });
  });
}

function optionList(values, selected = "") {
  return values.map((value) => `
    <option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>
      ${escapeHtml(value)}
    </option>`).join("");
}

function selectField(label, name, values, selected = "") {
    const choices = selected && !values.includes(selected)
      ? [selected, ...values]
      : values;
    return `
      <div class="form-field">
        <label for="${name}">${label}</label>
        <select id="${name}" name="${name}">
          <option value="">Unknown</option>
          ${optionList(choices, selected)}
        </select>
      </div>`;
}

function recordSelectField(label, name, records, selected = {}, size = 5, fullWidth = false) {
  const selectedIds = keyedIds(selectedRecordIds(selected));
  return `
    <div class="form-field${fullWidth ? " full-width" : ""}">
      <label for="${name}">${label}</label>
      <select id="${name}" name="${name}" multiple size="${size}">${options(records, selectedIds)}</select>
    </div>`;
}

function formField(label, name, value = "", type = "text") {
  return `
      <div class="form-field">
        <label for="${name}">${label}</label>
        <input id="${name}" name="${name}" type="${type}" value="${escapeHtml(value)}"${type === "number" ? ' step="any"' : ""}>
      </div>`;
}

function checkboxField(label, name, checked) {
  return `
    <label>
      <input name="${name}" type="checkbox"${checked ? " checked" : ""}>
      ${label}
    </label>`;
}

function imagePreviewField(name, label, value = "", aspect = "") {
  return `
    <div class="form-field${aspect ? " full-width image-preview-field" : ""}">
      <label for="${name}">${label}</label>
      <input id="${name}" name="${name}" type="text" data-image-url
        placeholder="images/… or https://…" value="${escapeHtml(value)}">
      ${aspect ? `<div class="image-preview-frame" style="aspect-ratio:${aspect}">` : ""}
        <img id="${name}-preview" src="${escapeHtml(imagePreviewSource(value))}" alt="${escapeHtml(label)} preview"
          ${value ? "" : "hidden"}>
      ${aspect ? '</div><button class="secondary-button" type="button" data-adjust-image>Adjust Image</button><p class="image-adjust-feedback" data-image-feedback role="status"></p>' : ""}
    </div>`;
}

function relationPickerMarkup(field, node, selected) {
  const label = node === "clothing" ? "clothing items"
    : node === "tattoos" ? "tattoos" : "hair and grooming items";
  const types = valuesFromRecords(recordsCache[node] || {}, (item) => [item.type]);
  return `
    <div class="form-field full-width relation-picker" data-relation-node="${node}" data-relation-field="${field}">
      <label for="${field}-search">Search ${label}</label>
      <div class="picker-search-row">
        <input id="${field}-search" type="search" placeholder="Search by name, type or colour">
        ${node === "tattoos" ? "" : `<button class="secondary-button" type="button" data-quick-add="${node}">Quick add</button>`}
      </div>
      <div class="picker-filters">
        <label>Category <select data-picker-type><option value="">All categories</option>${optionList(types)}</select></label>
        <label>Character <select data-picker-character><option value="">All characters</option><option>Jason</option><option>Lucia</option></select></label>
      </div>
      <p class="picker-limit">Showing up to 40 matching items.</p>
      <div class="picker-results" id="${field}-results" role="group" aria-label="Available ${label}"></div>
      <h4>Selected ${label}</h4>
      <ul class="selected-records" id="${field}-selected"></ul>
    </div>`;
}

function bindImagePreview(form) {
  form.querySelectorAll("input[data-image-url]").forEach((input) => {
    const updatePreview = () => {
      const preview = document.querySelector(`#${input.name}-preview`);
      if (preview) {
        preview.hidden = !input.value;
        preview.alt = `${input.name} preview`;
        preview.onload = () => {
          preview.hidden = !input.value;
          preview.removeAttribute("data-invalid-image");
        };
        preview.onerror = () => {
          preview.hidden = true;
          preview.setAttribute("data-invalid-image", "true");
        };
        preview.src = imagePreviewSource(input.value);
      }
    };
    input.addEventListener("input", updatePreview);
    updatePreview();
  });

}

function bindGalleryEditor(form, record, imageEditor) {
  const values = record.gallery_images && typeof record.gallery_images === "object"
    ? Object.entries(record.gallery_images) : [];
  const entries = values.filter(([, source]) => typeof source === "string" && source.trim())
    .map(([index, source]) => ({
      source,
      adjustment: normalizeImageAdjustment(record.gallery_image_adjustments?.[index])
    }));
  const container = form.querySelector("#gallery-previews");
  const mainInput = form.querySelector("#image");
  const updatePreview = (row, entry) => {
    const input = row.querySelector("input");
    const image = row.querySelector("img");
    const feedback = row.querySelector("[data-gallery-error]");
    const source = imageSource(entry.source);
    input.setCustomValidity(source ? "Wait for the image to finish loading." : "Enter a valid image path or HTTP(S) URL.");
    feedback.textContent = source ? "Loading image..." : "Enter a valid image path or HTTP(S) URL.";
    image.hidden = !source;
    if (!source) return;
    image.onload = () => {
      if (image.getAttribute("src") !== source) return;
      input.setCustomValidity("");
      feedback.textContent = "";
      image.hidden = false;
    };
    image.onerror = () => {
      if (image.getAttribute("src") !== source) return;
      input.setCustomValidity("Unable to load this image. Check its path or URL.");
      feedback.textContent = "Unable to load this image. Check its path or URL.";
      image.hidden = true;
    };
    image.style.cssText = imageAdjustmentStyle(entry.adjustment);
    image.src = source;
  };
  const render = () => {
    container.innerHTML = entries.map((entry, index) => `
      <div class="gallery-editor__item" data-gallery-row="${index}">
        <div class="gallery-editor__preview"><img alt="Gallery image ${index + 1} preview"></div>
        <div class="gallery-editor__details">
          <label>Image ${index + 1} path or URL
            <input type="text" data-gallery-source value="${escapeHtml(entry.source)}" required>
          </label>
          <p data-gallery-error role="status"></p>
          <div class="gallery-editor__actions">
            <button type="button" class="secondary-button" data-gallery-action="adjust">Adjust Image</button>
            <button type="button" class="secondary-button" data-gallery-action="main">Set as Main Image</button>
            <button type="button" class="secondary-button" data-gallery-action="up"${index === 0 ? " disabled" : ""}>Move up</button>
            <button type="button" class="secondary-button" data-gallery-action="down"${index === entries.length - 1 ? " disabled" : ""}>Move down</button>
            <button type="button" class="secondary-button" data-gallery-action="remove">Remove</button>
          </div>
        </div>
      </div>`).join("");
    container.querySelectorAll("[data-gallery-row]").forEach((row) =>
      updatePreview(row, entries[Number(row.dataset.galleryRow)]));
  };
  container.addEventListener("input", (event) => {
    if (!event.target.matches("[data-gallery-source]")) return;
    const row = event.target.closest("[data-gallery-row]");
    const entry = entries[Number(row.dataset.galleryRow)];
    entry.source = event.target.value.trim();
    updatePreview(row, entry);
  });
  container.addEventListener("click", (event) => {
    const action = event.target.dataset.galleryAction;
    if (!action) return;
    const row = event.target.closest("[data-gallery-row]");
    const index = Number(row.dataset.galleryRow);
    const entry = entries[index];
    if (action === "adjust") {
      if (!row.querySelector("input").reportValidity()) return;
      imageEditor.open(entry.source, entry.adjustment, (adjustment) => {
        entry.adjustment = adjustment;
        updatePreview(row, entry);
        setStatus("Gallery adjustment applied. Select SAVE to save the outfit.");
      });
    } else if (action === "main") {
      if (!row.querySelector("input").reportValidity()) return;
      const previous = { source: mainInput.value.trim(), adjustment: imageEditor.value() };
      mainInput.value = entry.source;
      mainInput.dispatchEvent(new Event("input", { bubbles: true }));
      imageEditor.set(entry.adjustment);
      if (previous.source) entries[index] = previous;
      else entries.splice(index, 1);
      render();
    } else if (action === "remove") {
      entries.splice(index, 1);
      render();
    } else {
      const target = action === "up" ? index - 1 : index + 1;
      [entries[index], entries[target]] = [entries[target], entries[index]];
      render();
    }
  });
  form.querySelector("[data-gallery-add]").addEventListener("click", () => {
    entries.push({ source: "", adjustment: normalizeImageAdjustment() });
    render();
    container.querySelector("[data-gallery-row]:last-child input").focus();
  });
  render();
  return () => entries;
}

async function loadRecords(node) {
  if (!Object.prototype.hasOwnProperty.call(recordsCache, node)) {
    recordsCache[node] = await getAll(node);
  }
  return recordsCache[node];
}

async function refreshCache(nodes = editableNodes) {
  await Promise.all(nodes.map(async (node) => {
    try {
      await loadRecords(node);
    } catch (error) {
      if (error && typeof error === "object") {
        const annotatedError = new Error(error.message || "Database read failed.");
        annotatedError.code = error.code;
        annotatedError.databaseNode = node;
        throw annotatedError;
      }
      throw error;
    }
  }));
}

function outfitForm(record = {}) {
  const categories = recordsCache.categories || {};
  return `
    <div class="section-header">
      <div class="section-heading">
        <h1>${record.id ? "Edit outfit" : "Add outfit"}</h1>
        <p class="section-description">Build and publish a curated editorial look.</p>
      </div>
    </div>
    <form id="record-form">
      <section class="form-section">
        <h3>General information</h3>
        ${formField("Outfit name", "name", record.name)}
        <div class="form-field full-width">
          <label for="description">Editorial description</label>
          <textarea id="description" name="description">${escapeHtml(record.description || "")}</textarea>
        </div>
        <div class="form-field">
          <label for="character">Character</label>
          <select id="character" name="character" required>
            <option value="">Select a character</option>
            ${optionList(["Jason", "Lucia"], record.character)}
          </select>
        </div>
        ${recordSelectField("Fashion collections", "category_ids", categories, keyedIds(selectedRecordIds(record.category_ids)), 5, true)}
        ${formField("Tags (comma separated)", "tags", (record.tags || []).join(", "))}
      </section>
      <section class="form-section outfit-photography">
        <h3>Photography</h3>
        ${imagePreviewField("image", "Main image URL", record.image, "3 / 4")}
        <div class="form-field full-width">
          <h4>Gallery images</h4>
          <div id="gallery-previews" class="gallery-editor"></div>
          <button type="button" class="secondary-button" data-gallery-add>Add Image</button>
        </div>
      </section>
      <section class="form-section">
        <h3>Clothing</h3>
        <div class="form-field full-width">
          ${relationPickerMarkup("clothing_ids", "clothing", selectedRecordIds(record.clothing_ids))}
        </div>
        <h3>Hair, Grooming &amp; Makeup</h3>
        <div class="form-field full-width">
          ${relationPickerMarkup("hairstyle_ids", "hairstyles", selectedRecordIds(record.hairstyle_ids))}
        </div>
        <h3>Tattoos</h3>
        <div class="form-field full-width">
          ${relationPickerMarkup("tattoo_ids", "tattoos", selectedRecordIds(record.tattoo_ids))}
        </div>
      </section>
      <section class="outfit-component-summary" aria-label="Selected outfit components" aria-live="polite">
        <h3>Selected outfit components</h3>
        <p id="outfit-component-count">No clothing, grooming, makeup or tattoos selected.</p>
        <p id="outfit-component-price-status">Unknown prices will be marked incomplete, not counted as zero.</p>
        <ul id="outfit-component-list" class="component-summary-list"></ul>
      </section>
      <section class="pricing-summary" aria-label="Outfit pricing summary">
        <label class="pricing-mode">Pricing
          <select id="pricing-mode"><option value="automatic">Automatic Pricing</option><option value="manual"${record.pricing_mode === "manual" ? " selected" : ""}>Manual Pricing</option></select>
        </label>
        <p>Clothing cost<strong><span id="clothing-subtotal">$0.00</span></strong></p>
        <p>Hair &amp; grooming cost<strong><span id="hair-subtotal">$0.00</span></strong></p>
        <p>Makeup cost<strong><span id="makeup-subtotal">$0.00</span></strong></p>
        <p>Tattoo cost<strong><span id="tattoo-subtotal">$0.00</span></strong></p>
        <p class="total-price">Total outfit cost<strong><span id="total-outfit-price">$0.00</span></strong></p>
        <div class="pricing-overrides" hidden>
          ${[["clothing", "Clothing"], ["hair", "Hair & grooming"], ["makeup", "Makeup"], ["tattoo", "Tattoos"], ["total", "Total"]].map(([key, label]) => `
            <label>${label} override <input type="number" min="0" step="0.01" data-subtotal-override="${key}" aria-label="${label} price override"></label>`).join("")}
          <button type="button" class="secondary-button" data-reset-prices>Reset all prices</button>
        </div>
      </section>
      <section class="form-section">
        <h3>Publishing</h3>
        ${formField("Slug", "slug", record.slug)}
        ${formField("Creator name", "creator", record.creator)}
        ${formField("Attribution", "attribution", record.attribution)}
        ${formField("Original source URL", "source_url", record.source_url, "url")}
        <div class="publish-options">
          ${checkboxField("Featured", "featured", record.featured)}
        </div>
      </section>
      <p class="form-save-error" data-form-error role="alert" hidden></p>
      <div class="form-actions">
        <button class="secondary-button" type="button" data-action="preview">Preview outfit</button>
        <button class="cta-animated" type="submit" name="publish_state" value="draft">SAVE</button>
        <button class="cta-animated" type="submit" name="publish_state" value="published">Publish outfit</button>
        <button class="secondary-button" type="button" data-action="cancel">Cancel</button>
      </div>
    </form>`;
}

function genericForm(node, record = {}) {
  const fields = {
    clothing: `
      ${formField("Clothing name", "name", record.name)}
      ${imagePreviewField("image", "Image URL", record.image, "1 / 1")}
      ${selectField("Clothing type", "type", ["Tops", "Bottoms", "Shorts", "Outerwear", "Dresses", "Skirts", "One Pieces", "Footwear", "Accessories", "Other"], record.type)}
      ${formField("Colour", "color", record.color)}
      ${formField("Price (leave blank if unknown)", "price", record.price ?? "", "number")}
      ${formField("Available characters (comma separated)", "characters", (record.characters || []).join(", "))}
      ${storePickerMarkup("store_ids", record.store_ids)}
      ${formField("Tags (comma separated)", "tags", (record.tags || []).join(", "))}
      ${formField("Source ID", "source_id", record.source_id)}
      ${formField("Source URL", "source_url", record.source_url, "url")}`,
    hairstyles: `
      ${formField("Name", "name", record.name)}
      ${imagePreviewField("image", "Image URL", record.image, "1 / 1")}
      ${selectField("Grooming type", "type", ["Hairstyle", "Hair colour", "Facial hair", "Facial hair colour", "Makeup"], record.type)}
      ${formField("Price (leave blank if unknown)", "price", record.price ?? "", "number")}
      ${formField("Available characters (comma separated)", "characters", (record.characters || []).join(", "))}
      ${storePickerMarkup("store_ids", record.store_ids)}
      ${formField("Source ID", "source_id", record.source_id)}
      ${formField("Source URL", "source_url", record.source_url, "url")}`,
    tattoos: `
      ${formField("Tattoo name", "name", record.name)}
      ${imagePreviewField("image", "Image URL", record.image, "1 / 1")}
      ${formField("Type", "type", record.type)}
      ${formField("Body area", "body_area", record.body_area)}
      ${formField("Price (leave blank if unknown)", "price", record.price ?? "", "number")}
      ${formField("Available characters (comma separated)", "characters", (record.characters || []).join(", "))}
      ${storePickerMarkup("store_ids", record.store_ids)}
      ${formField("Source ID", "source_id", record.source_id)}
      ${formField("Source URL", "source_url", record.source_url, "url")}`,
    stores: `
      ${formField("Store name", "name", record.name)}
      ${formField("Brand", "brand", record.brand)}
      ${selectField("Store classification", "store_kind", ["physical", "internal"],
        record.store_kind || (record.id ? getStoreKind(record) : "physical"))}
      ${imagePreviewField("image", "Image URL", record.image)}
      ${formField("Store type", "type", record.type)}
      ${formField("Specialization", "specialization", record.specialization)}
      ${formField("District", "district", record.district)}
      ${formField("Region", "region", record.region)}
      ${formField("Map X", "map_x", record.map_x, "number")}
      ${formField("Map Y", "map_y", record.map_y, "number")}
      ${formField("Source ID", "source_id", record.source_id)}
      ${selectField("Location status", "location_status", ["unresolved", "unverified", "verified"], record.location_status || "unresolved")}`,
    categories: `
      ${formField("Category name", "name", record.name)}
      ${formField("Slug", "slug", record.slug)}
      <div class="form-field full-width">
        <label for="description">Description</label>
        <textarea id="description" name="description">${escapeHtml(record.description || "")}</textarea>
      </div>
      ${imagePreviewField("image", "Image URL", record.image, "4 / 3")}
      <div class="category-featured">${checkboxField("Featured", "featured", record.featured)}</div>
      ${formField("Display order", "display_order", record.display_order, "number")}`
  };
  const label = node.charAt(0).toUpperCase() + node.slice(1);
  return `
    <div class="section-header">
      <div class="section-heading">
        <h1>${record.id ? `Edit ${node.slice(0, -1)}` : `Add ${node.slice(0, -1)}`}</h1>
        <p class="section-description">Create or update ${node} records used throughout the catalogue.</p>
      </div>
    </div>
    <form id="record-form">
      <section class="form-section">
        <h3>${label} information</h3>
        ${fields[node]}
      </section>
      <p class="form-save-error" data-form-error role="alert" hidden></p>
      <div class="form-actions">
        <button class="cta-animated" type="submit">SAVE</button>
        <button class="secondary-button" type="button" data-action="cancel">Cancel</button>
      </div>
    </form>`;
}

function selectedValues(form, name) {
  if (form.querySelector(`input[type="checkbox"][name="${name}"]`)) {
    return keyedIds([...form.querySelectorAll(`input[type="checkbox"][name="${name}"]:checked`)]
      .map((input) => input.value));
  }
  const control = form.elements[name];
  return keyedIds(control ? [...control.selectedOptions].map((option) => option.value) : []);
}

function relationItemDetails(record, node) {
  const price = Number.isFinite(record.price) ? `$${record.price.toFixed(2)}` : "Price unknown";
  const details = [
    record.type || (node === "clothing" ? "Clothing type unknown" : "Grooming type unknown")
  ];
  if (node === "clothing") details.push(record.color || "Colour unknown");
  if (node === "tattoos") details.push(record.body_area || "Body area unknown");
  details.push(
    price,
    (record.characters || []).join(", ") || "Character availability unknown"
  );
  return details.join(" · ");
}

function relationItemMedia(record, label) {
  return `<span class="picker-thumbnail">
    ${record?.image
      ? `<img src="${escapeHtml(imagePreviewSource(record.image))}" alt="${escapeHtml(label)}" style="${imageAdjustmentStyle(record)}" loading="lazy"><span class="image-placeholder" hidden>No image</span>`
      : '<span class="image-placeholder">No image</span>'}
  </span>`;
}

function bindImageFallbacks(root) {
  root.querySelectorAll("img + .image-placeholder").forEach((placeholder) => {
    const image = placeholder.previousElementSibling;
    const update = (loaded) => {
      image.hidden = !loaded;
      placeholder.hidden = loaded;
    };
    image.addEventListener("load", () => update(true));
    image.addEventListener("error", () => update(false));
    if (image.complete) update(image.naturalWidth > 0);
  });
}

function renderRelationPicker(node, field, selected, onChange, pricing) {
  const wrapper = content.querySelector(`[data-relation-field="${field}"]`);
  if (!wrapper) return;
  const records = recordsCache[node] || {};
  const search = wrapper.querySelector("input[type=search]").value.trim().toLowerCase();
  const type = wrapper.querySelector("[data-picker-type]").value;
  const character = wrapper.querySelector("[data-picker-character]").value.toLowerCase();
  const matches = Object.entries(records)
    .filter(([, record]) => [record.name, record.type, record.color, record.body_area]
      .some((value) => String(value || "").toLowerCase().includes(search)) &&
      (!type || record.type === type) &&
      (!character || (Array.isArray(record.characters) && record.characters.some((value) =>
        String(value).trim().toLowerCase() === character))))
    .slice(0, 40);
  const results = wrapper.querySelector(".picker-results");

  results.innerHTML = matches.length
    ? matches.map(([id, record]) => `
        <label class="picker-option">
          <input type="checkbox" data-select-id="${escapeHtml(id)}"${selected.has(id) ? " checked" : ""}>
          ${relationItemMedia(record, record.name || "Unnamed item")}
          <span class="picker-option-copy"><strong>${escapeHtml(record.name || "Unnamed item")}</strong>
          <small>${escapeHtml(relationItemDetails(record, node))}</small></span>
        </label>`).join("")
    : '<p class="empty-state">No matching records.</p>';

  const selectedList = wrapper.querySelector(".selected-records");
  const selectedRecords = [...selected].map((id) => [id, records[id] || null]);
  selectedList.innerHTML = selectedRecords.length
    ? selectedRecords.map(([id, record]) => `
        <li>
          ${relationItemMedia(record, record?.name || `Missing item ${id}`)}
          <span><strong>${escapeHtml(record?.name || `Missing item ${id}`)}</strong>
          <small data-item-details>${escapeHtml(record ? relationItemDetails({
            ...record, price: outfitItemPrice(record, id, field, pricing)
          }, node) : "This relationship cannot be resolved.")}</small>
          ${pricing.pricing_mode === "manual" ? `<label data-price-editor hidden>Outfit price
            <input type="number" min="0" step="0.01" data-item-price="${escapeHtml(id)}"
              value="${escapeHtml(pricing.price_overrides[field]?.[id] ?? "")}" placeholder="Catalogue price"></label>` : ""}</span>
          ${pricing.pricing_mode === "manual" ? `<button class="secondary-button" type="button" data-edit-item-price="${escapeHtml(id)}" aria-label="Edit price for ${escapeHtml(record?.name || id)}">Edit Price</button>` : ""}
          ${pricing.pricing_mode === "manual" ? `<button class="secondary-button" type="button" data-reset-item-price="${escapeHtml(id)}" aria-label="Reset price for ${escapeHtml(record?.name || id)}">Reset price</button>` : ""}
          <button class="secondary-button" type="button" data-remove-id="${escapeHtml(id)}">Remove</button>
        </li>`).join("")
    : "<li>No items selected.</li>";

  bindImageFallbacks(wrapper);
  results.onchange = (event) => {
    const id = event.target.dataset.selectId;
    if (!id) return;
    if (event.target.checked) selected.add(id);
    else {
      selected.delete(id);
      if (pricing.price_overrides[field]) delete pricing.price_overrides[field][id];
    }
    renderRelationPicker(node, field, selected, onChange, pricing);
    onChange();
  };
  selectedList.onclick = (event) => {
    if (event.target.dataset.editItemPrice) {
      const editor = event.target.closest("li").querySelector("[data-price-editor]");
      editor.hidden = false;
      editor.querySelector("input").focus();
      return;
    }
    const resetId = event.target.dataset.resetItemPrice;
    if (resetId) {
      if (pricing.price_overrides[field]) delete pricing.price_overrides[field][resetId];
      renderRelationPicker(node, field, selected, onChange, pricing);
      onChange();
      return;
    }
    const id = event.target.dataset.removeId;
    if (!id) return;
    selected.delete(id);
    if (pricing.price_overrides[field]) delete pricing.price_overrides[field][id];
    renderRelationPicker(node, field, selected, onChange, pricing);
    onChange();
  };
  selectedList.oninput = (event) => {
    const input = event.target;
    const id = input.dataset.itemPrice;
    if (!id) return;
    pricing.price_overrides[field] ||= {};
    if (!input.validity.valid) return;
    if (input.value === "") delete pricing.price_overrides[field][id];
    else if (Number.isFinite(input.valueAsNumber)) pricing.price_overrides[field][id] = input.valueAsNumber;
    if (records[id]) {
      input.closest("li").querySelector("[data-item-details]").textContent = relationItemDetails({
        ...records[id], price: outfitItemPrice(records[id], id, field, pricing)
      }, node);
    }
    onChange();
  };
}

function renderOutfitPricing(form, selectedRelations, pricing = {}) {
  const prices = calculateOutfitPrices(
    selectedRelations,
    recordsCache.clothing,
    recordsCache.hairstyles,
    recordsCache.tattoos,
    pricing
  );
  const { clothing, hair, makeup, tattoo } = prices;
  const formatSubtotal = (value) => value.complete
    ? `$${value.value.toFixed(2)}`
    : value.knownCount
    ? `Incomplete · known items $${value.knownValue.toFixed(2)}`
      : "Incomplete · no known prices";
  form.querySelector("#clothing-subtotal").textContent = formatSubtotal(clothing);
  form.querySelector("#hair-subtotal").textContent = formatSubtotal(hair);
  form.querySelector("#makeup-subtotal").textContent = formatSubtotal(makeup);
  form.querySelector("#tattoo-subtotal").textContent = formatSubtotal(tattoo);
  form.querySelector("#total-outfit-price").textContent = prices.complete
    ? `$${prices.total.value.toFixed(2)}`
    : "Incomplete · one or more prices unknown";
  [["clothing", clothing], ["hair", hair], ["makeup", makeup], ["tattoo", tattoo]].forEach(([name, value]) => {
    form.querySelector(`#${name}-subtotal`).classList.toggle("price-incomplete", !value.complete);
  });
  form.querySelector("#total-outfit-price").classList.toggle("price-incomplete", !prices.complete);
  const makeupIds = [...selectedRelations.hairstyle_ids].filter((id) =>
    recordsCache.hairstyles[id]?.type === "Makeup");
  const groomingIds = [...selectedRelations.hairstyle_ids].filter((id) =>
    recordsCache.hairstyles[id]?.type !== "Makeup");
  form.querySelector("#outfit-component-count").textContent =
    `${selectedRelations.clothing_ids.size} clothing item${selectedRelations.clothing_ids.size === 1 ? "" : "s"} · ` +
    `${groomingIds.length} hair and grooming item${groomingIds.length === 1 ? "" : "s"} · ` +
    `${makeupIds.length} makeup item${makeupIds.length === 1 ? "" : "s"} · ` +
    `${selectedRelations.tattoo_ids.size} tattoo${selectedRelations.tattoo_ids.size === 1 ? "" : "s"} selected.`;
  const components = [
    ["Clothing", selectedRelations.clothing_ids, recordsCache.clothing],
    ["Hair & grooming", new Set(groomingIds), recordsCache.hairstyles],
    ["Makeup", new Set(makeupIds), recordsCache.hairstyles],
    ["Tattoo", selectedRelations.tattoo_ids, recordsCache.tattoos]
  ];
  const missingPrices = components.some(([label, ids, records]) => [...ids].some((id) =>
    outfitItemPrice(records?.[id], id,
      label === "Clothing" ? "clothing_ids" : label === "Tattoo" ? "tattoo_ids" : "hairstyle_ids",
      pricing) === null));
  form.querySelector("#outfit-component-price-status").textContent = missingPrices
    ? "At least one component price is unknown. Explicit subtotal or total overrides may still be set."
    : "All selected component prices are known.";
  form.querySelector("#outfit-component-list").innerHTML = components.flatMap(
    ([label, ids, records]) => [...ids].map((id) => {
      const item = records?.[id];
      const field = label === "Clothing" ? "clothing_ids" : label === "Tattoo" ? "tattoo_ids" : "hairstyle_ids";
      const amount = outfitItemPrice(item, id, field, pricing);
      const price = amount !== null
        ? `$${amount.toFixed(2)}`
        : "Price unknown";
      return `<li><strong>${label}:</strong> ${escapeHtml(item?.name || `Missing item ${id}`)} · ${price}</li>`;
    })
  ).join("");
  return {
    clothingSubtotal: clothing.value,
    hairSubtotal: hair.value,
    makeupSubtotal: makeup.value,
    clothingComplete: clothing.complete,
    hairComplete: hair.complete,
    makeupComplete: makeup.complete,
    tattooSubtotal: tattoo.value,
    tattooComplete: tattoo.complete,
    complete: prices.complete,
    total: prices.total.value
  };
}

function renderOutfitPreview(form, selectedRelations, adjustment, pricingState, galleryEntries) {
  const fieldValue = (name) => String(new FormData(form).get(name) || "").trim();
  const name = fieldValue("name") || "Untitled outfit";
  const images = [
    { source: fieldValue("image"), adjustment },
    ...galleryEntries()
  ].filter((entry) => entry.source);
  const collectionNames = selectedRecordIds(selectedValues(form, "category_ids"))
    .map((id) => recordsCache.categories?.[id]?.name)
    .filter(Boolean);
  const tags = splitTags(fieldValue("tags"));
  const pricing = renderOutfitPricing(form, selectedRelations, pricingState);
  const makeupIds = [...selectedRelations.hairstyle_ids].filter((id) =>
    recordsCache.hairstyles[id]?.type === "Makeup");
  const groomingIds = [...selectedRelations.hairstyle_ids].filter((id) =>
    recordsCache.hairstyles[id]?.type !== "Makeup");
  const groups = [
    ["Clothing & accessories", selectedRelations.clothing_ids, recordsCache.clothing, pricing.clothingSubtotal, pricing.clothingComplete],
    ["Hair & facial grooming", new Set(groomingIds), recordsCache.hairstyles, pricing.hairSubtotal, pricing.hairComplete],
    ["Makeup", new Set(makeupIds), recordsCache.hairstyles, pricing.makeupSubtotal, pricing.makeupComplete],
    ["Tattoos", selectedRelations.tattoo_ids, recordsCache.tattoos, pricing.tattooSubtotal, pricing.tattooComplete]
  ];
  const componentCount = groups.reduce((total, [, ids]) => total + ids.size, 0);
  const hasManualTotal = pricingState.pricing_mode === "manual" &&
    (Number.isFinite(pricingState.price_overrides.total) ||
      Object.keys(pricingState.price_overrides.subtotals || {}).length > 0);
  const priceLabel = (ids, subtotal, complete) => ids.size === 0 && !subtotal
    ? "—"
    : complete ? `$${subtotal.toFixed(2)}` : "Incomplete";

  outfitPreviewDialog.querySelector("#outfit-preview-content").innerHTML = `
    <div class="outfit-preview">
      <div class="outfit-preview__gallery">
        ${images.length
          ? `<figure class="outfit-preview__main-image">
              <img src="${escapeHtml(imagePreviewSource(images[0].source))}" alt="${escapeHtml(name)}" style="${imageAdjustmentStyle(images[0].adjustment)}">
              <span class="image-placeholder" hidden>Image unavailable</span>
            </figure>
            ${images.length > 1 ? `<div class="outfit-preview__thumbnails">${images.slice(1).map((image, index) => `
              <div><img src="${escapeHtml(imagePreviewSource(image.source))}" alt="${escapeHtml(`${name} gallery image ${index + 2}`)}" style="${imageAdjustmentStyle(image.adjustment)}" loading="lazy">
                <span class="image-placeholder" hidden>Image unavailable</span></div>`).join("")}</div>` : ""}`
          : '<div class="image-placeholder outfit-preview__empty-image">Add a primary image URL to preview photography.</div>'}
      </div>
      <section class="outfit-preview__editorial">
        <p class="eyebrow">${escapeHtml(fieldValue("character") || "Character unspecified")} / Outfit</p>
        <h3>${escapeHtml(name)}</h3>
        <p class="outfit-preview__total">${componentCount === 0 && !hasManualTotal
          ? "No selected components"
          : pricing.complete
            ? `Total in-game cost · $${pricing.total.toFixed(2)}`
            : "Price incomplete · one or more items have unknown prices"}</p>
        <p class="outfit-preview__description">${escapeHtml(fieldValue("description") || "No editorial description added.")}</p>
        <dl class="outfit-preview__facts">
          <dt>Character</dt><dd>${escapeHtml(fieldValue("character") || "Not specified")}</dd>
          <dt>Collections</dt><dd>${escapeHtml(collectionNames.join(", ") || "None selected")}</dd>
          <dt>Creator</dt><dd>${escapeHtml(fieldValue("creator") || "Not specified")}</dd>
          <dt>Attribution</dt><dd>${escapeHtml(fieldValue("attribution") || "Not provided")}</dd>
        </dl>
        ${tags.length ? `<ul class="outfit-preview__tags">${tags.map((tag) => `<li>${escapeHtml(tag)}</li>`).join("")}</ul>` : ""}
        <dl class="outfit-preview__prices">
          ${groups.map(([label, ids, , subtotal, complete]) =>
            `<dt>${label}</dt><dd>${priceLabel(ids, subtotal, complete)}</dd>`
          ).join("")}
          <dt class="outfit-preview__price-total">Total</dt>
          <dd class="outfit-preview__price-total">${componentCount === 0 && !hasManualTotal ? "—" : pricing.complete
            ? `$${pricing.total.toFixed(2)}`
            : "Incomplete"}</dd>
        </dl>
        <p class="outfit-preview__note">Preview only. Nothing has been saved or published.</p>
      </section>
    </div>
    <section class="outfit-preview__components" aria-label="Selected outfit components">
      <h3>Selected components</h3>
      ${groups.map(([label, ids, records]) => `
        <div class="outfit-preview__component-group">
          <h4>${label}</h4>
          ${ids.size
            ? `<ul>${[...ids].map((id) => {
              const item = records?.[id];
              const field = label === "Clothing & accessories" ? "clothing_ids" : label === "Tattoos" ? "tattoo_ids" : "hairstyle_ids";
              const amount = outfitItemPrice(item, id, field, pricingState);
              const price = amount !== null ? `$${amount.toFixed(2)}` : "Price unknown";
              return `<li>
                <span class="outfit-preview__component-image">${item?.image
                  ? `<img src="${escapeHtml(imagePreviewSource(item.image))}" alt="" style="${imageAdjustmentStyle(item)}" loading="lazy"><span class="image-placeholder" hidden>No image</span>`
                  : '<span class="image-placeholder">No image</span>'}</span>
                <span><strong>${escapeHtml(item?.name || `Missing item ${id}`)}</strong><small>${escapeHtml(price)}</small></span>
              </li>`;
            }).join("")}</ul>`
            : '<p class="outfit-preview__none">No items selected.</p>'}
        </div>`).join("")}
    </section>`;

  bindImageFallbacks(outfitPreviewDialog);
}

function openQuickAdd(node, selectedRelations, pricing) {
  const isClothing = node === "clothing";
  const title = isClothing ? "Quick-add clothing" : "Quick-add hair, grooming or makeup";
  const nameLabel = isClothing ? "Clothing name" : "Grooming item name";
  const typeChoices = isClothing
    ? ["Tops", "Bottoms", "Shorts", "Outerwear", "Dresses", "Skirts", "One Pieces", "Footwear", "Accessories", "Other"]
    : ["Hairstyle", "Hair colour", "Facial hair", "Facial hair colour", "Makeup"];
  const relationField = isClothing ? "clothing_ids" : "hairstyle_ids";
  quickAddContent.innerHTML = `
    <h2 id="quick-add-title">${title}</h2>
    <form id="quick-add-form" class="quick-add-form">
      <label for="quick-name">${nameLabel}</label>
      <input id="quick-name" name="name" required>
      <label for="quick-type">${isClothing ? "Clothing type" : "Grooming type"}</label>
      <select id="quick-type" name="type" required>
        <option value="">Choose a type</option>${optionList(typeChoices)}
      </select>
      ${isClothing ? `
        <label for="quick-color">Colour</label><input id="quick-color" name="color">
      ` : ""}
      <label for="quick-price">Price (leave blank if unknown)</label>
      <input id="quick-price" name="price" type="number" min="0" step="any">
      <label for="quick-characters">Available characters (comma separated)</label>
      <input id="quick-characters" name="characters">
      <label for="quick-source-id">Source ID (optional)</label>
      <input id="quick-source-id" name="source_id">
      <div class="form-actions">
        <button class="cta-animated" type="submit">Add and select</button>
        <button class="secondary-button" type="button" data-quick-cancel>Cancel</button>
      </div>
    </form>`;

  initRollingCtas(quickAddContent);
  const form = quickAddContent.querySelector("#quick-add-form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const formData = new FormData(form);
    const data = {
      name: formData.get("name").trim(),
      type: formData.get("type"),
      price: formData.get("price") === "" ? null : Number(formData.get("price")),
      characters: splitTags(formData.get("characters") || ""),
      source_id: formData.get("source_id").trim()
    };
    if (isClothing) data.color = formData.get("color").trim();

    try {
      const id = await createRecord(node, data);
      delete recordsCache[node];
      await loadRecords(node);
      selectedRelations[relationField].add(id);
      renderRelationPicker(node, relationField, selectedRelations[relationField], () => {
        renderOutfitPricing(content.querySelector("#record-form"), selectedRelations, pricing);
      }, pricing);
      renderOutfitPricing(content.querySelector("#record-form"), selectedRelations, pricing);
      quickAddDialog.close();
      setStatus("Item added and selected for this outfit.", "success");
    } catch (error) {
      setStatus("Unable to add this item. Check the form and Firebase permissions.", "error");
    }
  });
  form.querySelector("[data-quick-cancel]").addEventListener("click", () => quickAddDialog.close());
  quickAddDialog.showModal();
}

async function showForm(node, record = {}) {
  const optionalDependencies = node === "outfits" ? ["tattoos"] : [];
  const dependencies = node === "outfits"
    ? ["clothing", "hairstyles", "categories"]
    : ["clothing", "hairstyles", "tattoos"].includes(node) ? ["stores"] : [];
  await refreshCache(dependencies);
  await Promise.all(optionalDependencies.map(loadOptionalRecords));
  const selectedRelations = {
    clothing_ids: new Set(selectedRecordIds(record.clothing_ids)),
    hairstyle_ids: new Set(selectedRecordIds(record.hairstyle_ids)),
    tattoo_ids: new Set(selectedRecordIds(record.tattoo_ids))
  };
  content.innerHTML = node === "outfits" ? outfitForm(record) : genericForm(node, record);
  initRollingCtas(content);
  const form = content.querySelector("#record-form");
  const requiredByNode = {
    outfits: ["name", "character"],
    clothing: ["name"],
    hairstyles: ["name", "type"],
    tattoos: ["name", "type"],
    stores: ["name", "type", "store_kind"],
    categories: ["name", "slug"]
  };
  requiredByNode[node]?.forEach((name) => {
    if (form.elements[name]) form.elements[name].required = true;
  });
  ["price", "map_x", "map_y", "display_order"].forEach((name) => {
    if (form.elements[name]) form.elements[name].min = name === "map_x" || name === "map_y" ? "-1000000" : "0";
  });
  bindImagePreview(form);
  const imageAspect = { outfits: "3 / 4", categories: "4 / 3", clothing: "1 / 1", hairstyles: "1 / 1", tattoos: "1 / 1" }[node];
  const imageEditor = imageAspect
    ? bindImageEditor(form, record, imageAspect, () => {
      const message = "Image adjustments applied to the preview. Select SAVE to save the record.";
      form.querySelector("[data-image-feedback]").textContent = message;
      setStatus(message);
    })
    : null;
  const pricingState = {
    pricing_mode: record.pricing_mode === "manual" ? "manual" : "automatic",
    price_overrides: record.pricing_mode === "manual" && record.price_overrides &&
      typeof record.price_overrides === "object"
      ? JSON.parse(JSON.stringify(record.price_overrides)) : {}
  };
  const galleryEntries = node === "outfits" ? bindGalleryEditor(form, record, imageEditor) : null;
  if (["clothing", "hairstyles", "tattoos"].includes(node)) bindStorePickerSearch(form);

  if (node === "outfits") {
    const updatePrices = () => renderOutfitPricing(form, selectedRelations, pricingState);
    const renderPickers = () => {
      renderRelationPicker("clothing", "clothing_ids", selectedRelations.clothing_ids, updatePrices, pricingState);
      renderRelationPicker("hairstyles", "hairstyle_ids", selectedRelations.hairstyle_ids, updatePrices, pricingState);
      renderRelationPicker("tattoos", "tattoo_ids", selectedRelations.tattoo_ids, updatePrices, pricingState);
    };
    const syncPricingControls = () => {
      form.querySelector(".pricing-overrides").hidden = pricingState.pricing_mode !== "manual";
      form.querySelectorAll("[data-subtotal-override]").forEach((input) => {
        const key = input.dataset.subtotalOverride;
        input.value = (key === "total" ? pricingState.price_overrides.total
          : pricingState.price_overrides.subtotals?.[key]) ?? "";
      });
      renderPickers();
      updatePrices();
    };
    form.querySelector("#pricing-mode").addEventListener("change", (event) => {
      pricingState.pricing_mode = event.target.value;
      if (pricingState.pricing_mode === "automatic") pricingState.price_overrides = {};
      syncPricingControls();
    });
    form.querySelector("[data-reset-prices]").addEventListener("click", () => {
      pricingState.price_overrides = {};
      syncPricingControls();
    });
    form.querySelectorAll("[data-subtotal-override]").forEach((input) => {
      input.addEventListener("input", () => {
        if (!input.validity.valid) return;
        const key = input.dataset.subtotalOverride;
        const target = key === "total" ? pricingState.price_overrides
          : (pricingState.price_overrides.subtotals ||= {});
        if (input.value === "") delete target[key];
        else if (Number.isFinite(input.valueAsNumber)) target[key] = input.valueAsNumber;
        updatePrices();
      });
    });
    form.querySelectorAll("[data-quick-add]").forEach((button) => {
      button.addEventListener("click", () => openQuickAdd(button.dataset.quickAdd, selectedRelations, pricingState));
    });
    form.querySelectorAll(".relation-picker").forEach((picker) => {
      const render = () => renderRelationPicker(
        picker.dataset.relationNode, picker.dataset.relationField,
        selectedRelations[picker.dataset.relationField], updatePrices, pricingState
      );
      picker.querySelector("input[type=search]").addEventListener("input", render);
      picker.querySelectorAll("select").forEach((control) => control.addEventListener("change", render));
    });
    syncPricingControls();
    form.querySelector('[data-action="preview"]').addEventListener("click", () => {
      renderOutfitPreview(form, selectedRelations, imageEditor.value(), pricingState, galleryEntries);
      outfitPreviewDialog.showModal();
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const formError = form.querySelector("[data-form-error]");
    formError.hidden = true;
    const reportError = (message) => {
      formError.textContent = message;
      formError.hidden = false;
      setStatus(message, "error");
    };

    const formData = new FormData(form);
    let data;
    if (node === "outfits") {
      const totals = renderOutfitPricing(form, selectedRelations, pricingState);
      data = {
        name: formData.get("name").trim(),
        slug: formData.get("slug").trim() || formData.get("name").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        description: formData.get("description").trim(),
        image: formData.get("image").trim(),
        gallery_images: galleryEntries().map((entry) => entry.source),
        gallery_image_adjustments: galleryEntries().map((entry) => entry.adjustment),
        pricing_mode: pricingState.pricing_mode,
        price_overrides: pricingState.pricing_mode === "manual" ? pricingState.price_overrides : null,
        character: formData.get("character").trim(),
        category_ids: selectedValues(form, "category_ids"),
        clothing_ids: keyedIds([...selectedRelations.clothing_ids]),
        hairstyle_ids: keyedIds([...selectedRelations.hairstyle_ids]),
        tattoo_ids: keyedIds([...selectedRelations.tattoo_ids]),
        clothing_price: totals.clothingComplete ? totals.clothingSubtotal : null,
        hair_price: totals.hairComplete ? totals.hairSubtotal : null,
        makeup_price: totals.makeupComplete ? totals.makeupSubtotal : null,
        tattoo_price: totals.tattooComplete ? totals.tattooSubtotal : null,
        total_price: totals.total,
        tags: splitTags(formData.get("tags") || ""),
        creator: formData.get("creator").trim(),
        attribution: formData.get("attribution").trim(),
        source_url: formData.get("source_url").trim(),
        featured: formData.has("featured"),
        published: event.submitter?.value === "published" || record.published === true
      };
    } else if (node === "clothing") {
      data = {
        name: formData.get("name").trim(),
        image: formData.get("image").trim(),
        type: formData.get("type").trim(),
        color: formData.get("color").trim(),
        price: formData.get("price") === "" ? null : Number(formData.get("price")),
        characters: splitTags(formData.get("characters") || ""),
        store_ids: selectedValues(form, "store_ids"),
        tags: splitTags(formData.get("tags") || ""),
        source_id: formData.get("source_id").trim(),
        source_url: formData.get("source_url").trim()
      };
    } else if (node === "hairstyles") {
      data = {
        name: formData.get("name").trim(),
        image: formData.get("image").trim(),
        type: formData.get("type").trim(),
        price: formData.get("price") === "" ? null : Number(formData.get("price")),
        characters: splitTags(formData.get("characters") || ""),
        store_ids: selectedValues(form, "store_ids"),
        source_id: formData.get("source_id").trim(),
        source_url: formData.get("source_url").trim()
      };
    } else if (node === "tattoos") {
      data = {
        name: formData.get("name").trim(),
        image: formData.get("image").trim(),
        type: formData.get("type").trim(),
        body_area: formData.get("body_area").trim(),
        price: formData.get("price") === "" ? null : Number(formData.get("price")),
        characters: splitTags(formData.get("characters") || ""),
        store_ids: selectedValues(form, "store_ids"),
        source_id: formData.get("source_id").trim(),
        source_url: formData.get("source_url").trim()
      };
    } else if (node === "stores") {
      data = {
        name: formData.get("name").trim(),
        image: formData.get("image").trim(),
        type: formData.get("type").trim(),
        store_kind: formData.get("store_kind"),
        specialization: formData.get("specialization").trim(),
        district: formData.get("district").trim(),
        region: formData.get("region").trim(),
        map_x: formData.get("map_x") ? Number(formData.get("map_x")) : null,
        map_y: formData.get("map_y") ? Number(formData.get("map_y")) : null,
        brand: formData.get("brand").trim(),
        source_id: formData.get("source_id").trim(),
        location_status: formData.get("location_status") || "unresolved"
      };
    } else {
      data = {
        name: formData.get("name").trim(),
        slug: formData.get("slug").trim(),
        description: formData.get("description").trim(),
        image: formData.get("image").trim(),
        featured: formData.has("featured"),
        display_order: Number(formData.get("display_order") || 0)
      };
    }

    if (imageEditor) Object.assign(data, imageEditor.changes());

    let recordSaved = false;
    try {
      if (node === "outfits" &&
          optionalNodeErrors.has("tattoos") &&
          selectedRelations.tattoo_ids.size) {
        reportError(getDatabaseErrorMessage(
          optionalNodeErrors.get("tattoos"),
          "saving outfit tattoo relationships",
          "tattoos"
        ));
        return;
      }
      if (["outfits", "clothing", "hairstyles", "tattoos"].includes(node)) {
        const unresolved = await validateRelationships(node, data);
        if (unresolved.length) {
          reportError(`Resolve these relationships first: ${unresolved.map((item) => `${item.node}/${item.id}`).join(", ")}`);
          return;
        }
      }
      setStatus("Saving...");
      const previousPrice = record.price;
      if (record.id) await updateRecord(node, record.id, data);
      else await createRecord(node, data);
      recordSaved = true;
      delete recordsCache[node];
      await refreshCache([node]);
      if (record.id && (previousPrice !== data.price || record.type !== data.type) &&
          ["clothing", "hairstyles", "tattoos"].includes(node)) {
        await recalculateAffectedOutfits(node, record.id);
      }
      await renderSection(activeSection);
      const successMessage = imageEditor && Object.keys(imageEditor.changes()).length
        ? "Record and image adjustments saved successfully."
        : "Record saved successfully.";
      if (status.className === "error") setStatus(`${successMessage} ${status.textContent}`, "error");
      else setStatus(successMessage, "success");
    } catch (error) {
      const message = getDatabaseErrorMessage(error,
        recordSaved ? "refreshing the saved record" : `saving ${node === "categories" ? "category" : node.slice(0, -1)}`, node);
      const ruleHint = !recordSaved && node === "categories" && imageEditor &&
        Object.keys(imageEditor.changes()).length && isDatabasePermissionDenied(error)
        ? " The deployed category rules must allow image adjustment fields; review the local rules before updating them."
        : "";
      reportError(`${recordSaved ? "Record saved, but follow-up processing failed. " : ""}${message}${ruleHint}`);
    }
  });
  setStatus("");
  showOptionalDataWarning(optionalDependencies, "Outfit editor");

  form.querySelector('[data-action="cancel"]')?.addEventListener("click", () =>
    renderSection(activeSection)
  );
}

async function recalculateAffectedOutfits(node, itemId) {
  const outfits = await loadRecords("outfits");
  const clothing = await loadRecords("clothing");
  const hairstyles = await loadRecords("hairstyles");
  const field = {
    clothing: "clothing_ids",
    hairstyles: "hairstyle_ids",
    tattoos: "tattoo_ids"
  }[node];
  if (!field) throw new Error(`Unsupported outfit component node: ${node}.`);
  const changedIds = new Set(Array.isArray(itemId) ? itemId : [itemId]);
  const affected = Object.entries(outfits).filter(([, outfit]) =>
    selectedRecordIds(outfit[field]).some((id) => changedIds.has(id))
  );
  const tattoos = affected.some(([, outfit]) => selectedRecordIds(outfit.tattoo_ids).length)
    ? await loadRecords("tattoos")
    : {};
  await Promise.all(affected.map(async ([id, outfit]) => {
    const prices = calculateOutfitPrices({
      clothing_ids: selectedRecordIds(outfit.clothing_ids),
      hairstyle_ids: selectedRecordIds(outfit.hairstyle_ids),
      tattoo_ids: selectedRecordIds(outfit.tattoo_ids)
    }, clothing, hairstyles, tattoos, outfit);
    await updateRecord("outfits", id, {
      clothing_price: prices.clothing.value,
      hair_price: prices.hair.value,
      makeup_price: prices.makeup.value,
      tattoo_price: prices.tattoo.value,
      total_price: prices.total.value
    });
  }));
  delete recordsCache.outfits;
}

function valuesFromRecords(records, getValues) {
  return [...new Set(Object.values(records).flatMap(getValues).filter(Boolean))]
    .sort((a, b) => String(a).localeCompare(String(b)));
}

function libraryFilters(node, records, stores) {
  const filters = [];
  if (node === "clothing" || node === "hairstyles") {
    filters.push(selectField("Type", "filter-type", valuesFromRecords(records, (item) => [item.type])));
    if (node === "clothing") {
      filters.push(selectField("Colour", "filter-color", valuesFromRecords(records, (item) => [item.color])));
    }
    filters.push(selectField("Character", "filter-character", valuesFromRecords(records, (item) =>
      Array.isArray(item.characters) ? item.characters : []
    )));
    const storeIds = valuesFromRecords(records, (item) => selectedRecordIds(item.store_ids));
    filters.push(`
      <div class="form-field">
        <label for="filter-store">Store</label>
        <select id="filter-store"><option value="">All stores</option>
          ${storeIds.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(stores[id]?.name || "Location unavailable")}</option>`).join("")}
        </select>
      </div>`);
  } else if (node === "tattoos") {
    filters.push(selectField("Type", "filter-type", valuesFromRecords(records, (item) => [item.type])));
    filters.push(selectField("Body area", "filter-body-area", valuesFromRecords(records, (item) => [item.body_area])));
    filters.push(selectField("Character", "filter-character", valuesFromRecords(records, (item) =>
      Array.isArray(item.characters) ? item.characters : []
    )));
  } else if (node === "stores") {
    filters.push(selectField("Store type", "filter-type", valuesFromRecords(records, (item) => [item.type])));
    filters.push(selectField("Store record", "filter-store-kind", ["physical", "internal"]));
    filters.push(selectField("Location status", "filter-location", ["verified", "unverified", "unresolved"]));
  } else if (node === "outfits") {
    filters.push(`
      <div class="form-field">
        <label for="filter-character">Character</label>
        <select id="filter-character">
          <option value="">All</option><option value="jason">Jason</option>
          <option value="lucia">Lucia</option><option value="unknown">Unknown</option>
        </select>
      </div>
      <div class="form-field">
        <label for="filter-published">Publishing status</label>
        <select id="filter-published">
          <option value="">All</option><option value="true">Published</option><option value="false">Draft</option>
        </select>
      </div>`);
  }
  const sortOptions = node === "clothing" || node === "hairstyles"
    ? [["name", "Alphabetical"], ["price-asc", "Price: low to high"], ["price-desc", "Price: high to low"]]
    : node === "outfits"
      ? [["recent", "Recently updated"], ["price-asc", "Price: low to high"], ["price-desc", "Price: high to low"]]
      : [["name", "Alphabetical"]];
  filters.push(`
    <div class="form-field">
      <label for="filter-sort">Sort</label>
      <select id="filter-sort">${sortOptions.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select>
    </div>`);
  return filters.join("");
}

function recordSummary(node, id, record, stores, categories, storeUsage, selectedIds = null) {
  const adjusted = ["categories", "outfits", "clothing", "hairstyles", "tattoos"].includes(node);
  const image = record.image
    ? `${adjusted ? `<span class="record-image-frame" style="aspect-ratio:${node === "categories" ? "4 / 3" : node === "outfits" ? "3 / 4" : "1 / 1"}">` : ""}<img class="table-thumbnail" src="${escapeHtml(imagePreviewSource(record.image))}" alt="${escapeHtml(record.name || "Record")}"${adjusted ? ` style="${imageAdjustmentStyle(record)}"` : ""}><span class="image-placeholder" hidden>No image</span>${adjusted ? "</span>" : ""}`
    : '<span class="image-placeholder">No image</span>';
  const price = Number.isFinite(record.price) ? `$${record.price.toFixed(2)}` : "Unknown";
  const characterText = Array.isArray(record.characters) && record.characters.length
    ? record.characters.join(", ")
    : "Unknown";
  const storeText = selectedRecordIds(record.store_ids)
    .map((storeId) => stores[storeId]?.name || "Location unavailable")
    .join(", ") || "Location unavailable";
  const actionCell = `
    <td class="record-actions">
      <button type="button" data-edit="${escapeHtml(id)}">Edit</button>
      <button class="destructive-button" type="button" data-delete="${escapeHtml(id)}">Delete</button>
    </td>`;
  const selectionCell = selectedIds
    ? `<td><input type="checkbox" class="bulk-record-checkbox" data-select-record="${escapeHtml(id)}"
        aria-label="Select ${escapeHtml(record.name || id)}"${selectedIds.has(id) ? " checked" : ""}></td>`
    : "";
  const nameCell = `<td class="record-name">${image}<span>${escapeHtml(record.name || record.slug || id)}</span></td>`;

  if (node === "clothing") {
    return `<tr>${selectionCell}${nameCell}<td>${escapeHtml(record.type || "Unknown")}</td>
      <td>${escapeHtml(record.color || "Unknown")}</td><td>${price}</td>
      <td>${escapeHtml(characterText)}</td><td>${escapeHtml(storeText)}</td>${actionCell}</tr>`;
  }
  if (node === "hairstyles") {
    return `<tr>${selectionCell}${nameCell}<td>${escapeHtml(record.type || "Unknown")}</td>
      <td>${price}</td><td>${escapeHtml(characterText)}</td>
      <td>${escapeHtml(storeText)}</td>${actionCell}</tr>`;
  }
  if (node === "tattoos") {
    return `<tr>${nameCell}<td>${escapeHtml(record.type || "Unknown")}</td>
      <td>${escapeHtml(record.body_area || "Unknown")}</td><td>${price}</td>
    <td>${escapeHtml(characterText)}</td><td>${escapeHtml(storeText)}</td>${actionCell}</tr>`;
  }
  if (node === "stores") {
    const locationStatus = ["verified", "unverified", "unresolved"].includes(record.location_status)
      ? record.location_status
      : "unresolved";
    const storeKind = getStoreKind(record);
    const kindLabel = storeKind === "physical" ? "Physical store" : "Internal catalogue shop";
    const statusLabel = locationStatus.charAt(0).toUpperCase() + locationStatus.slice(1);
    const usage = storeUsage.get(id) || {
      clothing: 0,
      grooming: 0,
      tattoos: optionalNodeErrors.has("tattoos") ? null : 0
    };
    return `<tr><td>${escapeHtml(record.name || id)}</td>
      <td><span class="status-badge store-kind-${storeKind}">${kindLabel}</span></td>
      <td>${escapeHtml(record.brand || "Unknown")}</td>
      <td>${escapeHtml(record.type || "Unknown")}</td><td>${escapeHtml(record.district || "Unknown")}</td>
      <td>${escapeHtml(record.region || "Unknown")}</td>
      <td><span class="status-badge location-status-${locationStatus}">${statusLabel}</span></td>
      <td>${usage.clothing} clothing · ${usage.grooming} grooming · ${usage.tattoos ?? "Unavailable"} tattoos</td>${actionCell}</tr>`;
  }
  if (node === "categories") {
    return `<tr>${nameCell}<td>${escapeHtml(record.slug || "Unknown")}</td>
      <td>${record.featured ? "Featured" : "—"}</td><td>${escapeHtml(record.display_order ?? "Unknown")}</td>${actionCell}</tr>`;
  }
  if (node === "outfits") {
    const categoryNames = Object.keys(record.category_ids || {})
      .map((categoryId) => categories[categoryId]?.name || "Unknown collection")
      .join(", ") || "Unknown";
    return `<tr>${nameCell}<td>${escapeHtml(record.character || "Unknown")}</td>
      <td>${escapeHtml(categoryNames)}</td><td>${Number.isFinite(record.total_price) ? `$${record.total_price.toFixed(2)}` : "Incomplete"}</td>
      <td><span class="status-badge ${record.featured ? "featured" : ""}">${record.featured ? "Featured" : "—"}</span></td>
      <td><span class="status-badge ${record.published ? "published" : "draft"}">${record.published ? "Published" : "Draft"}</span></td>${actionCell}</tr>`;
  }
  return `<tr>${nameCell}${actionCell}</tr>`;
}

function getStoreUsageCounts(clothing, hairstyles, tattoos) {
  const counts = new Map();
  for (const [node, records] of [
    ["clothing", clothing],
    ["hairstyles", hairstyles],
    ["tattoos", tattoos]
  ]) {
    for (const record of Object.values(records || {})) {
      for (const id of selectedRecordIds(record.store_ids)) {
        if (!counts.has(id)) counts.set(id, { clothing: 0, grooming: 0, tattoos: 0 });
        const category = {
          clothing: "clothing",
          hairstyles: "grooming",
          tattoos: "tattoos"
        }[node];
        counts.get(id)[category] += 1;
      }
    }
  }
  return counts;
}

function bulkStoreControlsMarkup(records) {
  const associatedIds = Object.values(records).flatMap((record) =>
    selectedRecordIds(record.store_ids)
  );
  return `
    <section class="bulk-store-panel" aria-label="Bulk store assignment">
      <div class="bulk-selection-toolbar">
        <button class="cta-animated" id="select-filtered-records" type="button">Select all filtered records</button>
        <button id="clear-record-selection" class="secondary-button" type="button">Clear selection</button>
        <strong id="bulk-selection-count">0 selected</strong>
      </div>
      <div id="bulk-store-editor" hidden>
        <h2>Bulk store assignment</h2>
        <p class="section-description">Choose stores and an action. Add preserves existing associations by default.</p>
        <div class="form-field">
          <label for="bulk-store-operation">Association action</label>
          <select id="bulk-store-operation">
            <option value="add">Add selected stores (preserve existing)</option>
            <option value="remove">Remove selected stores</option>
            <option value="replace">Replace existing associations</option>
          </select>
        </div>
        ${storePickerMarkup("bulk_store_ids", {}, associatedIds)}
        <div class="form-actions">
          <button class="cta-animated" id="preview-bulk-store-changes" type="button">Preview changes</button>
        </div>
        <section id="bulk-store-preview" hidden>
          <h3>Change preview</h3>
          <p id="bulk-store-preview-summary"></p>
          <div id="bulk-store-preview-records"></div>
          <ol id="bulk-store-batch-results" aria-live="polite"></ol>
          <p id="bulk-store-result" role="status" aria-live="polite"></p>
          <div class="form-actions">
            <button class="cta-animated" id="confirm-bulk-store-changes" type="button" disabled>Review and confirm update</button>
          </div>
        </section>
      </div>
      <dialog id="bulk-store-confirm-dialog" aria-labelledby="bulk-store-confirm-title">
        <div class="dialog-content">
          <h2 id="bulk-store-confirm-title">Confirm bulk store update</h2>
          <p id="bulk-store-confirm-summary"></p>
          <div class="dialog-actions">
            <button id="bulk-store-confirm-cancel" class="secondary-button" type="button">Cancel</button>
            <button class="cta-animated" id="bulk-store-confirm-start" type="button">Update records</button>
          </div>
        </div>
      </dialog>
    </section>`;
}

async function renderSection(section) {
  activeSection = section;
  setActiveNavigation(section);
  if (section === "dashboard") {
    await renderDashboard();
    setStatus("");
    return;
  }
  if (section === "import_data") {
    await renderImportSection();
    setStatus("");
    return;
  }

  const isStoreAssignmentSection = section === "store_assignments";
  const node = isStoreAssignmentSection
    ? storeAssignmentNode
    : sectionNodes[section] || section;
  const optionalDependencies = [];
  let dependencies;
  if (isStoreAssignmentSection) {
    dependencies = [node, "stores"];
  } else if (node === "outfits") {
    dependencies = ["outfits", "categories", "clothing", "hairstyles"];
    optionalDependencies.push("tattoos");
  } else if (node === "stores") {
    dependencies = ["stores", "clothing", "hairstyles"];
    optionalDependencies.push("tattoos");
  } else {
    dependencies = ["categories", "clothing", "hairstyles"].includes(node)
      ? [node, "stores"]
      : [node];
  }
  await refreshCache(dependencies);
  await Promise.all(optionalDependencies.map(loadOptionalRecords));
  setStatus("");

  const records = recordsCache[node] || {};
  const stores = recordsCache.stores || {};
  const storeUsage = node === "stores"
    ? getStoreUsageCounts(
      recordsCache.clothing || {},
      recordsCache.hairstyles || {},
      recordsCache.tattoos || {}
    )
    : new Map();
  if (optionalNodeErrors.has("tattoos")) {
    for (const usage of storeUsage.values()) usage.tattoos = null;
  }
  const hasBulkStoreControls = isStoreAssignmentSection;
  const selectedBulkRecords = new Set();
  let filteredRows = [];
  let bulkPreview = null;
  let bulkRunState = null;
  const nodeLabel = isStoreAssignmentSection ? "Store assignments"
    : section === "hair_grooming" ? "Hair & Grooming"
    : section === "collections" ? "Collections"
      : node.charAt(0).toUpperCase() + node.slice(1);
  const addLabel = node === "hairstyles" ? "Add grooming item"
    : node === "categories" ? "Add collection"
      : `Add ${node.slice(0, -1)}`;

  content.innerHTML = `
    <div class="section-header">
      <div class="section-heading">
        <h1>${nodeLabel}</h1>
        <p class="section-description">${isStoreAssignmentSection
          ? "Review and update store associations for clothing, grooming and tattoo records."
          : `Manage ${nodeLabel.toLowerCase()} records in the catalogue.`}</p>
      </div>
      <p class="record-count" id="record-count">${Object.keys(records).length} records</p>
    </div>
    <div class="management-toolbar library-toolbar">
      ${isStoreAssignmentSection ? `
        <div class="form-field">
          <label for="store-assignment-node">Catalogue</label>
          <select id="store-assignment-node">
            <option value="clothing"${node === "clothing" ? " selected" : ""}>Clothing</option>
            <option value="hairstyles"${node === "hairstyles" ? " selected" : ""}>Hair &amp; Grooming</option>
            <option value="tattoos"${node === "tattoos" ? " selected" : ""}>Tattoos</option>
          </select>
        </div>` : ""}
      <div class="search-control">
        <label for="record-search">${node === "stores" ? "Search by name, brand, district or source ID" : "Search by name"}</label>
        <input id="record-search" type="search" placeholder="Search records">
      </div>
      ${libraryFilters(node, records, stores)}
      ${node === "outfits" ? `
        <div class="outfit-view-toggle" role="group" aria-label="Outfit display mode">
          <button type="button" data-outfit-view="grid" aria-pressed="${outfitViewMode === "grid"}">Grid</button>
          <button type="button" data-outfit-view="table" aria-pressed="${outfitViewMode === "table"}">Table</button>
        </div>` : ""}
      ${isStoreAssignmentSection ? "" : `<button class="cta-animated" id="add-record" type="button">${addLabel}</button>`}
    </div>
    ${hasBulkStoreControls ? bulkStoreControlsMarkup(records) : ""}
    <div id="record-list"></div>
    <nav class="pagination-controls" aria-label="Record pages">
      <button class="secondary-button" id="previous-page" type="button">Previous</button>
      <span id="page-indicator"></span>
      <button class="secondary-button" id="next-page" type="button">Next</button>
    </nav>`;

  initRollingCtas(content);
  let page = 0;
  const pageSize = 50;
  const search = content.querySelector("#record-search");
  const filterControls = [...content.querySelectorAll(".library-toolbar select")];
  const renderBulkSelection = () => {
    if (!hasBulkStoreControls) return;
    content.querySelector("#bulk-selection-count").textContent =
      `${selectedBulkRecords.size} selected`;
    setRollingCtaText(content.querySelector("#select-filtered-records"),
      `Select all filtered records (${filteredRows.length})`);
    content.querySelector("#select-filtered-records").disabled = filteredRows.length === 0;
    content.querySelector("#clear-record-selection").disabled = selectedBulkRecords.size === 0;
    content.querySelector("#bulk-store-editor").hidden = selectedBulkRecords.size === 0;
  };
  const invalidateBulkPreview = () => {
    if (!hasBulkStoreControls) return;
    bulkPreview = null;
    bulkRunState = null;
    content.querySelector("#bulk-store-preview").hidden = true;
    content.querySelector("#bulk-store-preview-records").replaceChildren();
    content.querySelector("#bulk-store-preview-summary").textContent = "";
    content.querySelector("#bulk-store-batch-results").replaceChildren();
    content.querySelector("#bulk-store-result").textContent = "";
    content.querySelector("#confirm-bulk-store-changes").disabled = true;
    setRollingCtaText(content.querySelector("#confirm-bulk-store-changes"), "Review and confirm update");
  };
  const renderList = () => {
    const queryText = search.value.trim().toLowerCase();
    const typeFilter = content.querySelector("#filter-type")?.value || "";
    const colorFilter = content.querySelector("#filter-color")?.value || "";
    const characterFilter = content.querySelector("#filter-character")?.value || "";
    const bodyAreaFilter = content.querySelector("#filter-body-area")?.value || "";
    const storeFilter = content.querySelector("#filter-store")?.value || "";
    const storeKindFilter = content.querySelector("#filter-store-kind")?.value || "";
    const locationFilter = content.querySelector("#filter-location")?.value || "";
    const publishedFilter = content.querySelector("#filter-published")?.value || "";
    const sort = content.querySelector("#filter-sort")?.value || "name";

    let rows = Object.entries(records).filter(([id, record]) => {
      const matchesSearch = !queryText ||
        `${record.name || ""} ${record.brand || ""} ${record.district || ""} ${record.source_id || ""} ${record.slug || ""}`.toLowerCase().includes(queryText);
      const matchesType = !typeFilter || record.type === typeFilter;
      const matchesColor = !colorFilter || record.color === colorFilter;
      const outfitCharacter = typeof record.character === "string" ? record.character.trim().toLowerCase() : "";
      const matchesCharacter = !characterFilter || (node === "outfits"
        ? characterFilter === "unknown"
          ? !["jason", "lucia"].includes(outfitCharacter)
          : outfitCharacter === characterFilter
        : (record.characters || []).includes(characterFilter));
      const matchesBodyArea = !bodyAreaFilter || record.body_area === bodyAreaFilter;
      const matchesStore = !storeFilter || selectedRecordIds(record.store_ids).includes(storeFilter);
      const matchesLocation = !locationFilter || (record.location_status || "unresolved") === locationFilter;
      const matchesStoreKind = !storeKindFilter || getStoreKind(record) === storeKindFilter;
      const matchesPublished = !publishedFilter || String(Boolean(record.published)) === publishedFilter;
      return matchesSearch && matchesType && matchesColor && matchesCharacter &&
        matchesBodyArea && matchesStore && matchesLocation && matchesStoreKind && matchesPublished;
    });

    rows.sort(([, a], [, b]) => {
      if (sort === "price-asc" || sort === "price-desc") {
        const validA = Number.isFinite(a.price ?? a.total_price);
        const validB = Number.isFinite(b.price ?? b.total_price);
        if (validA !== validB) return validA ? -1 : 1;
        if (!validA) return String(a.name || "").localeCompare(String(b.name || ""));
        const priceA = a.price ?? a.total_price;
        const priceB = b.price ?? b.total_price;
        return sort === "price-asc" ? priceA - priceB : priceB - priceA;
      }
      if (sort === "recent") return (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
      if (node === "categories") return Number(a.display_order || 0) - Number(b.display_order || 0);
      return String(a.name || "").localeCompare(String(b.name || ""));
    });

    const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
    filteredRows = rows;
    page = Math.min(page, pageCount - 1);
    const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
    content.querySelector("#record-count").textContent = `${rows.length} matching record${rows.length === 1 ? "" : "s"}`;
    content.querySelector("#page-indicator").textContent = `Page ${page + 1} of ${pageCount}`;
    content.querySelector("#previous-page").disabled = page === 0;
    content.querySelector("#next-page").disabled = page >= pageCount - 1;
    renderBulkSelection();

    const headers = {
      clothing: ["Item", "Type", "Colour", "Price", "Characters", "Stores", "Actions"],
      hairstyles: ["Item", "Grooming type", "Price", "Characters", "Stores", "Actions"],
      tattoos: ["Tattoo", "Type", "Body area", "Price", "Characters", "Stores", "Actions"],
      stores: ["Store", "Classification", "Brand", "Type", "District", "Region", "Location status", "Associated items", "Actions"],
      categories: ["Collection", "Slug", "Featured", "Order", "Actions"],
      outfits: ["Outfit", "Character", "Collections", "Total", "Featured", "Status", "Actions"]
    }[node] || ["Name", "Actions"];
    const visibleHeaders = hasBulkStoreControls ? ["Select", ...headers] : headers;
    const recordList = content.querySelector("#record-list");
    if (!visible.length) {
      recordList.innerHTML = '<p class="empty-state">No matching records.</p>';
    } else if (node === "outfits" && outfitViewMode === "grid") {
      const categories = recordsCache.categories || {};
      recordList.innerHTML = `<div class="studio-outfit-grid">${visible.map(([id, record]) => {
        const categoryNames = Object.keys(record.category_ids || {})
          .map((categoryId) => categories[categoryId]?.name)
          .filter(Boolean);
        const image = record.image
          ? `<img src="${escapeHtml(imagePreviewSource(record.image))}" alt="${escapeHtml(record.name || "Outfit")} preview" style="${imageAdjustmentStyle(record)}" loading="lazy"><span class="image-placeholder" hidden>No image</span>`
          : '<span class="image-placeholder">No image</span>';
        const total = Number.isFinite(record.total_price) && record.total_price >= 0
          ? `$${record.total_price.toFixed(2)}`
          : "Price incomplete";
        return `<article class="studio-outfit-card">
          <div class="studio-outfit-card__image">${image}
            <span class="status-badge ${record.published ? "published" : "draft"}">${record.published ? "Published" : "Draft"}</span>
          </div>
          <div class="studio-outfit-card__body">
            <div class="studio-outfit-card__heading">
              <div><h2>${escapeHtml(record.name || "Unnamed outfit")}</h2>
                <p>${escapeHtml(record.character || "Character unspecified")}${categoryNames.length ? ` · ${escapeHtml(categoryNames.join(", "))}` : ""}</p></div>
              <strong>${escapeHtml(total)}</strong>
            </div>
            <div class="studio-outfit-card__meta">
              <span>${record.featured ? "Featured" : "Not featured"}</span>
              <span>${record.creator || record.attribution ? "Attribution added" : "Attribution needed"}</span>
            </div>
            <div class="studio-outfit-card__actions">
              <button class="secondary-button" type="button" data-edit="${escapeHtml(id)}">Edit outfit</button>
              <button class="destructive-button" type="button" data-delete="${escapeHtml(id)}">Delete</button>
            </div>
          </div>
        </article>`;
      }).join("")}</div>`;
    } else {
      recordList.innerHTML = `<div class="table-wrap"><table><thead><tr>${visibleHeaders.map((header) => `<th>${header}</th>`).join("")}</tr></thead>
          <tbody>${visible.map(([id, record]) => recordSummary(
            node, id, record, stores, recordsCache.categories || {},
            storeUsage, hasBulkStoreControls ? selectedBulkRecords : null
          )).join("")}</tbody></table></div>`;
    }
    bindImageFallbacks(recordList);
  };

  const renderBulkBatchResults = (batches, completed, failures) => {
    const list = content.querySelector("#bulk-store-batch-results");
    if (!list) return;
    list.replaceChildren();
    batches.forEach((batch, index) => {
      const item = document.createElement("li");
      const error = failures.get(index);
      item.className = completed.has(index)
        ? "import-batch-succeeded"
        : error ? "import-batch-failed" : "import-batch-pending";
      item.textContent = `Batch ${index + 1} of ${batches.length} (${batch.length} records): ${
        completed.has(index) ? "Succeeded" : error ? `Failed: ${error}` : "Pending"
      }`;
      list.append(item);
    });
  };

  const applyBulkStorePreview = async () => {
    if (!bulkPreview || !bulkPreview.entries.length) return;
    if (!bulkRunState || bulkRunState.preview !== bulkPreview) {
      const batches = [];
      for (let offset = 0; offset < bulkPreview.entries.length; offset += RECORD_UPDATE_BATCH_SIZE) {
        batches.push(bulkPreview.entries.slice(offset, offset + RECORD_UPDATE_BATCH_SIZE));
      }
      bulkRunState = {
        preview: bulkPreview,
        batches,
        completed: new Set(),
        failures: new Map()
      };
    }

    const { batches, completed, failures } = bulkRunState;
    const result = content.querySelector("#bulk-store-result");
    result.textContent = "Applying store associations...";
    renderBulkBatchResults(batches, completed, failures);
    for (let index = 0; index < batches.length; index += 1) {
      if (completed.has(index)) continue;
      const batch = batches[index];
      try {
        await updateStoreAssociationsBatch(node, batch.map((entry) => ({
          id: entry.id,
          storeIds: entry.after.length ? keyedIds(entry.after) : null
        })));
        completed.add(index);
        failures.delete(index);
        batch.forEach((entry) => {
          if (records[entry.id]) {
            records[entry.id].store_ids = entry.after.length ? keyedIds(entry.after) : {};
          }
        });
      } catch (error) {
        failures.set(index, error.message || "Database update failed.");
      }
      renderBulkBatchResults(batches, completed, failures);
    }

    renderList();
    const successfulRecords = [...completed].reduce(
      (total, index) => total + batches[index].length, 0
    );
    if (failures.size) {
      const failedBatches = [...failures.keys()].map((index) => index + 1).join(", ");
      result.textContent =
        `Bulk update partially complete: ${successfulRecords} of ${bulkPreview.entries.length} changed records saved. ` +
        `Failed batch${failures.size === 1 ? "" : "es"}: ${failedBatches}. Retry will only resend failed batches.`;
      setRollingCtaText(content.querySelector("#confirm-bulk-store-changes"), "Review and retry failed batches");
      setStatus("Some bulk store updates failed; successful batches were retained.", "error");
    } else {
      result.textContent =
        `Bulk update complete: ${successfulRecords} records updated in ${completed.size} successful batches.`;
      content.querySelector("#confirm-bulk-store-changes").disabled = true;
      setRollingCtaText(content.querySelector("#confirm-bulk-store-changes"), "Update complete");
      setStatus("Bulk store associations updated successfully.", "success");
    }
  };

  const renderBulkPreview = () => {
    const operation = content.querySelector("#bulk-store-operation").value;
    const selectedStoreIds = [...content.querySelectorAll('input[name="bulk_store_ids"]:checked')]
      .map((input) => input.value);
    const missingStoreIds = selectedStoreIds.filter((id) => !stores[id]);
    const preview = content.querySelector("#bulk-store-preview");
    preview.hidden = false;
    content.querySelector("#bulk-store-batch-results").replaceChildren();
    content.querySelector("#bulk-store-result").textContent = "";
    if (operation !== "remove" && missingStoreIds.length) {
      bulkPreview = null;
      bulkRunState = null;
      content.querySelector("#bulk-store-preview-summary").textContent =
        "Missing store records can only be removed from existing associations.";
      content.querySelector("#bulk-store-preview-records").textContent =
        `Unavailable store IDs: ${missingStoreIds.join(", ")}`;
      content.querySelector("#confirm-bulk-store-changes").disabled = true;
      return;
    }
    const entries = [];
    for (const id of selectedBulkRecords) {
      const record = records[id];
      if (!record) continue;
      const before = [...new Set(selectedRecordIds(record.store_ids))].sort();
      const beforeSet = new Set(before);
      let after;
      if (operation === "replace") {
        after = [...new Set(selectedStoreIds)].sort();
      } else if (operation === "remove") {
        after = before.filter((storeId) => !selectedStoreIds.includes(storeId));
      } else {
        after = [...new Set([...before, ...selectedStoreIds])].sort();
      }
      const same = before.length === after.length && after.every((storeId) => beforeSet.has(storeId));
      if (!same) entries.push({ id, before, after });
    }

    bulkPreview = {
      node,
      operation,
      entries,
      selectedCount: selectedBulkRecords.size
    };
    bulkRunState = null;
    const operationLabel = {
      add: "Add stores while preserving current associations",
      remove: "Remove selected stores",
      replace: "Replace current associations"
    }[operation];
    content.querySelector("#bulk-store-preview-summary").textContent =
      `${operationLabel}: ${entries.length} records will change; ` +
      `${selectedBulkRecords.size - entries.length} selected records will remain unchanged.`;

    const storeNames = (ids) => ids.length
      ? ids.map((id) => stores[id]?.name || `Missing store (${id})`).join(", ")
      : "No stores";
    const previewRows = entries.slice(0, 50);
    content.querySelector("#bulk-store-preview-records").innerHTML = entries.length
      ? `<div class="table-wrap"><table><thead><tr><th>Record</th><th>Current stores</th><th>After update</th></tr></thead>
          <tbody>${previewRows.map((entry) => `<tr>
            <td>${escapeHtml(records[entry.id]?.name || entry.id)}</td>
            <td>${escapeHtml(storeNames(entry.before))}</td>
            <td>${escapeHtml(storeNames(entry.after))}</td>
          </tr>`).join("")}</tbody></table></div>
          ${entries.length > previewRows.length ? `<p>Showing ${previewRows.length} of ${entries.length} changed records.</p>` : ""}`
      : '<p class="empty-state">No selected records would change.</p>';
    const confirmButton = content.querySelector("#confirm-bulk-store-changes");
    confirmButton.disabled = entries.length === 0;
    setRollingCtaText(confirmButton, "Review and confirm update");
  };

  const refreshBulkSelection = () => {
    invalidateBulkPreview();
    renderList();
  };

  search.addEventListener("input", () => { page = 0; renderList(); });
  filterControls.forEach((control) => control.addEventListener("change", () => { page = 0; renderList(); }));
  content.querySelector("#previous-page").addEventListener("click", () => { page -= 1; renderList(); });
  content.querySelector("#next-page").addEventListener("click", () => { page += 1; renderList(); });
  content.querySelector("#store-assignment-node")?.addEventListener("change", (event) => {
    storeAssignmentNode = event.target.value;
    renderSection("store_assignments");
  });
  content.querySelectorAll("[data-outfit-view]").forEach((button) => {
    button.addEventListener("click", () => {
      outfitViewMode = button.dataset.outfitView;
      renderList();
    });
  });
  content.querySelector("#add-record")?.addEventListener("click", () => {
    showForm(node).catch((error) => {
      setStatus(getDatabaseErrorMessage(error, `opening the ${node} editor`, node), "error");
    });
  });
  if (hasBulkStoreControls) {
    bindStorePickerSearch(content);
    content.querySelector("#select-filtered-records").addEventListener("click", () => {
      filteredRows.forEach(([id]) => selectedBulkRecords.add(id));
      refreshBulkSelection();
    });
    content.querySelector("#clear-record-selection").addEventListener("click", () => {
      selectedBulkRecords.clear();
      refreshBulkSelection();
    });
    content.querySelector("#record-list").addEventListener("change", (event) => {
      const checkbox = event.target.closest("[data-select-record]");
      if (!checkbox) return;
      if (checkbox.checked) selectedBulkRecords.add(checkbox.dataset.selectRecord);
      else selectedBulkRecords.delete(checkbox.dataset.selectRecord);
      refreshBulkSelection();
    });
    content.querySelector("#bulk-store-editor").addEventListener("change", (event) => {
      if (event.target.matches('input[name="bulk_store_ids"], #bulk-store-operation')) {
        invalidateBulkPreview();
      }
    });
    content.querySelector("#preview-bulk-store-changes").addEventListener("click", renderBulkPreview);
    content.querySelector("#confirm-bulk-store-changes").addEventListener("click", () => {
      if (!bulkPreview?.entries.length) return;
      const retryBatchCount = bulkRunState?.preview === bulkPreview
        ? bulkRunState.failures.size
        : 0;
      const retryRecordCount = retryBatchCount
        ? [...bulkRunState.failures.keys()].reduce(
          (total, index) => total + bulkRunState.batches[index].length, 0
        )
        : bulkPreview.entries.length;
      content.querySelector("#bulk-store-confirm-summary").textContent =
        `${retryBatchCount ? "Retry failed batches for" : "Update"} ${retryRecordCount} ${node} records. ` +
        "Only store associations and update timestamps will change.";
      content.querySelector("#bulk-store-confirm-dialog").showModal();
    });
    content.querySelector("#bulk-store-confirm-cancel").addEventListener("click", () =>
      content.querySelector("#bulk-store-confirm-dialog").close()
    );
    content.querySelector("#bulk-store-confirm-start").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      content.querySelector("#bulk-store-confirm-dialog").close();
      try {
        await applyBulkStorePreview();
      } catch (error) {
        setStatus(getDatabaseErrorMessage(
          error,
          `updating ${node} store associations`,
          node
        ), "error");
      } finally {
        button.disabled = false;
      }
    });
  }
  content.querySelector("#record-list").addEventListener("click", async (event) => {
    try {
      const button = event.target.closest("button");
      const editId = button?.dataset.edit;
      const deleteId = button?.dataset.delete;
      if (editId) {
        const record = await getRecord(node, editId);
        await showForm(node, { ...record, id: editId });
      } else if (deleteId) {
        const allowed = await canDeleteRecord(node, deleteId);
        if (!allowed) {
          setStatus("This record is referenced by other records and cannot be deleted.", "error");
          return;
        }
        pendingDelete = { node, id: deleteId, section: activeSection };
        deleteDialog?.showModal();
      }
    } catch (error) {
      setStatus(getDatabaseErrorMessage(error, `opening a ${node} record`, node), "error");
    }
  });
  renderList();
  showOptionalDataWarning(optionalDependencies, nodeLabel);
}

function renderImportPreview() {
  const preview = content.querySelector("#import-record-preview");
  if (!preview || !importPlan) return;
  const filter = content.querySelector("#import-preview-filter")?.value || "all";
  const rows = importPlan.rows.filter((row) => {
    if (filter === "invalid") return row.errors.length > 0;
    if (filter === "unresolved") return !row.errors.length && row.unresolved.length > 0;
    if (filter === "duplicates") return row.duplicate;
    if (filter === "valid") return !row.errors.length && !row.unresolved.length;
    return true;
  });
  const pageSize = 50;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  importPreviewPage = Math.min(importPreviewPage, pageCount - 1);
  const pageRows = rows.slice(importPreviewPage * pageSize, (importPreviewPage + 1) * pageSize);
  preview.innerHTML = pageRows.length
    ? `<div class="table-wrap"><table><thead><tr><th>Node</th><th>Record</th><th>Result</th><th>Issues</th></tr></thead><tbody>
      ${pageRows.map((row) => {
        const issues = getImportErrorLabel(row);
        const result = row.errors.length ? "Invalid"
          : row.unresolved.length ? "Unresolved relationship"
            : row.duplicate ? "Duplicate" : "Ready";
        const issueText = issues || (row.duplicate
          ? `Matches existing record ${row.targetId || row.id}. ${importPlan.duplicateMode === "skip" ? "Will be skipped." : "Will be updated."}`
          : "No issues found.");
        return `<tr><td>${escapeHtml(row.node)}</td>
          <td>${escapeHtml(row.data.name || row.id || "Unnamed record")}</td>
          <td>${escapeHtml(result)}</td><td>${escapeHtml(issueText)}</td></tr>`;
      }).join("")}
      </tbody></table></div>`
    : '<p class="empty-state">No records match this preview filter.</p>';
  content.querySelector("#import-page-indicator").textContent =
    `Page ${importPreviewPage + 1} of ${pageCount} · ${rows.length} records`;
  content.querySelector("#import-previous-page").disabled = importPreviewPage === 0;
  content.querySelector("#import-next-page").disabled = importPreviewPage >= pageCount - 1;

  const summary = getImportSummary(importPlan);
  content.querySelector("#import-summary").innerHTML = `
    <div class="import-count"><span>Records</span><strong>${summary.total}</strong></div>
    <div class="import-count"><span>New records</span><strong>${summary.newRecords}</strong></div>
    <div class="import-count"><span>Existing duplicates</span><strong>${summary.existingDuplicates}</strong></div>
    <div class="import-count"><span>Invalid</span><strong>${summary.invalid}</strong></div>
    <div class="import-count"><span>Unresolved</span><strong>${summary.unresolved}</strong></div>
    <div class="import-count"><span>Eligible for import</span><strong>${summary.eligible}</strong></div>`;
  content.querySelector("#import-node-counts").textContent = Object.entries(importPlan.nodeCounts)
    .map(([node, count]) => `${node}: ${count}`).join(" · ");

  const readyEntries = selectImportEntries(importPlan, importPlan.duplicateMode);
  content.querySelector("#start-import").disabled = readyEntries.length === 0;
  setRollingCtaText(content.querySelector("#start-import"),
    `Review import of ${readyEntries.length} records`);
}

async function analyzeCurrentImport() {
  if (!importFileJson) {
    setStatus("Choose a JSON file before analysing.", "error");
    return;
  }
  importRunState = null;
  content.querySelector("#import-result").textContent = "";
  content.querySelector("#import-batch-results").replaceChildren();
  content.querySelector("#import-progress").value = 0;
  const requestedNode = content.querySelector("#import-node").value;
  const duplicateMode = content.querySelector("#duplicate-mode").value;
  setStatus("Validating JSON records and relationships...");
  try {
    importPlan = await analyzeImport(importFileJson, requestedNode, duplicateMode);
    importPreviewPage = 0;
    content.querySelector("#import-review").hidden = false;
    renderImportPreview();
    setStatus("Review the validation results before importing.", "success");
  } catch (error) {
    importPlan = null;
    importRunState = null;
    content.querySelector("#import-review").hidden = true;
    setStatus(
      isDatabasePermissionDenied(error)
        ? getDatabaseErrorMessage(error, "checking database records for the import preview")
        : error.message || "Unable to analyse this JSON file.",
      "error"
    );
  }
}

function renderImportBatchResults(batches, completed, failures) {
  const list = content.querySelector("#import-batch-results");
  if (!list) return;
  list.replaceChildren();
  batches.forEach((batch, index) => {
    const item = document.createElement("li");
    const failure = failures.get(index);
    item.className = completed.has(index)
      ? "import-batch-succeeded"
      : failure ? "import-batch-failed" : "import-batch-pending";
    const result = completed.has(index)
      ? "Succeeded"
      : failure ? `Failed: ${failure}` : "Pending";
    item.textContent = `Batch ${index + 1} of ${batches.length} (${batch.length} records): ${result}`;
    list.append(item);
  });
}

async function runImport() {
  if (!importPlan) return;
  const entries = selectImportEntries(importPlan, importPlan.duplicateMode);
  if (!entries.length) return;
  const progress = content.querySelector("#import-progress");
  const result = content.querySelector("#import-result");
  const totalBatches = Math.ceil(entries.length / IMPORT_BATCH_SIZE);
  const batches = Array.from({ length: totalBatches }, (_, index) =>
    entries.slice(index * IMPORT_BATCH_SIZE, (index + 1) * IMPORT_BATCH_SIZE)
  );
  if (!importRunState || importRunState.plan !== importPlan) {
    importRunState = {
      plan: importPlan,
      completed: new Set(),
      failures: new Map()
    };
  }
  const { completed, failures } = importRunState;
  const completedRecords = () => [...completed].reduce(
    (total, index) => total + batches[index].length, 0
  );
  progress.value = completedRecords();
  progress.max = entries.length;
  result.textContent = "";
  renderImportBatchResults(batches, completed, failures);
  setStatus("Importing records in batches...");

  for (let index = 0; index < batches.length; index += 1) {
    if (completed.has(index)) continue;
    const batch = batches[index];
    try {
      await writeRecordsBatch(batch);
      completed.add(index);
      failures.delete(index);
      progress.value = completedRecords();
      setStatus(`Imported ${progress.value} of ${entries.length} records (batch ${index + 1} of ${totalBatches}).`);
      renderImportBatchResults(batches, completed, failures);
    } catch (error) {
      failures.set(index, error.message || "Firebase write failed.");
      recordsCache = {};
      renderImportBatchResults(batches, completed, failures);
      const laterBatches = batches.length - index - 1;
      result.textContent =
        `Import paused: ${completed.size} of ${totalBatches} batches succeeded (${completedRecords()} records). ` +
        `Batch ${index + 1} failed: ${failures.get(index)}. ` +
        (laterBatches ? `${laterBatches} later batches are pending. ` : "No later batches were attempted. ") +
        "Retry resumes at the failed batch using the same stable record IDs.";
      setStatus("Import paused; successful batches are retained and can be safely resumed.", "error");
      return;
    }
  }

  recordsCache = {};
  try {
    for (const node of ["clothing", "hairstyles", "tattoos"]) {
      const importedIds = entries.filter((entry) => entry.node === node).map((entry) => entry.id);
      if (importedIds.length) await recalculateAffectedOutfits(node, importedIds);
    }
    result.textContent =
      `Import complete: ${completedRecords()} records written in ${completed.size} successful batches. ` +
      "Invalid records, unresolved relationships, and skipped duplicates were not changed.";
    content.querySelector("#start-import").disabled = true;
    setRollingCtaText(content.querySelector("#start-import"), "Import complete");
    setStatus("Import completed successfully.", "success");
  } catch (error) {
    result.textContent =
      `All ${completedRecords()} records were imported in ${completed.size} successful batches, ` +
      `but an outfit price recalculation failed: ${error.message || "Firebase update failed."} ` +
      "Retrying will skip the completed write batches and retry recalculation.";
    setStatus("Import succeeded but derived outfit prices need review.", "error");
    recordsCache = {};
  }
}

async function renderImportSection() {
  importPlan = null;
  importFileJson = null;
  importRunState = null;
  content.innerHTML = `
    <div class="section-header">
      <div class="section-heading">
        <h1>Import Data</h1>
        <p class="section-description">Validate wardrobe JSON and review every change before writing. No file is imported automatically.</p>
      </div>
    </div>
    <section class="import-panel">
      <form id="import-form" class="import-form">
        <div class="form-field">
          <label for="import-file">JSON file</label>
          <input id="import-file" type="file" accept=".json,application/json" required>
        </div>
        <div class="form-field">
          <label for="import-node">Import node</label>
          <select id="import-node">
            <option value="">Auto-detect combined file</option>
            ${IMPORT_NODES.map((node) => `<option value="${node}">${node}</option>`).join("")}
          </select>
        </div>
        <div class="form-field">
          <label for="duplicate-mode">Duplicate records</label>
          <select id="duplicate-mode">
            <option value="skip">Skip duplicates (default)</option>
            <option value="update">Update matching records</option>
          </select>
        </div>
        <div class="form-actions">
          <button class="cta-animated" type="submit">Analyze JSON</button>
        </div>
      </form>
      <details class="json-source-preview">
        <summary>File contents preview</summary>
        <pre id="json-file-preview">Choose a JSON file to preview it.</pre>
      </details>
      <section id="import-review" class="import-review" hidden>
        <h2>Validation preview</h2>
        <p id="import-node-counts"></p>
        <div id="import-summary" class="import-summary"></div>
        <div class="import-preview-toolbar">
          <label for="import-preview-filter">Show records</label>
          <select id="import-preview-filter">
            <option value="all">All</option><option value="valid">Ready</option>
            <option value="invalid">Invalid</option><option value="unresolved">Unresolved relationships</option>
            <option value="duplicates">Duplicates</option>
          </select>
        </div>
        <div id="import-record-preview"></div>
        <nav class="pagination-controls" aria-label="Import preview pages">
          <button class="secondary-button" id="import-previous-page" type="button">Previous</button>
          <span id="import-page-indicator"></span>
          <button class="secondary-button" id="import-next-page" type="button">Next</button>
        </nav>
        <progress id="import-progress" value="0" max="1"></progress>
        <ol id="import-batch-results" aria-live="polite"></ol>
        <p id="import-result" role="status" aria-live="polite"></p>
        <div class="form-actions">
          <button class="cta-animated" id="start-import" type="button">Review import</button>
          <button class="secondary-button" id="cancel-import" type="button">Cancel</button>
        </div>
      </section>
    </section>`;

  initRollingCtas(content);
  const fileInput = content.querySelector("#import-file");
  fileInput.addEventListener("change", async () => {
    importPlan = null;
    importRunState = null;
    content.querySelector("#import-review").hidden = true;
    content.querySelector("#import-result").textContent = "";
    content.querySelector("#import-batch-results").replaceChildren();
    content.querySelector("#import-progress").value = 0;
    const file = fileInput.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      importFileJson = JSON.parse(text);
      const previewText = JSON.stringify(importFileJson, null, 2);
      content.querySelector("#json-file-preview").textContent =
        previewText.length > 30000 ? `${previewText.slice(0, 30000)}\n… preview truncated …` : previewText;
      setStatus(`${file.name} loaded. Analyze it to inspect records and relationships.`);
    } catch (error) {
      importFileJson = null;
      content.querySelector("#json-file-preview").textContent = "The selected file is not valid JSON.";
      setStatus("Could not read the selected JSON file.", "error");
    }
  });

  content.querySelector("#import-form").addEventListener("submit", (event) => {
    event.preventDefault();
    analyzeCurrentImport();
  });
  content.querySelector("#duplicate-mode").addEventListener("change", () => {
    if (importFileJson) analyzeCurrentImport();
  });
  content.querySelector("#import-preview-filter").addEventListener("change", () => {
    importPreviewPage = 0;
    renderImportPreview();
  });
  content.querySelector("#import-previous-page").addEventListener("click", () => {
    importPreviewPage -= 1;
    renderImportPreview();
  });
  content.querySelector("#import-next-page").addEventListener("click", () => {
    importPreviewPage += 1;
    renderImportPreview();
  });
  content.querySelector("#start-import").addEventListener("click", () => {
    if (!importPlan) return;
    const entries = selectImportEntries(importPlan, importPlan.duplicateMode);
    document.querySelector("#import-confirm-summary").textContent =
      `${entries.length} records will be written in batches of ${IMPORT_BATCH_SIZE}. No other database nodes will be replaced.`;
    document.querySelector("#import-confirm-dialog").showModal();
  });
  content.querySelector("#cancel-import").addEventListener("click", () => {
    importPlan = null;
    importRunState = null;
    content.querySelector("#import-review").hidden = true;
    setStatus("Import preview cancelled.");
  });
}

async function renderDashboard() {
  await refreshCache(["outfits", "categories", "clothing", "hairstyles"]);
  const outfits = Object.values(recordsCache.outfits || {});
  const featuredOutfits = outfits.filter((outfit) => outfit.featured).length;
  const recentOutfits = [...outfits]
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, 5);
  const missingImages = outfits.filter((outfit) => !String(outfit.image || "").trim()).length;
  const incompletePrices = outfits.filter((outfit) =>
    !Number.isFinite(outfit.total_price) || outfit.total_price < 0
  ).length;
  const missingAttribution = outfits.filter((outfit) =>
    !String(outfit.creator || "").trim() || !String(outfit.attribution || "").trim()
  ).length;
  content.innerHTML = `
    <div class="section-header">
      <div class="section-heading">
        <h1>Overview</h1>
        <p class="section-description">Editorial publishing overview and recent outfit activity.</p>
      </div>
    </div>
    <dl class="stats-grid">
      <div class="stat-card"><dt>Total outfits</dt><dd>${outfits.length}</dd></div>
      <div class="stat-card"><dt>Published outfits</dt><dd>${outfits.filter((outfit) => outfit.published).length}</dd></div>
      <div class="stat-card"><dt>Draft outfits</dt><dd>${outfits.filter((outfit) => !outfit.published).length}</dd></div>
      <div class="stat-card"><dt>Featured outfits</dt><dd>${featuredOutfits}</dd></div>
      <div class="stat-card"><dt>Collections</dt><dd>${Object.keys(recordsCache.categories || {}).length}</dd></div>
    </dl>
    <section class="catalogue-overview" aria-label="Catalogue counts">
      <h2>Catalogue overview</h2>
      <dl class="catalogue-stats">
        <div><dt>Clothing items</dt><dd>${Object.keys(recordsCache.clothing || {}).length}</dd></div>
        <div><dt>Hair &amp; grooming items</dt><dd>${Object.keys(recordsCache.hairstyles || {}).length}</dd></div>
      </dl>
    </section>
    <section class="dashboard-attention" aria-label="Editorial checks">
      <h2>Editorial checks</h2>
      <div class="dashboard-attention__items">
        <p><strong>${missingImages}</strong><span>outfits missing images</span></p>
        <p><strong>${incompletePrices}</strong><span>incomplete prices</span></p>
        <p><strong>${missingAttribution}</strong><span>need creator attribution</span></p>
      </div>
    </section>
    <section class="recent-panel">
      <h2>Recently added outfits</h2>
      ${recentOutfits.length
        ? `<ul class="recent-list">${recentOutfits
            .map((outfit) => `<li>
              <div class="recent-outfit__image">${outfit.image
                ? `<img src="${escapeHtml(imagePreviewSource(outfit.image))}" alt="" style="${imageAdjustmentStyle(outfit)}" loading="lazy"><span class="image-placeholder" hidden>No image</span>`
                : '<span class="image-placeholder">No image</span>'}</div>
              <div class="recent-outfit__copy">
                <strong>${escapeHtml(outfit.name || "Unnamed outfit")}</strong>
                <small>${escapeHtml(outfit.character || "Character unspecified")}</small>
              </div>
              <span class="status-badge ${outfit.published ? "published" : "draft"}">${outfit.published ? "Published" : "Draft"}</span>
            </li>`).join("")}</ul>`
        : '<p class="empty-state">No outfits yet.</p>'}
    </section>`;
  bindImageFallbacks(content);
}

document.querySelectorAll("[data-section]").forEach((button) => {
  button.addEventListener("click", () => {
    const section = button.dataset.section;
    const node = sectionNodes[section] || section;
    renderSection(section).catch((error) => {
      setStatus(getDatabaseErrorMessage(error, `loading the ${section} section`, node), "error");
    });
    adminShell?.classList.remove("nav-open");
    mobileMenuButton?.setAttribute("aria-expanded", "false");
  });
});

logoutButton.addEventListener("click", async () => {
  logoutButton.disabled = true;
  try {
    await logout();
    location.href = "login.html";
  } catch (error) {
    setStatus(
      error?.code === "auth/network-request-failed"
        ? "Unable to sign out because the network request failed. Try again."
        : "Unable to sign out. Check the Firebase Authentication connection and try again.",
      "error"
    );
  } finally {
    logoutButton.disabled = false;
  }
});

mobileMenuButton?.addEventListener("click", () => {
  const isOpen = adminShell.classList.toggle("nav-open");
  mobileMenuButton.setAttribute("aria-expanded", String(isOpen));
});

deleteCancel?.addEventListener("click", () => {
  pendingDelete = null;
  deleteDialog?.close();
});

deleteConfirm?.addEventListener("click", async () => {
  if (!pendingDelete) return;
  try {
    await deleteRecord(pendingDelete.node, pendingDelete.id);
    delete recordsCache[pendingDelete.node];
    setStatus("Record deleted.", "success");
    await renderSection(pendingDelete.section);
  } catch (error) {
    setStatus(getDatabaseErrorMessage(
      error,
      `deleting the ${pendingDelete?.node || "catalogue"} record`,
      pendingDelete?.node || ""
    ), "error");
  } finally {
    pendingDelete = null;
    deleteDialog?.close();
  }
});

document.querySelector("#import-confirm-cancel")?.addEventListener("click", () => {
  document.querySelector("#import-confirm-dialog").close();
});

initRollingCtas(document);
document.querySelector("#import-confirm-start")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  document.querySelector("#import-confirm-cancel").disabled = true;
  document.querySelector("#import-confirm-dialog").close();
  try {
    await runImport();
  } finally {
    button.disabled = false;
    document.querySelector("#import-confirm-cancel").disabled = false;
  }
});

async function initializeAdmin(user) {
  if (!user) {
    location.href = "login.html";
    return;
  }
  if (!isAdministrator(user)) {
    try {
      await logout();
    } catch (error) {
      setStatus("Unauthorized administrator session could not be cleared. Redirecting to login.", "error");
    }
    location.href = "login.html";
    return;
  }
  content.hidden = false;
  setStatus("Loading CMS data...");
  try {
    await renderSection(activeSection);
    if (!optionalNodeErrors.size) setStatus("");
  } catch (error) {
    const node = sectionNodes[activeSection] || activeSection;
    setStatus(getDatabaseErrorMessage(error, `initializing the ${activeSection} section`, node), "error");
  }
}

observeAuth((user) => initializeAdmin(user).catch((error) => {
    content.hidden = true;
    setStatus(
      getDatabaseErrorMessage(error, "initializing the CMS"),
      "error"
    );
  }));
