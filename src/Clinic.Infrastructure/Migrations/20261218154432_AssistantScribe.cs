using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AssistantScribe : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "FromConversation",
                schema: "clinic",
                table: "AssistantNotes",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string[]>(
                name: "PatientReported",
                schema: "clinic",
                table: "AssistantNotes",
                type: "text[]",
                nullable: false,
                defaultValue: new string[0]);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "FromConversation",
                schema: "clinic",
                table: "AssistantNotes");

            migrationBuilder.DropColumn(
                name: "PatientReported",
                schema: "clinic",
                table: "AssistantNotes");
        }
    }
}
