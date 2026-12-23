# Release steps

1. `python3 tools/check.py` — compares the app with the real database shape (functions, tables, ambiguous joins). Must say OK.
   Refresh `tools/schema_snapshot.json` from production after any migration.
2. `python3 tools/stamp.py` — stamps every JS/CSS file with a new `?v=` version and writes `version.json`,
   so open tabs show «🔄 فيه نسخة جديدة» and browsers never keep an old file.
3. Commit and push.
