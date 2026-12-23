<p align="center">
  <img src="packages/icons/brand/tints/aqua/default.png" width="112" alt="Circé app icon">
</p>

# Circé

Circé is my personal library for everything I save from the web: posts, images, videos, links, pages and files. It lives in a folder on my own computer, and I open it from any of my devices through a private, authenticated address. There is no account and no cloud.

> **Circé is a fork of [Pond](https://github.com/raphaelsalaja/pond) by [Raphael Salaja](https://github.com/raphaelsalaja).**
> The library, the sources, the design and almost all of the code are his work. If you want this app for yourself, install Pond. If you like it, [sponsor him](https://github.com/sponsors/raphaelsalaja) or [buy him a coffee](https://buymeacoffee.com/raphaelsalaja).

[Run Circé](docs/circe/runbook.md) · [Feature parity](docs/circe/parity.md) · [Architecture](docs/circe/architecture.md) · [Keeping up with Pond](docs/circe/sync.md)

## What I added

Pond is a desktop app. I wanted the same Library on my phone and on other computers without moving my files anywhere, so Circé adds:

- **The Library in a browser.** The desktop app on my Mac serves the same interface to desktop and mobile browsers, and it installs as a web app.
- **A private door.** One access key, expiring sessions, and an address that only my own devices can reach.
- **A paired browser extension.** It saves straight to my Library over that address instead of through the desktop app on the same machine.
- **More to search.** Circé reads the text of saved pages, scanned PDFs and photos, and it keeps transcripts for video links.
- **Small things I wanted.** Page screenshots as covers, intent tags, typed search filters and theme labels in Explore.

Everything else is Pond, kept current with upstream.

## What changed from Pond

- The name and the logo. A split disc that reads as a C replaces Pond's mark in the app, the menu bar, the extension and the icon tints.
- In-app updates are removed. Circé runs from this checkout, so I update it by pulling and rebuilding.

The source still says Pond almost everywhere, on purpose. Circé's builds swap the name in for interface text only, so keeping up with Pond stays a clean merge. Stored and system names are never swapped: the `.pond` Library format, the `~/Pond` folder, the `pond` command, the `@pond/*` packages and the `POND_*` settings.

## Run it

Circé needs Node.js 24 (see `.nvmrc`) and pnpm 12.29.0.

```bash
pnpm install
pnpm check
pnpm build
```

The [runbook](docs/circe/runbook.md) covers the host, the private address, the Dock app and the extension.

## Branches

- `main` mirrors Pond. I never commit to it.
- `web` is Circé: Pond plus everything above.
- `dev` follows `web` once a sync is verified.

[Keeping up with Pond](docs/circe/sync.md) describes how a new Pond release gets into `web`.

## Your accounts, your responsibility

Sources run through your own browser session on your own computer. Circé paces every request, backs off when a site asks it to, and stops a Source if the site shows a challenge. You're responsible for following each site's terms. Pond's [Responsible Use](https://pond.raphaelsalaja.com/responsible-use) page applies here too.

## Credits

- **[Pond](https://github.com/raphaelsalaja/pond)** by **[Raphael Salaja](https://github.com/raphaelsalaja)** is the original project, and it is where features and fixes come from.
- Pond's [wiki](https://github.com/raphaelsalaja/pond/wiki) documents every feature Circé inherits, from [Sources](https://github.com/raphaelsalaja/pond/wiki/Sources) and [Fish](https://github.com/raphaelsalaja/pond/wiki/Fish) to the [Model Context Protocol](https://github.com/raphaelsalaja/pond/wiki/Model-Context-Protocol) and the [Local API](https://github.com/raphaelsalaja/pond/wiki/Local-API).
- Pond is MIT licensed, and so is Circé. Raphael's copyright notice stays in [LICENSE](LICENSE).
- Report bugs in the shared code to [Pond](https://github.com/raphaelsalaja/pond/issues). Bugs in the browser side are mine.
