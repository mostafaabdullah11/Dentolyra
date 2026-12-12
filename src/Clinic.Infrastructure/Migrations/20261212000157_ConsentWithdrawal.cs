using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ConsentWithdrawal : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "Status",
                schema: "clinic",
                table: "TreatmentPlans",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(12)",
                oldMaxLength: 12);

            migrationBuilder.CreateTable(
                name: "TreatmentConsentWithdrawals",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PlanId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    SignerName = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    SignerRelationship = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Method = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    ConsequencesExplained = table.Column<bool>(type: "boolean", nullable: false),
                    Signature = table.Column<string>(type: "text", nullable: true),
                    ItemsDone = table.Column<int>(type: "integer", nullable: false),
                    ItemsNotDone = table.Column<int>(type: "integer", nullable: false),
                    ContentHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    RecordedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    RecordedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TreatmentConsentWithdrawals", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TreatmentConsentWithdrawals_TreatmentPlans_PlanId",
                        column: x => x.PlanId,
                        principalSchema: "clinic",
                        principalTable: "TreatmentPlans",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentConsentWithdrawals_PatientId",
                schema: "clinic",
                table: "TreatmentConsentWithdrawals",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentConsentWithdrawals_PlanId",
                schema: "clinic",
                table: "TreatmentConsentWithdrawals",
                column: "PlanId",
                unique: true);

            migrationBuilder.Sql(PlanIntegrityTriggers.ConsentWithdrawal());
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(PlanIntegrityTriggers.Create()); // restores the Phase 2e status rules

            migrationBuilder.DropTable(
                name: "TreatmentConsentWithdrawals",
                schema: "clinic");

            migrationBuilder.AlterColumn<string>(
                name: "Status",
                schema: "clinic",
                table: "TreatmentPlans",
                type: "character varying(12)",
                maxLength: 12,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(20)",
                oldMaxLength: 20);
        }
    }
}
