# Working on Tidy Rides

- Read docs/PRD.md, docs/architecture.md and docs/roadmap.md before changing a workflow.
- Keep public booking and the iframe backed by the same server-side rules. Treat the original HTML as a design reference.
- Store prices in minor currency units. Keep service areas, pricing, capacity and scheduling data configurable.
- Enforce authentication, roles and record ownership on the server. Keep provider secrets and customer data out of Git and logs.
- Use versioned Drizzle migrations. Verify booking, authorization and concurrency changes before committing.
- Commit only reviewed milestone files. Record which provider and database checks were actually run.

- Only deploy to production when the user explicitly requests deployment. Push development branches and open pull requests, but do not merge into main (which deploys automatically), dispatch deployment workflows, or rerun production deployments without that explicit instruction.
