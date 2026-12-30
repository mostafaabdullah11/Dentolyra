# syntax=docker/dockerfile:1
# Dental Clinic — container images (staging with synthetic data; production only with the owner's approval).
#   docker build --target api -t dental-clinic-api .    → API + built web app (single deployable unit)
#   docker build --target ops -t dental-clinic-ops .    → clinic-ops (encrypted backup / verified restore) + pg_dump 18

FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/web/ ./
# Types are checked by CI: the tests read fixtures outside this folder, which do not belong in an image.
RUN npx vite build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json DentalClinic.slnx ./
COPY src/ src/
RUN dotnet publish src/Clinic.Api -c Release -o /out/api \
 && dotnet publish src/Clinic.Ops -c Release -r linux-x64 --self-contained -p:InvariantGlobalization=true -o /out/ops

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS api
WORKDIR /app
# LLamaSharp's CPU backend needs the OpenMP runtime; curl is used by the container health check.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 curl && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/api ./
COPY --from=web /web/dist ./wwwroot
ENV ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_HTTP_PORTS=8080 \
    Assistant__ModelPath=/models/qwen2.5-1.5b-instruct-q4_k_m.gguf \
    Speech__ModelPath=/models/ggml-large-v3-turbo-q5_0.bin
USER $APP_UID
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD curl -fsS http://localhost:8080/api/health/db || exit 1
ENTRYPOINT ["dotnet", "Clinic.Api.dll"]

# pg_dump must be at least the server's major version: build the backup tool on the official PostgreSQL 18 image.
FROM postgres:18-bookworm AS ops
COPY --from=build /out/ops /opt/clinic-ops
ENV PG_BIN=/usr/lib/postgresql/18/bin
USER postgres
WORKDIR /backups
ENTRYPOINT ["/opt/clinic-ops/clinic-ops"]

# Hosts that always build the last stage (Railway) get the clinic, not the backup tool.
FROM api
