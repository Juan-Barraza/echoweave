# Production

This independent root module is ready for local validation. The [operations guide](../../../../docs/infrastructure/terraform-guide.md) reserves `echoweave/production/terraform.tfstate` and separate permissions for production.

The only output is the resource name prefix. This root module declares no resources and does not call the budget module. Remote backend initialization, integrations, and deployments require authorization in a later phase. Never copy plans, state, or private configuration values from preview.
