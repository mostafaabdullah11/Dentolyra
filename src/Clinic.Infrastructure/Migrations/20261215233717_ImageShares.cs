using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ImageShares : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ImageShares",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    ImageId = table.Column<Guid>(type: "uuid", nullable: false),
                    CompareImageId = table.Column<Guid>(type: "uuid", nullable: true),
                    AnnotationNumber = table.Column<int>(type: "integer", nullable: true),
                    Note = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: false),
                    SharedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    SharedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    WithdrawnAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    WithdrawnBy = table.Column<Guid>(type: "uuid", nullable: true),
                    WithdrawnReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    FirstViewedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ImageShares", x => x.Id);
                    table.CheckConstraint("ck_share_pair", "\"CompareImageId\" IS NULL OR \"CompareImageId\" <> \"ImageId\"");
                    table.CheckConstraint("ck_share_withdrawal", "(\"WithdrawnAt\" IS NULL) = (\"WithdrawnBy\" IS NULL) AND (\"WithdrawnAt\" IS NULL) = (\"WithdrawnReason\" IS NULL)");
                    table.ForeignKey(
                        name: "FK_ImageShares_Images_CompareImageId",
                        column: x => x.CompareImageId,
                        principalSchema: "clinic",
                        principalTable: "Images",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ImageShares_Images_ImageId",
                        column: x => x.ImageId,
                        principalSchema: "clinic",
                        principalTable: "Images",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ImageShares_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ImageShares_CompareImageId",
                schema: "clinic",
                table: "ImageShares",
                column: "CompareImageId");

            migrationBuilder.CreateIndex(
                name: "IX_ImageShares_ImageId",
                schema: "clinic",
                table: "ImageShares",
                column: "ImageId");

            migrationBuilder.CreateIndex(
                name: "IX_ImageShares_PatientId",
                schema: "clinic",
                table: "ImageShares",
                column: "PatientId");

            // A share is never deleted or edited. Only the withdrawal (once) and the first opening by the patient (once)
            // are filled in later. A new share must show this patient's own images, not removed, and an existing
            // measurement version. One active share per image (or before/after pair) at a time.
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION clinic.fn_image_share_guard() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                  IF TG_OP = 'DELETE' THEN
                    RAISE EXCEPTION 'immutable: image shares are kept; withdraw a share instead';
                  END IF;
                  IF TG_OP = 'UPDATE' THEN
                    IF NEW."Id" IS DISTINCT FROM OLD."Id" OR NEW."PatientId" IS DISTINCT FROM OLD."PatientId"
                       OR NEW."ImageId" IS DISTINCT FROM OLD."ImageId" OR NEW."CompareImageId" IS DISTINCT FROM OLD."CompareImageId"
                       OR NEW."AnnotationNumber" IS DISTINCT FROM OLD."AnnotationNumber" OR NEW."Note" IS DISTINCT FROM OLD."Note"
                       OR NEW."SharedBy" IS DISTINCT FROM OLD."SharedBy" OR NEW."SharedAt" IS DISTINCT FROM OLD."SharedAt" THEN
                      RAISE EXCEPTION 'immutable: what was shared with the patient cannot change';
                    END IF;
                    IF OLD."WithdrawnAt" IS NOT NULL AND (NEW."WithdrawnAt" IS DISTINCT FROM OLD."WithdrawnAt"
                       OR NEW."WithdrawnBy" IS DISTINCT FROM OLD."WithdrawnBy" OR NEW."WithdrawnReason" IS DISTINCT FROM OLD."WithdrawnReason") THEN
                      RAISE EXCEPTION 'immutable: this share was already withdrawn';
                    END IF;
                    IF OLD."FirstViewedAt" IS NOT NULL AND NEW."FirstViewedAt" IS DISTINCT FROM OLD."FirstViewedAt" THEN
                      RAISE EXCEPTION 'immutable: the first opening is recorded once';
                    END IF;
                    RETURN NEW;
                  END IF;
                  IF NOT EXISTS (SELECT 1 FROM clinic."Images" WHERE "Id" = NEW."ImageId" AND "PatientId" = NEW."PatientId" AND "RemovedAt" IS NULL) THEN
                    RAISE EXCEPTION 'immutable: only this patient''s images in the record can be shared';
                  END IF;
                  IF NEW."CompareImageId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic."Images" WHERE "Id" = NEW."CompareImageId" AND "PatientId" = NEW."PatientId" AND "RemovedAt" IS NULL) THEN
                    RAISE EXCEPTION 'immutable: only this patient''s images in the record can be shared';
                  END IF;
                  IF NEW."AnnotationNumber" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic."ImageAnnotations" WHERE "ImageId" = NEW."ImageId" AND "Number" = NEW."AnnotationNumber") THEN
                    RAISE EXCEPTION 'immutable: that measurement version does not exist';
                  END IF;
                  IF NEW."WithdrawnAt" IS NOT NULL OR NEW."FirstViewedAt" IS NOT NULL THEN
                    RAISE EXCEPTION 'immutable: a new share starts active and unopened';
                  END IF;
                  RETURN NEW;
                END $$;

                CREATE TRIGGER trg_image_share_guard BEFORE INSERT OR UPDATE OR DELETE ON clinic."ImageShares"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_image_share_guard();

                CREATE UNIQUE INDEX ux_image_share_active ON clinic."ImageShares"
                  ("ImageId", coalesce("CompareImageId", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "WithdrawnAt" IS NULL;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_image_share_guard ON clinic."ImageShares";
                DROP FUNCTION IF EXISTS clinic.fn_image_share_guard();
                """);
            migrationBuilder.DropTable(
                name: "ImageShares",
                schema: "clinic");
        }
    }
}
