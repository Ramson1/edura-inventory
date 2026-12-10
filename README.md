# EDURA Inventory

Offline-first inventory and resource-distribution desktop app for EDURA schools.

## What it does

- Local catalogue of uniforms, textbooks, exercise books and other materials.
- Restock receipts and issue-to-student records with a permanent staff audit trail.
- Paid resource collections created from the admin **New Payment** page.
- Shows paid-but-not-collected items, including those waiting for stock.
- Works fully offline in SQLite; syncs stock movements, catalogue changes and
  collections to Supabase when an internet connection is available.
- Stock changes are replayed through the server-side
  `edura_inventory_apply_movement()` function, so two synced machines cannot
  silently overwrite the quantity.
- Every manual issue records the student, class, staff name/email, quantity and
  note.
- The **Settings** tab stores the session and term used to stamp new items and
  movements. Those values also become the default filters on every stock screen.
- Every screen can be exported to CSV or PDF from the top bar, including the
  active session, term and staff filter.
- A **Performed by** filter is available on the overview, stock, restock, issue,
  pending and audit screens, so staff can isolate one person's transactions.

## First-time setup

1. In the Supabase project used by `edura-admin`, run
   [`db/06_inventory.sql`](../db/06_inventory.sql) once in the SQL editor.
2. `npm install`
3. `npm start`

The first screen is a staff sign-in. Administrator, developer and staff with the
**Store Keeper** designation can sign in. After a successful online sign-in, the
staff details and a salted password proof are saved locally so the same staff
member can sign in while offline; the identity is stamped on every movement.

## Build the Windows installer

```bash
npm install
npm run dist
```

The installer/portable build is written to `release/`.

## Sync model

- Local writes always succeed without internet.
- **Sync now** does, in order:
  1. Push new catalogue items and metadata edits.
  2. Replay unsynced movements through the audited server function.
  3. Ask Supabase to convert new resource payments into collection rows.
  4. Pull the latest catalogue, paid collections and recent audit history.
- Replaying the same movement is safe: the server function is idempotent by
  movement id.
- A failed sync never damages local data; the unsynced queue remains and can be
  retried.

Configuration lives in `electron/config.js`.
# edura-inventory
