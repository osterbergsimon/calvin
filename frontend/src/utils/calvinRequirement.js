/**
 * Words for a plugin's `requirements.calvin` (`>=` and `<` clauses). The server
 * decides whether it is met; this only says it. Mirrors `describe_requirement`
 * in backend/app/plugins/compat.py.
 */

const CLAUSE = /^(>=|<)\s*([0-9][0-9A-Za-z.+-]*)$/;

const parse = requires => {
  if (typeof requires !== "string") return null;
  const clauses = requires.split(",").map(part => part.trim().match(CLAUSE));
  return clauses.every(Boolean) ? clauses : null;
};

const bound = (requires, operator) =>
  parse(requires)?.find(match => match[1] === operator)?.[2] || "";

export const lowerBound = requires => bound(requires, ">=");

export const describeRequirement = requires => {
  if (!parse(requires)) return "This plugin's version requirement can't be read.";
  const lower = lowerBound(requires);
  const upper = bound(requires, "<");
  if (lower && upper) return `Needs Calvin ${lower} or later, before ${upper}.`;
  if (lower) return `Needs Calvin ${lower} or later.`;
  return `Needs a Calvin older than ${upper}.`;
};

/** Why a newer catalog version is not offered. */
export const describeBlockedVersion = (version, requires) => {
  const lower = lowerBound(requires);
  return lower && !bound(requires, "<")
    ? `Version ${version} needs a newer Calvin (${lower} or later).`
    : `Version ${version} can't be used. ${describeRequirement(requires)}`;
};
