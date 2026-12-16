import { getAll } from "./database.js";

export const IMPORT_NODES = ["outfits", "clothing", "hairstyles", "tattoos", "stores", "categories"];
export const IMPORT_BATCH_SIZE = 250;

const IMPORT_WRITE_ORDER = ["stores", "categories", "clothing", "hairstyles", "tattoos", "outfits"];
const GROOMING_TYPES = [
  "Hairstyle",
  "Hair colour",
  "Facial hair",
  "Facial hair colour",
  "Makeup"
];

const FIREBASE_FORBIDDEN_KEY = /[.#$\[\]/]/;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function safeKey(value) {
  const key = String(value);
  if (!key || FIREBASE_FORBIDDEN_KEY.test(key)) return null;
  return key;
}

function sourceKey(sourceId) {
  const bytes = new TextEncoder().encode(String(sourceId));
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return `source_${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}`;
}

function recordEntries(node, value) {
  if (Array.isArray(value)) {
    return value.map((record) => ["", record]);
  }
  if (!isRecord(value)) {
    throw new Error(`The ${node} node must be an object or array of records.`);
  }
  if ("name" in value || "id" in value || "source_id" in value) {
    return [["record", value]];
  }
  return Object.entries(value);
}

function resolveNodeData(json, requestedNode) {
  if (!isRecord(json) && !Array.isArray(json)) {
    throw new Error("The JSON root must be an object or an array of records.");
  }

  if (requestedNode) {
    const nodeValue = isRecord(json) && Object.hasOwn(json, requestedNode)
      ? json[requestedNode]
      : json;
    return [[requestedNode, nodeValue]];
  }
  if (Array.isArray(json)) {
    throw new Error("Choose a database node for this array file.");
  }

  const nodes = Object.entries(json).filter(([key]) => IMPORT_NODES.includes(key));
  if (!nodes.length) {
    throw new Error("No supported database nodes were detected. Choose a node for a single-node file.");
  }
  const unsupported = Object.keys(json).filter((key) => !IMPORT_NODES.includes(key));
  if (unsupported.length) {
    throw new Error(`Unsupported top-level key(s): ${unsupported.join(", ")}`);
  }
  return nodes;
}

function normalizedEntries(node, value) {
  return recordEntries(node, value).map(([sourceKeyValue, raw]) => {
    const errors = [];
    if (!isRecord(raw)) {
      return {
        node,
        id: sourceKeyValue,
        data: {},
        errors: ["Record must be a JSON object."],
        unresolved: []
      };
    }

    const sourceId = raw.source_id == null ? "" : String(raw.source_id).trim();
    const suppliedId = raw.id == null ? "" : String(raw.id).trim();
    const objectKey = sourceKeyValue && sourceKeyValue !== "record" ? sourceKeyValue : "";
    const explicitId = suppliedId ? safeKey(suppliedId) : null;
    let id = explicitId || (!suppliedId && objectKey ? safeKey(objectKey) : null);
    if (!id && sourceId) id = sourceKey(sourceId);
    if (!id) errors.push("Missing a stable id or source_id, or the id contains invalid Firebase key characters.");

    const data = { ...raw };
    delete data.id;
    if (sourceId) data.source_id = sourceId;
    for (const field of ["category_ids", "clothing_ids", "hairstyle_ids", "tattoo_ids", "store_ids"]) {
      if (Array.isArray(data[field])) {
        data[field] = Object.fromEntries(data[field].map((id) => [String(id), true]));
      } else if (data[field] != null && !isRecord(data[field])) {
        errors.push(`${field} must be an array of IDs or a keyed object.`);
      }
    }
    if (typeof data.characters === "string") {
      data.characters = data.characters.split(",").map((value) => value.trim()).filter(Boolean);
    }
    if (data.price === null) delete data.price;
    if (data.body_area === null) delete data.body_area;
    const imageOnlyUpdate = ["clothing", "hairstyles", "tattoos"].includes(node) &&
      typeof data.image === "string" &&
      Object.keys(data).every((field) => ["image", "source_id", "source_url"].includes(field));
    if (data.image !== undefined && typeof data.image !== "string") {
      errors.push("image must be a repository-relative path or URL string.");
    }

    if (node === "clothing") {
      if (!imageOnlyUpdate && (typeof data.name !== "string" || !data.name.trim())) {
        errors.push("Missing required field: name.");
      }
      if (data.price !== undefined && data.price !== null &&
          (typeof data.price !== "number" || !Number.isFinite(data.price) || data.price < 0)) {
        errors.push("price must be a non-negative number or omitted when unknown.");
      }
    } else if (node === "hairstyles") {
      if (!imageOnlyUpdate && (typeof data.name !== "string" || !data.name.trim())) {
        errors.push("Missing required field: name.");
      }
      if (!imageOnlyUpdate && !GROOMING_TYPES.includes(data.type)) {
        errors.push(`type must be one of: ${GROOMING_TYPES.join(", ")}.`);
      }
      if (data.price !== undefined && data.price !== null &&
          (typeof data.price !== "number" || !Number.isFinite(data.price) || data.price < 0)) {
        errors.push("price must be a non-negative number or omitted when unknown.");
      }
    } else if (node === "tattoos") {
      if (!imageOnlyUpdate && (typeof data.name !== "string" || !data.name.trim())) {
        errors.push("Missing required field: name.");
      }
      if (!imageOnlyUpdate && (typeof data.type !== "string" || !data.type.trim())) {
        errors.push("Missing required field: type.");
      }
      if (data.body_area !== undefined && data.body_area !== null &&
          typeof data.body_area !== "string") {
        errors.push("body_area must be a string or omitted when unknown.");
      }
      if (data.price !== undefined && data.price !== null &&
          (typeof data.price !== "number" || !Number.isFinite(data.price) || data.price < 0)) {
        errors.push("price must be a non-negative number or omitted when unknown.");
      }
      if (data.characters !== undefined &&
          (!Array.isArray(data.characters) || data.characters.some((value) => typeof value !== "string"))) {
        errors.push("characters must be an array of strings.");
      }
    } else if (node === "stores") {
      if (typeof data.name !== "string" || !data.name.trim()) errors.push("Missing required field: name.");
      if (typeof data.type !== "string" || !data.type.trim()) errors.push("Missing required field: type.");
      data.location_status = data.location_status || "unresolved";
    } else if (node === "categories") {
      if (typeof data.name !== "string" || !data.name.trim()) errors.push("Missing required field: name.");
      if (typeof data.slug !== "string" || !data.slug.trim()) errors.push("Missing required field: slug.");
      if (typeof data.featured !== "boolean") errors.push("featured must be a boolean.");
      if (!Number.isFinite(data.display_order)) errors.push("display_order must be a number.");
    } else if (node === "outfits") {
      if (typeof data.name !== "string" || !data.name.trim()) errors.push("Missing required field: name.");
      if (typeof data.slug !== "string" || !data.slug.trim()) errors.push("Missing required field: slug.");
      if (data.published !== undefined && typeof data.published !== "boolean") {
        errors.push("published must be a boolean.");
      }
      for (const field of ["clothing_price", "hair_price", "makeup_price", "tattoo_price", "total_price"]) {
        if (data[field] !== undefined && data[field] !== null &&
            (typeof data[field] !== "number" || !Number.isFinite(data[field]) || data[field] < 0)) {
          errors.push(`${field} must be a non-negative number, null, or omitted.`);
        }
      }
    }

    return {
      node,
      id,
      data,
      errors,
      unresolved: [],
      sourceId,
      imageOnlyUpdate: imageOnlyUpdate && !data.name
    };
  });
}

function referencedIds(value) {
  if (Array.isArray(value)) return value.map(String);
  if (!isRecord(value)) return [];
  return Object.keys(value);
}

function relationshipFields(node) {
  return {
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
}

function addAlias(index, alias, id) {
  if (!alias) return;
  if (!index.has(alias)) index.set(alias, new Set());
  index.get(alias).add(id);
}

function createRelationshipIndexes(existing, activeRows) {
  const ids = Object.fromEntries(IMPORT_NODES.map((node) => [node, new Set()]));
  const sourceIds = Object.fromEntries(IMPORT_NODES.map((node) => [node, new Map()]));
  const recordIds = Object.fromEntries(IMPORT_NODES.map((node) => [node, new Map()]));

  for (const node of IMPORT_NODES) {
    for (const [id, record] of Object.entries(existing[node] || {})) {
      ids[node].add(id);
      if (record?.source_id != null) {
        addAlias(sourceIds[node], String(record.source_id).trim(), id);
      }
    }
  }

  for (const row of activeRows) {
    const targetId = row.duplicate ? row.targetId : row.id;
    addAlias(recordIds[row.node], row.id, targetId);
    addAlias(recordIds[row.node], targetId, targetId);
    if (row.sourceId) addAlias(sourceIds[row.node], row.sourceId, targetId);
    ids[row.node].add(targetId);
  }

  return { ids, sourceIds, recordIds };
}

function resolveReference(reference, node, indexes) {
  if (indexes.ids[node].has(reference)) return reference;

  const recordMatches = indexes.recordIds[node].get(reference);
  if (recordMatches?.size === 1) return [...recordMatches][0];
  if (recordMatches?.size > 1) return null;

  const sourceMatches = indexes.sourceIds[node].get(reference);
  return sourceMatches?.size === 1 ? [...sourceMatches][0] : null;
}

export async function analyzeImport(json, requestedNode, duplicateMode = "skip", existingOverride = null) {
  const nodeValues = resolveNodeData(json, requestedNode);
  const nodeRecords = Object.fromEntries(
    nodeValues.map(([node, value]) => [node, normalizedEntries(node, value)])
  );
  const existing = existingOverride
    ? Object.fromEntries(IMPORT_NODES.map((node) => [node, existingOverride[node] || {}]))
    : Object.fromEntries(await Promise.all(
        IMPORT_NODES.map(async (node) => [node, await getAll(node)])
      ));
  const rows = Object.values(nodeRecords).flat();
  const fileIds = new Map();
  const fileSources = new Map();
  const existingSourceIds = Object.fromEntries(IMPORT_NODES.map((node) => [node, new Map()]));

  for (const node of IMPORT_NODES) {
    for (const [id, record] of Object.entries(existing[node] || {})) {
      if (record?.source_id == null) continue;
      addAlias(existingSourceIds[node], String(record.source_id).trim(), id);
    }
  }

  rows.forEach((row) => {
    if (row.id) {
      const identity = `${row.node}/${row.id}`;
      if (fileIds.has(identity)) row.errors.push(`Duplicate id in this file: ${row.id}.`);
      else fileIds.set(identity, row);
    }
    if (row.sourceId) {
      const identity = `${row.node}/${row.sourceId}`;
      if (fileSources.has(identity)) row.errors.push(`Duplicate source_id in this file: ${row.sourceId}.`);
      else fileSources.set(identity, row);
    }
  });

  for (const row of rows) {
    const records = existing[row.node] || {};
    const matchById = row.id && Object.hasOwn(records, row.id) ? row.id : null;
    const matchesBySource = row.sourceId
      ? [...(existingSourceIds[row.node].get(row.sourceId) || [])]
      : [];
    const matchedIds = [...new Set([matchById, ...matchesBySource].filter(Boolean))];
    if (matchedIds.length > 1) {
      row.errors.push("Ambiguous duplicate: id and source_id match different existing records.");
    } else if (matchedIds.length === 1) {
      row.duplicate = true;
      row.targetId = matchedIds[0];
      row.existingData = records[matchedIds[0]];
    }
    if (row.node === "outfits" && row.data.published === undefined && !row.duplicate) {
      row.errors.push("published must be a boolean for new outfits.");
    }
    if (row.imageOnlyUpdate && !row.duplicate) {
      row.errors.push("Image-only updates must match an existing record by id or source_id.");
    }
    if (row.duplicate && row.data.image &&
        row.existingData?.image && row.data.image !== row.existingData.image) {
      row.warnings = ["This update replaces an existing image association; review it before importing."];
    }
  }

  const existingSlugs = new Map(Object.entries(existing.outfits || {})
    .filter(([, record]) => typeof record?.slug === "string")
    .map(([id, record]) => [record.slug.toLowerCase(), id]));
  const fileSlugs = new Map();
  const normalizeName = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  const existingTattooNames = new Map();
  for (const [id, record] of Object.entries(existing.tattoos || {})) {
    if (typeof record?.name !== "string") continue;
    const key = normalizeName(record.name);
    if (!existingTattooNames.has(key)) existingTattooNames.set(key, new Set());
    existingTattooNames.get(key).add(id);
  }
  const fileTattooNames = new Map();
  for (const row of rows.filter((entry) => entry.node === "outfits" && typeof entry.data.slug === "string")) {
    const slug = row.data.slug.trim().toLowerCase();
    const targetId = row.duplicate ? row.targetId : row.id;
    const existingId = existingSlugs.get(slug);
    if (existingId && existingId !== targetId) {
      row.errors.push(`Duplicate outfit slug already exists on record ${existingId}: ${row.data.slug}.`);
    }
    if (fileSlugs.has(slug) && fileSlugs.get(slug) !== row.id) {
      row.errors.push(`Duplicate outfit slug in this file: ${row.data.slug}.`);
    } else {
      fileSlugs.set(slug, row.id);
    }
  }

  for (const row of rows.filter((entry) =>
    entry.node === "tattoos" && !entry.duplicate && typeof entry.data.name === "string"
  )) {
    const nameKey = normalizeName(row.data.name);
    const sameNameIds = [...(existingTattooNames.get(nameKey) || [])];
    if (sameNameIds.length) {
      row.errors.push(`Potential duplicate tattoo name; review existing record(s): ${sameNameIds.join(", ")}.`);
    }
    if (fileTattooNames.has(nameKey)) {
      row.errors.push(`Duplicate tattoo name in this file: ${row.data.name}.`);
    } else {
      fileTattooNames.set(nameKey, row.id);
    }
  }

  const activeRows = new Set(rows.filter((row) =>
    !row.errors.length && (!row.duplicate || duplicateMode === "update")
  ));
  const relationshipReferences = new Map();
  for (const row of rows) {
    relationshipReferences.set(row, relationshipFields(row.node).map(([field, relatedNode]) => ({
      field,
      relatedNode,
      references: referencedIds(row.data[field])
    })));
  }

  let finalRelationships = new Map();
  while (true) {
    const active = [...activeRows];
    const indexes = createRelationshipIndexes(existing, active);
    const blockedRows = [];
    finalRelationships = new Map();

    for (const row of active) {
      const resolvedFields = {};
      const unresolved = [];
      for (const { field, relatedNode, references } of relationshipReferences.get(row)) {
        const resolved = {};
        for (const reference of references) {
          const targetId = resolveReference(reference, relatedNode, indexes);
          if (targetId) resolved[targetId] = true;
          else unresolved.push(`${field}: ${relatedNode}/${reference}`);
        }
        resolvedFields[field] = resolved;
      }
      row.unresolved = unresolved;
      finalRelationships.set(row, resolvedFields);
      if (unresolved.length) blockedRows.push(row);
    }

    if (!blockedRows.length) break;
    blockedRows.forEach((row) => activeRows.delete(row));
  }

  for (const row of activeRows) {
    for (const [field, resolved] of Object.entries(finalRelationships.get(row) || {})) {
      if (row.data[field] != null) row.data[field] = resolved;
    }
  }

  return {
    rows,
    nodeCounts: Object.fromEntries(nodeValues.map(([node]) => [
      node,
      nodeRecords[node].length
    ])),
    duplicateMode
  };
}

export function getImportSummary(plan) {
  const rows = plan?.rows || [];
  const eligible = selectImportEntries(plan, plan?.duplicateMode || "skip");
  return {
    total: rows.length,
    newRecords: rows.filter((row) =>
      !row.duplicate && !row.errors.length && !row.unresolved.length
    ).length,
    invalid: rows.filter((row) => row.errors.length > 0).length,
    unresolved: rows.filter((row) => !row.errors.length && row.unresolved.length > 0).length,
    existingDuplicates: rows.filter((row) => row.duplicate).length,
    eligible: eligible.length
  };
}

export function selectImportEntries(plan, duplicateMode = plan?.duplicateMode || "skip") {
  if (duplicateMode !== plan.duplicateMode) {
    throw new Error("Reanalyze the import after changing duplicate mode.");
  }
  const entries = plan.rows.flatMap((row) => {
    if (row.errors.length || row.unresolved.length) return [];
    if (row.duplicate && duplicateMode !== "update") return [];
    const id = row.duplicate ? row.targetId || row.id : row.id;
    const data = row.duplicate && duplicateMode === "update"
      ? { ...(row.existingData || {}), ...row.data }
      : { ...row.data };
    return [{ node: row.node, id, data }];
  });
  const nodeOrder = new Map(IMPORT_WRITE_ORDER.map((node, index) => [node, index]));
  return entries.sort((a, b) => nodeOrder.get(a.node) - nodeOrder.get(b.node));
}

export function getImportErrorLabel(row) {
  return [
    ...row.errors,
    ...row.unresolved.map((item) => `Unresolved relationship: ${item}`),
    ...(row.warnings || []).map((item) => `Warning: ${item}`)
  ]
    .join(" ");
}
