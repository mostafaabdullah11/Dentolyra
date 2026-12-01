using Clinic.Api.Auth;
using Clinic.Api.Endpoints;
using Clinic.Infrastructure;

var builder = WebApplication.CreateBuilder(args);

var connectionString = builder.Configuration.GetConnectionString("Clinic")
    ?? throw new InvalidOperationException("ConnectionStrings:Clinic is not configured.");

builder.Services.AddProblemDetails();
builder.Services.AddClinicDatabase(connectionString);
builder.Services.AddClinicAuth(builder.Configuration);

var app = builder.Build();

app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseAuthentication();
app.UseAuthorization();

app.MapHealthEndpoints();
app.MapSessionEndpoints(app.Environment);
app.MapWorkspaceEndpoints();

app.Run();

/// <summary>Exposed for WebApplicationFactory integration tests.</summary>
public partial class Program;
