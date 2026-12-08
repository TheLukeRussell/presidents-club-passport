# Column maps

Each person who sends passport numbers gets one file here, named after them:
`import-maps/<contributor>.json`, where the contributor is lowercase words
joined by hyphens (`fairs-team`, `hub-admin`). The importer reads it when you
run `npm run import:passport -- --from fairs-team their-file.xlsx`.

A map only lists the header names that person uses. Anything it leaves out
still matches the standard names from `templates/passport-import-template.xlsx`
(Email, First name, Last name, Team, In-person trainings, Virtual trainings,
Supplier fairs, Hub courses, Club Express Fall, Club Express Spring, Quota,
Growth target). Someone who fills in the template needs no map at all.

`example.json` shows every key a map takes:

- `label`: who it is, shown in the dry run.
- `sheet`: the sheet to read, if it isn't the first one.
- `columns`: for each field, the header name (or a list of names) in their file.

Fields: `email`, `first_name`, `last_name`, `name` (one "First Last" column),
`team`, `in_person_training`, `virtual_training`, `supplier_fair`,
`hub_training`, `club_express_fall`, `club_express_spring`, `quota`,
`growth_target`.

Headers are matched ignoring case, spaces and punctuation, and a header that
ends in a short number ("Fair 2") counts as the same field, so a file with one
column per event is added up per rep. Never put real names or emails in this
folder: maps hold header names only.
