using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class FoundationRepair : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateSequence(
                name: "patient_code_seq",
                schema: "clinic",
                startValue: 1001L);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "DeactivatedAt",
                schema: "clinic",
                table: "StaffUsers",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "MustChangePassword",
                schema: "clinic",
                table: "StaffUsers",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "PasswordChangedAt",
                schema: "clinic",
                table: "StaffUsers",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "DataProtectionKeys",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    FriendlyName = table.Column<string>(type: "text", nullable: true),
                    Xml = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DataProtectionKeys", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "EmergencyAccess",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    DoctorId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    GrantedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EmergencyAccess", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EmergencyAccess_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "PatientIdentityChanges",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Field = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    OldValue = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    NewValue = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    ChangedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    ChangedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PatientIdentityChanges", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PatientIdentityChanges_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "TreatmentCompletions",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StepId = table.Column<Guid>(type: "uuid", nullable: false),
                    VisitId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    CompletedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    CompletedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TreatmentCompletions", x => x.Id);
                    table.ForeignKey(
                        name: "FK_TreatmentCompletions_TreatmentSteps_StepId",
                        column: x => x.StepId,
                        principalSchema: "clinic",
                        principalTable: "TreatmentSteps",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_TreatmentCompletions_Visits_VisitId",
                        column: x => x.VisitId,
                        principalSchema: "clinic",
                        principalTable: "Visits",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_EmergencyAccess_DoctorId_PatientId_ExpiresAt",
                schema: "clinic",
                table: "EmergencyAccess",
                columns: new[] { "DoctorId", "PatientId", "ExpiresAt" });

            migrationBuilder.CreateIndex(
                name: "IX_EmergencyAccess_PatientId",
                schema: "clinic",
                table: "EmergencyAccess",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_PatientIdentityChanges_PatientId",
                schema: "clinic",
                table: "PatientIdentityChanges",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentCompletions_PatientId",
                schema: "clinic",
                table: "TreatmentCompletions",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentCompletions_StepId",
                schema: "clinic",
                table: "TreatmentCompletions",
                column: "StepId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_TreatmentCompletions_VisitId",
                schema: "clinic",
                table: "TreatmentCompletions",
                column: "VisitId");

            // Chart numbers continue after the highest existing P-#### code.
            migrationBuilder.Sql(ClinicDbContext.SyncPatientCodeSequenceSql);
            // Signed visits and append-only history are protected by the database itself.
            migrationBuilder.Sql(IntegrityTriggers.Create());
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(IntegrityTriggers.Drop());
            migrationBuilder.DropTable(
                name: "DataProtectionKeys",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "EmergencyAccess",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "PatientIdentityChanges",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "TreatmentCompletions",
                schema: "clinic");

            migrationBuilder.DropColumn(
                name: "DeactivatedAt",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropColumn(
                name: "MustChangePassword",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropColumn(
                name: "PasswordChangedAt",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropSequence(
                name: "patient_code_seq",
                schema: "clinic");
        }
    }
}
