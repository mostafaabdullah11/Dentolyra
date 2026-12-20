using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PatientExplanations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "PatientExplanations",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Language = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: false),
                    Text = table.Column<string>(type: "character varying(6000)", maxLength: 6000, nullable: false),
                    SourcesJson = table.Column<string>(type: "jsonb", nullable: false),
                    Model = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    EditedByDoctor = table.Column<bool>(type: "boolean", nullable: false),
                    ApprovedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    ApprovedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    SharedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SharedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    WithdrawnAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    WithdrawnBy = table.Column<Guid>(type: "uuid", nullable: true),
                    FirstViewedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PatientExplanations", x => x.Id);
                    table.CheckConstraint("ck_explanation_language", "\"Language\" IN ('en', 'ar')");
                    table.CheckConstraint("ck_explanation_share", "(\"SharedAt\" IS NULL) = (\"SharedBy\" IS NULL) AND (\"WithdrawnAt\" IS NULL) = (\"WithdrawnBy\" IS NULL) AND (\"WithdrawnAt\" IS NULL OR \"SharedAt\" IS NOT NULL) AND (\"FirstViewedAt\" IS NULL OR \"SharedAt\" IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_PatientExplanations_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_PatientExplanations_PatientId",
                schema: "clinic",
                table: "PatientExplanations",
                column: "PatientId");

            // What was approved never changes. Showing it in the portal, withdrawing it and the patient's first opening are
            // each recorded once; a new explanation starts unshared and can only be about an existing patient.
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION clinic.fn_explanation_guard() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                  IF TG_OP = 'DELETE' THEN
                    RAISE EXCEPTION 'immutable: approved explanations are kept; withdraw one from the portal instead';
                  END IF;
                  IF TG_OP = 'INSERT' THEN
                    IF NEW."SharedAt" IS NOT NULL OR NEW."WithdrawnAt" IS NOT NULL OR NEW."FirstViewedAt" IS NOT NULL THEN
                      RAISE EXCEPTION 'immutable: a new explanation is not shared yet';
                    END IF;
                    RETURN NEW;
                  END IF;
                  IF (to_jsonb(NEW) - 'SharedAt' - 'SharedBy' - 'WithdrawnAt' - 'WithdrawnBy' - 'FirstViewedAt')
                     IS DISTINCT FROM (to_jsonb(OLD) - 'SharedAt' - 'SharedBy' - 'WithdrawnAt' - 'WithdrawnBy' - 'FirstViewedAt') THEN
                    RAISE EXCEPTION 'immutable: an approved explanation cannot change; write a new one';
                  END IF;
                  IF (OLD."SharedAt" IS NOT NULL AND (NEW."SharedAt", NEW."SharedBy") IS DISTINCT FROM (OLD."SharedAt", OLD."SharedBy"))
                     OR (OLD."WithdrawnAt" IS NOT NULL AND (NEW."WithdrawnAt", NEW."WithdrawnBy") IS DISTINCT FROM (OLD."WithdrawnAt", OLD."WithdrawnBy"))
                     OR (OLD."FirstViewedAt" IS NOT NULL AND NEW."FirstViewedAt" IS DISTINCT FROM OLD."FirstViewedAt") THEN
                    RAISE EXCEPTION 'immutable: sharing, withdrawing and the first opening are recorded once';
                  END IF;
                  RETURN NEW;
                END $$;

                CREATE TRIGGER trg_explanation_guard BEFORE INSERT OR UPDATE OR DELETE ON clinic."PatientExplanations"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_explanation_guard();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_explanation_guard ON clinic."PatientExplanations";
                DROP FUNCTION IF EXISTS clinic.fn_explanation_guard();
                """);
            migrationBuilder.DropTable(
                name: "PatientExplanations",
                schema: "clinic");
        }
    }
}
