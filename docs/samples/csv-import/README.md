# Demo: Struct Data CSV import with nested structs

Create these four Struct Data types in the Struct editor first, in this order.
All signals are Bool unless a struct type is named.

| Struct      | Signals                                          | Nesting           |
|-------------|--------------------------------------------------|-------------------|
| `Valve`     | `CoilA`, `CoilB`                                 | flat              |
| `LimitSw`   | `LSH`, `LSL`                                     | flat              |
| `CylUnit`   | `Valve` : Valve, `Limit` : LimitSw, `Lock`       | 1 nested level    |
| `StationIO` | `Start`, `Ready`, `Cyl1` : CylUnit, `Cyl2` : CylUnit | 2 nested levels |

Then import each file with **Excel Import → Struct Data**, choosing the struct shown below.

| File                        | Struct      | What it shows |
|-----------------------------|-------------|---------------|
| `CylUnit.csv`               | `CylUnit`   | All 5 leaves as columns. `CY_Push` has no `Lock`, `CY_Lift` fills only 2 leaves, and `CY_Spare` is label only. |
| `StationIO.csv`             | `StationIO` | Only 5 of the 12 leaves are columns. Leaves with no column (`Ready`, `Cyl1.Lock`, ...) import blank. |
| `StationIO_labels_only.csv` | `StationIO` | Only a `Label` column. Both variables are created with every address blank. |
| `StationIO_errors.csv`      | `StationIO` | Expected to fail. `Cyl1.Valve` is a struct member, not a leaf, and `Cyl1.Limit.LSHH` is misspelled. Nothing is imported, and the message lists the valid columns. |

Importing a label again replaces all of that variable's addresses with the file's values.
Leaves left out of the file become blank.
