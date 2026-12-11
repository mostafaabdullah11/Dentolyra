using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ClinicalTerminology : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "SafetyAcknowledgements",
                schema: "clinic",
                table: "Visits",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<string>(
                name: "Medications",
                schema: "clinic",
                table: "MedicalHistory",
                type: "jsonb",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.CreateTable(
                name: "Catalog",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Label = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    SortOrder = table.Column<int>(type: "integer", nullable: false),
                    RiskFlags = table.Column<string[]>(type: "text[]", nullable: false),
                    DrugClass = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    Invasive = table.Column<bool>(type: "boolean", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Catalog", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Catalog_Kind_Active_SortOrder",
                schema: "clinic",
                table: "Catalog",
                columns: new[] { "Kind", "Active", "SortOrder" });

            // Case-insensitive unique label per kind, then the version-1 terminology (demonstration content).
            migrationBuilder.Sql(CatalogDefaults.UniqueLabelIndexSql);
            migrationBuilder.Sql(CatalogDefaults.InsertSql(CatalogDefaults.V1));
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "Catalog",
                schema: "clinic");

            migrationBuilder.DropColumn(
                name: "SafetyAcknowledgements",
                schema: "clinic",
                table: "Visits");

            migrationBuilder.DropColumn(
                name: "Medications",
                schema: "clinic",
                table: "MedicalHistory");
        }
    }
}
