const assert = require("node:assert/strict");
const { createNavigation } = require("./navigation.cjs");

/** A 64×32 PNG: left half red, right half blue, so a square crop shows one color. */
const SPLIT_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAU0lEQVRYhe3YywkAQAgD0em/6WwVHhYeeBbEXzKtTuM4/a7TKyAdmBHKEucK5YzOI5tPHCkRMRc1OnI6hiaOLJZyTP1QiWCVgK2QuUGLgbt9TacfOkv4ahiaAjkAAAAASUVORK5CYII=";

exports.libraryCases = [
  {
    id: "library.logo-crop-and-tints",
    queries: [
      "library.info",
      "library.identity.cropIcon",
      "library.identity.pondLogo",
      "library.identity.update",
    ],
    async verify({ query, run }) {
      const before = await query("library.info");
      const centerColor = (src) =>
        run(
          `new Promise((resolve, reject) => { const image = new Image(); image.onload = () => { const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); resolve(Array.from(context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data.slice(0, 3))); }; image.onerror = reject; image.src = ${JSON.stringify(src)}; })`,
        );
      const imageSize = (src) =>
        run(
          `new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve([image.naturalWidth, image.naturalHeight]); image.onerror = reject; image.src = ${JSON.stringify(src)}; })`,
        );
      try {
        const cropped = await query("library.identity.cropIcon", {
          src: SPLIT_PNG,
          crop: { x: 32, y: 0, size: 32 },
        });
        assert.equal(cropped.ok, true, JSON.stringify(cropped));
        assert.match(cropped.icon, /^data:image\/png;base64,/);
        assert.deepEqual(await imageSize(cropped.icon), [256, 256]);
        // The crop kept only the right, blue half of the source image.
        assert.deepEqual(await centerColor(cropped.icon), [0, 0, 255]);
        const rejected = await query("library.identity.cropIcon", {
          src: "data:image/png;base64,AAAA",
          crop: { x: 0, y: 0, size: 1 },
        });
        assert.deepEqual(rejected, { ok: false, reason: "invalid_image" });

        const tinted = await query("library.identity.pondLogo", {
          tint: "blueberry",
        });
        assert.equal(tinted.ok, true, JSON.stringify(tinted));
        assert.deepEqual(await imageSize(tinted.icon), [256, 256]);
        const missing = await query("library.identity.pondLogo", {
          tint: "not-a-tint",
        });
        assert.deepEqual(missing, { ok: false, reason: "missing" });

        const updated = await query("library.identity.update", {
          icon: cropped.icon,
        });
        assert.equal(updated.ok, true);
        assert.equal((await query("library.info")).icon, cropped.icon);
        return {
          croppedSize: 256,
          invalidImageRejected: true,
          tintSize: 256,
          unknownTintMissing: true,
          logoPersisted: true,
        };
      } finally {
        await query("library.identity.update", { icon: before.icon ?? null });
      }
    },
  },
  {
    id: "updates.absent-in-circe",
    queries: ["updates.checkNow"],
    async verify(controls) {
      const { query, run, waitFor, mode } = controls;
      const { navigate } = createNavigation(controls);
      // Circé runs from source: neither the browser nor the host's own window offers Pond's updater.
      assert.equal(
        await run(
          "document.documentElement.dataset.runtime === 'browser' || window.__circeHost === true",
        ),
        true,
      );
      await navigate(
        "/settings/general",
        "document.body.innerText.includes('Read the release notes')",
      );
      const general = await run("document.body.innerText");
      assert.ok(general.includes("What's New"));
      assert.ok(
        !general.includes("Check for Updates"),
        "Settings offers updates",
      );
      assert.ok(
        !general.includes("Automatic Updates"),
        "Settings offers updates",
      );
      await navigate("/", "document.querySelector('[data-library-search]')");
      await run(
        "document.querySelector('button[aria-label=\"Help\"]').setAttribute('data-e2e-target','help')",
      );
      await controls.click('[data-e2e-target="help"]');
      await waitFor(
        "Array.from(document.querySelectorAll('[role=menuitem]')).some((item) => item.textContent.includes('Keyboard Shortcuts'))",
      );
      assert.equal(
        await run(
          "Array.from(document.querySelectorAll('[role=menuitem]')).some((item) => item.textContent.includes('Check for Updates'))",
        ),
        false,
        "the Help menu offers updates",
      );
      await controls.press("Escape");
      if (mode === "web") {
        // The host refuses the updater's queries to visiting browsers.
        await assert.rejects(query("updates.checkNow"));
      } else {
        // The host's own process still answers; it runs from source, so there is nothing to install.
        assert.deepEqual(await query("updates.checkNow"), {
          ok: false,
          reason: "dev_build",
        });
      }
      return { settingsHidden: true, helpMenuHidden: true };
    },
  },
];
