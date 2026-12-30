# Navigation artwork

`bots.svg` and `store.svg` are 24 × 24 monochrome icons displayed at 28px in the
sidebar. The robot has a rounded head and a centered antenna. Its visor uses an
even-odd cutout so the sidebar background shows through around the eyes in both
themes. The handbag uses rounded shoulders, a rolled handle, side piping, and a
zipper pull, with a 1.8-unit outline and 1.2-unit detail strokes.

The Store badge uses the two visible `.st10` paths from `../networks/sora.svg`
without changing their geometry. Only their scale and fill are adapted for the
monochrome mask; keep the logo's cutouts clear when resizing it.

Import these assets with `?url&no-inline` and pass them as `iconSrc` to
`SidebarItemContent`. Its CSS mask supplies the existing light/dark, hover, and
active colors and hides the artwork from screen readers while keeping the
adjacent translated label. External asset URLs also work with the production CSP
and Vite's relative IPFS asset paths.
