-- Manageable Expense Categories, Suppliers & Payable Expense Tracking

-- 1. Create ExpenseCategoryItem table
CREATE TABLE "ExpenseCategoryItem" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT,
    "costType" TEXT NOT NULL DEFAULT 'OPEX',
    "defaultDepartment" TEXT,
    "description" TEXT,
    "monthlyBudgetMinor" BIGINT DEFAULT 0,
    "currency" "Currency" NOT NULL DEFAULT 'UGX',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseCategoryItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExpenseCategoryItem_code_key" ON "ExpenseCategoryItem"("code");
CREATE UNIQUE INDEX "ExpenseCategoryItem_slug_key" ON "ExpenseCategoryItem"("slug");
CREATE INDEX "ExpenseCategoryItem_isActive_sortOrder_idx" ON "ExpenseCategoryItem"("isActive", "sortOrder");

-- Seed the 10 default hotel expense categories so all existing records resolve cleanly
INSERT INTO "ExpenseCategoryItem" ("id", "code", "name", "slug", "costType", "defaultDepartment", "description", "monthlyBudgetMinor", "currency", "isActive", "sortOrder", "isSeed", "createdAt", "updatedAt")
VALUES
    ('01930000-0000-7000-8000-000000000101', 'COGS_FOOD', 'Kitchen Food Supplies & Produce', 'cogs-food', 'COGS', 'KITCHEN', 'Fresh produce, meat, poultry, dry goods, cooking oil, and kitchen ingredients.', 0, 'UGX', true, 1, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000102', 'COGS_BEVERAGE', 'Bar Beverage Stock & Bottles', 'cogs-beverage', 'COGS', 'BAR', 'Soft drinks, beers, wines, spirits, coffee beans, and bar garnishes.', 0, 'UGX', true, 2, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000103', 'UTILITIES_ELECTRICITY', 'Electricity Bills (Umeme / UEDCL)', 'utilities-electricity', 'OPEX', 'ENERGY_UTILITIES', 'Grid power tokens, meter charges, and electricity bills.', 0, 'UGX', true, 3, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000104', 'UTILITIES_DIESEL_FUEL', 'Diesel & Fuel (Generator & Vehicles)', 'utilities-diesel-fuel', 'OPEX', 'ENERGY_UTILITIES', 'Backup generator diesel, hotel vehicle fuel, and lubricants.', 0, 'UGX', true, 4, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000105', 'UTILITIES_WATER_GAS', 'Water & Cooking Gas (NWSC & LPG)', 'utilities-water-gas', 'OPEX', 'ENERGY_UTILITIES', 'National Water bills, bulk water delivery, and kitchen LPG gas cylinders.', 0, 'UGX', true, 5, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000106', 'MAINTENANCE_REPAIRS', 'Property Repairs & Maintenance', 'maintenance-repairs', 'OPEX', 'MAINTENANCE', 'Plumbing, electrical, carpentry, painting, spare parts, and grounds upkeep.', 0, 'UGX', true, 6, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000107', 'HOUSEKEEPING_AMENITIES', 'Linen, Laundry & Guest Amenities', 'housekeeping-amenities', 'OPEX', 'HOUSEKEEPING', 'Detergents, soaps, guest toiletries, cleaning chemicals, and room supplies.', 0, 'UGX', true, 7, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000108', 'STAFF_PAYROLL_WELFARE', 'Staff Payroll, Wages & Welfare', 'staff-payroll-welfare', 'OPEX', 'ADMIN_GENERAL', 'Salaries, casual wages, staff meals, uniforms, medical, and NSSF.', 0, 'UGX', true, 8, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000109', 'MARKETING_COMMISSIONS', 'Marketing, Advertising & OTA Commissions', 'marketing-commissions', 'OPEX', 'FRONT_DESK', 'Digital ads, signage, photography, partner commissions, and promotions.', 0, 'UGX', true, 9, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('01930000-0000-7000-8000-000000000110', 'ADMIN_GENERAL', 'General Administration, Internet & Licensing', 'admin-general', 'OPEX', 'ADMIN_GENERAL', 'Internet links, stationery, municipal permits, bank charges, and software.', 0, 'UGX', true, 10, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- 2. Create Supplier table
CREATE TABLE "Supplier" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "categoryCode" TEXT,
    "department" TEXT,
    "contactPerson" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "tin" TEXT,
    "address" TEXT,
    "paymentDetails" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Supplier_code_key" ON "Supplier"("code");
CREATE INDEX "Supplier_isActive_name_idx" ON "Supplier"("isActive", "name");

-- 3. Evolve Expense table: flexible text category & department + supplier link & payable status
DROP INDEX IF EXISTS "Expense_department_date_idx";
DROP INDEX IF EXISTS "Expense_category_date_idx";

ALTER TABLE "Expense"
    ALTER COLUMN "department" TYPE TEXT USING "department"::TEXT,
    ALTER COLUMN "category" TYPE TEXT USING "category"::TEXT,
    ADD COLUMN "supplierId" UUID,
    ADD COLUMN "paymentStatus" TEXT NOT NULL DEFAULT 'PAID',
    ADD COLUMN "dueDate" DATE,
    ADD COLUMN "paidAt" TIMESTAMP(3);

UPDATE "Expense" SET "paidAt" = "date" WHERE "paymentStatus" = 'PAID' AND "paidAt" IS NULL;

DROP TYPE IF EXISTS "ExpenseCategory";

ALTER TABLE "Expense"
    ADD CONSTRAINT "Expense_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Expense_department_date_idx" ON "Expense"("department", "date");
CREATE INDEX "Expense_category_date_idx" ON "Expense"("category", "date");
CREATE INDEX "Expense_supplierId_date_idx" ON "Expense"("supplierId", "date");
CREATE INDEX "Expense_paymentStatus_date_idx" ON "Expense"("paymentStatus", "date");
