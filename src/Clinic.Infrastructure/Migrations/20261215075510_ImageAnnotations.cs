using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ImageAnnotations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ImageAnnotations",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ImageId = table.Column<Guid>(type: "uuid", nullable: false),
                    Number = table.Column<int>(type: "integer", nullable: false),
                    Content = table.Column<string>(type: "jsonb", nullable: false),
                    ItemCount = table.Column<int>(type: "integer", nullable: false),
                    AuthorId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ImageAnnotations", x => x.Id);
                    table.CheckConstraint("ck_annotation_number", "\"Number\" >= 1");
                    table.ForeignKey(
                        name: "FK_ImageAnnotations_Images_ImageId",
                        column: x => x.ImageId,
                        principalSchema: "clinic",
                        principalTable: "Images",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ImageAnnotations_ImageId_Number",
                schema: "clinic",
                table: "ImageAnnotations",
                columns: new[] { "ImageId", "Number" },
                unique: true);

            // Saved measurement sets never change. A new one must take the next number and cannot be added to an image removed from view.
            migrationBuilder.Sql("""
                CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."ImageAnnotations"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();

                CREATE OR REPLACE FUNCTION clinic.fn_annotation_insert() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                  IF EXISTS (SELECT 1 FROM clinic."Images" WHERE "Id" = NEW."ImageId" AND "RemovedAt" IS NOT NULL) THEN
                    RAISE EXCEPTION 'immutable: image % was removed; its measurements can no longer change', NEW."ImageId";
                  END IF;
                  IF NEW."Number" <> coalesce((SELECT max("Number") FROM clinic."ImageAnnotations" WHERE "ImageId" = NEW."ImageId"), 0) + 1 THEN
                    RAISE EXCEPTION 'immutable: measurement versions of image % are numbered in order', NEW."ImageId";
                  END IF;
                  RETURN NEW;
                END $$;

                CREATE TRIGGER trg_annotation_insert BEFORE INSERT ON clinic."ImageAnnotations"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_annotation_insert();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_annotation_insert ON clinic."ImageAnnotations";
                DROP FUNCTION IF EXISTS clinic.fn_annotation_insert();
                DROP TRIGGER IF EXISTS trg_append_only ON clinic."ImageAnnotations";
                """);
            migrationBuilder.DropTable(
                name: "ImageAnnotations",
                schema: "clinic");
        }
    }
}
