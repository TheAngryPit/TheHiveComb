---
name: clean-messy-csv
description: "Clean a messy CSV export: fix encodings and delimiters, normalize dates and numbers, trim and dedupe rows, and report what changed. Use when a spreadsheet or export has to become reliable data before it is loaded anywhere."
license: MIT
---

# Clean messy csv

## Steps

1. Detect the encoding and delimiter and open the file without guessing column types.
2. List the columns with sample values, blank counts and distinct counts.
3. Normalize whitespace, case, date formats and number formats column by column.
4. Define what makes two rows duplicates, then dedupe and keep a list of what was dropped.
5. Write the cleaned file and a short log of every rule applied and how many rows it touched.

## Watch for

- Do not overwrite the original file.
- Leading zeros in IDs and phone numbers must stay.
