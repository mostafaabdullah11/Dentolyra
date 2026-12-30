# Dentolyra private deployment

This setup gives enrolled VPN devices access to the whole application. A patient outside the approved network cannot use online booking, document verification or portal links. Decide separately whether to host a public patient service. Keep the clinic computer, its database, the development server and their ports separate.

## On a dedicated host

1. Use an updated 64-bit Linux host with encrypted storage, Node 24 for the checks, Docker Engine 28 or later, Docker Compose 2.24.4 or later, and [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve). Verify [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/) restrictions on the installed version. Allow no inbound public application, database or metrics ports. Do not use Funnel.
2. Enrol the host in the clinic's VPN, enable HTTPS and MagicDNS, and restrict TCP 443 on this host to approved members and devices. Remove broad rules that would independently allow access. Review the [grant syntax](https://tailscale.com/docs/reference/syntax/grants) with the network administrator. Use a neutral machine name without personal information.
3. Start from the project root. Replace the example host name with the machine's exact fully qualified VPN name. Generate fresh keys once, on that host. Store an encrypted, offline copy of the environment and storage keys separately from the backups. Keep secrets out of source control and chat.

```bash
node deploy/private/check.mjs sample
node deploy/private/check.mjs init your-host.your-tailnet.ts.net
node deploy/private/check.mjs check
```

The generator refuses to overwrite keys. For an upgrade, retain the original private environment. The check inspects the resolved Compose configuration, including inherited environment variables. Resolve failures before starting anything. Set up a separate protected backup mount at `/srv/dentolyra/backups`, writable by the postgres user in the backup container. Keep the staging and private volumes separate. Leave `COMPOSE_PROJECT_NAME` unset. The default email mode is disabled. Configure an approved sender via the clinical lead's System page or the SMTP variables described in the staging example. Confirm that one-time codes can be delivered before offering patient access.

## Start the release

Use the same two Compose files for each private operation. Running the staging file alone selects the demonstration stack.

```bash
private_compose() {
  docker compose --env-file deploy/private/.env \
    -f deploy/staging/compose.yaml -f deploy/private/compose.yaml "$@"
}
private_compose --profile nightly up -d --build --wait
private_compose --profile ops build ops
private_compose --profile ops run --rm ops first-account --name "LEAD_NAME" --email "LEAD_EMAIL" --specialty "SPECIALTY"
```

Substitute the owner's approved account details. Keep the temporary password private. The application requires a password change and authenticator enrolment. The website cannot create the first staff account. Do not share one account across staff. The private volume starts without demonstration patients, appointments or sample accounts. The medicine reference is built into the server. Existing patient data is never migrated by these commands.

Verify the loopback gateway using the actual host name. Run [Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) only after checking the VPN policy and the existing Serve configuration. Use a dedicated machine to avoid replacing another service on 443.

```bash
node deploy/private/probe.mjs loopback your-host.your-tailnet.ts.net
tailscale serve status
tailscale serve --bg --https=443 http://127.0.0.1:5191
tailscale serve status
```

Run the following check from an approved device with Node 24. Only the single probe file is needed on that device. Keep the environment file on the server.

```bash
node deploy/private/probe.mjs vpn your-host.your-tailnet.ts.net
```

The checks require a reachable database with zero pending migrations, disabled demo and browser setup, security headers, the Dentolyra sign-in page and access restrictions for doctor, metrics and development routes. The VPN check uses normal HTTPS certificate validation. Neither check uses a password or reads patient records.

Open the private HTTPS address on an approved device. Confirm an empty patient list on initial installation, first login, forced two-step authentication, role restrictions and the Medicines page. Verify denial on an unapproved device and a device outside the VPN. Verify that the proxy preserves the expected host and test rate limits with multiple users.

## Recovery and acceptance

- Run `private_compose --profile ops run --rm ops nightly --dir /backups`. Check the latest successful backup in System. Copy encrypted backups off-host. Rehearse recovery on a different database with the correct storage keys before handling real records.
- Confirm that the responsible dentist and pharmacist have reviewed the local formulary, translations, rules and evidence. The bundled reference covers a subset of medicines. Check local products and patient-specific factors separately. A missing interaction does not establish safety. The [openFDA labelling guidance](https://open.fda.gov/apis/drug/label/) explains the source limitations.
- Confirm clinic approval for the host, access policy, retention, privacy and incident response. Use only test accounts for acceptance. The test builds and the real clinic must never share credentials or storage.
- Keep the previous release and a verified backup before upgrading. To withdraw VPN access on this dedicated host, use `tailscale serve --https=443 off` and verify the status. Stop the application with `private_compose --profile nightly stop`. Retain the data volumes. Restore into a separate database if a schema change needs to be reversed.

The pack does not include a Docker engine, a tailnet, private settings, optional speech or assistant model weights, or a running service. The application images must be built and tested on the target platform. The host's time zone setting for the clinic defaults to Africa/Cairo.
