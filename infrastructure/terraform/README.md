# Terraform for EchoWeave

Terraform manages shared state infrastructure and defines a budget, private media storage, [execution roles](../../docs/infrastructure/iam.md) and [invitation signing metadata](../../docs/infrastructure/secrets-management.md) in preview. Local application development does not require Terraform. See the [operations guide](../../docs/infrastructure/terraform-guide.md), [architecture](../../docs/infrastructure/architecture.md), [cost estimates](../../docs/infrastructure/costs.md), [bootstrap evidence](../../docs/evidence/terraform-bootstrap.md), [storage verification](../../docs/evidence/terraform-storage.md), [IAM verification](../../docs/evidence/terraform-iam.md) and [secrets verification](../../docs/evidence/terraform-secrets.md).

```text
infrastructure/terraform/
├── README.md
├── bootstrap/
│   ├── versions.tf, providers.tf, variables.tf, locals.tf, main.tf, outputs.tf
│   ├── terraform.tfvars.example
│   ├── .terraform.lock.hcl
│   └── tests/state.tftest.hcl
├── environments/
│   ├── preview/
│   │   ├── backend.tf, providers.tf, variables.tf, locals.tf, main.tf, outputs.tf
│   │   ├── backend.hcl.example, terraform.tfvars.example, .terraform.lock.hcl
│   │   └── tests/environment.tftest.hcl, tests/budgets.tftest.hcl, tests/storage.tftest.hcl, tests/iam.tftest.hcl, tests/secrets.tftest.hcl
│   └── production/
│       ├── README.md
│       ├── backend.tf, providers.tf, variables.tf, locals.tf, main.tf, outputs.tf
│       ├── backend.hcl.example, terraform.tfvars.example, .terraform.lock.hcl
│       └── tests/environment.tftest.hcl
└── modules/
    ├── budgets/
    │   └── README.md, versions.tf, variables.tf, main.tf, outputs.tf
    ├── iam/
    │   └── README.md, versions.tf, variables.tf, main.tf, permissions.tf, outputs.tf
    ├── lambda/.gitkeep
    ├── monitoring/.gitkeep
    ├── secrets/
    │   └── README.md, versions.tf, variables.tf, main.tf, outputs.tf
    └── storage/
        └── README.md, versions.tf, variables.tf, main.tf, outputs.tf
```

| File | Purpose |
| --- | --- |
| `bootstrap/versions.tf` | Declares Terraform CLI and provider requirements. Bootstrap permanently uses local state. Store an encrypted backup outside the repository. |
| `environments/*/backend.tf` | Declares CLI and provider requirements once per root module and configures a partial S3 backend with encryption and locking enabled. |
| `environments/*/backend.hcl.example` | Provides a template for the state location and the AWS account IDs allowed during `init`. |
| `providers.tf` | Configures the AWS Region, allowed account, and default tags for the AWS provider. |
| `variables.tf` and `terraform.tfvars.example` | Define the input variables and show a complete set of sample values for each root module. |
| `locals.tf` | Defines the resource name prefix and common tags. Bootstrap also derives the bucket name and ARN here. |
| [bootstrap/main.tf](bootstrap/main.tf) | Looks up the caller identity and AWS partition. Defines the bucket, versioning, encryption, S3 Block Public Access, Object Ownership, and the policy that requires TLS. |
| [preview/main.tf](environments/preview/main.tf) | Calls the budget, storage, IAM and secrets modules. Binds the exact secret ARN to the Amplify role in a separate inline policy. |
| [production/main.tf](environments/production/main.tf) | Reserves the production root module for future use. It declares no resources. |
| `outputs.tf` | Exposes the bucket name in bootstrap, the budget name, media identifiers, secret name and ARN, role names, ARNs and expected log group names in preview, and the reserved resource prefix in production. Keep generated identifiers private. |
| [modules/budgets](modules/budgets/README.md) | `versions.tf` declares compatibility, `variables.tf` validates inputs, `main.tf` defines the budget, and `outputs.tf` exposes only its name. The module inherits the provider configuration. |
| [modules/iam](modules/iam/README.md) | Defines four workload roles and one inline policy per role. |
| [modules/secrets](modules/secrets/README.md) | Defines invitation signing metadata. All key material stays outside Terraform. |
| [modules/storage](modules/storage/README.md) | Defines the private media bucket, mandatory security settings, optional upload CORS and optional quarantine expiration. |
| `.terraform.lock.hcl` | Records provider versions and checksums for each root module. Keep all three lock files under version control. |
| `tests/*.tftest.hcl` | Runs plan-based tests with a mock AWS provider. Preview also tests all four local modules using `module.source`. |

The two module directories that contain placeholders are reserved for future work. Do not initialize them or create additional resources during this phase.
