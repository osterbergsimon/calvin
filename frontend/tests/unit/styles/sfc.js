/** Read declarations out of a component's <style> block for contrast specs. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const sfc = path => {
  const source = readFileSync(resolve(__dirname, "../../../src/components", path), "utf-8");
  const style = source
    .slice(source.indexOf("<style"))
    .replace(/^<style[^>]*>/, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

  const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selector: selectors.trim(),
    body,
  }));

  /**
   * The body of the first rule whose selector is exactly `selector`. Throws when
   * there is none, so a renamed selector cannot leave a spec measuring nothing.
   */
  const rule = selector => {
    const found = rules.find(candidate => candidate.selector === selector);
    if (!found) throw new Error(`${path} has no rule "${selector}"`);
    return found.body;
  };
  const value = (selector, property) =>
    rule(selector)
      .match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`))?.[1]
      .trim();

  return { style, rules, rule, value, colour: selector => value(selector, "color") };
};
