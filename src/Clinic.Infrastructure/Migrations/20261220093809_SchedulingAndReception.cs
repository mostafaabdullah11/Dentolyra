using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class SchedulingAndReception : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "DurationMinutes",
                schema: "clinic",
                table: "Services",
                type: "integer",
                nullable: false,
                defaultValue: 30);

            migrationBuilder.AddColumn<string>(
                name: "Room",
                schema: "clinic",
                table: "Doctors",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ArrivalReportedAt",
                schema: "clinic",
                table: "Appointments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "CheckedInAt",
                schema: "clinic",
                table: "Appointments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "CheckedOutAt",
                schema: "clinic",
                table: "Appointments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "CompletedAt",
                schema: "clinic",
                table: "Appointments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "NextVisitDays",
                schema: "clinic",
                table: "Appointments",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "Urgent",
                schema: "clinic",
                table: "Appointments",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "WithDoctorAt",
                schema: "clinic",
                table: "Appointments",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "AppointmentNotices",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    AppointmentId = table.Column<Guid>(type: "uuid", nullable: false),
                    Kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    StartsAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    DueAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    SentAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SkippedReason = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    Attempts = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AppointmentNotices", x => x.Id);
                    table.ForeignKey(
                        name: "FK_AppointmentNotices_Appointments_AppointmentId",
                        column: x => x.AppointmentId,
                        principalSchema: "clinic",
                        principalTable: "Appointments",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "TimeOff",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    DoctorId = table.Column<Guid>(type: "uuid", nullable: true),
                    StartsAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    EndsAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    Reason = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    CreatedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TimeOff", x => x.Id);
                    table.CheckConstraint("ck_time_off_range", "\"EndsAt\" > \"StartsAt\"");
                    table.ForeignKey(
                        name: "FK_TimeOff_Doctors_DoctorId",
                        column: x => x.DoctorId,
                        principalSchema: "clinic",
                        principalTable: "Doctors",
                        principalColumn: "Id");
                    table.ForeignKey(
                        name: "FK_TimeOff_StaffUsers_CreatedBy",
                        column: x => x.CreatedBy,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Waitlist",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    DoctorId = table.Column<Guid>(type: "uuid", nullable: true),
                    ServiceId = table.Column<Guid>(type: "uuid", nullable: false),
                    AppointmentId = table.Column<Guid>(type: "uuid", nullable: true),
                    Note = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    CreatedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ClosedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ClosedReason = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Waitlist", x => x.Id);
                    table.ForeignKey(
                        name: "FK_Waitlist_Appointments_AppointmentId",
                        column: x => x.AppointmentId,
                        principalSchema: "clinic",
                        principalTable: "Appointments",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Waitlist_Doctors_DoctorId",
                        column: x => x.DoctorId,
                        principalSchema: "clinic",
                        principalTable: "Doctors",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Waitlist_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Waitlist_Services_ServiceId",
                        column: x => x.ServiceId,
                        principalSchema: "clinic",
                        principalTable: "Services",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Waitlist_StaffUsers_CreatedBy",
                        column: x => x.CreatedBy,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_service_duration",
                schema: "clinic",
                table: "Services",
                sql: "\"DurationMinutes\" BETWEEN 30 AND 240 AND \"DurationMinutes\" % 30 = 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_appointment_next_visit",
                schema: "clinic",
                table: "Appointments",
                sql: "\"NextVisitDays\" IS NULL OR \"NextVisitDays\" BETWEEN 1 AND 365");

            migrationBuilder.AddCheckConstraint(
                name: "ck_appointment_range",
                schema: "clinic",
                table: "Appointments",
                sql: "\"EndsAt\" > \"StartsAt\"");

            migrationBuilder.CreateIndex(
                name: "IX_AppointmentNotices_DueAt",
                schema: "clinic",
                table: "AppointmentNotices",
                column: "DueAt",
                filter: "\"SentAt\" IS NULL AND \"SkippedReason\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "ux_notice_once",
                schema: "clinic",
                table: "AppointmentNotices",
                columns: new[] { "AppointmentId", "Kind", "StartsAt" },
                unique: true,
                filter: "\"Kind\" IN ('Reminder','Recall')");

            migrationBuilder.CreateIndex(
                name: "IX_TimeOff_CreatedBy",
                schema: "clinic",
                table: "TimeOff",
                column: "CreatedBy");

            migrationBuilder.CreateIndex(
                name: "IX_TimeOff_DoctorId",
                schema: "clinic",
                table: "TimeOff",
                column: "DoctorId");

            migrationBuilder.CreateIndex(
                name: "IX_TimeOff_EndsAt",
                schema: "clinic",
                table: "TimeOff",
                column: "EndsAt");

            migrationBuilder.CreateIndex(
                name: "IX_Waitlist_AppointmentId",
                schema: "clinic",
                table: "Waitlist",
                column: "AppointmentId");

            migrationBuilder.CreateIndex(
                name: "IX_Waitlist_CreatedBy",
                schema: "clinic",
                table: "Waitlist",
                column: "CreatedBy");

            migrationBuilder.CreateIndex(
                name: "IX_Waitlist_DoctorId",
                schema: "clinic",
                table: "Waitlist",
                column: "DoctorId");

            migrationBuilder.CreateIndex(
                name: "IX_Waitlist_ServiceId",
                schema: "clinic",
                table: "Waitlist",
                column: "ServiceId");

            migrationBuilder.CreateIndex(
                name: "ux_waitlist_open",
                schema: "clinic",
                table: "Waitlist",
                columns: new[] { "PatientId", "ServiceId" },
                unique: true,
                filter: "\"ClosedAt\" IS NULL");

            // No two active appointments of one doctor, or of one patient, may overlap, whatever their lengths. The unique index on
            // equal start times alone cannot see that a 60-minute visit covers the next half hour. btree_gist is a trusted
            // extension that ships with PostgreSQL: the database owner can create it. If existing rows overlap, this stops here
            // with the pair named in the error, and nothing is changed.
            migrationBuilder.Sql("""
                CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
                ALTER TABLE clinic."Appointments" ADD CONSTRAINT ex_appointments_doctor_overlap
                  EXCLUDE USING gist ("DoctorId" WITH =, tstzrange("StartsAt", "EndsAt") WITH &&)
                  WHERE ("Status" IN ('Confirmed', 'CheckedIn', 'WithDoctor'));
                ALTER TABLE clinic."Appointments" ADD CONSTRAINT ex_appointments_patient_overlap
                  EXCLUDE USING gist ("PatientId" WITH =, tstzrange("StartsAt", "EndsAt") WITH &&)
                  WHERE ("Status" IN ('Confirmed', 'CheckedIn', 'WithDoctor') AND "PatientId" IS NOT NULL);
                """);

            // Times of earlier visits come from their history. Finished visits of the past count as checked out.
            migrationBuilder.Sql("""
                UPDATE clinic."Appointments" a SET
                  "CheckedInAt" = (SELECT max(e."At") FROM clinic."AppointmentEvents" e WHERE e."AppointmentId" = a."Id" AND e."ToStatus" = 'CheckedIn'),
                  "WithDoctorAt" = (SELECT max(e."At") FROM clinic."AppointmentEvents" e WHERE e."AppointmentId" = a."Id" AND e."ToStatus" = 'WithDoctor'),
                  "CompletedAt" = CASE WHEN a."Status" = 'Completed' THEN coalesce((SELECT max(e."At") FROM clinic."AppointmentEvents" e WHERE e."AppointmentId" = a."Id" AND e."ToStatus" = 'Completed'), a."EndsAt") END,
                  "CheckedOutAt" = CASE WHEN a."Status" = 'Completed' THEN coalesce((SELECT max(e."At") FROM clinic."AppointmentEvents" e WHERE e."AppointmentId" = a."Id" AND e."ToStatus" = 'Completed'), a."EndsAt") END
                WHERE a."Status" IN ('CheckedIn', 'WithDoctor', 'Completed');
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE clinic."Appointments" DROP CONSTRAINT IF EXISTS ex_appointments_patient_overlap;
                ALTER TABLE clinic."Appointments" DROP CONSTRAINT IF EXISTS ex_appointments_doctor_overlap;
                """);

            migrationBuilder.DropTable(
                name: "AppointmentNotices",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "TimeOff",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Waitlist",
                schema: "clinic");

            migrationBuilder.DropCheckConstraint(
                name: "ck_service_duration",
                schema: "clinic",
                table: "Services");

            migrationBuilder.DropCheckConstraint(
                name: "ck_appointment_next_visit",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropCheckConstraint(
                name: "ck_appointment_range",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "DurationMinutes",
                schema: "clinic",
                table: "Services");

            migrationBuilder.DropColumn(
                name: "Room",
                schema: "clinic",
                table: "Doctors");

            migrationBuilder.DropColumn(
                name: "ArrivalReportedAt",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "CheckedInAt",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "CheckedOutAt",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "CompletedAt",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "NextVisitDays",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "Urgent",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "WithDoctorAt",
                schema: "clinic",
                table: "Appointments");
        }
    }
}
