# HRMS customer onboarding rollout

PeopleHub registration now uses the platform signup API through the same-origin
website BFF. The browser never receives `WEBSITE_API_KEY` or
`WEBSITE_API_HMAC_SECRET`; those values remain server-side.

## Signup configuration

- Configure the platform API URL and the matching website API key/HMAC secret
  on the PeopleHub server and platform API.
- Configure OTP signing and email delivery before enabling signup.
- In production, configure the captcha provider, verification URL, secret, and
  public site key. `CAPTCHA_MODE=off` is accepted only outside production.
- Configure `PAYMENT_MODE=mock`. A mock checkout is an explicit test action,
  uses plan-owned prices and tax, and never contacts a real payment gateway.
- Configure `TRIAL_DATABASE_URL` with the restricted trial runtime role. The
  worker validates forced row-level security and tenant policies before it
  marks a trial workspace ready.
- Apply tenant migrations with the migration role (`npm run
  db:platform:migrate:tenants`) so the runtime role has the read-only migration
  tracker grant used by the readiness check.
- Configure the existing tenant connection-string encryption keyring before
  provisioning paid workspaces.
- Run the platform worker alongside the API and apply the platform queue
  migration. The signup API only queues activation; the worker performs and
  verifies trial or paid database readiness before enabling the tenant.

## Paid database provisioner

Paid workspaces stay in `provisioning` with a `read_only` subscription until
the database job succeeds. The worker calls an operator-managed HTTPS
provisioner configured by `TENANT_DATABASE_PROVISIONER_URL` and
`TENANT_DATABASE_PROVISIONER_TOKEN`. The provisioner must:

1. Treat the `Idempotency-Key` (the tenant ID) as stable across job retries.
2. Create a database dedicated to that tenant, separate from the control-plane
   and shared trial databases.
3. Create a restricted runtime role and a separately privileged migration role.
4. Apply every migration sent in the request, verifying each supplied SHA-256
   digest before execution.
5. Grant the runtime role `SELECT` on `platform_tenant_schema_migrations` so the
   platform can verify every migration version without granting access to
   tenant records through the tracker.
6. Return JSON containing `connection_string`, `app_role`, and the latest
   `schema_version`. Do not log or persist the connection string in plaintext.

The platform worker independently checks the returned database identity,
latest migration version, forced RLS and tenant policies, and that the runtime
role is not privileged, a table owner, or a member of an owner role. It then
creates the initial draft company, encrypts the connection string into the
control-plane database, and only then activates the tenant and subscription.
Provisioning failure leaves the tenant inactive and can be retried from the
signup status screen.

The provisioner is an external runtime dependency and is not included in this
repository. Until it is configured and reachable, paid signup remains
unavailable by design; it must not fall back to the shared trial database.

## Company subdomains

Set `PLATFORM_PRODUCT_DOMAIN` to the product domain after its routing is
available. Each paid tenant receives a unique slug under that domain. Before
setting `PLATFORM_SUBDOMAIN_ROUTING_READY=true`, configure all of the following
outside the application:

- Wildcard DNS for `*.${PLATFORM_PRODUCT_DOMAIN}` pointing to the production
  website/HRMS ingress.
- A valid TLS certificate covering the wildcard host.
- Production proxy/host routing that sends those requests to the PeopleHub
  website and HRMS API paths.

The status API exposes a company's HRMS URL and host resolution returns a
tenant only when that readiness flag is true and both the tenant and its
database are active/ready. The host lookup is routing information, never an
authorization credential; authenticated tenant identity still comes only from
the platform session.
