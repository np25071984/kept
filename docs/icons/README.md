# Kept app icon

`icon.svg` is the master: a gold coin with a speech-bubble tail on the brand green. `web/public` serves a copy for tabs and the header logo, plus square PNGs rendered from it for home screens (`apple-touch-icon.png` 180, `icon-192.png`, `icon-512.png`), listed in `manifest.webmanifest`. It is drawn to read at 16px, so it stays two or three bold shapes with no thin lines or text. The PNGs are not maskable: Android's circle crop would cut the tail.

`icon-large.svg` redraws the same coin on a 512 grid with the detail the master leaves out (shading, a milled rim, engraved lines, a shadow), for the documents and anywhere the icon is shown at 128px or more. Change the design in both files.

`og-card.html` draws the 1200×630 preview card that chat apps and social sites show for a link to the landing page, with the landing page's English headline and first example chat. Render `web/public/og-card.png` from it with headless Chrome and Noto Sans installed:
```sh
google-chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1200,630 --screenshot=web/public/og-card.png "file://$PWD/docs/icons/og-card.html"
```
When the headline or the chat changes, change the card's text to match and render it again.