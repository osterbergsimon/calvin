# Public holidays

Choose a country in **Settings › Content › Calendar basics › Holidays** to mark its public holidays on the
calendar, with their names. Some countries also offer a **Region**. **Off** (the default) shows none.

- The dates are computed on the Calvin server by the Python
  [`holidays`](https://pypi.org/project/holidays/) package: no network call and nothing to update by hand.
  New or changed holidays arrive with a Calvin update.
- Names are in English where the package has them, otherwise in the country's own language.
- Public holidays are included, plus the days off by custom where the country lists them: Midsummer Eve,
  Christmas Eve and New Year's Eve in Sweden, and three Sundays in Zurich (Easter, Pentecost and the
  Federal Day of Thanksgiving). For school holidays, name days or your own days, add a calendar.
- The choice is the same on every screen.

## API

- `GET /api/holidays/countries` — countries and their regions.
- `GET /api/holidays?start=YYYY-MM-DD&end=YYYY-MM-DD` — `[{date, name}]` for the household's choice, both
  ends included, at most 400 days.
- Config keys `holidaysCountry` and `holidaysRegion` (`null` = off / the whole country).
