# Technical notes

## Database and security

- `outfits` stores publication status, editorial fields, image metadata and ID relationships to `categories`, `clothing`, `hairstyles` and `tattoos`.
- Outfit-specific pricing uses optional `pricing_mode` and `price_overrides`; the existing price fields hold the resulting subtotals and total. Individual gallery paths remain in `gallery_images`, with corresponding optional adjustments in `gallery_image_adjustments`. Older outfits without these fields retain automatic pricing and centred gallery images.
- Clothing, hairstyles and tattoos can reference `stores`; makeup is a hairstyle type. Existing record IDs and source identifiers should be retained.
- `database.rules.json` is the local rules proposal. It restricts writes and draft access to the configured administrator, allows public catalogue reads and published-outfit queries, and validates collection image adjustments and the new outfit pricing/gallery metadata. It is not evidence that the same rules are deployed.
- Never publish open rules or administrator credentials. Compare the local and deployed rules in Firebase Console; have the administrator review and publish any needed changes manually.
- An anonymous read-only check during this audit returned published outfits but denied unrestricted and draft queries. Anonymous writes, non-administrator authenticated access and administrator writes were not tested against production.
- Firebase Authentication must allow the website's hostname in **Settings > Authorized domains**. Do not include passwords, service accounts, exports or tokens in public files.

## CMS and import

Sign in at `login.html`. The dashboard and sidebar lead to outfit, collection, clothing, grooming, tattoo and secondary store management. Images use existing local paths or URLs. Image adjustments are staged in the editor and saved with the parent record. Deletion is blocked for records still referenced by outfits or other catalogue records.

Manual item overrides apply only to their outfit. Explicit category and total overrides take precedence until reset; switching to automatic clears all overrides. Gallery images must finish loading successfully before saving. Promoting an image exchanges it with the previous main image and retains both adjustments.

The import screen accepts supported JSON records by node or as a combined object. It previews validation, relationships and duplicates before confirmation. Batch imports may partially complete if a later batch fails. Use only reviewed data; the archived preparation files are not instructions to import.

## Tests

Start the local HTTP server described in the README and open:

- `tests/cms-mock.test.html`
- `tests/public-mock.test.html`
- `tests/outfit-pricing.test.html`
- `tests/importer-mock.test.html`
- `tests/database-access-mock.test.html`

These are browser-based, isolated mock tests. The importer test normally skips three optional checks that use development fixtures. The fixtures are kept in the local archive and are excluded from GitHub; restore them to `tests/fixtures/` and use `tests/importer-mock.test.html?with-fixtures=1` to include those checks.

## GitHub Pages

The public repository is <https://github.com/blindedbraille/vice-city-drip> and the Pages address is <https://blindedbraille.github.io/vice-city-drip/>. Preserve its history when pushing; do not force-push. Review staged files and asset rights first. Firebase Authentication may require the Pages hostname in its authorized domains.

Do not include the local archive, backups, raw imports, optional fixtures, environment files or credentials in the public repository. GitHub Pages publishes repository content, so `.gitignore` is not a substitute for reviewing tracked files.
