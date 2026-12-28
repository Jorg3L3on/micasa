-- Records whether a paid expense's amount moved its wallet. Existing rows keep
-- today's behaviour (reversing them moves the wallet), hence the default.
ALTER TABLE "Expense" ADD COLUMN "wallet_debited" BOOLEAN NOT NULL DEFAULT true;
