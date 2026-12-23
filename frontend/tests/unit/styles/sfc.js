/** Read declarations out of a component's <style> block for contrast specs. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const sfc = path => {
  const source = readFileSync(resolve(__dirname, "../../../src/components", path), "utf-8");
  const style = source.slice(source.indexOf("<style")).replace(/\/\*[\s\S]*?\*\//g, "");

  /** The body of the first rule whose selector is exactly `selector`. */
  const rule = selector => {
    for (const [, selectors, body] of style.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (selectors.trim() === selector) return body;
    }
    return "";
  };
  const value = (selector, property) =>
    rule(selector)
      .match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`))?.[1]
      .trim();

  return { style, rule, value, colour: selector => value(selector, "color") };
};
