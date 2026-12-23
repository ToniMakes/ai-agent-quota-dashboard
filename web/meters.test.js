import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { applyMeterValues, snapshotMeterValue } from "./shared.js";

const webDir = new URL("./", import.meta.url);
const read = (name) => readFileSync(new URL(name, webDir), "utf8");

function fakeMeter(value) {
  const properties = new Map();

  return {
    dataset: { meterValue: String(value) },
    properties,
    style: { setProperty: (name, next) => properties.set(name, next) }
  };
}

describe("quota meters", () => {
  it("sets each meter width to its snapshot value, and 0 for stale or missing data", () => {
    const meters = [
      { remainingPercent: 40 },
      { remaining: 1, total: 8 },
      { remainingPercent: 72, stale: true },
      undefined
    ].map((snapshot) => fakeMeter(snapshotMeterValue(snapshot)));

    applyMeterValues({
      querySelectorAll: (selector) => {
        assert.equal(selector, "[data-meter-value]");
        return meters;
      }
    });

    assert.deepEqual(
      meters.map((meter) => meter.properties.get("--value")),
      ["40%", "12.5%", "0%", "0%"]
    );
  });

  it("never uses inline style attributes, which the CSP blocks", () => {
    const files = readdirSync(webDir).filter(
      (name) => /\.(js|html)$/.test(name) && !name.endsWith(".test.js")
    );

    assert.ok(files.includes("app.js") && files.includes("mini.js"));
    for (const name of files) {
      assert.doesNotMatch(read(name), /\sstyle\s*=\s*["'`]|[`"']style=|setAttribute\(\s*["']style/, name);
    }
  });

  it("applies meter values after rendering on both surfaces", () => {
    assert.match(read("app.js"), /applyMeterValues\(elements\.agentGrid\)/);
    assert.match(read("mini.js"), /applyMeterValues\(elements\.grid\)/);
  });

  it("falls back to an empty bar when a value is missing", () => {
    for (const name of ["styles.css", "mini.css"]) {
      const css = read(name);
      assert.equal(css.match(/width: var\(--value, 0%\);/g)?.length, 2, name);
      assert.doesNotMatch(css, /width: var\(--value\)/, name);
    }
  });
});
