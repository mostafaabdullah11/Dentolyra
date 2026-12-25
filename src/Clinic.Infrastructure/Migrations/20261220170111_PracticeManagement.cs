using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Clinic.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PracticeManagement : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_staff_role",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.AddColumn<Guid>(
                name: "BranchId",
                schema: "clinic",
                table: "StaffUsers",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("b0000000-0000-4000-8000-000000000001"));

            migrationBuilder.AddColumn<string[]>(
                name: "Permissions",
                schema: "clinic",
                table: "StaffUsers",
                type: "text[]",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "BranchId",
                schema: "clinic",
                table: "Appointments",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("b0000000-0000-4000-8000-000000000001"));

            migrationBuilder.CreateTable(
                name: "Branches",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    Address = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Phone = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Branches", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "BusinessSettings",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false),
                    BillingFrom = table.Column<DateOnly>(type: "date", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_BusinessSettings", x => x.Id);
                    table.CheckConstraint("ck_business_settings_one_row", "\"Id\" = 1");
                });

            // Everything recorded so far belongs to one first branch. Work finished before today was billed outside this system,
            // so it is never suggested for an invoice; no balance is created for anyone.
            migrationBuilder.Sql($"""
                INSERT INTO clinic."Branches" ("Id", "Name", "Active") VALUES ('{Clinic.Domain.Branch.MainId}', 'Main clinic', true);
                INSERT INTO clinic."BusinessSettings" ("Id", "BillingFrom") VALUES (1, CURRENT_DATE);
                """);

            migrationBuilder.CreateTable(
                name: "InsuranceCompanies",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Phone = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    Email = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    PaymentDays = table.Column<int>(type: "integer", nullable: false),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InsuranceCompanies", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Labs",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Phone = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Labs", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "NoCharges",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StepId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    By = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_NoCharges", x => x.Id);
                    table.ForeignKey(
                        name: "FK_NoCharges_TreatmentSteps_StepId",
                        column: x => x.StepId,
                        principalSchema: "clinic",
                        principalTable: "TreatmentSteps",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "NumberSeries",
                schema: "clinic",
                columns: table => new
                {
                    Key = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Last = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_NumberSeries", x => x.Key);
                });

            migrationBuilder.CreateTable(
                name: "PayrollRuns",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Month = table.Column<DateOnly>(type: "date", nullable: false),
                    Status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    CalculatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ApprovedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    ApprovedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    PaidBy = table.Column<Guid>(type: "uuid", nullable: true),
                    PaidOn = table.Column<DateOnly>(type: "date", nullable: true),
                    Method = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PayrollRuns", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "PayTerms",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    StaffId = table.Column<Guid>(type: "uuid", nullable: false),
                    From = table.Column<DateOnly>(type: "date", nullable: false),
                    MonthlySalary = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    CommissionPercent = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    SetBy = table.Column<Guid>(type: "uuid", nullable: false),
                    SetAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PayTerms", x => x.Id);
                    table.CheckConstraint("ck_pay_terms", "\"MonthlySalary\" >= 0 AND \"CommissionPercent\" BETWEEN 0 AND 100 AND EXTRACT(DAY FROM \"From\") = 1");
                    table.ForeignKey(
                        name: "FK_PayTerms_StaffUsers_StaffId",
                        column: x => x.StaffId,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Prices",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Price = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Prices", x => x.Id);
                    table.CheckConstraint("ck_price_positive", "\"Price\" >= 0");
                });

            migrationBuilder.CreateTable(
                name: "StaffLeave",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StaffId = table.Column<Guid>(type: "uuid", nullable: false),
                    Type = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    From = table.Column<DateOnly>(type: "date", nullable: false),
                    To = table.Column<DateOnly>(type: "date", nullable: false),
                    Note = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    RecordedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    RecordedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CancelledAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    CancelledBy = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StaffLeave", x => x.Id);
                    table.CheckConstraint("ck_leave_range", "\"To\" >= \"From\"");
                    table.ForeignKey(
                        name: "FK_StaffLeave_StaffUsers_StaffId",
                        column: x => x.StaffId,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StockItems",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Category = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Unit = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    LowAt = table.Column<int>(type: "integer", nullable: false),
                    Expires = table.Column<bool>(type: "boolean", nullable: false),
                    TracePatient = table.Column<bool>(type: "boolean", nullable: false),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StockItems", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Suppliers",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Phone = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Suppliers", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "Attendance",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    StaffId = table.Column<Guid>(type: "uuid", nullable: false),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    In = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    Out = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    Corrected = table.Column<bool>(type: "boolean", nullable: false),
                    Removed = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Attendance", x => x.Id);
                    table.CheckConstraint("ck_attendance_range", "\"Out\" IS NULL OR \"Out\" > \"In\"");
                    table.ForeignKey(
                        name: "FK_Attendance_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Attendance_StaffUsers_StaffId",
                        column: x => x.StaffId,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Equipment",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    Kind = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    SerialNumber = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Location = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    ServiceEveryDays = table.Column<int>(type: "integer", nullable: true),
                    NextServiceOn = table.Column<DateOnly>(type: "date", nullable: true),
                    OutOfService = table.Column<bool>(type: "boolean", nullable: false),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Equipment", x => x.Id);
                    table.ForeignKey(
                        name: "FK_Equipment_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Expenses",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Number = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Category = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Description = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    PaidTo = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    Amount = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    PaidOn = table.Column<DateOnly>(type: "date", nullable: false),
                    Method = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Reference = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    RecordedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    RecordedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: true),
                    CancelledAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    CancelledBy = table.Column<Guid>(type: "uuid", nullable: true),
                    CancelReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Expenses", x => x.Id);
                    table.CheckConstraint("ck_expense_amount", "\"Amount\" > 0");
                    table.CheckConstraint("ck_expense_cancel", "(\"CancelledAt\" IS NULL) = (\"CancelledBy\" IS NULL) AND (\"CancelledAt\" IS NULL) = (\"CancelReason\" IS NULL)");
                    table.ForeignKey(
                        name: "FK_Expenses_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "InsurancePolicies",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    CompanyId = table.Column<Guid>(type: "uuid", nullable: false),
                    MemberNumber = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    CoverPercent = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    YearlyLimit = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    ValidTo = table.Column<DateOnly>(type: "date", nullable: true),
                    Active = table.Column<bool>(type: "boolean", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InsurancePolicies", x => x.Id);
                    table.CheckConstraint("ck_policy_cover", "\"CoverPercent\" > 0 AND \"CoverPercent\" <= 100 AND (\"YearlyLimit\" IS NULL OR \"YearlyLimit\" > 0)");
                    table.ForeignKey(
                        name: "FK_InsurancePolicies_InsuranceCompanies_CompanyId",
                        column: x => x.CompanyId,
                        principalSchema: "clinic",
                        principalTable: "InsuranceCompanies",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_InsurancePolicies_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "LabOrders",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Number = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    DoctorId = table.Column<Guid>(type: "uuid", nullable: false),
                    LabId = table.Column<Guid>(type: "uuid", nullable: false),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Work = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Teeth = table.Column<int[]>(type: "integer[]", nullable: false),
                    Material = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    Shade = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    Instructions = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: true),
                    Status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    DueOn = table.Column<DateOnly>(type: "date", nullable: false),
                    SentOn = table.Column<DateOnly>(type: "date", nullable: true),
                    ReceivedOn = table.Column<DateOnly>(type: "date", nullable: true),
                    FittedOn = table.Column<DateOnly>(type: "date", nullable: true),
                    Returns = table.Column<int>(type: "integer", nullable: false),
                    Cost = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    CreatedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_LabOrders", x => x.Id);
                    table.ForeignKey(
                        name: "FK_LabOrders_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_LabOrders_Doctors_DoctorId",
                        column: x => x.DoctorId,
                        principalSchema: "clinic",
                        principalTable: "Doctors",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_LabOrders_Labs_LabId",
                        column: x => x.LabId,
                        principalSchema: "clinic",
                        principalTable: "Labs",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_LabOrders_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Payslips",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    RunId = table.Column<Guid>(type: "uuid", nullable: false),
                    StaffId = table.Column<Guid>(type: "uuid", nullable: false),
                    StaffName = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Role = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Salary = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    CommissionBase = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    CommissionPercent = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Commission = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Extra = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    ExtraReason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Deduction = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    DeductionReason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    Net = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    DaysWorked = table.Column<int>(type: "integer", nullable: false),
                    MinutesWorked = table.Column<int>(type: "integer", nullable: false),
                    LeaveDays = table.Column<int>(type: "integer", nullable: false),
                    UnpaidLeaveDays = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Payslips", x => x.Id);
                    table.CheckConstraint("ck_payslip_net", "\"Net\" = \"Salary\" + \"Commission\" + \"Extra\" - \"Deduction\"");
                    table.CheckConstraint("ck_payslip_reasons", "(\"Extra\" = 0 OR \"ExtraReason\" IS NOT NULL) AND (\"Deduction\" = 0 OR \"DeductionReason\" IS NOT NULL) AND \"Extra\" >= 0 AND \"Deduction\" >= 0");
                    table.ForeignKey(
                        name: "FK_Payslips_PayrollRuns_RunId",
                        column: x => x.RunId,
                        principalSchema: "clinic",
                        principalTable: "PayrollRuns",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_Payslips_StaffUsers_StaffId",
                        column: x => x.StaffId,
                        principalSchema: "clinic",
                        principalTable: "StaffUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "PriceChanges",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    PriceItemId = table.Column<Guid>(type: "uuid", nullable: false),
                    OldPrice = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    NewPrice = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    ChangedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PriceChanges", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PriceChanges_Prices_PriceItemId",
                        column: x => x.PriceItemId,
                        principalSchema: "clinic",
                        principalTable: "Prices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StockBatches",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ItemId = table.Column<Guid>(type: "uuid", nullable: false),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Lot = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    ExpiresOn = table.Column<DateOnly>(type: "date", nullable: true),
                    SupplierId = table.Column<Guid>(type: "uuid", nullable: true),
                    ReceivedOn = table.Column<DateOnly>(type: "date", nullable: false),
                    UnitCost = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StockBatches", x => x.Id);
                    table.ForeignKey(
                        name: "FK_StockBatches_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StockBatches_StockItems_ItemId",
                        column: x => x.ItemId,
                        principalSchema: "clinic",
                        principalTable: "StockItems",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StockBatches_Suppliers_SupplierId",
                        column: x => x.SupplierId,
                        principalSchema: "clinic",
                        principalTable: "Suppliers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "AttendanceChanges",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    EntryId = table.Column<Guid>(type: "uuid", nullable: false),
                    OldIn = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    OldOut = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    NewIn = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    NewOut = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    Reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    By = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AttendanceChanges", x => x.Id);
                    table.ForeignKey(
                        name: "FK_AttendanceChanges_Attendance_EntryId",
                        column: x => x.EntryId,
                        principalSchema: "clinic",
                        principalTable: "Attendance",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "EquipmentRecords",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    EquipmentId = table.Column<Guid>(type: "uuid", nullable: false),
                    Kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    On = table.Column<DateOnly>(type: "date", nullable: false),
                    DoneBy = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: true),
                    Note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    OutOfService = table.Column<bool>(type: "boolean", nullable: false),
                    RecordedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    RecordedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_EquipmentRecords", x => x.Id);
                    table.ForeignKey(
                        name: "FK_EquipmentRecords_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalSchema: "clinic",
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "SterilizationCycles",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Number = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    EquipmentId = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    Program = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    Load = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Machine = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    Indicator = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    SporeTest = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    SporeReadAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SporeReadBy = table.Column<Guid>(type: "uuid", nullable: true),
                    Note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    By = table.Column<Guid>(type: "uuid", nullable: false),
                    RecordedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SterilizationCycles", x => x.Id);
                    table.CheckConstraint("ck_cycle_results", "\"Machine\" IN ('Pass','Fail') AND \"Indicator\" IN ('Pass','Fail') AND \"SporeTest\" IN ('NotDone','Pending','Pass','Fail')");
                    table.ForeignKey(
                        name: "FK_SterilizationCycles_Equipment_EquipmentId",
                        column: x => x.EquipmentId,
                        principalSchema: "clinic",
                        principalTable: "Equipment",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Invoices",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Number = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    Note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    PolicyId = table.Column<Guid>(type: "uuid", nullable: true),
                    Total = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    InsurerShare = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CreatedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    IssuedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    IssuedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    VoidedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    VoidedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    VoidReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Invoices", x => x.Id);
                    table.CheckConstraint("ck_invoice_amounts", "\"Total\" >= 0 AND \"InsurerShare\" BETWEEN 0 AND \"Total\"");
                    table.CheckConstraint("ck_invoice_issued", "(\"Status\" = 'Draft') = (\"Number\" IS NULL) AND (\"Number\" IS NULL) = (\"IssuedAt\" IS NULL) AND (\"Status\" = 'Void') = (\"VoidedAt\" IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_Invoices_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Invoices_InsurancePolicies_PolicyId",
                        column: x => x.PolicyId,
                        principalSchema: "clinic",
                        principalTable: "InsurancePolicies",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_Invoices_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "LabOrderEvents",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    OrderId = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    By = table.Column<Guid>(type: "uuid", nullable: false),
                    Action = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_LabOrderEvents", x => x.Id);
                    table.ForeignKey(
                        name: "FK_LabOrderEvents_LabOrders_OrderId",
                        column: x => x.OrderId,
                        principalSchema: "clinic",
                        principalTable: "LabOrders",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "StockMovements",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Seq = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    BatchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Kind = table.Column<string>(type: "character varying(12)", maxLength: 12, nullable: false),
                    Change = table.Column<int>(type: "integer", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: true),
                    Reason = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    By = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_StockMovements", x => x.Id);
                    table.CheckConstraint("ck_stock_change", "\"Change\" <> 0 AND (\"Kind\" NOT IN ('Received','TransferIn') OR \"Change\" > 0) AND (\"Kind\" NOT IN ('Used','Discarded','Returned','TransferOut') OR \"Change\" < 0)");
                    table.CheckConstraint("ck_stock_kind", "\"Kind\" IN ('Received','Used','Discarded','Returned','Count','TransferOut','TransferIn')");
                    table.ForeignKey(
                        name: "FK_StockMovements_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_StockMovements_StockBatches_BatchId",
                        column: x => x.BatchId,
                        principalSchema: "clinic",
                        principalTable: "StockBatches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "InsuranceClaims",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Number = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    InvoiceId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    PolicyId = table.Column<Guid>(type: "uuid", nullable: false),
                    Amount = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    SentOn = table.Column<DateOnly>(type: "date", nullable: true),
                    Reference = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    ApprovedAmount = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    AnsweredOn = table.Column<DateOnly>(type: "date", nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InsuranceClaims", x => x.Id);
                    table.ForeignKey(
                        name: "FK_InsuranceClaims_InsurancePolicies_PolicyId",
                        column: x => x.PolicyId,
                        principalSchema: "clinic",
                        principalTable: "InsurancePolicies",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_InsuranceClaims_Invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalSchema: "clinic",
                        principalTable: "Invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "InvoiceLines",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    InvoiceId = table.Column<Guid>(type: "uuid", nullable: false),
                    SortOrder = table.Column<int>(type: "integer", nullable: false),
                    Description = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Tooth = table.Column<int>(type: "integer", nullable: true),
                    Quantity = table.Column<int>(type: "integer", nullable: false),
                    UnitPrice = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Discount = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Total = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Covered = table.Column<bool>(type: "boolean", nullable: false),
                    InsurerShare = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    DoctorId = table.Column<Guid>(type: "uuid", nullable: true),
                    PriceItemId = table.Column<Guid>(type: "uuid", nullable: true),
                    StepId = table.Column<Guid>(type: "uuid", nullable: true),
                    Released = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InvoiceLines", x => x.Id);
                    table.CheckConstraint("ck_invoice_line", "\"Quantity\" BETWEEN 1 AND 100 AND \"UnitPrice\" >= 0 AND \"Discount\" >= 0 AND \"Total\" >= 0 AND \"Total\" = \"Quantity\" * \"UnitPrice\" - \"Discount\" AND \"InsurerShare\" BETWEEN 0 AND \"Total\"");
                    table.ForeignKey(
                        name: "FK_InvoiceLines_Doctors_DoctorId",
                        column: x => x.DoctorId,
                        principalSchema: "clinic",
                        principalTable: "Doctors",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_InvoiceLines_Invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalSchema: "clinic",
                        principalTable: "Invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_InvoiceLines_Prices_PriceItemId",
                        column: x => x.PriceItemId,
                        principalSchema: "clinic",
                        principalTable: "Prices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_InvoiceLines_TreatmentSteps_StepId",
                        column: x => x.StepId,
                        principalSchema: "clinic",
                        principalTable: "TreatmentSteps",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "LedgerEntries",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Seq = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    Kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Number = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    InvoiceId = table.Column<Guid>(type: "uuid", nullable: true),
                    BranchId = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    By = table.Column<Guid>(type: "uuid", nullable: false),
                    Charge = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Owed = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    InsurerOwed = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Cash = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Credit = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    Method = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    Reference = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    Reason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    RefundOfId = table.Column<Guid>(type: "uuid", nullable: true),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_LedgerEntries", x => x.Id);
                    table.CheckConstraint("ck_ledger_balanced", "\"Charge\" = \"Owed\" + \"InsurerOwed\" + \"Cash\" - \"Credit\"");
                    table.CheckConstraint("ck_ledger_kind", "\"Kind\" IN ('Invoice','Payment','CreditUsed','Refund','CreditNote','Void','InsurerPayment','InsurerToPatient','InsurerWriteOff')");
                    table.CheckConstraint("ck_ledger_method", "(\"Cash\" = 0) = (\"Method\" IS NULL)");
                    table.CheckConstraint("ck_ledger_reason", "\"Kind\" NOT IN ('Refund','CreditNote','Void','InsurerToPatient','InsurerWriteOff') OR \"Reason\" IS NOT NULL");
                    table.ForeignKey(
                        name: "FK_LedgerEntries_Branches_BranchId",
                        column: x => x.BranchId,
                        principalSchema: "clinic",
                        principalTable: "Branches",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_LedgerEntries_Invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalSchema: "clinic",
                        principalTable: "Invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_LedgerEntries_LedgerEntries_RefundOfId",
                        column: x => x.RefundOfId,
                        principalSchema: "clinic",
                        principalTable: "LedgerEntries",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_LedgerEntries_Patients_PatientId",
                        column: x => x.PatientId,
                        principalSchema: "clinic",
                        principalTable: "Patients",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "PaymentPlans",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    InvoiceId = table.Column<Guid>(type: "uuid", nullable: false),
                    PatientId = table.Column<Guid>(type: "uuid", nullable: false),
                    Amount = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    CreatedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    EndedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    EndedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    EndedReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_PaymentPlans", x => x.Id);
                    table.ForeignKey(
                        name: "FK_PaymentPlans_Invoices_InvoiceId",
                        column: x => x.InvoiceId,
                        principalSchema: "clinic",
                        principalTable: "Invoices",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ClaimEvents",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    ClaimId = table.Column<Guid>(type: "uuid", nullable: false),
                    At = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    By = table.Column<Guid>(type: "uuid", nullable: false),
                    Action = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    Amount = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    Note = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ClaimEvents", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ClaimEvents_InsuranceClaims_ClaimId",
                        column: x => x.ClaimId,
                        principalSchema: "clinic",
                        principalTable: "InsuranceClaims",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "Installments",
                schema: "clinic",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PlanId = table.Column<Guid>(type: "uuid", nullable: false),
                    Number = table.Column<int>(type: "integer", nullable: false),
                    DueOn = table.Column<DateOnly>(type: "date", nullable: false),
                    Amount = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Installments", x => x.Id);
                    table.CheckConstraint("ck_installment_amount", "\"Amount\" > 0");
                    table.ForeignKey(
                        name: "FK_Installments_PaymentPlans_PlanId",
                        column: x => x.PlanId,
                        principalSchema: "clinic",
                        principalTable: "PaymentPlans",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_StaffUsers_BranchId",
                schema: "clinic",
                table: "StaffUsers",
                column: "BranchId");

            migrationBuilder.AddCheckConstraint(
                name: "ck_staff_role",
                schema: "clinic",
                table: "StaffUsers",
                sql: "\"Role\" IN ('Doctor','Reception','Manager')");

            migrationBuilder.CreateIndex(
                name: "IX_Appointments_BranchId",
                schema: "clinic",
                table: "Appointments",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_Attendance_BranchId",
                schema: "clinic",
                table: "Attendance",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_Attendance_StaffId_In",
                schema: "clinic",
                table: "Attendance",
                columns: new[] { "StaffId", "In" });

            migrationBuilder.CreateIndex(
                name: "ux_attendance_open",
                schema: "clinic",
                table: "Attendance",
                column: "StaffId",
                unique: true,
                filter: "\"Out\" IS NULL AND NOT \"Removed\"");

            migrationBuilder.CreateIndex(
                name: "IX_AttendanceChanges_EntryId",
                schema: "clinic",
                table: "AttendanceChanges",
                column: "EntryId");

            migrationBuilder.CreateIndex(
                name: "IX_ClaimEvents_ClaimId",
                schema: "clinic",
                table: "ClaimEvents",
                column: "ClaimId");

            migrationBuilder.CreateIndex(
                name: "IX_Equipment_BranchId",
                schema: "clinic",
                table: "Equipment",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_EquipmentRecords_EquipmentId",
                schema: "clinic",
                table: "EquipmentRecords",
                column: "EquipmentId");

            migrationBuilder.CreateIndex(
                name: "IX_Expenses_BranchId",
                schema: "clinic",
                table: "Expenses",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_Expenses_Number",
                schema: "clinic",
                table: "Expenses",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Expenses_PaidOn",
                schema: "clinic",
                table: "Expenses",
                column: "PaidOn");

            migrationBuilder.CreateIndex(
                name: "IX_Expenses_RequestId",
                schema: "clinic",
                table: "Expenses",
                column: "RequestId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Installments_PlanId_Number",
                schema: "clinic",
                table: "Installments",
                columns: new[] { "PlanId", "Number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InsuranceClaims_InvoiceId",
                schema: "clinic",
                table: "InsuranceClaims",
                column: "InvoiceId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InsuranceClaims_Number",
                schema: "clinic",
                table: "InsuranceClaims",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InsuranceClaims_PatientId",
                schema: "clinic",
                table: "InsuranceClaims",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_InsuranceClaims_PolicyId",
                schema: "clinic",
                table: "InsuranceClaims",
                column: "PolicyId");

            migrationBuilder.CreateIndex(
                name: "IX_InsurancePolicies_CompanyId",
                schema: "clinic",
                table: "InsurancePolicies",
                column: "CompanyId");

            migrationBuilder.CreateIndex(
                name: "IX_InsurancePolicies_PatientId",
                schema: "clinic",
                table: "InsurancePolicies",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_InvoiceLines_DoctorId",
                schema: "clinic",
                table: "InvoiceLines",
                column: "DoctorId");

            migrationBuilder.CreateIndex(
                name: "IX_InvoiceLines_InvoiceId",
                schema: "clinic",
                table: "InvoiceLines",
                column: "InvoiceId");

            migrationBuilder.CreateIndex(
                name: "IX_InvoiceLines_PriceItemId",
                schema: "clinic",
                table: "InvoiceLines",
                column: "PriceItemId");

            migrationBuilder.CreateIndex(
                name: "ux_invoice_step_once",
                schema: "clinic",
                table: "InvoiceLines",
                column: "StepId",
                unique: true,
                filter: "\"StepId\" IS NOT NULL AND NOT \"Released\"");

            migrationBuilder.CreateIndex(
                name: "IX_Invoices_BranchId",
                schema: "clinic",
                table: "Invoices",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_Invoices_IssuedAt",
                schema: "clinic",
                table: "Invoices",
                column: "IssuedAt");

            migrationBuilder.CreateIndex(
                name: "IX_Invoices_Number",
                schema: "clinic",
                table: "Invoices",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Invoices_PatientId",
                schema: "clinic",
                table: "Invoices",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_Invoices_PolicyId",
                schema: "clinic",
                table: "Invoices",
                column: "PolicyId");

            migrationBuilder.CreateIndex(
                name: "IX_LabOrderEvents_OrderId",
                schema: "clinic",
                table: "LabOrderEvents",
                column: "OrderId");

            migrationBuilder.CreateIndex(
                name: "IX_LabOrders_BranchId",
                schema: "clinic",
                table: "LabOrders",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_LabOrders_DoctorId",
                schema: "clinic",
                table: "LabOrders",
                column: "DoctorId");

            migrationBuilder.CreateIndex(
                name: "IX_LabOrders_LabId",
                schema: "clinic",
                table: "LabOrders",
                column: "LabId");

            migrationBuilder.CreateIndex(
                name: "IX_LabOrders_Number",
                schema: "clinic",
                table: "LabOrders",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_LabOrders_PatientId",
                schema: "clinic",
                table: "LabOrders",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_LabOrders_Status_DueOn",
                schema: "clinic",
                table: "LabOrders",
                columns: new[] { "Status", "DueOn" });

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_At",
                schema: "clinic",
                table: "LedgerEntries",
                column: "At");

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_BranchId",
                schema: "clinic",
                table: "LedgerEntries",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_InvoiceId",
                schema: "clinic",
                table: "LedgerEntries",
                column: "InvoiceId");

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_Number",
                schema: "clinic",
                table: "LedgerEntries",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_PatientId_Seq",
                schema: "clinic",
                table: "LedgerEntries",
                columns: new[] { "PatientId", "Seq" });

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_RefundOfId",
                schema: "clinic",
                table: "LedgerEntries",
                column: "RefundOfId");

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_RequestId",
                schema: "clinic",
                table: "LedgerEntries",
                column: "RequestId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_LedgerEntries_Seq",
                schema: "clinic",
                table: "LedgerEntries",
                column: "Seq",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_ledger_invoice_once",
                schema: "clinic",
                table: "LedgerEntries",
                column: "InvoiceId",
                unique: true,
                filter: "\"Kind\" = 'Invoice'");

            migrationBuilder.CreateIndex(
                name: "IX_NoCharges_StepId",
                schema: "clinic",
                table: "NoCharges",
                column: "StepId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_payment_plan_active",
                schema: "clinic",
                table: "PaymentPlans",
                column: "InvoiceId",
                unique: true,
                filter: "\"EndedAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_PayrollRuns_Month",
                schema: "clinic",
                table: "PayrollRuns",
                column: "Month",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Payslips_RunId_StaffId",
                schema: "clinic",
                table: "Payslips",
                columns: new[] { "RunId", "StaffId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Payslips_StaffId",
                schema: "clinic",
                table: "Payslips",
                column: "StaffId");

            migrationBuilder.CreateIndex(
                name: "IX_PayTerms_StaffId_From",
                schema: "clinic",
                table: "PayTerms",
                columns: new[] { "StaffId", "From" });

            migrationBuilder.CreateIndex(
                name: "IX_PriceChanges_PriceItemId",
                schema: "clinic",
                table: "PriceChanges",
                column: "PriceItemId");

            migrationBuilder.CreateIndex(
                name: "IX_StaffLeave_StaffId_From",
                schema: "clinic",
                table: "StaffLeave",
                columns: new[] { "StaffId", "From" });

            migrationBuilder.CreateIndex(
                name: "IX_SterilizationCycles_At",
                schema: "clinic",
                table: "SterilizationCycles",
                column: "At");

            migrationBuilder.CreateIndex(
                name: "IX_SterilizationCycles_EquipmentId",
                schema: "clinic",
                table: "SterilizationCycles",
                column: "EquipmentId");

            migrationBuilder.CreateIndex(
                name: "IX_SterilizationCycles_Number",
                schema: "clinic",
                table: "SterilizationCycles",
                column: "Number",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StockBatches_BranchId",
                schema: "clinic",
                table: "StockBatches",
                column: "BranchId");

            migrationBuilder.CreateIndex(
                name: "IX_StockBatches_ItemId_BranchId",
                schema: "clinic",
                table: "StockBatches",
                columns: new[] { "ItemId", "BranchId" });

            migrationBuilder.CreateIndex(
                name: "IX_StockBatches_Lot",
                schema: "clinic",
                table: "StockBatches",
                column: "Lot");

            migrationBuilder.CreateIndex(
                name: "IX_StockBatches_SupplierId",
                schema: "clinic",
                table: "StockBatches",
                column: "SupplierId");

            migrationBuilder.CreateIndex(
                name: "IX_StockMovements_BatchId",
                schema: "clinic",
                table: "StockMovements",
                column: "BatchId");

            migrationBuilder.CreateIndex(
                name: "IX_StockMovements_PatientId",
                schema: "clinic",
                table: "StockMovements",
                column: "PatientId");

            migrationBuilder.CreateIndex(
                name: "IX_StockMovements_RequestId_BatchId_Kind",
                schema: "clinic",
                table: "StockMovements",
                columns: new[] { "RequestId", "BatchId", "Kind" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_StockMovements_Seq",
                schema: "clinic",
                table: "StockMovements",
                column: "Seq",
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "FK_Appointments_Branches_BranchId",
                schema: "clinic",
                table: "Appointments",
                column: "BranchId",
                principalSchema: "clinic",
                principalTable: "Branches",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_StaffUsers_Branches_BranchId",
                schema: "clinic",
                table: "StaffUsers",
                column: "BranchId",
                principalSchema: "clinic",
                principalTable: "Branches",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.Sql(BusinessTriggers.Create());
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Going back would destroy money records and manager accounts. Refuse, and say so, instead of losing them.
            migrationBuilder.Sql("""
                DO $$ BEGIN
                  IF EXISTS (SELECT 1 FROM clinic."LedgerEntries") OR EXISTS (SELECT 1 FROM clinic."Expenses") OR EXISTS (SELECT 1 FROM clinic."PayrollRuns") THEN
                    RAISE EXCEPTION 'There are financial records. Restore the backup taken before this migration instead of removing them.';
                  END IF;
                  IF EXISTS (SELECT 1 FROM clinic."StaffUsers" WHERE "Role" = 'Manager') THEN
                    RAISE EXCEPTION 'There are manager accounts, which the earlier version does not know.';
                  END IF;
                END $$;
                """);

            migrationBuilder.DropForeignKey(
                name: "FK_Appointments_Branches_BranchId",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropForeignKey(
                name: "FK_StaffUsers_Branches_BranchId",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropTable(
                name: "AttendanceChanges",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "BusinessSettings",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "ClaimEvents",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "EquipmentRecords",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Expenses",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Installments",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "InvoiceLines",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "LabOrderEvents",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "LedgerEntries",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "NoCharges",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "NumberSeries",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Payslips",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "PayTerms",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "PriceChanges",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StaffLeave",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "SterilizationCycles",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StockMovements",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Attendance",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "InsuranceClaims",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "PaymentPlans",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "LabOrders",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "PayrollRuns",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Prices",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Equipment",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StockBatches",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Invoices",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Labs",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "StockItems",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Suppliers",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "Branches",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "InsurancePolicies",
                schema: "clinic");

            migrationBuilder.DropTable(
                name: "InsuranceCompanies",
                schema: "clinic");

            migrationBuilder.DropIndex(
                name: "IX_StaffUsers_BranchId",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropCheckConstraint(
                name: "ck_staff_role",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropIndex(
                name: "IX_Appointments_BranchId",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.DropColumn(
                name: "BranchId",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropColumn(
                name: "Permissions",
                schema: "clinic",
                table: "StaffUsers");

            migrationBuilder.DropColumn(
                name: "BranchId",
                schema: "clinic",
                table: "Appointments");

            migrationBuilder.AddCheckConstraint(
                name: "ck_staff_role",
                schema: "clinic",
                table: "StaffUsers",
                sql: "\"Role\" IN ('Doctor','Reception')");

            migrationBuilder.Sql(BusinessTriggers.Drop());
        }
    }
}
