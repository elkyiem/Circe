const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const nodePath = require("node:path");
const { saveCases } = require("./save-cases.cjs");
const { organizationCases } = require("./organization-cases.cjs");
const { canvasFishCases } = require("./canvas-fish-cases.cjs");
const { sourceCases } = require("./source-cases.cjs");
const { libraryCases } = require("./library-cases.cjs");
const { downloadsCases } = require("./downloads-cases.cjs");
const { inboxHealthCases } = require("./inbox-health-cases.cjs");
const { folderImportCases } = require("./folder-import-cases.cjs");
const { upstream28Cases } = require("./upstream-2-8-cases.cjs");
const { upstream284Cases } = require("./upstream-2-8-4-cases.cjs");
const { backlogCases } = require("./backlog-cases.cjs");
const { upstream286Cases } = require("./upstream-2-8-6-cases.cjs");
const { upstream29Cases } = require("./upstream-2-9-cases.cjs");
const { upstream211Cases } = require("./upstream-2-11-cases.cjs");
const { upstream212Cases } = require("./upstream-2-12-cases.cjs");
const { upstream213Cases } = require("./upstream-2-13-cases.cjs");
const { circePageTextCases } = require("./circe-page-text-cases.cjs");
const { circeTypedFilterCases } = require("./circe-typed-filter-cases.cjs");
const { circeExploreLabelCases } = require("./circe-explore-label-cases.cjs");
const {
  circePageScreenshotCases,
} = require("./circe-page-screenshot-cases.cjs");
const { circeIntentCases } = require("./circe-intent-cases.cjs");
const { circeTranscriptCases } = require("./circe-transcript-cases.cjs");
const { circeOcrCases } = require("./circe-ocr-cases.cjs");

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const cases = [
  ...saveCases,
  ...organizationCases,
  ...canvasFishCases,
  ...sourceCases,
  ...libraryCases,
  ...downloadsCases,
  ...inboxHealthCases,
  ...folderImportCases,
  ...upstream28Cases,
  ...upstream284Cases,
  ...backlogCases,
  ...upstream286Cases,
  ...upstream29Cases,
  ...upstream211Cases,
  ...upstream212Cases,
  ...upstream213Cases,
  ...circePageTextCases,
  ...circeTypedFilterCases,
  ...circeExploreLabelCases,
  ...circePageScreenshotCases,
  ...circeIntentCases,
  ...circeTranscriptCases,
  ...circeOcrCases,
];
exports.sharedCases = cases;

/** Each scenario runs unchanged across the real preload and authenticated browser adapter. */
exports.verifySharedFeatures = async (controls) => {
  const { run, snapshot, directory, mode } = controls;
  /** CIRCE_E2E_ONLY=id,id narrows a local run to the scenarios under work; the full run stays the proof. */
  const only = process.env.CIRCE_E2E_ONLY?.split(",").filter(Boolean);
  const scenarios = (controls.cases ?? cases).filter(
    (scenario) => !only?.length || only.includes(scenario.id),
  );
  const outcomes = {};
  const results = [];
  const saveReport = () =>
    writeFileSync(
      nodePath.join(
        directory,
        `${mode}-${controls.cases ? "live" : "features"}.json`,
      ),
      JSON.stringify({ mode, results }, null, 2),
    );
  for (const scenario of scenarios) {
    const started = Date.now();
    const observed = new Set();
    const query = (name, params = {}) => {
      observed.add(name);
      return run(
        `window.pond.query(${JSON.stringify(name)},${JSON.stringify(params)})`,
      );
    };
    try {
      const outcome = await scenario.verify({
        ...controls,
        query,
        // The page's own calls, such as a menu action's, are counted once the scenario has proven their effect.
        exercised: (...names) => {
          for (const name of names) observed.add(name);
        },
        nonce: randomUUID(),
      });
      for (const name of scenario.queries)
        assert.ok(
          observed.has(name),
          `${scenario.id} did not exercise ${name}`,
        );
      outcomes[scenario.id] = outcome;
      results.push({
        id: scenario.id,
        status: "passed",
        durationMs: Date.now() - started,
        queries: [...observed].sort(byCodeUnit),
        outcome,
      });
      saveReport();
      console.log("E2E_CASE_PASSED", mode, scenario.id);
    } catch (error) {
      results.push({
        id: scenario.id,
        status: "failed",
        durationMs: Date.now() - started,
        error: error.stack ?? String(error),
      });
      saveReport();
      await snapshot(`${mode}-${scenario.id}-failed`);
      throw error;
    }
  }
  return outcomes;
};
