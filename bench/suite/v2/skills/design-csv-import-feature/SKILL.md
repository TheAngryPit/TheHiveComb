---
name: design-csv-import-feature
description: "Design a CSV or spreadsheet import feature inside your product for end users: upload, column mapping, row-level validation errors, preview, partial success and undo. Use when customers need to bring their own files into the app themselves. Not for cleaning one particular file by hand."
license: MIT
---

# Design CSV import feature

## Steps

1. Define the target fields, which are required, and the formats you accept for dates, numbers and encodings.
2. Design the mapping step: match headers automatically, let users correct them, remember the mapping for next time.
3. Validate every row and show errors with row numbers, plus a downloadable file of the rejected rows.
4. Decide the commit model, all-or-nothing or partial with a report, and how a user undoes an import.
5. Set limits on file size and row count, and process large files in the background with progress.

## Watch for

- Users fix errors in their spreadsheet, not in your UI. Make the error file easy to correct and re-upload.
- Detect encoding and delimiter, but show what you detected and let the user change it.
