using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class TreatmentPlans : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "PlanItemId",
                schema: "clinic",
                table: "TreatmentSteps",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "TreatmentPlans",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Title = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Notes = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    Status = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    CreatedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    PresentedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    DecidedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    AcceptedOptionId = table.Column<Guid>(type: "uuid", nullable: true),
                    RevisesPlanId = table.Column<Guid>(type: "uuid", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TreatmentPlans", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TreatmentPlans_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "TreatmentConsents",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PlanId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Decision = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    OptionId = table.Column<Guid>(type: "uuid", nullable: true),
                    SignerName = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    SignerRelationship = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    DiscussedRisks = table.Column<bool>(type: "boolean", nullable: false),
                    DiscussedAlternatives = table.Column<bool>(type: "boolean", nullable: false),
                    QuestionsAnswered = table.Column<bool>(type: "boolean", nullable: false),
                    ConsentText = table.Column<string>(type: "text", nullable: false),
                    PlanSnapshot = table.Column<string>(type: "text", nullable: false),
                    Signature = table.Column<string>(type: "text", nullable: false),
                    ContentHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    RecordedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    RecordedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TreatmentConsents", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TreatmentConsents_TreatmentPlans_PlanId",
                        column: x => x.PlanId,
                        principalSchema: "clinic",
                        principalTable: "TreatmentPlans",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "TreatmentPlanOptions",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PlanId = table.Column<Guid>(type: "uuid", nullable: false),
                    Title = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Recommended = table.Column<bool>(type: "boolean", nullable: false),
                    Benefits = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: true),
                    Considerations = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: true),
                    SortOrder = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TreatmentPlanOptions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TreatmentPlanOptions_TreatmentPlans_PlanId",
                        column: x => x.PlanId,
                        principalSchema: "clinic",
                        principalTable: "TreatmentPlans",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "TreatmentPlanItems",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    OptionId = table.Column<Guid>(type: "uuid", nullable: false),
                    PlanId = table.Column<Guid>(type: "uuid", nullable: false),
                    Phase = table.Column<int>(type: "integer", nullable: false),
                    Priority = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    Procedure = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Tooth = table.Column<int>(type: "integer", nullable: true),
                    EstimatedVisits = table.Column<int>(type: "integer", nullable: false),
                    Note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    SortOrder = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TreatmentPlanItems", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TreatmentPlanItems_TreatmentPlanOptions_OptionId",
                        column: x => x.OptionId,
                        principalSchema: "clinic",
                        principalTable: "TreatmentPlanOptions",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentSteps_PlanItemId",
                schema: "clinic",
                table: "TreatmentSteps",
                column: "PlanItemId",
                unique: true,
                filter: "\"PlanItemId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentConsents_PatientId",
                schema: "clinic",
                table: "TreatmentConsents",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentConsents_PlanId",
                schema: "clinic",
                table: "TreatmentConsents",
                column: "PlanId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentPlanItems_OptionId",
                schema: "clinic",
                table: "TreatmentPlanItems",
                column: "OptionId");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentPlanItems_PlanId",
                schema: "clinic",
                table: "TreatmentPlanItems",
                column: "PlanId");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentPlanOptions_PlanId",
                schema: "clinic",
                table: "TreatmentPlanOptions",
                column: "PlanId");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentPlans_PatientId",
                schema: "clinic",
                table: "TreatmentPlans",
                column: "PatientId");

            migrationBuilder.AddForeignKey(
                name: "FK_TreatmentSteps_TreatmentPlanItems_PlanItemId",
                schema: "clinic",
                table: "TreatmentSteps",
                column: "PlanItemId",
                principalSchema: "clinic",
                principalTable: "TreatmentPlanItems",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql(PlanIntegrityTriggers.Create());
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(PlanIntegrityTriggers.Drop());

            migrationBuilder.DropForeignKey(
                name: "FK_TreatmentSteps_TreatmentPlanItems_PlanItemId",
                schema: "clinic",
                table: "TreatmentSteps");

            migrationBuilder.DropTable(
                name: "TreatmentConsents",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "TreatmentPlanItems",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "TreatmentPlanOptions",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "TreatmentPlans",
                schema: "clinic");

            migrationBuilder.DropIndex(
                name: "IX_TreatmentSteps_PlanItemId",
                schema: "clinic",
                table: "TreatmentSteps");

            migrationBuilder.DropColumn(
                name: "PlanItemId",
                schema: "clinic",
                table: "TreatmentSteps");
        }
    }
}
