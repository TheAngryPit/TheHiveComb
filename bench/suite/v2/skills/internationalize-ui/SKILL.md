---
name: internationalize-ui
description: "Prepare an application for other languages and regions: extract strings, add translations, and format dates, numbers, currencies and plurals by locale, including right-to-left scripts. Use when the product is launching in new countries or users see English text or US formats in their own language. Not for wrong times caused by time zones or daylight saving."
license: MIT
---

# Internationalize UI

## Steps

1. Extract user-facing strings into message catalogs with stable keys.
2. Replace string concatenation with ICU messages for plurals, gender and word order.
3. Format dates, numbers and currencies with the locale API, never with hand-built strings.
4. Check layouts for longer text and for right-to-left scripts.
5. Add pseudo-localization to CI so new hard-coded strings fail the build.

## Watch for

- Locale and time zone are separate settings. A user in Germany may want English text.
- Do not translate by splitting sentences into fragments; translators need whole messages.
