# Dispatch and inventory regression checks

This repair is concerned with two existing office record mutations only: pool-to-assignment moves and inventory receipts/pulls. It does **not** reconcile historical duplicate assignments or inventory balances.

Run the fixture against a disposable Firebase demo project using the checked-in Firestore rules. Never point it at a real Firebase project:

```sh
GCLOUD_PROJECT=demo-cc-dispatch-regression firebase emulators:exec \
  --project demo-cc-dispatch-regression --config firebase.regression.json \
  --only auth,firestore "npx tsx scripts/dispatch-inventory-regression.ts"
```

The fixture creates synthetic admin identity and documents. It verifies exactly one assignment from two competing claims, exactly one reverse move, rejection of a stale version, exactly one stock movement for two simultaneous invoice pulls, exactly one stock increase from concurrent receipt submissions, and linkage recovery for a legacy movement without adding stock again.

Stock receipt submission now requires both inventory and source-receipt write permission. If denied, **nothing is added**; request an authorized payroll admin to receive/link the receipt. Existing receipt links are treated as authoritative; suspicious multiple historical movements need manual reconciliation. This does not widen access to reimbursement, expense, or payroll records.

Invoice stock may still go negative following the existing UI warning policy; the transaction prevents repeated application, rather than introducing a new stock availability policy.

Before deployment: office smoke test all assignment entrypoints and route conflict behavior; test receipt access using the actual intended non-payroll and payroll roles in a staging project; confirm that stale browsers are refreshed at rollout; reconcile any historical duplicates separately, only by authorized review. No live records should be mutated by this fixture.
