# Brand assets

| File | Used for |
|---|---|
| `logo.png` | The mimik logo on the **light** theme (dark wordmark) |
| `logo-dark.png` | The mimik logo on the **dark** theme (light wordmark) |

Both are 221 × 84, cropped tight to the wordmark and sized for the header, which shows
them 28 px tall (3× for high-density screens). `npm run build:ui` inlines them as data
URIs, so nothing is fetched at runtime — the mesh is expected to work offline.

## Replacing them

Drop in a new `logo.png` and the build picks it up. `.svg`, `.webp` and `.jpg` work too;
an SVG is preferred if you have one, since it is smaller and scales perfectly.

**Size it before committing.** The build inlines the file as-is, so a full-resolution
export would bloat the mimOE bundle. Aim for roughly 84 px tall, cropped to the artwork
with no surrounding padding.

The dark variant was made by lifting only the near-neutral pixels of the wordmark to a
light grey and leaving the saturated dots untouched, so the colours stay correct on both
backgrounds. If you supply a new `logo.png` without a matching `logo-dark.png`, the same
image is used on both themes — fine for a logo that already reads on dark.

With no `logo.*` here at all, the header simply starts with the Tile Canvas mark.
Nothing breaks.
