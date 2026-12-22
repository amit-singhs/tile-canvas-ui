# Brand assets

## logo.svg — the mimik logo in the header

This repository does **not** ship the mimik logo: it is a trademarked brand asset and
has to come from mimik's own brand pack rather than be recreated.

To show it, save the official file here as **`logo.svg`**:

```
web/assets/logo.svg
```

`npm run build:ui` inlines it into the page automatically (nothing is fetched at
runtime — the mesh is expected to work offline). Restart the server and it appears at
the far left of the header, followed by a divider and the Tile Canvas mark.

A `.png` works too: name it `logo.png`.

**Dark mode.** If the logo is dark ink meant for light backgrounds, add this to
`web/assets/logo.css` and the build will pick it up:

```css
:root { --logo-filter: invert(1) brightness(1.6); }
```

Better still, supply a light-on-dark version of the logo and leave the filter alone.

With no file here, the header simply starts with the Tile Canvas mark. Nothing breaks.
