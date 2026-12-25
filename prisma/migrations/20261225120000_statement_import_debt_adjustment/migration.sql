-- What a statement import did to the card's debt, so that undoing it can put the debt back.
-- Additive: imports made before this keep a null adjustment and are undone as before.

ALTER TABLE "CreditCardStatementImport"
  ADD COLUMN "debt_adjustment" DECIMAL(12,2),
  ADD COLUMN "debt_synced" BOOLEAN NOT NULL DEFAULT false;
