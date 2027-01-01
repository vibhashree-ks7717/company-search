# FileSure Company Search

A responsive search page with a Node.js API. The supplied CSV contains 600 fictional companies. A local MCA-format index can hold a much larger register, and GLEIF provides additional LEI records when the index has no match.

A live demo link - https://company-search-6o8c.onrender.com

## Run

Use Node.js 22.13 or newer for the built-in SQLite index. Open Command Prompt in the project folder and run

```cmd
cd /d C:\Users\User\OneDrive\Desktop\company-search
npm start
```

Open http://127.0.0.1:4173. Keep the terminal open. If an older version is running, press Ctrl+C and restart it, then refresh the browser with Ctrl+Shift+R.

## Load the broader MCA directory

The Ministry of Corporate Affairs publishes [RoC-wise Company Master Data on data.gov.in](https://data.gov.in/resource/registrars-companies-roc-wise-company-master-data). The resource page describes the data as a snapshot up to 3 November 2023. Check the resource for its current coverage and terms before use. It may not include newer companies or every LLP. The dataset is published under the Government Open Data License – India.

### Option 1 — API sync

Register on data.gov.in and obtain your own API key for the Data API. In Command Prompt, set the key for the current terminal session and start the import

```cmd
set DATA_GOV_IN_API_KEY=YOUR_KEY_HERE
npm run sync:mca
```

The key stays on the server. Do not put it in frontend code or commit it to GitHub. The sync downloads pages and builds the searchable SQLite database at `data/mca.sqlite`. This may require significant disk space, time and API quota. The command saves its offset after each page and can resume after interruption. To begin another pass from offset zero, run `npm run sync:mca -- --reset`. This updates matching IDs and retains records not present in the new snapshot. For a clean replacement, set MCA_DB_PATH to a new file before syncing and point the server at the new file after completion.

### Option 2 — Import an authorized CSV

If you have downloaded an MCA-format CSV, import it without an API key

```cmd
npm run import:mca -- "C:\path\to\company-master.csv"
```

The importer streams CSV rows and indexes company name, previous name when supplied, and registration number. It recognizes fields such as CIN, CompanyName, CompanyStateCode, CompanyStatus, Registered_Office_Address and PaidupCapital. Repeated IDs are updated. Use an authorized MCA-format file, because results are labelled MCA / data.gov.in.

After import, restart the app and refresh the page. The page shows the number of indexed records. Check http://127.0.0.1:4173/api/health for `mcaIndex.available` and `mcaIndex.count`. The source index and credentials are excluded from Git. For a custom path, set `MCA_DB_PATH` in both the import and server terminals.

## Search and coverage

The supplied directory remains available. Searches also query the local MCA index when present, using indexed name, previous name and identifier lookup, with a spelling fallback. If there is no indexed match, the backend checks GLEIF and the small saved reference list. GLEIF covers entities with LEIs. The saved references are a small set of sourced examples.

MCA records cover registered companies in the imported snapshot. Small businesses, sole proprietors and unregistered firms may be outside that register. Brand names can differ from legal names. A wider business directory needs additional authorized sources, such as an appropriate Udyam or GST data provider, and a process for keeping records current. Search results should be verified against the source when used for formal decisions.

## Development

```cmd
npm test
npm run build
```

The frontend is in `index.html` and `src/`. The Node API is in `server/` and `api/`. The import command is in `scripts/mca-data.mjs`. Search uses SQLite FTS indexes in `server/mca-index.js`. The health endpoint is `/api/health` and the search endpoint is `/api/company-search?q=...`.

For a public deployment with the full local index, use a Node host with persistent disk and sufficient capacity. The included Vercel configuration supports the frontend and API, but a local SQLite file is not automatically deployed or persisted there. A serverless production deployment needs a separately hosted searchable database or service. GitHub Pages alone cannot run the backend.

Keep original AI chat exports in `ai-chats/` and record the requested demonstration in your own words for the take-home submission.

## Render deployment

The repository includes a compressed, split deployment snapshot in
`data/deploy-index/`. It contains the searchable company name, previous name,
registration number, state, status, incorporation date and capital fields.
Registered addresses are omitted from this deployment copy. The source is
[RoC-wise Company Master Data](https://data.gov.in/resource/registrars-companies-roc-wise-company-master-data),
published under the Government Open Data License – India. The source is a
snapshot and coverage and current status can differ from the MCA register.

On Render use a **Node Web Service**, build command `npm run build`, and start
command `npm start`. The build restores the bundled index to `data/mca.sqlite`
and verifies its SHA-256 checksum. Render rebuilds it on each deployment, so
it does not rely on a persistent disk. The existing local database is left
untouched when present. The compressed parts are intentionally committed and
are each smaller than GitHub's per-file limit.

After deployment, open `/api/health` and check that `mcaIndex.available`
is true and `mcaIndex.count` is 1097354. Try `san radience`,
`U72900KA2011PTC058470`, and `ivis labs pvt` in the search page.
If the snapshot changes, regenerate an address-free index and use
`node scripts/package-mca.mjs path/to/index.sqlite data/deploy-index`.
Remove obsolete part files before committing the new bundle.
