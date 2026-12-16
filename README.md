# Vice City Drip

**Student:** Jordan O'Malley  
**Course:** Web Tech 3  
**Assignment:** A3 Dynamic Website

Vice City Drip is an unofficial editorial fashion archive for Grand Theft Auto VI. It presents curated character looks as a dynamic, responsive alternative to a static wardrobe catalogue. The visual direction combines luxury-fashion editorial typography, photography, charcoal and white surfaces, and a pink accent.

## Links

- [GitHub repository](https://github.com/blindedbraille/vice-city-drip).
- [GitHub Pages website](https://blindedbraille.github.io/vice-city-drip/).

## Features

- Firebase-driven published outfits and featured collections, with search, filters, sorting, outfit details and component pricing. Unknown prices remain incomplete.
- A lookbook carousel, responsive layouts, animated navigation, and browser-local saved outfits.
- An administrator CMS for collections, outfits, clothing, grooming, makeup, tattoos and store records, plus JSON import and manual image URLs.
- Image positioning, zoom and fit adjustments; the original images are not edited.

## Technologies and data

The website uses HTML, CSS and vanilla JavaScript modules, Firebase Authentication and Realtime Database, Google Fonts, and Font Awesome Free. The public website uses published outfit queries; the CMS requires the existing administrator account.

Realtime Database nodes include `outfits`, `categories`, `clothing`, `hairstyles`, `tattoos` and `stores`. Outfits reference collections and components through ID-based relationships; customization items may reference stores. Makeup is represented in `hairstyles`. Saved outfit IDs live in the visitor's browser, not in Firebase. See [technical notes](docs/TECHNICAL_NOTES.md) for rules, CMS and testing details.

## Run locally

1. Open a terminal in this directory and run `python3 -m http.server 8000`.
2. Visit <http://localhost:8000/>. JavaScript modules require HTTP rather than opening the files directly.
3. An internet connection is needed for Firebase, fonts and icons. The existing Firebase client configuration in `js/firebase-config.js` identifies the project and is not an administrator password.

## CMS

Open `login.html` and sign in with the existing administrator account. Use the sidebar to manage records. To adjust an image, enter its path or URL, choose **Adjust Image**, apply the adjustment, then save the parent record. Image uploads and Firebase Storage are not used. Importing JSON changes database records: review the preview carefully and do not import test files into production.

In the outfit editor, search and filter the component pickers without leaving the form. Manual Pricing supports outfit-only item, category subtotal and total overrides; explicit subtotal and total overrides stay fixed until cleared. Reset an item to use its catalogue price, or switch to Automatic Pricing to clear all overrides. Unknown prices remain incomplete unless explicitly overridden. Gallery images can be added, adjusted, reordered, replaced, removed or promoted to the main image.

Saving an already published outfit preserves its published status; the current CMS does **not** provide an explicit unpublish action. Authentication and write workflows still require an authorized administrator's live verification. Never put administrator credentials in the repository or submission documents.

## Attribution and sources

Grand Theft Auto, its characters and game imagery are associated with Rockstar Games and Take-Two Interactive; this is an independent fan project and is not endorsed by them. Catalogue records and local photographs were already supplied with the project. Individual image creators, original sources, reuse permissions and catalogue provenance still require verification; filenames are not proof of attribution. Verified credits and source URLs can be recorded in the CMS.

Typography is served by [Google Fonts](https://fonts.google.com/) (Inter and Cormorant Garamond); icons use [Font Awesome Free](https://fontawesome.com/license/free). Firebase's browser SDK is provided by [Google Firebase](https://firebase.google.com/). Review any third-party source code, assets and required citations before submission.

## Known limitations

- The hero currently uses its poster; no video file is configured.
- Individual asset credits and reuse permissions still require verification.
- Published database rules are not available for comparison here. Local rules must be reviewed and, if needed, deployed manually by the administrator; no rules were deployed during this audit.
- Authenticated CMS CRUD, image persistence, publishing, logout and authorization need live administrator testing. The CMS has no explicit unpublish action.
- Tests use isolated mock data and do not establish that production writes or deployed rules work.

