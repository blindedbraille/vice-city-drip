const validPrice = (price) => Number.isFinite(price) && price >= 0;

export function outfitItemPrice(record, id, field, pricing = {}) {
  const override = pricing.pricing_mode === "manual" ? pricing.price_overrides?.[field]?.[id] : undefined;
  if (validPrice(override)) return override;
  return validPrice(record?.price) ? record.price : null;
}

function subtotal(ids, records = {}, field, pricing, override) {
  const values = [...ids].map((id) => outfitItemPrice(records[id], id, field, pricing));
  const knownItems = values.filter(validPrice);
  const complete = knownItems.length === values.length;
  const knownValue = knownItems.reduce((sum, value) => sum + value, 0);
  if (validPrice(override)) {
    return { complete: true, value: override, knownValue: override, knownCount: values.length };
  }
  return {
    complete,
    value: complete ? knownValue : null,
    knownValue,
    knownCount: knownItems.length
  };
}

export function calculateOutfitPrices(selectedRelations, clothing = {}, hairstyles = {}, tattoos = {}, pricing = {}) {
  const overrides = pricing.pricing_mode === "manual" ? pricing.price_overrides || {} : {};
  const clothingSubtotal = subtotal(selectedRelations.clothing_ids, clothing, "clothing_ids", pricing, overrides.subtotals?.clothing);
  const groomingIds = [...selectedRelations.hairstyle_ids];
  const makeupIds = groomingIds.filter((id) => hairstyles[id]?.type === "Makeup");
  const hairIds = groomingIds.filter((id) => hairstyles[id]?.type !== "Makeup");
  const hairSubtotal = subtotal(hairIds, hairstyles, "hairstyle_ids", pricing, overrides.subtotals?.hair);
  const makeupSubtotal = subtotal(makeupIds, hairstyles, "hairstyle_ids", pricing, overrides.subtotals?.makeup);
  const tattooSubtotal = subtotal(selectedRelations.tattoo_ids || [], tattoos, "tattoo_ids", pricing, overrides.subtotals?.tattoo);
  const parts = [clothingSubtotal, hairSubtotal, makeupSubtotal, tattooSubtotal];
  const knownValue = parts.reduce((sum, part) => sum + part.knownValue, 0);
  const complete = parts.every((part) => part.complete);
  const total = validPrice(overrides.total)
    ? { complete: true, value: overrides.total, knownValue: overrides.total }
    : { complete, value: complete ? knownValue : null, knownValue };
  return {
    clothing: clothingSubtotal,
    hair: hairSubtotal,
    makeup: makeupSubtotal,
    tattoo: tattooSubtotal,
    complete: total.complete,
    total
  };
}
