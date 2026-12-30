using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ClinicInRealUse : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Stage",
                schema: "clinic",
                table: "BusinessSettings",
                type: "character varying(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "New");

            migrationBuilder.CreateTable(
                name: "MailAccounts",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Address = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    SealedPassword = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    ConnectedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ConnectedBy = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_MailAccounts", x => x.Id);
                    table.CheckConstraint("ck_mail_accounts_one_row", "\"Id\" = 'b0000000-0000-4000-8000-0000000000e1'");
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_business_settings_stage",
                schema: "clinic",
                table: "BusinessSettings",
                sql: "\"Stage\" IN ('New','Demo','Live')");

            migrationBuilder.CreateIndex(
                name: "IX_Audit_Action_At",
                schema: "clinic",
                table: "Audit",
                columns: new[] { "Action", "At" });

            // A database from before this version: filled with the demo clinic, or already with real staff accounts.
            migrationBuilder.Sql("""
                UPDATE clinic."BusinessSettings" SET "Stage" = CASE
                  WHEN EXISTS (SELECT 1 FROM clinic."Audit" WHERE "Action" = 'DemoSeeded') THEN 'Demo'
                  WHEN EXISTS (SELECT 1 FROM clinic."StaffUsers") THEN 'Live'
                  ELSE 'New' END;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "MailAccounts",
                schema: "clinic");

            migrationBuilder.DropCheckConstraint(
                name: "ck_business_settings_stage",
                schema: "clinic",
                table: "BusinessSettings");

            migrationBuilder.DropIndex(
                name: "IX_Audit_Action_At",
                schema: "clinic",
                table: "Audit");

            migrationBuilder.DropColumn(
                name: "Stage",
                schema: "clinic",
                table: "BusinessSettings");
        }
    }
}
