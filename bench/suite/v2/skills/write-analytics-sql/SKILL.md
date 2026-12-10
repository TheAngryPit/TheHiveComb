---
name: write-analytics-sql
description: "Turn a business question into a correct SQL query for reporting: define the metric, find the tables, write the query and sanity-check the numbers. Use when someone asks how many, how much or how often over a database."
license: MIT
---

# Write analytics sql

## Steps

1. Restate the question as a precise metric, a time window and the grain of the result.
2. Find the tables and columns, and read a few rows of each to learn what they really hold.
3. Write the query in small steps with named subqueries, joining on keys that cannot fan out.
4. Check the total against a number you already trust.
5. Return the query with a plain sentence on what it counts and what it excludes.

## Watch for

- Joins that multiply rows silently inflate sums.
- Say whether the window is inclusive and in which time zone.
