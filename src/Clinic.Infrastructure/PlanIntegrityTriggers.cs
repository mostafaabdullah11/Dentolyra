namespace Clinic.Infrastructure;

/// <summary>
/// Database-level protection of treatment plans (Phase 2e), independent of application code:
/// <list type="bullet">
/// <item>Options and items can only be written while their plan is a Draft. Presenting a plan freezes what the patient sees.</item>
/// <item>A plan that is no longer a Draft keeps its title and explanation; only its decision fields may change, and only
/// along the allowed path (Presented → Draft/Accepted/Declined/Withdrawn/Superseded, Accepted/Declined → Superseded).
/// Superseded and withdrawn plans are final. Only drafts can be deleted.</item>
/// <item>Consent records are append-only.</item>
/// </list>
/// Violations raise SQLSTATE P0001 with a message starting "immutable:" (mapped to HTTP 409).
/// </summary>
public static class PlanIntegrityTriggers
{
    public static string Create() => """
        CREATE OR REPLACE FUNCTION clinic.fn_protect_plan() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD."Status" = 'Draft' THEN
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
          END IF;
          IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'immutable: treatment plan % was presented and cannot be deleted', OLD."Id";
          END IF;
          IF (to_jsonb(NEW) - ARRAY['Status','DecidedAt','AcceptedOptionId','UpdatedAt','UpdatedBy','PresentedAt'])
             <> (to_jsonb(OLD) - ARRAY['Status','DecidedAt','AcceptedOptionId','UpdatedAt','UpdatedBy','PresentedAt']) THEN
            RAISE EXCEPTION 'immutable: treatment plan % was presented; revise it instead', OLD."Id";
          END IF;
          IF OLD."Status" IN ('Accepted','Declined') THEN
            IF NEW."Status" <> 'Superseded' OR NEW."AcceptedOptionId" IS DISTINCT FROM OLD."AcceptedOptionId" OR NEW."DecidedAt" IS DISTINCT FROM OLD."DecidedAt" THEN
              RAISE EXCEPTION 'immutable: the decision on treatment plan % is recorded; revise the plan instead', OLD."Id";
            END IF;
          ELSIF OLD."Status" IN ('Superseded','Withdrawn') THEN
            RAISE EXCEPTION 'immutable: treatment plan % is %', OLD."Id", lower(OLD."Status");
          END IF;
          RETURN NEW;
        END $$;

        CREATE OR REPLACE FUNCTION clinic.fn_protect_plan_content() RETURNS trigger
        LANGUAGE plpgsql AS $$
        DECLARE
          pid uuid;
          st text;
        BEGIN
          pid := CASE WHEN TG_OP = 'DELETE' THEN OLD."PlanId" ELSE NEW."PlanId" END;
          SELECT p."Status" INTO st FROM clinic."TreatmentPlans" p WHERE p."Id" = pid;
          -- A missing plan means the draft itself is being deleted (cascade).
          IF st IS NOT NULL AND st <> 'Draft' THEN
            RAISE EXCEPTION 'immutable: % of presented treatment plan % cannot be changed', TG_TABLE_NAME, pid;
          END IF;
          IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
          RETURN NEW;
        END $$;

        DROP TRIGGER IF EXISTS trg_protect_plan ON clinic."TreatmentPlans";
        CREATE TRIGGER trg_protect_plan BEFORE UPDATE OR DELETE ON clinic."TreatmentPlans"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_plan();
        DROP TRIGGER IF EXISTS trg_protect_plan_content ON clinic."TreatmentPlanOptions";
        CREATE TRIGGER trg_protect_plan_content BEFORE INSERT OR UPDATE OR DELETE ON clinic."TreatmentPlanOptions"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_plan_content();
        DROP TRIGGER IF EXISTS trg_protect_plan_content ON clinic."TreatmentPlanItems";
        CREATE TRIGGER trg_protect_plan_content BEFORE INSERT OR UPDATE OR DELETE ON clinic."TreatmentPlanItems"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_plan_content();
        DROP TRIGGER IF EXISTS trg_append_only ON clinic."TreatmentConsents";
        CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."TreatmentConsents"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();
        """;

    /// <summary>
    /// Review fix: consent can be withdrawn after acceptance. Allowed paths become
    /// Accepted → Superseded/ConsentWithdrawn and ConsentWithdrawn → Superseded (a revised plan may resume the work);
    /// the decision fields stay frozen. Withdrawal records are append-only.
    /// </summary>
    public static string ConsentWithdrawal() => """
        CREATE OR REPLACE FUNCTION clinic.fn_protect_plan() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD."Status" = 'Draft' THEN
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
          END IF;
          IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'immutable: treatment plan % was presented and cannot be deleted', OLD."Id";
          END IF;
          IF (to_jsonb(NEW) - ARRAY['Status','DecidedAt','AcceptedOptionId','UpdatedAt','UpdatedBy','PresentedAt'])
             <> (to_jsonb(OLD) - ARRAY['Status','DecidedAt','AcceptedOptionId','UpdatedAt','UpdatedBy','PresentedAt']) THEN
            RAISE EXCEPTION 'immutable: treatment plan % was presented; revise it instead', OLD."Id";
          END IF;
          IF OLD."Status" IN ('Accepted','Declined','ConsentWithdrawn') THEN
            IF NEW."AcceptedOptionId" IS DISTINCT FROM OLD."AcceptedOptionId" OR NEW."DecidedAt" IS DISTINCT FROM OLD."DecidedAt"
               OR NOT (NEW."Status" = 'Superseded' OR (OLD."Status" = 'Accepted' AND NEW."Status" = 'ConsentWithdrawn')) THEN
              RAISE EXCEPTION 'immutable: the decision on treatment plan % is recorded; revise the plan instead', OLD."Id";
            END IF;
          ELSIF OLD."Status" IN ('Superseded','Withdrawn') THEN
            RAISE EXCEPTION 'immutable: treatment plan % is %', OLD."Id", lower(OLD."Status");
          END IF;
          RETURN NEW;
        END $$;

        DROP TRIGGER IF EXISTS trg_append_only ON clinic."TreatmentConsentWithdrawals";
        CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."TreatmentConsentWithdrawals"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();
        """;

    public static string Drop() => """
        DROP TRIGGER IF EXISTS trg_append_only ON clinic."TreatmentConsents";
        DROP TRIGGER IF EXISTS trg_protect_plan_content ON clinic."TreatmentPlanItems";
        DROP TRIGGER IF EXISTS trg_protect_plan_content ON clinic."TreatmentPlanOptions";
        DROP TRIGGER IF EXISTS trg_protect_plan ON clinic."TreatmentPlans";
        DROP FUNCTION IF EXISTS clinic.fn_protect_plan_content();
        DROP FUNCTION IF EXISTS clinic.fn_protect_plan();
        """;
}
