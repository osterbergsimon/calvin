/**
 * The one listed country whose time zones include `timezone`, or null.
 *
 * Only a suggestion for the Holidays list; nothing is chosen from it. The
 * browser knows each country's zones (Intl.Locale); where it doesn't, there is
 * no suggestion.
 */
export function countryForTimezone(timezone, countries) {
  if (!timezone) return null;
  const matches = (countries || []).filter(({ code }) => {
    try {
      const locale = new Intl.Locale("und", { region: code });
      const zones = locale.getTimeZones?.() ?? locale.timeZones;
      return Boolean(zones?.includes(timezone));
    } catch {
      return false;
    }
  });
  return matches.length === 1 ? matches[0] : null;
}
