-- Day a purchase or plan a meses was marked as paid off. Null: not marked.
-- Statements already past that day keep their cuotas.
ALTER TABLE "Expense" ADD COLUMN "installments_settled_at" TIMESTAMP(3);
ALTER TABLE "CreditCardInstallmentPlanPayment" ADD COLUMN "settled_at" TIMESTAMP(3);
