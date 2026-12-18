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

## CMS Testing Instructions

The website uses a single-administrator CMS connected to Firebase.
Public users can browse outfits without creating an account.

### 1. Administrator Login
- Open the deployed website.
- Navigate to the CMS login page.
- Sign in using the administrator credentials provided in the private assignment submission.

### 2. Create an Outfit
- Open the outfit management section.
- Enter an outfit name, character and category.
- Select clothing items, hairstyles and accessories from the database.
- Upload outfit images and save the record.
- Verify that the new outfit appears on the public-facing website.

### 3. Edit an Outfit
- Select an existing outfit.
- Modify its information, clothing items or images.
- Save the changes and verify that the website reflects the updated data.

### 4. Delete an Outfit
- Select a test outfit.
- Delete the record.
- Verify that the outfit is removed from the public-facing website.

### 5. Update Clothing Data
- Navigate to the clothing database within the CMS.
- Select an existing catalogue item.
- Override inaccurate or missing information, such as pricing or images.
- Save the changes and verify that the updated information is displayed.

### 6. Test Public-Facing Functionality
- Browse and search the outfit collection.
- Apply filters and adjust the collection grid.
- View outfit details, clothing breakdowns, prices and locations.
- Test the website on desktop and mobile screen sizes.

### Known Data Limitations
- Some clothing catalogue items do not have images.
- Tattoo pricing is unavailable in the original dataset.
- The CMS supports manual data corrections and future catalogue updates.

## Attribution and sources

Grand Theft Auto, its characters and game imagery are associated with Rockstar Games and Take-Two Interactive; this is an independent fan project and is not endorsed by them. Catalogue records and local photographs were already supplied with the project. Individual image creators, original sources, reuse permissions and catalogue provenance still require verification; filenames are not proof of attribution. Verified credits and source URLs can be recorded in the CMS.

Typography is served by [Google Fonts](https://fonts.google.com/) (Inter and Cormorant Garamond); icons use [Font Awesome Free](https://fontawesome.com/license/free). Firebase's browser SDK is provided by [Google Firebase](https://firebase.google.com/). Review any third-party source code, assets and required citations before submission.
