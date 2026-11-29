import { isHTMLElement } from "@pond/ui/dom";
import { act } from "react";
import { afterEach, expect, it } from "vitest";
import { setupImageInspectorTest } from "./image-inspector-test-harness";

const inspector = setupImageInspectorTest();
afterEach(() => {
  delete document.documentElement.dataset.runtime;
});

async function drag(frame: Element) {
  const points = [
    { type: "pointerdown", clientX: 100, clientY: 100 },
    { type: "pointermove", clientX: 160, clientY: 140 },
    { type: "pointerup", clientX: 160, clientY: 140 },
  ];
  for (const { type, ...point } of points) {
    await act(async () =>
      frame.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          ...point,
        }),
      ),
    );
  }
}

it("keeps image movement under the physical pointer at 150% interface zoom", async () => {
  document.documentElement.dataset.runtime = "browser";
  await inspector.render(undefined, "pond://pan/scaled.jpg");
  const frame = inspector.prepareFrame();
  if (!isHTMLElement(frame)) throw new Error("Missing image frame element");
  Object.assign(frame.style, {
    position: "fixed",
    left: "0px",
    top: "0px",
    width: "400px",
    height: "400px",
  });
  /** CSS zoom scales the frame's rendered box while its own layout width stays 400px. */
  inspector.host.style.zoom = "1.5";
  expect(frame.clientWidth).toBe(400);
  expect(frame.getBoundingClientRect().width).toBe(600);
  await drag(frame);
  const position =
    inspector.host.querySelector("img")?.parentElement?.parentElement;
  expect(position?.style.transform).toBe("translate(40px, 26.6667px) scale(1)");
});
