using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PatientScans : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "Scans",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    VisitId = table.Column<Guid>(type: "uuid", nullable: true),
                    Kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    CapturedOn = table.Column<DateOnly>(type: "date", nullable: false),
                    Note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    FileName = table.Column<string>(type: "character varying(130)", maxLength: 130, nullable: false),
                    Format = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    Encoding = table.Column<string>(type: "character varying(6)", maxLength: 6, nullable: false),
                    SizeBytes = table.Column<long>(type: "bigint", nullable: false),
                    Sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Triangles = table.Column<int>(type: "integer", nullable: false),
                    Vertices = table.Column<int>(type: "integer", nullable: false),
                    HasColor = table.Column<bool>(type: "boolean", nullable: false),
                    SizeX = table.Column<double>(type: "double precision", nullable: false),
                    SizeY = table.Column<double>(type: "double precision", nullable: false),
                    SizeZ = table.Column<double>(type: "double precision", nullable: false),
                    ChunkCount = table.Column<int>(type: "integer", nullable: false),
                    UploadedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    UploadedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    RemovedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    RemovedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    RemovedReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Scans", x => x.Id);
                    table.CheckConstraint("ck_scan_kind", "\"Kind\" IN ('upper','lower','bite','both','other')");
                    table.ForeignKey(
                        name: "FK_Scans_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Scans_Visits_VisitId",
                        column: x => x.VisitId,
                        principalSchema: "clinic",
                        principalTable: "Visits",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ScanChunks",
                schema: "clinic",
                columns: table => new
                {
                    ScanId = table.Column<Guid>(type: "uuid", nullable: false),
                    Index = table.Column<int>(type: "integer", nullable: false),
                    Data = table.Column<byte[]>(type: "bytea", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ScanChunks", x => new { x.ScanId, x.Index });
                    table.ForeignKey(
                        name: "FK_ScanChunks_Scans_ScanId",
                        column: x => x.ScanId,
                        principalSchema: "clinic",
                        principalTable: "Scans",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Scans_PatientId_CapturedOn",
                schema: "clinic",
                table: "Scans",
                columns: new[] { "PatientId", "CapturedOn" });

            migrationBuilder.CreateIndex(
                name: "IX_Scans_VisitId",
                schema: "clinic",
                table: "Scans",
                column: "VisitId");

            // Stored scan content never changes; the metadata row may only be marked removed, once, with a reason.
            migrationBuilder.Sql("""
                CREATE TRIGGER trg_append_only BEFORE UPDATE OR DELETE ON clinic."ScanChunks"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_append_only();

                CREATE OR REPLACE FUNCTION clinic.fn_protect_scan() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                  IF TG_OP = 'DELETE' THEN
                    RAISE EXCEPTION 'immutable: scan % cannot be deleted; remove it from view with a reason', OLD."Id";
                  END IF;
                  IF OLD."RemovedAt" IS NOT NULL THEN
                    RAISE EXCEPTION 'immutable: scan % was already removed', OLD."Id";
                  END IF;
                  IF NEW."RemovedAt" IS NULL OR NEW."RemovedBy" IS NULL OR coalesce(NEW."RemovedReason", '') = ''
                     OR (to_jsonb(NEW) - 'RemovedAt' - 'RemovedBy' - 'RemovedReason') IS DISTINCT FROM (to_jsonb(OLD) - 'RemovedAt' - 'RemovedBy' - 'RemovedReason') THEN
                    RAISE EXCEPTION 'immutable: scan % can only be removed from view, with a reason', OLD."Id";
                  END IF;
                  RETURN NEW;
                END $$;

                CREATE TRIGGER trg_protect_scan BEFORE UPDATE OR DELETE ON clinic."Scans"
                  FOR EACH ROW EXECUTE FUNCTION clinic.fn_protect_scan();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS trg_protect_scan ON clinic."Scans";
                DROP FUNCTION IF EXISTS clinic.fn_protect_scan();
                DROP TRIGGER IF EXISTS trg_append_only ON clinic."ScanChunks";
                """);
            migrationBuilder.DropTable(
                name: "ScanChunks",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Scans",
                schema: "clinic");
        }
    }
}
