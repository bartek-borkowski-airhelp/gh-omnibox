# gh omnibox

Firefox and Chrome extension. Opens GitHub repositories and pull requests from the address bar. It covers every repository your token can access.

| Type | Enter opens |
|---|---|
| `gh flex` | The top matching repository |
| `gh flex 504` | Pull request 504 in it |
| `gh flex argon` | The pull request with the best matching title |

↓ fills in the highlighted repository's name. Space after it lists the pull requests.

## Load it in Firefox

1. In `about:config`, set `extensions.webextensions.keepStorageOnUninstall` and `extensions.webextensions.keepUuidOnUninstall` to `true` (create them as booleans if missing). With both set, the settings and token survive a Firefox restart.
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `manifest.json`. Repeat this step after each Firefox restart.
3. Type `gh flex` and press Enter. The settings page opens the first time. Enter the token.

## Load it in Chrome

1. Run `npm run build:chrome`. It writes `dist/chrome`, which can be copied to another computer.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `dist/chrome`.
3. Type `gh`, press Space or Tab, then type `flex` and press Enter. The settings page opens the first time.

Chrome keeps the extension and its settings after a restart. After a code change, build again and click the reload icon on the extension. A browser managed by a company may block unpacked extensions.

## Browser differences

| | Firefox | Chrome |
|---|---|---|
| Manifest | `manifest.json` | Generated from it by `scripts/build-chrome.mjs` |
| Background | Event page | Service worker |
| First row | Fixed text, because Firefox updates it one keystroke late | The top match |
| Row text | Plain | XML, escaped |

`browser.js` holds the differences in the rows.

## Token

The token is a fine-grained personal access token. Resource owner: the organization or user whose repositories you want. Repository access: all. Permissions: Metadata read, Pull requests read.

## Ranking

| Order | Match | Example |
|---|---|---|
| 1 | Exact name | |
| 2 | Start of the name | `mag`: **mag**ic-number |
| 3 | Whole text at the start of a later word | `mag`: big-**mag**net |
| 4 | Every letter starts a word | `mag`: **m**obile-**a**pp-**g**ateway |
| 5 | Groups of letters that each start a word, fewest groups first | `moap`: **mo**bile-**ap**p |
| 6 | Whole text inside a word | `mag`: i**mag**e-store |
| 7 | Scattered letters, fewest outside such groups first | `moap`: **m**uv**o**-**a**stral-**p**lane |

Words split on separators and camelCase. Ties go to the shorter name, then alphabetical order. Archived repositories come last, except on an exact name.

Picking another repository than the top match and pressing Enter is remembered for exactly the typed text. The next pick for the same text replaces it. A full repository name always opens that repository.

## Owners

- Rows show only the repository name. When two owners have a repository with the same name, both rows show `owner/name`.
- When nothing matches, Enter opens GitHub repository search: within the owner when all repositories share one, otherwise across GitHub.
- `gh` with no text opens that owner's page, or your GitHub repository list when there are several owners.
- GitHub may leave out public repositories that you have no explicit access to.

## Data

- The repository list refreshes daily. Saving the settings refreshes it at once.
- Pull request titles are cached for 5 minutes. Text search covers the 100 most recently updated ones, then falls back to GitHub search.
- The token is stored unencrypted in the browser profile and sent only to `api.github.com`.

## Test

- `npm test`: parsing, ranking, lookup, and the rows and manifest for each browser.
- `npm run test:firefox`: the address bar in a headless Firefox with a temporary profile and a fake GitHub. Starting it installs a waiting Firefox update.
