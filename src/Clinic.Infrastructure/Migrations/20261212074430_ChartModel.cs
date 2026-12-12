using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ChartModel : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Condition",
                schema: "clinic",
                table: "ToothFindings",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "other");

            migrationBuilder.AddColumn<string>(
                name: "Detail",
                schema: "clinic",
                table: "ToothFindings",
                type: "character varying(80)",
                maxLength: 80,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Material",
                schema: "clinic",
                table: "ToothFindings",
                type: "character varying(30)",
                maxLength: 30,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Status",
                schema: "clinic",
                table: "ToothFindings",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "existing");

            migrationBuilder.AddColumn<string>(
                name: "Surfaces",
                schema: "clinic",
                table: "ToothFindings",
                type: "character varying(6)",
                maxLength: 6,
                nullable: false,
                defaultValue: "");

            migrationBuilder.AddCheckConstraint(
                name: "ck_chart_status",
                schema: "clinic",
                table: "ToothFindings",
                sql: "\"Status\" IN ('existing', 'planned', 'completed')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_chart_surfaces",
                schema: "clinic",
                table: "ToothFindings",
                sql: "\"Surfaces\" ~ '^M?O?D?B?L?C?$'");

            // Classify the free-text findings recorded before the structured chart. Only the new structure columns are
            // filled; the text the doctor signed ("Finding") is unchanged. Signed rows are protected by a trigger, so it is
            // suspended for this one deterministic update inside the migration transaction.
            migrationBuilder.Sql("""
                ALTER TABLE clinic."ToothFindings" DISABLE TRIGGER trg_protect_signed_child;
                UPDATE clinic."ToothFindings" SET "Condition" = CASE "Finding"
                    WHEN 'Caries (observed)' THEN 'caries'
                    WHEN 'Restoration present' THEN 'filling'
                    WHEN 'Fracture suspected' THEN 'fracture'
                    WHEN 'Missing tooth' THEN 'missing'
                    WHEN 'Needs review' THEN 'watch'
                    ELSE 'other' END,
                  "Detail" = CASE WHEN "Finding" IN ('Caries (observed)', 'Restoration present', 'Fracture suspected', 'Missing tooth', 'Needs review') THEN NULL ELSE left("Finding", 80) END;
                ALTER TABLE clinic."ToothFindings" ENABLE TRIGGER trg_protect_signed_child;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_chart_status",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.DropCheckConstraint(
                name: "ck_chart_surfaces",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.DropColumn(
                name: "Condition",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.DropColumn(
                name: "Detail",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.DropColumn(
                name: "Material",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.DropColumn(
                name: "Status",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.DropColumn(
                name: "Surfaces",
                schema: "clinic",
                table: "ToothFindings");
        }
    }
}
