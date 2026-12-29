namespace Clinic.Infrastructure;

/// <summary>
/// Database-level protection of chairs, forms, consent and messages, independent of application code:
/// <list type="bullet">
/// <item>Two active bookings can never share a chair at the same time.</item>
/// <item>The wording of a published consent form never changes; it can only stop being offered.</item>
/// <item>A form that was sent keeps its answers, wording and signature. A doctor's review and a withdrawal can each be added once.</item>
/// <item>Messages are append-only.</item>
/// </list>
/// Violations raise SQLSTATE P0001 with "immutable:"; the API maps that to HTTP 409.
/// </summary>
public static class PatientServiceTriggers
{
    public static string Create() => """
        CREATE UNIQUE INDEX ux_chairs_name ON clinic."Chairs" ("BranchId", lower("Name"));
        ALTER TABLE clinic."Appointments" ADD CONSTRAINT ex_appointments_chair_overlap
          EXCLUDE USING gist ("ChairId" WITH =, tstzrange("StartsAt", "EndsAt") WITH &&)
          WHERE ("Status" IN ('Confirmed', 'CheckedIn', 'WithDoctor') AND "ChairId" IS NOT NULL);

        CREATE OR REPLACE FUNCTION clinic.fn_protect_consent_form() RETURNS trigger
        LANGUAGE plpgsql AS $$
        DECLARE free text[] := ARRAY['Active','FirstVisit'];
        BEGIN
          IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - free) = (to_jsonb(OLD) - free) THEN RETURN NEW; END IF;
          RAISE EXCEPTION 'immutable: a published consent form cannot be changed; publish a new version';
        END $$;
        CREATE TRIGGER trg_protect_consent_form BEFORE UPDATE OR DELETE ON clinic."ConsentForms"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_consent_form();

        CREATE OR REPLACE FUNCTION clinic.fn_protect_patient_form() RETURNS trigger
        LANGUAGE plpgsql AS $$
        DECLARE
          review text[] := ARRAY['ReviewedAt','ReviewedBy','ReviewOutcome'];
          withdrawal text[] := ARRAY['WithdrawnAt'];
        BEGIN
          IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'immutable: forms are kept; cancel the request instead';
          END IF;
          IF OLD."SubmittedAt" IS NULL AND OLD."CancelledAt" IS NULL THEN RETURN NEW; END IF;
          IF OLD."SubmittedAt" IS NOT NULL AND OLD."ReviewedAt" IS NULL AND NEW."ReviewedAt" IS NOT NULL
             AND (to_jsonb(NEW) - review) = (to_jsonb(OLD) - review) THEN RETURN NEW; END IF;
          IF OLD."SubmittedAt" IS NOT NULL AND OLD."Kind" = 'Consent' AND OLD."WithdrawnAt" IS NULL AND NEW."WithdrawnAt" IS NOT NULL
             AND (to_jsonb(NEW) - withdrawal) = (to_jsonb(OLD) - withdrawal) THEN RETURN NEW; END IF;
          RAISE EXCEPTION 'immutable: this form was already sent or cancelled';
        END $$;
        CREATE TRIGGER trg_protect_patient_form BEFORE UPDATE OR DELETE ON clinic."PatientForms"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_patient_form();

        CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."ThreadMessages"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();
        """;

    /// <summary>Run before the tables are dropped.</summary>
    public static string DropConstraint() => """ALTER TABLE clinic."Appointments" DROP CONSTRAINT IF EXISTS ex_appointments_chair_overlap;""";

    /// <summary>Run after the tables are dropped (their triggers go with them).</summary>
    public static string Drop() => """
        DROP FUNCTION IF EXISTS clinic.fn_protect_consent_form();
        DROP FUNCTION IF EXISTS clinic.fn_protect_patient_form();
        """;
}
