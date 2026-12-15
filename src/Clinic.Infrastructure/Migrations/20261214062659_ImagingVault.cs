using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ImagingVault : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "FileId",
                schema: "clinic",
                table: "Scans",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "StoredFiles",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    KeyId = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    WrappedKey = table.Column<byte[]>(type: "bytea", nullable: false),
                    WrapNonce = table.Column<byte[]>(type: "bytea", nullable: false),
                    Length = table.Column<long>(type: "bigint", nullable: false),
                    ChunkCount = table.Column<int>(type: "integer", nullable: false),
                    Sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StoredFiles", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Images",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    VisitId = table.Column<Guid>(type: "uuid", nullable: true),
                    Kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Teeth = table.Column<int[]>(type: "integer[]", nullable: false),
                    TakenOn = table.Column<DateOnly>(type: "date", nullable: false),
                    Note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    FileName = table.Column<string>(type: "character varying(130)", maxLength: 130, nullable: false),
                    Format = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    MediaType = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    SizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    Sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Width = table.Column<int>(type: "integer", nullable: true),
                    Height = table.Column<int>(type: "integer", nullable: true),
                    Orientation = table.Column<int>(type: "integer", nullable: false),
                    MetadataRemoved = table.Column<bool>(type: "boolean", nullable: false),
                    Modality = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    TransferSyntax = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    Photometric = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    BitsStored = table.Column<int>(type: "integer", nullable: true),
                    Frames = table.Column<int>(type: "integer", nullable: true),
                    PixelSpacingRow = table.Column<double>(type: "double precision", nullable: true),
                    PixelSpacingCol = table.Column<double>(type: "double precision", nullable: true),
                    Viewable = table.Column<bool>(type: "boolean", nullable: false),
                    PatientCheck = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: true),
                    MismatchReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    FileId = table.Column<Guid>(type: "uuid", nullable: false),
                    ThumbFileId = table.Column<Guid>(type: "uuid", nullable: true),
                    UploadedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    UploadedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    RemovedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    RemovedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    RemovedReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Images", x => x.Id);
                    table.CheckConstraint("ck_image_kind", "\"Kind\" IN ('periapical','bitewing','panoramic','cephalometric','occlusal','cbct','intraoral-photo','extraoral-photo','document','other')");
                    table.ForeignKey(
                        name: "FK_Images_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Images_StoredFiles_FileId",
                        column: x => x.FileId,
                        principalSchema: "clinic",
                        principalTable: "StoredFiles",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Images_StoredFiles_ThumbFileId",
                        column: x => x.ThumbFileId,
                        principalSchema: "clinic",
                        principalTable: "StoredFiles",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Images_Visits_VisitId",
                        column: x => x.VisitId,
                        principalSchema: "clinic",
                        principalTable: "Visits",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StoredFileChunks",
                schema: "clinic",
                columns: table => new
                {
                    FileId = table.Column<Guid>(type: "uuid", nullable: false),
                    Index = table.Column<int>(type: "integer", nullable: false),
                    Data = table.Column<byte[]>(type: "bytea", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StoredFileChunks", x => new { x.FileId, x.Index });
                    table.ForeignKey(
                        name: "FK_StoredFileChunks_StoredFiles_FileId",
                        column: x => x.FileId,
                        principalSchema: "clinic",
                        principalTable: "StoredFiles",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ImageCorrections",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ImageId = table.Column<Guid>(type: "uuid", nullable: false),
                    Before = table.Column<string>(type: "jsonb", nullable: false),
                    After = table.Column<string>(type: "jsonb", nullable: false),
                    ChangedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    ChangedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ImageCorrections", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ImageCorrections_Images_ImageId",
                        column: x => x.ImageId,
                        principalSchema: "clinic",
                        principalTable: "Images",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Scans_FileId",
                schema: "clinic",
                table: "Scans",
                column: "FileId");

            migrationBuilder.CreateIndex(
                name: "IX_ImageCorrections_ImageId",
                schema: "clinic",
                table: "ImageCorrections",
                column: "ImageId");

            migrationBuilder.CreateIndex(
                name: "IX_Images_FileId",
                schema: "clinic",
                table: "Images",
                column: "FileId");

            migrationBuilder.CreateIndex(
                name: "IX_Images_PatientId_TakenOn",
                schema: "clinic",
                table: "Images",
                columns: new[] { "PatientId", "TakenOn" });

            migrationBuilder.CreateIndex(
                name: "IX_Images_ThumbFileId",
                schema: "clinic",
                table: "Images",
                column: "ThumbFileId");

            migrationBuilder.CreateIndex(
                name: "IX_Images_VisitId",
                schema: "clinic",
                table: "Images",
                column: "VisitId");

            migrationBuilder.AddForeignKey(
                name: "FK_Scans_StoredFiles_FileId",
                schema: "clinic",
                table: "Scans",
                column: "FileId",
                principalSchema: "clinic",
                principalTable: "StoredFiles",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            // The vault and the correction history are append-only; an image's file and identity never change.
            // Only its classification (kind, teeth, date, visit, note) can be corrected, and it can be removed from view once, with a reason.
            migrationBuilder.Sql("""
                CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."StoredFiles"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();
                CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."StoredFileChunks"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();
                CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."ImageCorrections"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();

                CREATE OR REPLACE FUNCTION clinic.fn_protect_image() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                  IF TG_OP = 'DELETE' THEN
                    RAISE EXCEPTION 'immutable: image % cannot be deleted; remove it from view with a reason', OLD."Id";
                  END IF;
                  IF OLD."RemovedAt" IS NOT NULL THEN
                    RAISE EXCEPTION 'immutable: image % was already removed', OLD."Id";
                  END IF;
                  IF (to_jsonb(NEW) - 'Kind' - 'Teeth' - 'TakenOn' - 'Note' - 'VisitId' - 'RemovedAt' - 'RemovedBy' - 'RemovedReason')
                     IS DISTINCT FROM (to_jsonb(OLD) - 'Kind' - 'Teeth' - 'TakenOn' - 'Note' - 'VisitId' - 'RemovedAt' - 'RemovedBy' - 'RemovedReason') THEN
                    RAISE EXCEPTION 'immutable: image % keeps its file and identity; only its classification can be corrected', OLD."Id";
                  END IF;
                  IF NEW."RemovedAt" IS NOT NULL AND (NEW."RemovedBy" IS NULL OR coalesce(NEW."RemovedReason", '') = '') THEN
                    RAISE EXCEPTION 'immutable: image % can only be removed from view with a reason', OLD."Id";
                  END IF;
                  RETURN NEW;
                END $$;

                CREATE TRIGGER trg_protect_image BEFORE UPDATE OR DELETE ON clinic."Images"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_image();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_protect_image ON clinic."Images";
                DROP FUNCTION IF EXISTS clinic.fn_protect_image();
                DROP TRIGGER IF EXISTS trg_append_only ON clinic."ImageCorrections";
                DROP TRIGGER IF EXISTS trg_append_only ON clinic."StoredFileChunks";
                DROP TRIGGER IF EXISTS trg_append_only ON clinic."StoredFiles";
                """);
            migrationBuilder.DropForeignKey(
                name: "FK_Scans_StoredFiles_FileId",
                schema: "clinic",
                table: "Scans");

            migrationBuilder.DropTable(
                name: "ImageCorrections",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StoredFileChunks",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Images",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StoredFiles",
                schema: "clinic");

            migrationBuilder.DropIndex(
                name: "IX_Scans_FileId",
                schema: "clinic",
                table: "Scans");

            migrationBuilder.DropColumn(
                name: "FileId",
                schema: "clinic",
                table: "Scans");
        }
    }
}
