namespace Clinic.Infrastructure;

/// <summary>
/// Database-level protection of money and stock (Phase 8), independent of application code:
/// <list type="bullet">
/// <item>Ledger entries, price history, installments, stock movements and the other logs are append-only.</item>
/// <item>No entry may leave a patient's credit, an invoice's balance, an insurer's balance or a refunded payment below zero.
/// Entries of one patient wait for each other, so two people at two desks cannot both take the last pound.</item>
/// <item>An issued invoice, an approved payroll month and a recorded expense keep their content; only the allowed next
/// step (cancel, pay) can be written, once.</item>
/// </list>
/// Violations raise SQLSTATE P0001 with "immutable:" (the record is locked) or "balance:" (the amount is no longer there);
/// the API maps both to HTTP 409.
/// </summary>
public static class BusinessTriggers
{
    public const string BalancePrefix = "balance:";

    private static readonly string[] AppendOnly =
        ["LedgerEntries", "PriceChanges", "NoCharges", "Installments", "ClaimEvents", "PayTerms", "AttendanceChanges", "StockBatches", "StockMovements", "LabOrderEvents", "EquipmentRecords"];

    public static string Create()
    {
        var sql = new System.Text.StringBuilder("""
            CREATE OR REPLACE FUNCTION clinic.fn_ledger_guard() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE
              credit numeric; owed numeric; insurer numeric; kept numeric; owner uuid;
            BEGIN
              PERFORM pg_advisory_xact_lock(hashtextextended('account:' || NEW."PatientId"::text, 0));
              SELECT coalesce(sum(l."Credit"), 0) + NEW."Credit" INTO credit
                FROM clinic."LedgerEntries" l WHERE l."PatientId" = NEW."PatientId";
              IF credit < 0 THEN
                RAISE EXCEPTION 'balance: the patient does not have this much credit';
              END IF;
              IF NEW."InvoiceId" IS NOT NULL THEN
                SELECT i."PatientId" INTO owner FROM clinic."Invoices" i WHERE i."Id" = NEW."InvoiceId";
                IF owner IS DISTINCT FROM NEW."PatientId" THEN
                  RAISE EXCEPTION 'balance: invoice % belongs to another patient', NEW."InvoiceId";
                END IF;
                SELECT coalesce(sum(l."Owed"), 0) + NEW."Owed", coalesce(sum(l."InsurerOwed"), 0) + NEW."InsurerOwed" INTO owed, insurer
                  FROM clinic."LedgerEntries" l WHERE l."InvoiceId" = NEW."InvoiceId";
                IF owed < 0 OR insurer < 0 THEN
                  RAISE EXCEPTION 'balance: more than what is owed on invoice %', NEW."InvoiceId";
                END IF;
              ELSIF NEW."Owed" <> 0 OR NEW."InsurerOwed" <> 0 OR NEW."Charge" <> 0 THEN
                RAISE EXCEPTION 'balance: an entry that changes what is owed needs an invoice';
              END IF;
              IF NEW."RefundOfId" IS NOT NULL THEN
                SELECT p."Cash" + coalesce((SELECT sum(r."Cash") FROM clinic."LedgerEntries" r WHERE r."RefundOfId" = p."Id"), 0) + NEW."Cash" INTO kept
                  FROM clinic."LedgerEntries" p WHERE p."Id" = NEW."RefundOfId" AND p."PatientId" = NEW."PatientId";
                IF kept IS NULL OR kept < 0 THEN
                  RAISE EXCEPTION 'balance: more than was paid';
                END IF;
              END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER trg_ledger_guard BEFORE INSERT ON clinic."LedgerEntries"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_ledger_guard();

            CREATE OR REPLACE FUNCTION clinic.fn_stock_guard() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE left_over integer;
            BEGIN
              PERFORM 1 FROM clinic."StockBatches" b WHERE b."Id" = NEW."BatchId" FOR UPDATE;
              SELECT coalesce(sum(m."Change"), 0) + NEW."Change" INTO left_over
                FROM clinic."StockMovements" m WHERE m."BatchId" = NEW."BatchId";
              IF left_over < 0 THEN
                RAISE EXCEPTION 'balance: not enough left in this batch';
              END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER trg_stock_guard BEFORE INSERT ON clinic."StockMovements"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_stock_guard();

            CREATE OR REPLACE FUNCTION clinic.fn_protect_invoice() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE step text[] := ARRAY['Status','VoidedAt','VoidedBy','VoidReason'];
            BEGIN
              IF OLD."Status" = 'Draft' THEN
                IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                RETURN NEW;
              END IF;
              IF TG_OP = 'UPDATE' AND OLD."Status" = 'Issued' AND NEW."Status" = 'Void' AND (to_jsonb(NEW) - step) = (to_jsonb(OLD) - step) THEN
                RETURN NEW;
              END IF;
              RAISE EXCEPTION 'immutable: invoice % was issued; correct it with a credit note or cancel it', OLD."Number";
            END $$;
            CREATE TRIGGER trg_protect_invoice BEFORE UPDATE OR DELETE ON clinic."Invoices"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_invoice();

            CREATE OR REPLACE FUNCTION clinic.fn_protect_invoice_line() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE st text;
            BEGIN
              SELECT i."Status" INTO st FROM clinic."Invoices" i WHERE i."Id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."InvoiceId" ELSE NEW."InvoiceId" END;
              -- No invoice: the draft itself is being deleted (cascade).
              IF st IS NULL OR st = 'Draft' THEN
                IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                RETURN NEW;
              END IF;
              IF TG_OP = 'UPDATE' AND NOT OLD."Released" AND NEW."Released" AND (to_jsonb(NEW) - 'Released') = (to_jsonb(OLD) - 'Released') THEN
                RETURN NEW; -- the invoice is being cancelled: its work may be billed again
              END IF;
              RAISE EXCEPTION 'immutable: lines of an issued invoice cannot be changed';
            END $$;
            CREATE TRIGGER trg_protect_invoice_line BEFORE INSERT OR UPDATE OR DELETE ON clinic."InvoiceLines"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_invoice_line();

            -- Rows that keep their content and may only be closed once: the first argument is the "closed" column, the rest
            -- are the columns written together with it.
            CREATE OR REPLACE FUNCTION clinic.fn_close_once() RETURNS trigger
            LANGUAGE plpgsql AS $$
            BEGIN
              IF TG_OP = 'UPDATE' AND to_jsonb(OLD) ->> TG_ARGV[0] IS NULL AND to_jsonb(NEW) ->> TG_ARGV[0] IS NOT NULL
                 AND (to_jsonb(NEW) - TG_ARGV) = (to_jsonb(OLD) - TG_ARGV) THEN
                RETURN NEW;
              END IF;
              RAISE EXCEPTION 'immutable: % cannot be changed; cancel it and record it again', TG_TABLE_NAME;
            END $$;
            CREATE TRIGGER trg_close_once BEFORE UPDATE OR DELETE ON clinic."Expenses"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_close_once('CancelledAt', 'CancelledBy', 'CancelReason');
            CREATE TRIGGER trg_close_once BEFORE UPDATE OR DELETE ON clinic."PaymentPlans"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_close_once('EndedAt', 'EndedBy', 'EndedReason');
            CREATE TRIGGER trg_close_once BEFORE UPDATE OR DELETE ON clinic."StaffLeave"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_close_once('CancelledAt', 'CancelledBy');
            CREATE TRIGGER trg_close_once BEFORE UPDATE OR DELETE ON clinic."SterilizationCycles"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_close_once('SporeReadAt', 'SporeReadBy', 'SporeTest');

            CREATE OR REPLACE FUNCTION clinic.fn_protect_payroll() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE step text[] := ARRAY['Status','PaidBy','PaidOn','Method'];
            BEGIN
              IF OLD."Status" = 'Draft' THEN
                IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                RETURN NEW;
              END IF;
              IF TG_OP = 'UPDATE' AND OLD."Status" = 'Approved' AND NEW."Status" = 'Paid' AND (to_jsonb(NEW) - step) = (to_jsonb(OLD) - step) THEN
                RETURN NEW;
              END IF;
              RAISE EXCEPTION 'immutable: payroll of % is approved and cannot be changed', OLD."Month";
            END $$;
            CREATE TRIGGER trg_protect_payroll BEFORE UPDATE OR DELETE ON clinic."PayrollRuns"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_payroll();

            CREATE OR REPLACE FUNCTION clinic.fn_protect_payslip() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE st text;
            BEGIN
              SELECT r."Status" INTO st FROM clinic."PayrollRuns" r WHERE r."Id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."RunId" ELSE NEW."RunId" END;
              IF st IS NOT NULL AND st <> 'Draft' THEN
                RAISE EXCEPTION 'immutable: payslips of an approved month cannot be changed';
              END IF;
              IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
              RETURN NEW;
            END $$;
            CREATE TRIGGER trg_protect_payslip BEFORE INSERT OR UPDATE OR DELETE ON clinic."Payslips"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_payslip();

            CREATE UNIQUE INDEX ux_prices_name ON clinic."Prices" (lower("Name"));
            CREATE UNIQUE INDEX ux_branches_name ON clinic."Branches" (lower("Name"));
            CREATE UNIQUE INDEX ux_insurance_companies_name ON clinic."InsuranceCompanies" (lower("Name"));
            CREATE UNIQUE INDEX ux_suppliers_name ON clinic."Suppliers" (lower("Name"));
            CREATE UNIQUE INDEX ux_stock_items_name ON clinic."StockItems" (lower("Name"));
            CREATE UNIQUE INDEX ux_labs_name ON clinic."Labs" (lower("Name"));
            CREATE UNIQUE INDEX ux_equipment_name ON clinic."Equipment" (lower("Name"), "BranchId");

            CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
            ALTER TABLE clinic."Attendance" ADD CONSTRAINT ex_attendance_overlap
              EXCLUDE USING gist ("StaffId" WITH =, tstzrange("In", "Out") WITH &&) WHERE (NOT "Removed");
            ALTER TABLE clinic."StaffLeave" ADD CONSTRAINT ex_leave_overlap
              EXCLUDE USING gist ("StaffId" WITH =, daterange("From", "To", '[]') WITH &&) WHERE ("CancelledAt" IS NULL);

            """);
        foreach (var t in AppendOnly)
            sql.AppendLine($"""
                CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."{t}"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();
                """);
        return sql.ToString();
    }

    /// <summary>Run after the tables are dropped (their triggers go with them).</summary>
    public static string Drop() => """
        DROP FUNCTION IF EXISTS clinic.fn_ledger_guard();
        DROP FUNCTION IF EXISTS clinic.fn_stock_guard();
        DROP FUNCTION IF EXISTS clinic.fn_protect_invoice();
        DROP FUNCTION IF EXISTS clinic.fn_protect_invoice_line();
        DROP FUNCTION IF EXISTS clinic.fn_close_once();
        DROP FUNCTION IF EXISTS clinic.fn_protect_payroll();
        DROP FUNCTION IF EXISTS clinic.fn_protect_payslip();
        """;
}
