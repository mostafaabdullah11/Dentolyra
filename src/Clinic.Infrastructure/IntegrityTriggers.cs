namespace Clinic.Infrastructure;

/// <summary>
/// Database-level protection of the clinical record, independent of application code:
/// <list type="bullet">
/// <item>A signed visit can never be updated or deleted.</item>
/// <item>Rows belonging to a signed visit (findings, plan, prescriptions, referrals, completions, AI notes) cannot be
/// inserted, updated or deleted once the visit was signed in an earlier transaction. The signing transaction itself
/// (and the synthetic seed, which inserts historical signed visits) may still write them: those rows' visit was
/// written by the current transaction (<c>xmin</c> = current transaction id).</item>
/// <item>Append-only tables (medical history versions, amendments, audit, appointment history, identity changes)
/// reject UPDATE and DELETE.</item>
/// <item>Exception: a referral's operational <c>Status</c> (Open → Arranged by Reception) may change on its own.</item>
/// </list>
/// Violations raise SQLSTATE P0001 with a message starting "immutable:"; the API maps that to HTTP 409.
/// </summary>
public static class IntegrityTriggers
{
    public const string MessagePrefix = "immutable:";

    private static readonly string[] VisitChildren =
        ["ToothFindings", "TreatmentSteps", "Prescriptions", "Referrals", "TreatmentCompletions", "AssistantNotes"];

    private static readonly string[] AppendOnly =
        ["MedicalHistory", "Amendments", "Audit", "AppointmentEvents", "PatientIdentityChanges"];

    public static string Create()
    {
        var sql = new System.Text.StringBuilder();
        sql.AppendLine("""
            CREATE OR REPLACE FUNCTION clinic.fn_written_by_current_xact(row_xmin xid) RETURNS boolean
            LANGUAGE sql STABLE AS $$
              SELECT row_xmin::text = (pg_current_xact_id()::text::bigint % 4294967296)::text
            $$;

            CREATE OR REPLACE FUNCTION clinic.fn_protect_signed_visit() RETURNS trigger
            LANGUAGE plpgsql AS $$
            BEGIN
              IF OLD."Status" = 'Signed' THEN
                RAISE EXCEPTION 'immutable: signed visit % cannot be changed; add an amendment instead', OLD."Id";
              END IF;
              IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
              RETURN NEW;
            END $$;

            CREATE OR REPLACE FUNCTION clinic.fn_protect_signed_visit_child() RETURNS trigger
            LANGUAGE plpgsql AS $$
            DECLARE
              vid uuid;
              locked boolean;
            BEGIN
              -- Reception's operational follow-up status of a referral is not clinical content.
              IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'Referrals'
                 AND (to_jsonb(NEW) - 'Status') = (to_jsonb(OLD) - 'Status') THEN
                RETURN NEW;
              END IF;
              vid := CASE WHEN TG_OP = 'DELETE' THEN OLD."VisitId" ELSE NEW."VisitId" END;
              SELECT v."Status" = 'Signed' AND NOT clinic.fn_written_by_current_xact(v.xmin)
                INTO locked FROM clinic."Visits" v WHERE v."Id" = vid;
              IF coalesce(locked, false) THEN
                RAISE EXCEPTION 'immutable: % of signed visit % cannot be changed', TG_TABLE_NAME, vid;
              END IF;
              IF TG_OP = 'UPDATE' AND OLD."VisitId" <> NEW."VisitId" THEN
                SELECT v."Status" = 'Signed' INTO locked FROM clinic."Visits" v WHERE v."Id" = OLD."VisitId";
                IF coalesce(locked, false) THEN
                  RAISE EXCEPTION 'immutable: % cannot be moved out of signed visit %', TG_TABLE_NAME, OLD."VisitId";
                END IF;
              END IF;
              IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
              RETURN NEW;
            END $$;

            CREATE OR REPLACE FUNCTION clinic.fn_append_only() RETURNS trigger
            LANGUAGE plpgsql AS $$
            BEGIN
              RAISE EXCEPTION 'immutable: % is append-only', TG_TABLE_NAME;
            END $$;

            DROP TRIGGER IF EXISTS trg_protect_signed_visit ON clinic."Visits";
            CREATE TRIGGER trg_protect_signed_visit BEFORE UPDATE OR DELETE ON clinic."Visits"
              FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_signed_visit();
            """);
        foreach (var t in VisitChildren)
            sql.AppendLine($"""
                DROP TRIGGER IF EXISTS trg_protect_signed_child ON clinic."{t}";
                CREATE TRIGGER trg_protect_signed_child BEFORE INSERT OR UPDATE OR DELETE ON clinic."{t}"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_signed_visit_child();
                """);
        foreach (var t in AppendOnly)
            sql.AppendLine($"""
                DROP TRIGGER IF EXISTS trg_append_only ON clinic."{t}";
                CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."{t}"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();
                """);
        return sql.ToString();
    }

    /// <summary>
    /// Freezes another table with a "VisitId" together with its visit. For tables added after the first migration
    /// (<see cref="VisitChildren"/> is what that migration created and must not grow).
    /// </summary>
    public static string ProtectVisitChild(string table) => $"""
        DROP TRIGGER IF EXISTS trg_protect_signed_child ON clinic."{table}";
        CREATE TRIGGER trg_protect_signed_child BEFORE INSERT OR UPDATE OR DELETE ON clinic."{table}"
          FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_signed_visit_child();
        """;

    public static string Drop()
    {
        var sql = new System.Text.StringBuilder();
        foreach (var t in AppendOnly) sql.AppendLine($"""DROP TRIGGER IF EXISTS trg_append_only ON clinic."{t}";""");
        foreach (var t in VisitChildren) sql.AppendLine($"""DROP TRIGGER IF EXISTS trg_protect_signed_child ON clinic."{t}";""");
        sql.AppendLine("""
            DROP TRIGGER IF EXISTS trg_protect_signed_visit ON clinic."Visits";
            DROP FUNCTION IF EXISTS clinic.fn_append_only();
            DROP FUNCTION IF EXISTS clinic.fn_protect_signed_visit_child();
            DROP FUNCTION IF EXISTS clinic.fn_protect_signed_visit();
            DROP FUNCTION IF EXISTS clinic.fn_written_by_current_xact(xid);
            """);
        return sql.ToString();
    }
}
