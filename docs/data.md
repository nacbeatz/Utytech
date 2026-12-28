# How source data is treated

- Every imported value keeps its workbook, worksheet, row, cell and exact text. The app shows the interpretation beside the source.
- A value that cannot be read with certainty is flagged, not guessed. It stays visible as source text.
- Nothing is written to the records until an administrator commits an import. A commit is one transaction and can be undone, newest first.
- Importing the same file again changes nothing. A changed file is compared row by row, and conflicts wait for an engineer.
- Corrections need a reason, keep the previous value in the audit trail and never alter the source record.
- Test results are always labelled historical.

## The supplied files

| File | Use |
|---|---|
| `Lijst vertrekken … 20261028.xlsx` | 4,787 circuits. 97 rows hold only a panel name and are skipped |
| `UT-E Panels.pdf` | 193 panels and 88 locations. The only source of locations |
| `Panel connections 2*.pdf`, the PDF copy of the circuit list, `excel simple.xlsx` | Stored as documents awaiting approval, not interpreted |

`Panel connections 2.xlsx`, named in the specification, was not supplied.

## Known irregularities

- 1,760 rows have no destination, so they cannot be linked.
- 657 cable notations are too complex to interpret and 141 protection values are ranges. Both are shown as written.
- 22 test dates read `03/09/206`; 11 insulation values had been turned into dates by Excel; 2 use a different unit.
- `BH-DP1` to `BH-DP6` also appear as `BH-DP.1` to `BH-DP.6`, and `CB-DP1` appears under two names. An administrator must confirm before they are merged.
- Feeder `03.LA001` appears on both UT-MDP (row 3155) and BH-MDP (row 2588).
- The register's "installed", "connected" and "switched on" ticks have no date. They are never shown as a live state.

## Feeder numbers added by an administrator

71 circuits in the workbook have no feeder number. A number added in the app is kept when a later workbook still has an empty cell. If the later workbook contains the same number, it is matched to the same circuit. The source record keeps showing that the original cell was empty.
