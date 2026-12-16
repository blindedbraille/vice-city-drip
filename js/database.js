import { db } from "./firebase-config.js";
import {
  ref,
  get,
  push,
  set,
  update,
  remove,
  query,
  orderByChild,
  equalTo,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

const nodeCache = new Map();
export const RECORD_UPDATE_BATCH_SIZE = 250;

export async function getAll(node) {
  if (!nodeCache.has(node)) {
    const request = get(ref(db, node))
      .then((snapshot) => snapshot.exists() ? snapshot.val() : {})
      .catch((error) => {
        nodeCache.delete(node);
        throw error;
      });
    nodeCache.set(node, request);
  }
  return nodeCache.get(node);
}

export function clearNodeCache(node) {
  if (node) nodeCache.delete(node);
  else nodeCache.clear();
}

export async function getRecord(node, id) {
  const snapshot = await get(ref(db, `${node}/${id}`));
  return snapshot.exists() ? snapshot.val() : null;
}

export async function getPublishedOutfits() {
  const snapshot = await get(query(
    ref(db, "outfits"),
    orderByChild("published"),
    equalTo(true)
  ));
  return snapshot.exists() ? snapshot.val() : {};
}

export async function createRecord(node, data) {
  const key = push(ref(db, node)).key;
  const record = { ...data, id: key, updated_at: serverTimestamp() };
  if (!Object.prototype.hasOwnProperty.call(record, "created_at")) {
    record.created_at = serverTimestamp();
  }
  await set(ref(db, `${node}/${key}`), record);
  clearNodeCache(node);
  return key;
}

export async function updateRecord(node, id, data) {
  await update(ref(db, `${node}/${id}`), {
    ...data,
    updated_at: serverTimestamp()
  });
  clearNodeCache(node);
}

export async function deleteRecord(node, id) {
  await remove(ref(db, `${node}/${id}`));
  clearNodeCache(node);
}

export async function writeRecordsBatch(entries) {
  const updates = {};
  for (const { node, id, data } of entries) {
    updates[`${node}/${id}`] = {
      ...data,
      id,
      created_at: data.created_at ?? serverTimestamp(),
      updated_at: serverTimestamp()
    };
  }
  if (Object.keys(updates).length) {
    await update(ref(db), updates);
    clearNodeCache();
  }
}

export async function updateStoreAssociationsBatch(node, entries) {
  if (!["clothing", "hairstyles", "tattoos"].includes(node)) {
    throw new Error("Store associations can only be updated for clothing, grooming, and tattoos.");
  }
  const updates = {};
  for (const { id, storeIds } of entries) {
    updates[`${node}/${id}/store_ids`] = storeIds;
    updates[`${node}/${id}/updated_at`] = serverTimestamp();
  }
  if (Object.keys(updates).length) {
    await update(ref(db), updates);
    clearNodeCache(node);
  }
}

export async function validateRelationships(node, data) {
  const references = {
    outfits: [
      ["category_ids", "categories"],
      ["clothing_ids", "clothing"],
      ["hairstyle_ids", "hairstyles"],
      ["tattoo_ids", "tattoos"]
    ],
    clothing: [["store_ids", "stores"]],
    hairstyles: [["store_ids", "stores"]],
    tattoos: [["store_ids", "stores"]]
  }[node] || [];

  const unresolved = [];
  for (const [field, relatedNode] of references) {
    const ids = Array.isArray(data[field])
      ? data[field].map(String)
      : Object.keys(data[field] || {});
    if (!ids.length) continue;
    const related = await getAll(relatedNode);
    for (const id of ids) {
      if (!related[id]) unresolved.push({ field, id, node: relatedNode });
    }
  }
  return unresolved;
}

export async function canDeleteRecord(node, id) {
  if (node === "outfits") return true;

  if (node === "clothing") {
    const outfits = await getAll("outfits");
    return !Object.values(outfits).some((outfit) =>
      relationIds(outfit.clothing_ids).includes(id)
    );
  }
  if (node === "hairstyles") {
    const outfits = await getAll("outfits");
    return !Object.values(outfits).some((outfit) =>
      relationIds(outfit.hairstyle_ids).includes(id)
    );
  }
  if (node === "tattoos") {
    const outfits = await getAll("outfits");
    return !Object.values(outfits).some((outfit) =>
      relationIds(outfit.tattoo_ids).includes(id)
    );
  }
  if (node === "stores") {
    const [clothing, hairstyles, tattoos] = await Promise.all([
      getAll("clothing"),
      getAll("hairstyles"),
      getAll("tattoos")
    ]);
    const usedByClothing = Object.values(clothing).some((item) =>
      relationIds(item.store_ids).includes(id)
    );
    const usedByHairstyles = Object.values(hairstyles).some((item) =>
      relationIds(item.store_ids).includes(id)
    );
    const usedByTattoos = Object.values(tattoos).some((item) =>
      relationIds(item.store_ids).includes(id)
    );
    return !(usedByClothing || usedByHairstyles || usedByTattoos);
  }
  if (node === "categories") {
    const outfits = await getAll("outfits");
    return !Object.values(outfits).some((outfit) =>
      relationIds(outfit.category_ids).includes(id)
    );
  }
  return true;
}

function relationIds(value) {
  return Array.isArray(value) ? value.map(String) : Object.keys(value || {});
}

export function keyedIds(values) {
  return (values || []).reduce((result, value) => {
    result[value] = true;
    return result;
  }, {});
}

export function getSelectedIds(value) {
  if (!value) return {};
  if (Array.isArray(value)) return keyedIds(value);
  return value;
}
