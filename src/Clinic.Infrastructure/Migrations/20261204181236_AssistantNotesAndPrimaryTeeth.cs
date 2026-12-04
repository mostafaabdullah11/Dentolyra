using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AssistantNotesAndPrimaryTeeth : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_tooth_fdi_adult",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.CreateTable(
                name: "AssistantNotes",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    VisitId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    Status = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    Model = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    GeneratedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    GenerationMs = table.Column<int>(type: "integer", nullable: false),
                    GeneratedJson = table.Column<string>(type: "text", nullable: false),
                    Summary = table.Column<string>(type: "text", nullable: false),
                    Subjective = table.Column<string>(type: "text", nullable: false),
                    Objective = table.Column<string>(type: "text", nullable: false),
                    Assessment = table.Column<string>(type: "text", nullable: false),
                    Plan = table.Column<string>(type: "text", nullable: false),
                    MissingInformation = table.Column<string[]>(type: "text[]", nullable: false),
                    SuggestedQuestions = table.Column<string[]>(type: "text[]", nullable: false),
                    SafetyWarnings = table.Column<string[]>(type: "text[]", nullable: false),
                    EditedByDoctor = table.Column<bool>(type: "boolean", nullable: false),
                    ApprovedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ApprovedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    DiscardedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AssistantNotes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_AssistantNotes_Visits_VisitId",
                        column: x => x.VisitId,
                        principalSchema: "clinic",
                        principalTable: "Visits",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_tooth_fdi",
                schema: "clinic",
                table: "ToothFindings",
                sql: "(\"Tooth\" / 10 BETWEEN 1 AND 4 AND \"Tooth\" % 10 BETWEEN 1 AND 8) OR (\"Tooth\" / 10 BETWEEN 5 AND 8 AND \"Tooth\" % 10 BETWEEN 1 AND 5)");

            migrationBuilder.CreateIndex(
                name: "IX_AssistantNotes_VisitId",
                schema: "clinic",
                table: "AssistantNotes",
                column: "VisitId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AssistantNotes",
                schema: "clinic");

            migrationBuilder.DropCheckConstraint(
                name: "ck_tooth_fdi",
                schema: "clinic",
                table: "ToothFindings");

            migrationBuilder.AddCheckConstraint(
                name: "ck_tooth_fdi_adult",
                schema: "clinic",
                table: "ToothFindings",
                sql: "\"Tooth\" / 10 BETWEEN 1 AND 4 AND \"Tooth\" % 10 BETWEEN 1 AND 8");
        }
    }
}
