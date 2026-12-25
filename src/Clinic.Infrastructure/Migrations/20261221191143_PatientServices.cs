using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PatientServices : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "EndsAt",
                schema: "clinic",
                table: "PortalLinks",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PersonName",
                schema: "clinic",
                table: "PortalLinks",
                type: "character varying(120)",
                maxLength: 120,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "ReviewedAt",
                schema: "clinic",
                table: "PortalLinks",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ChairId",
                schema: "clinic",
                table: "Doctors",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ChairId",
                schema: "clinic",
                table: "Appointments",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "Chairs",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    SortOrder = table.Column<int>(type: "integer", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Chairs", x => x.Id);
                    table.ForeignKey(
                        name: "FK_Chairs_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ConsentForms",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    FormKey = table.Column<Guid>(type: "uuid", nullable: false),
                    Version = table.Column<int>(type: "integer", nullable: false),
                    Title = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Body = table.Column<string>(type: "character varying(8000)", maxLength: 8000, nullable: false),
                    TitleArabic = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    BodyArabic = table.Column<string>(type: "character varying(8000)", maxLength: 8000, nullable: true),
                    FirstVisit = table.Column<bool>(type: "boolean", nullable: false),
                    Sample = table.Column<bool>(type: "boolean", nullable: false),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    PublishedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    PublishedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ConsentForms", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ConsentForms_StaffUsers_PublishedBy",
                        column: x => x.PublishedBy,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "MessageThreads",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Subject = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    To = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    DoctorId = table.Column<Guid>(type: "uuid", nullable: true),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    LastMessageAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    WaitingForClinic = table.Column<bool>(type: "boolean", nullable: false),
                    ClinicReadAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    PatientReadAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ClosedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MessageThreads", x => x.Id);
                    table.CheckConstraint("ck_thread_to", "(\"To\" = 'Desk' AND \"DoctorId\" IS NULL) OR (\"To\" = 'Doctor' AND \"DoctorId\" IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_MessageThreads_Doctors_DoctorId",
                        column: x => x.DoctorId,
                        principalSchema: "clinic",
                        principalTable: "Doctors",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_MessageThreads_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "PortalNotices",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    TargetId = table.Column<Guid>(type: "uuid", nullable: false),
                    DueAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    SentAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SkippedReason = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    Attempts = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PortalNotices", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PortalNotices_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StaffRecoveryCodes",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StaffId = table.Column<Guid>(type: "uuid", nullable: false),
                    CodeHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    UsedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StaffRecoveryCodes", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StaffRecoveryCodes_StaffUsers_StaffId",
                        column: x => x.StaffId,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StaffTwoStep",
                schema: "clinic",
                columns: table => new
                {
                    StaffId = table.Column<Guid>(type: "uuid", nullable: false),
                    SealedSecret = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    EnabledAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    LastStep = table.Column<long>(type: "bigint", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StaffTwoStep", x => x.StaffId);
                    table.ForeignKey(
                        name: "FK_StaffTwoStep_StaffUsers_StaffId",
                        column: x => x.StaffId,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "PatientForms",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    ConsentFormId = table.Column<Guid>(type: "uuid", nullable: true),
                    RequestedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    RequestedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CancelledAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SubmittedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SubmittedByAccount = table.Column<Guid>(type: "uuid", nullable: true),
                    SignerRelationship = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    SignerName = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    Signature = table.Column<string>(type: "text", nullable: true),
                    Language = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    Answers = table.Column<string>(type: "jsonb", nullable: true),
                    ContentHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    ReviewedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    ReviewedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ReviewOutcome = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    WithdrawnAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PatientForms", x => x.Id);
                    table.CheckConstraint("ck_patient_form_kind", "(\"Kind\" = 'Health' AND \"ConsentFormId\" IS NULL) OR (\"Kind\" = 'Consent' AND \"ConsentFormId\" IS NOT NULL)");
                    table.CheckConstraint("ck_patient_form_review", "\"ReviewedAt\" IS NULL OR (\"SubmittedAt\" IS NOT NULL AND \"ReviewedBy\" IS NOT NULL)");
                    table.CheckConstraint("ck_patient_form_sent", "\"SubmittedAt\" IS NULL OR (\"SignerName\" IS NOT NULL AND \"ContentHash\" IS NOT NULL AND \"SubmittedByAccount\" IS NOT NULL AND (\"Kind\" <> 'Health' OR \"Answers\" IS NOT NULL) AND (\"Kind\" <> 'Consent' OR \"Signature\" IS NOT NULL))");
                    table.ForeignKey(
                        name: "FK_PatientForms_ConsentForms_ConsentFormId",
                        column: x => x.ConsentFormId,
                        principalSchema: "clinic",
                        principalTable: "ConsentForms",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_PatientForms_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_PatientForms_PortalAccounts_SubmittedByAccount",
                        column: x => x.SubmittedByAccount,
                        principalSchema: "clinic",
                        principalTable: "PortalAccounts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_PatientForms_StaffUsers_RequestedBy",
                        column: x => x.RequestedBy,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_PatientForms_StaffUsers_ReviewedBy",
                        column: x => x.ReviewedBy,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ThreadMessages",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ThreadId = table.Column<Guid>(type: "uuid", nullable: false),
                    SenderRole = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    SenderId = table.Column<Guid>(type: "uuid", nullable: false),
                    SenderName = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    Body = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: false),
                    SentAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ThreadMessages", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ThreadMessages_MessageThreads_ThreadId",
                        column: x => x.ThreadId,
                        principalSchema: "clinic",
                        principalTable: "MessageThreads",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_portal_link_relationship",
                schema: "clinic",
                table: "PortalLinks",
                sql: "\"Relationship\" IN ('Self','Parent','Guardian','Carer')");

            migrationBuilder.CreateIndex(
                name: "IX_Doctors_ChairId",
                schema: "clinic",
                table: "Doctors",
                column: "ChairId");

            migrationBuilder.CreateIndex(
                name: "IX_Appointments_ChairId",
                schema: "clinic",
                table: "Appointments",
                column: "ChairId");

            migrationBuilder.CreateIndex(
                name: "IX_Chairs_BranchId",
                schema: "clinic",
                table: "Chairs",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_ConsentForms_FormKey_Version",
                schema: "clinic",
                table: "ConsentForms",
                columns: new[] { "FormKey", "Version" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ConsentForms_PublishedBy",
                schema: "clinic",
                table: "ConsentForms",
                column: "PublishedBy");

            migrationBuilder.CreateIndex(
                name: "IX_MessageThreads_DoctorId",
                schema: "clinic",
                table: "MessageThreads",
                column: "DoctorId");

            migrationBuilder.CreateIndex(
                name: "IX_MessageThreads_PatientId_LastMessageAt",
                schema: "clinic",
                table: "MessageThreads",
                columns: new[] { "PatientId", "LastMessageAt" });

            migrationBuilder.CreateIndex(
                name: "IX_MessageThreads_To_DoctorId_LastMessageAt",
                schema: "clinic",
                table: "MessageThreads",
                columns: new[] { "To", "DoctorId", "LastMessageAt" });

            migrationBuilder.CreateIndex(
                name: "IX_PatientForms_ConsentFormId",
                schema: "clinic",
                table: "PatientForms",
                column: "ConsentFormId");

            migrationBuilder.CreateIndex(
                name: "IX_PatientForms_PatientId_RequestedAt",
                schema: "clinic",
                table: "PatientForms",
                columns: new[] { "PatientId", "RequestedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_PatientForms_RequestedBy",
                schema: "clinic",
                table: "PatientForms",
                column: "RequestedBy");

            migrationBuilder.CreateIndex(
                name: "IX_PatientForms_ReviewedBy",
                schema: "clinic",
                table: "PatientForms",
                column: "ReviewedBy");

            migrationBuilder.CreateIndex(
                name: "IX_PatientForms_SubmittedByAccount",
                schema: "clinic",
                table: "PatientForms",
                column: "SubmittedByAccount");

            migrationBuilder.CreateIndex(
                name: "ux_patient_forms_open_consent",
                schema: "clinic",
                table: "PatientForms",
                columns: new[] { "PatientId", "ConsentFormId" },
                unique: true,
                filter: "\"Kind\" = 'Consent' AND \"SubmittedAt\" IS NULL AND \"CancelledAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "ux_patient_forms_open_health",
                schema: "clinic",
                table: "PatientForms",
                column: "PatientId",
                unique: true,
                filter: "\"Kind\" = 'Health' AND \"SubmittedAt\" IS NULL AND \"CancelledAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_PortalNotices_DueAt",
                schema: "clinic",
                table: "PortalNotices",
                column: "DueAt",
                filter: "\"SentAt\" IS NULL AND \"SkippedReason\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_PortalNotices_PatientId",
                schema: "clinic",
                table: "PortalNotices",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_StaffRecoveryCodes_StaffId",
                schema: "clinic",
                table: "StaffRecoveryCodes",
                column: "StaffId");

            migrationBuilder.CreateIndex(
                name: "IX_ThreadMessages_ThreadId",
                schema: "clinic",
                table: "ThreadMessages",
                column: "ThreadId");

            migrationBuilder.AddForeignKey(
                name: "FK_Appointments_Chairs_ChairId",
                schema: "clinic",
                table: "Appointments",
                column: "ChairId",
                principalSchema: "clinic",
                principalTable: "Chairs",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_Doctors_Chairs_ChairId",
                schema: "clinic",
                table: "Doctors",
                column: "ChairId",
                principalSchema: "clinic",
                principalTable: "Chairs",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql(PatientServiceTriggers.Create());
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$ BEGIN
                  IF EXISTS (SELECT 1 FROM clinic."PatientForms" WHERE "SubmittedAt" IS NOT NULL) OR EXISTS (SELECT 1 FROM clinic."ThreadMessages") THEN
                    RAISE EXCEPTION 'There are forms or messages from patients. Restore the backup taken before this migration instead of removing them.';
                  END IF;
                END $$;
                """);
            migrationBuilder.Sql(PatientServiceTriggers.DropConstraint());

            migrationBuilder.DropForeignKey(
                name: "FK_Appointments_Chairs_ChairId",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropForeignKey(
                name: "FK_Doctors_Chairs_ChairId",
                schema: "clinic",
                table: "Doctors");

            migrationBuilder.DropTable(
                name: "Chairs",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "PatientForms",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "PortalNotices",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StaffRecoveryCodes",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StaffTwoStep",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "ThreadMessages",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "ConsentForms",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "MessageThreads",
                schema: "clinic");

            migrationBuilder.DropCheckConstraint(
                name: "ck_portal_link_relationship",
                schema: "clinic",
                table: "PortalLinks");

            migrationBuilder.DropIndex(
                name: "IX_Doctors_ChairId",
                schema: "clinic",
                table: "Doctors");

            migrationBuilder.DropIndex(
                name: "IX_Appointments_ChairId",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "EndsAt",
                schema: "clinic",
                table: "PortalLinks");

            migrationBuilder.DropColumn(
                name: "PersonName",
                schema: "clinic",
                table: "PortalLinks");

            migrationBuilder.DropColumn(
                name: "ReviewedAt",
                schema: "clinic",
                table: "PortalLinks");

            migrationBuilder.DropColumn(
                name: "ChairId",
                schema: "clinic",
                table: "Doctors");

            migrationBuilder.DropColumn(
                name: "ChairId",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.Sql(PatientServiceTriggers.Drop());
        }
    }
}
