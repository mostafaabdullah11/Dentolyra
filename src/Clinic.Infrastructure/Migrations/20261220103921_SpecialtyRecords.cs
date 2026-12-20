using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class SpecialtyRecords : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "SpecialtyCases",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Specialty = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    Kind = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    Teeth = table.Column<int[]>(type: "integer[]", nullable: false),
                    VisitId = table.Column<Guid>(type: "uuid", nullable: false),
                    OpenedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    OpenedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SpecialtyCases", x => x.Id);
                    table.ForeignKey(
                        name: "FK_SpecialtyCases_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SpecialtyCases_Visits_VisitId",
                        column: x => x.VisitId,
                        principalSchema: "clinic",
                        principalTable: "Visits",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "SpecialtyEntries",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    CaseId = table.Column<Guid>(type: "uuid", nullable: false),
                    VisitId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    AuthorId = table.Column<Guid>(type: "uuid", nullable: false),
                    Stage = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    Status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    StatusReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    Values = table.Column<string>(type: "jsonb", nullable: false),
                    Note = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    ReviewDays = table.Column<int>(type: "integer", nullable: true),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SpecialtyEntries", x => x.Id);
                    table.CheckConstraint("ck_specialty_review", "\"ReviewDays\" IS NULL OR \"ReviewDays\" BETWEEN 1 AND 365");
                    table.CheckConstraint("ck_specialty_status", "\"Status\" IN ('Active','Completed','Stopped')");
                    table.ForeignKey(
                        name: "FK_SpecialtyEntries_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SpecialtyEntries_SpecialtyCases_CaseId",
                        column: x => x.CaseId,
                        principalSchema: "clinic",
                        principalTable: "SpecialtyCases",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_SpecialtyEntries_Visits_VisitId",
                        column: x => x.VisitId,
                        principalSchema: "clinic",
                        principalTable: "Visits",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_SpecialtyCases_PatientId",
                schema: "clinic",
                table: "SpecialtyCases",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_SpecialtyCases_VisitId",
                schema: "clinic",
                table: "SpecialtyCases",
                column: "VisitId");

            migrationBuilder.CreateIndex(
                name: "IX_SpecialtyEntries_CaseId_VisitId",
                schema: "clinic",
                table: "SpecialtyEntries",
                columns: new[] { "CaseId", "VisitId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_SpecialtyEntries_PatientId",
                schema: "clinic",
                table: "SpecialtyEntries",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_SpecialtyEntries_VisitId",
                schema: "clinic",
                table: "SpecialtyEntries",
                column: "VisitId");

            // A record is frozen with the visit that opened it, an entry with the visit it was written in.
            migrationBuilder.Sql(IntegrityTriggers.ProtectVisitChild("SpecialtyCases"));
            migrationBuilder.Sql(IntegrityTriggers.ProtectVisitChild("SpecialtyEntries"));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "SpecialtyEntries",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "SpecialtyCases",
                schema: "clinic");
        }
    }
}
