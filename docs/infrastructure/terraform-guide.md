# Running Terraform in PowerShell

The [Terraform directory](../../infrastructure/terraform/README.md) contains three root modules. Phases 8.1 and 8.2 cover local validation only.

**Only Juan may perform the AWS account checks, run real plans, apply changes, or migrate state after receiving explicit authorization for a later phase.** Run the commands one step at a time. Review each result privately. Stop if a command fails, the account is unexpected, you encounter unfamiliar state, or a change falls outside the approved scope.

## What Terraform initializes

### S3 backend and AWS provider

The [S3 backend](https://developer.hashicorp.com/terraform/language/backend/s3) stores state and coordinates writers. Terraform initializes it before evaluating input variables. The `backend.tf` file sets `encrypt = true` and `use_lockfile = true`. Supply literal values for `bucket`, `key`, `region`, and `allowed_account_ids` in `backend.hcl`. Keep credentials and interpolation expressions out of this file. Define the two security settings only in `backend.tf`. Terraform may store the backend configuration in `.terraform/` and saved plans.

The [AWS provider](https://registry.terraform.io/providers/hashicorp/aws/6.75.0/docs) manages resources and queries the caller identity. The `terraform.tfvars` file supplies values for inputs declared in `variables.tf`. The required `aws_account_id` is a quoted string of 12 digits.

The backend and provider resolve credentials independently. Each rejects identities outside its own `allowed_account_ids` list. The lists do not synchronize, select a profile, grant permissions, or guarantee bucket ownership. Verify the bucket owner and destination key separately.

### Version constraints and dependency locks

The root modules use these [version constraints](https://developer.hashicorp.com/terraform/language/expressions/version-constraints).

| Component | Constraint | Accepted versions |
| --- | --- | --- |
| Terraform CLI | `>= 1.15.0` | 1.15.0 or later, including the installed 1.15.2 |
| AWS provider | `~> 6.75.0` | 6.75.0 up to but excluding 6.76.0 |
| Random provider | `~> 3.6` | 3.6.0 up to but excluding 4.0.0 |

The budgets module accepts AWS provider versions from 6.75.0 up to but excluding 7.0.0, subject to the root module's narrower constraint. It inherits the provider configuration and supplies no credentials. The roots declare Random without creating Random resources.

The [dependency lock files](https://developer.hashicorp.com/terraform/language/files/dependency-lock) record provider versions and checksums. State locking is a separate mechanism. Review changes to the lock files and keep them under version control. Review upgrades separately.

### State keys and locking

Use the default Terraform workspace in each root module. The shared `echoweave-tfstate-{account_id}-{region}` bucket stores three independent objects.

| Root module | State key |
| --- | --- |
| Bootstrap | `echoweave/bootstrap/terraform.tfstate` |
| Preview | `echoweave/preview/terraform.tfstate` |
| Production | `echoweave/production/terraform.tfstate` |

For operations that require a lock, Terraform creates a companion object with the suffix `.tflock` and removes it when the operation finishes. If another writer holds the lock, the operation waits or fails. Never use `-lock=false`. This configuration uses native S3 locking and requires no DynamoDB table.

## Local validation from the repository root

Use a working tree where the backend has never been initialized against AWS. Initialization may download official providers. Plan-based tests use [Terraform mocks](https://developer.hashicorp.com/terraform/language/tests/mocking), including mock identity data. Do not create live backend or variable files for these tests.

```powershell
# Format the files and verify that a second pass would make no changes.
terraform -chdir=infrastructure/terraform fmt -recursive
terraform -chdir=infrastructure/terraform fmt -check -recursive
foreach ($root in 'bootstrap', 'environments/preview', 'environments/production') {
    $path = "infrastructure/terraform/$root"
    # Install modules and providers without configuring remote state.
    terraform "-chdir=$path" init -backend=false -input=false
    if ($LASTEXITCODE) { throw "Falló init en $root" }
    # Validate the schema and references without running a real plan.
    terraform "-chdir=$path" validate
    if ($LASTEXITCODE) { throw "Falló validate en $root" }
    # Run only tests that use mock providers.
    terraform "-chdir=$path" test
    if ($LASTEXITCODE) { throw "Fallaron las pruebas en $root" }
}
```

## Future operations requiring authorization

### 1. Verify identity in a new terminal

Use temporary federated credentials from the existing profile. If the terminal inherits credential variables or automation switches profiles, stop and open a clean session. Credential precedence can cause the CLI with an explicit profile and Terraform to use different identities. Leave `default` and AWS configuration files unchanged. Do not generate access keys. Keep identity command output out of evidence files.

```powershell
# Set the profile and Region for this session only.
$env:AWS_PROFILE = 'echoweave'
$env:AWS_REGION = 'us-east-1'
# Privately verify the account and role for the explicit profile.
aws sts get-caller-identity --profile echoweave
# Compare the identity resolved by the terminal's credential chain.
aws sts get-caller-identity
# From the repository root, save the absolute path to the Terraform directory.
$tf = (Resolve-Path 'infrastructure/terraform').Path
Set-Location "$tf/bootstrap"
```

Compare both results with the independently approved account. The results alone do not authorize access. Repeat the checks whenever you change root modules or renew a session.

Before provisioning, save the resource policy that `main.tf` would generate, including the calculated ARNs, in a private file. Use IAM Access Analyzer to validate it as a `RESOURCE_POLICY` for `AWS::S3::Bucket`. Review every finding before attaching the policy.

### 2. Create the bucket with local state

Use this procedure only for the first run with a single operator. If the bucket already exists or someone has migrated the backend, **do not start over with local state**. Identify the authoritative state before proceeding. Verify that the disk and backup directory are encrypted, access is restricted to the operator, and public synchronization is disabled.

```powershell
# Expect False on the first run.
Test-Path -LiteralPath backend.tf
# Prepare private inputs without overwriting existing files.
Copy-Item terraform.tfvars.example terraform.tfvars -Confirm
# Set the quoted account ID, Region, and tags locally.
notepad.exe terraform.tfvars
# With no active backend.tf, init defaults to local state.
terraform init -input=false
# Validate the configuration before the provider connects to AWS.
terraform validate
# Save a private plan so you can review exactly what Terraform will apply.
terraform plan -out=bootstrap.tfplan
```

Expect six managed resource additions covering one bucket and its five configurations. Verify tags and the policy that denies insecure transport. Reject unrelated changes or deletions. Terraform reads `aws_caller_identity` and `aws_partition` as data sources. Check that the bucket name is globally available. If someone already uses it, stop and resolve the conflict without taking ownership of external resources.

```powershell
# Proceed ONLY with explicit approval for this plan. A saved plan requires no further confirmation.
terraform apply bootstrap.tfplan
# Keep the generated bucket name in memory to verify the destination.
$bucket = terraform output -raw state_bucket
# Record managed resource addresses for comparison after migration.
$antes = @(terraform state list | Where-Object { $_ -like 'aws_s3_*' })
if ($LASTEXITCODE -or $antes.Count -ne 6) { throw 'Verificar estado local' }
# Choose a new private backup path outside the repository and copy the state file.
$respaldo = Read-Host 'Ruta completa de archivo de respaldo cifrado en disco protegido'
if (Test-Path -LiteralPath $respaldo) { throw 'Elige un archivo nuevo' }
Copy-Item -LiteralPath terraform.tfstate -Destination $respaldo
# Verify the copy without displaying its contents.
if ((Get-FileHash terraform.tfstate).Hash -ne (Get-FileHash -LiteralPath $respaldo).Hash) { throw 'Respaldo distinto' }
```

### 3. Migrate bootstrap state once

Verify the bucket owner, Region, versioning status, and security controls in S3. Allow the initial versioning configuration to propagate before writing. Check that the destination key holds no existing state. Keep the local state file, verified backup, and initialization directory. Do not run an intermediate `init`.

```powershell
# Enable only the backend block. Keep the requirements in versions.tf.
Copy-Item backend.tf.example backend.tf -Confirm
# Prepare the private backend configuration for bootstrap.
Copy-Item backend.hcl.example backend.hcl -Confirm
# Replace the sample name with the verified value of $bucket and set the account and Region.
notepad.exe backend.hcl
# Confirm the bootstrap key and review the interactive prompt before accepting the migration.
terraform init -migrate-state -backend-config=backend.hcl
# Verify that the object exists without downloading or displaying its contents.
aws s3api head-object --bucket $bucket --key echoweave/bootstrap/terraform.tfstate --query '[ContentLength,ServerSideEncryption]'
# Compare the resource addresses now read from S3.
$despues = @(terraform state list | Where-Object { $_ -like 'aws_s3_*' })
if ($LASTEXITCODE -or $despues.Count -ne 6 -or (Compare-Object $antes $despues)) { throw 'Revisar migración' }
# Verify that the remote output identifies the same bucket.
if ((terraform output -raw state_bucket) -ne $bucket) { throw 'Destino inesperado' }
```

Confirm that the object has a positive size, uses SSE-S3 with AES256, and contains the same six managed resources. If any check fails, suspend writes and reconcile the two states. Never force a copy or run apply to repair an incomplete migration.

Keep the backup secure until verification is complete, then follow the agreed retention policy. In a future coordinated change, review the active `backend.tf` file and add it to version control so that new clones do not accidentally start with local state. Subsequent clean clones use `terraform init -backend-config=backend.hcl` without migration. Keep `backend.hcl`, saved plans, and backups out of version control.

### 4. Configure preview after verifying shared state

```powershell
# Switch to the root module that owns the account budget.
Set-Location "$tf/environments/preview"
# Verify the identity again before using a different state key.
aws sts get-caller-identity --profile echoweave
# Prepare a separate backend configuration for the same verified account and bucket.
Copy-Item backend.hcl.example backend.hcl -Confirm
# Keep echoweave/preview/terraform.tfstate and replace the sample values.
notepad.exe backend.hcl
# Prepare preview inputs separately from the bootstrap inputs.
Copy-Item terraform.tfvars.example terraform.tfvars -Confirm
# Set the account ID, approved email addresses, amount, and thresholds.
notepad.exe terraform.tfvars
# Initialize remote state for preview.
terraform init -backend-config=backend.hcl
# Validate the module and its types.
terraform validate
# Check for an equivalent budget first. Expect exactly one new budget in the plan.
terraform plan -out=preview.tfplan
# Proceed ONLY with explicit approval for the reviewed preview plan.
terraform apply preview.tfplan
# Verify that the state contains module.budgets.aws_budgets_budget.monthly.
terraform state list
```

Check notifications and recipients privately in AWS Budgets. Close the terminal to discard session variables. Defer production initialization until separately authorized. Never reuse `.terraform/` across root modules or accounts. Do not share outputs, plans, or contact details.

## Security, permissions, and recovery

The [state bucket](../../infrastructure/terraform/bootstrap/main.tf) enables all four S3 Block Public Access settings. It uses `BucketOwnerEnforced` to disable ACLs and explicitly sets SSE-S3 with AES256. A single policy statement denies `s3:*` on the bucket and its objects when `aws:SecureTransport=false`. The policy grants no access and imposes no IP or VPC restrictions.

Object versions have no automatic expiration. SSE-S3 avoids the management overhead and KMS charges of a customer managed key in this phase. The `force_destroy=false` setting prevents automatic removal of bucket contents. With `prevent_destroy=true` in the configuration, Terraform rejects plans that destroy or replace the bucket. Neither setting prevents deletion outside Terraform or protects the bucket after the entire resource declaration is removed.

**Policy was NOT validated — manual review required before attachment.** Local tests check the JSON. IAM Access Analyzer validation requires an AWS API call outside the scope of this phase.

| Temporary identity | Proposed permissions for Juan to review |
| --- | --- |
| Bootstrap operator | On the designated bucket, grant `s3:CreateBucket`, `s3:ListBucket`, `s3:GetBucketLocation`, and the `s3:` Get/Put pairs for `BucketVersioning`, `EncryptionConfiguration`, `BucketPublicAccessBlock`, `BucketOwnershipControls`, `BucketPolicy`, and `BucketTagging`. Check whether the tagging mechanism also requires `s3:TagResource`, `s3:ListTagsForResource`, and `s3:UntagResource`. To refresh metadata, the provider may read ACLs, CORS, website hosting, logging, lifecycle, replication, Requester Pays, Transfer Acceleration, and Object Lock settings. Do not grant permission to delete the bucket or write ACLs. |
| Backend for each root module | Restrict `s3:ListBucket` to the required prefix. Grant `s3:GetObject` and `s3:PutObject` on that root's state and lock objects. Only the lock requires `s3:DeleteObject`. Exclude state deletion and access to other keys. |
| Preview operator | In addition to backend access, grant `budgets:ViewBudget`, `budgets:ModifyBudget`, `budgets:ListTagsForResource`, `budgets:TagResource`, and `budgets:UntagResource` on the budget. Review `billing:GetBillingViewData` for the applicable billing view. ModifyBudget covers deletion, so separate read access from execution permissions. Exclude budget actions and PassRole. |
| Reviewer and recovery operator | Use `access-analyzer:ValidatePolicy` for review. For separate recovery access, allow `s3:ListBucketVersions`, `s3:GetObjectVersion`, and write access to the affected key. Do not allow version deletion. |

Treat this list as guidance. Review the [S3 operations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-with-s3-policy-actions.html), [Budgets permissions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_budgets.html), and [S3 security controls](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html) before granting access. Use federation, MFA, and temporary credentials with roles separate from the [application execution roles](architecture.md).

### Recover lost or corrupted state

1. Stop writers and CI. Verify the account, bucket, key, and lock owner. Wait for active operations to finish. Only consider the [unlock procedure](https://developer.hashicorp.com/terraform/language/state/locking) for your own confirmed orphaned lock, with the exact lock ID and authorization. Never delete a lock without investigating it.
2. Keep an encrypted copy of the current state and record its version. Identify the latest intact version of that key in S3. Compare the lineage, serial number, and resources privately. Before migration, use the verified local backup.
3. With authorization, [copy the selected version to the same key](https://docs.aws.amazon.com/AmazonS3/latest/userguide/RestoringPreviousVersions.html) to create a new version while preserving the history. Do not restore the lock. If the entire bucket is gone, its internal versioning cannot recover it. Use an independent backup and a reviewed reconstruction procedure.
4. Check `terraform state list`, compare the inventory, and review an authorized refresh-only plan before resuming operations. Do not apply changes automatically. Restoring old state does not roll back infrastructure changes or restore the Amplify database.
