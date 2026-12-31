# Running Terraform in PowerShell

The [Terraform directory](../../infrastructure/terraform/README.md) contains three independent root modules. Phase 9.3 authorizes local validation only. The [execution roles](iam.md) require the exact Gen 3 app name in preview. [Private media storage](storage.md) and [invitation signing metadata](secrets-management.md) are configured only in preview.

**Only Juan may perform AWS account checks, run real plans, or apply changes after receiving explicit authorization for a later phase.** Inspect each result privately. Stop on errors, unexpected identity, missing or unfamiliar state, or changes outside the approved scope.

## What Terraform initializes

### S3 backend and AWS provider

Bootstrap always uses Terraform's implicit [local backend](https://developer.hashicorp.com/terraform/language/backend/local). Its authoritative state stays on the designated operator's encrypted disk. Use one operator and one controlled working directory. Keep a separately encrypted, access-controlled backup outside the repository. A fresh clone has no copy of that state and must never be treated as a new installation.

Only preview and production use remote state. The [S3 backend](https://developer.hashicorp.com/terraform/language/backend/s3) stores state and coordinates writers. Terraform initializes it before evaluating input variables. The `backend.tf` file sets `encrypt = true` and `use_lockfile = true`. Supply literal values for `bucket`, `key`, `region`, and `allowed_account_ids` in `backend.hcl`. Keep credentials and interpolation expressions out of this file. Define the two security settings only in `backend.tf`. Terraform may store the backend configuration in `.terraform/` and saved plans.

The [AWS provider](https://registry.terraform.io/providers/hashicorp/aws/6.75.0/docs) manages resources and queries the caller identity. The `terraform.tfvars` file supplies values for inputs declared in `variables.tf`. The required `aws_account_id` is a quoted string of 12 digits.

The backend and provider resolve credentials independently. Each rejects identities outside its own `allowed_account_ids` list. The lists do not synchronize, select a profile, grant permissions, or guarantee bucket ownership. Verify the bucket owner and destination key separately.

### Version constraints and dependency locks

The root modules use these [version constraints](https://developer.hashicorp.com/terraform/language/expressions/version-constraints).

| Component | Constraint | Accepted versions |
| --- | --- | --- |
| Terraform CLI | `>= 1.15.0` | 1.15.0 or later, including the installed 1.15.2 |
| AWS provider | `~> 6.75.0` | 6.75.0 up to but excluding 6.76.0 |
| Random provider | `~> 3.6` | 3.6.0 up to but excluding 4.0.0 |

The budgets, storage, IAM and secrets modules accept AWS provider versions from 6.75.0 up to but excluding 7.0.0, subject to the root module's narrower constraint. Each inherits the provider configuration and supplies no credentials. The roots declare Random without creating Random resources.

The [dependency lock files](https://developer.hashicorp.com/terraform/language/files/dependency-lock) record provider versions and checksums. State locking is a separate mechanism. Review changes to the lock files and keep them under version control. Review upgrades separately.

### State locations and locking

Use the default workspace for each root. Bootstrap manages the `echoweave-tfstate-{account_id}-{region}` bucket for the two application environments.

| Root module | Backend | Location |
| --- | --- | --- |
| Bootstrap | Local, permanent | `bootstrap/terraform.tfstate` in the designated working directory |
| Preview | S3 | `echoweave/preview/terraform.tfstate` |
| Production | S3, reserved | `echoweave/production/terraform.tfstate` |

The local backend locks the local state file. Copies on other machines cannot share this lock. For S3, Terraform creates a companion `.tflock` object for each operation requiring a lock and removes it when finished. Another writer waits or fails. Never use `-lock=false`. No DynamoDB table is needed.

## Local validation from the repository root

Use a fresh temporary copy even if you already initialized a backend in the checkout. This allowlist excludes private inputs, state, saved plans, backend metadata and provider directories. The CLI can download locked provider packages. All test runs use [mock providers](https://developer.hashicorp.com/terraform/language/tests/mocking) and `command = plan`. No live configuration files or AWS credentials are needed.

```powershell
# From the repository root, stage only Terraform sources, public templates and lock files.
$source = 'infrastructure/terraform'
$review = Join-Path ([IO.Path]::GetTempPath()) ("echoweave-review-" + [guid]::NewGuid())
$files = git ls-files --cached --others --exclude-standard -- $source
if ($LASTEXITCODE) { throw 'Could not enumerate Terraform sources' }
foreach ($file in $files) {
    if ($file -notmatch '(\.tf|\.tftest\.hcl|/\.terraform\.lock\.hcl|/backend\.hcl\.example|/backend\.tf\.example)$') { continue }
    $target = Join-Path $review $file.Substring($source.Length + 1)
    New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
    Copy-Item -LiteralPath $file -Destination $target
}
terraform "-chdir=$review" fmt -check -recursive
if ($LASTEXITCODE) { throw 'Invalid Terraform formatting' }
foreach ($root in 'bootstrap', 'environments/preview', 'environments/production') {
    $path = Join-Path $review $root
    terraform "-chdir=$path" init -backend=false -input=false -lockfile=readonly
    if ($LASTEXITCODE) { throw "Initialization failed in $root" }
    terraform "-chdir=$path" validate
    if ($LASTEXITCODE) { throw "Validation failed in $root" }
    terraform "-chdir=$path" test
    if ($LASTEXITCODE) { throw "Tests failed in $root" }
}
git diff --check
```

The copy is disposable. Verify its location before discarding it. Do not use the copy to manage any deployed resources.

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

### 2. Establish or maintain local bootstrap state

For an existing bucket, locate the authoritative state and latest verified backup before continuing. Stop if either is missing or if the local directory points to another backend. The commands below are for the first creation only, with exclusive access to encrypted storage.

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
# Verify the six managed resource addresses and keep a fresh backup after each change.
$resources = @(terraform state list | Where-Object { $_ -like 'aws_s3_*' })
if ($LASTEXITCODE -or $resources.Count -ne 6) { throw 'Check local bootstrap state' }
$backup = Read-Host 'New backup file path on separate encrypted storage outside the repository'
if (Test-Path -LiteralPath $backup) { throw 'Choose a new destination' }
Copy-Item -LiteralPath terraform.tfstate -Destination $backup
if ((Get-FileHash terraform.tfstate).Hash -ne (Get-FileHash -LiteralPath $backup).Hash) { throw 'Backup mismatch' }
```

Verify the bucket owner, Region, versioning, encryption and public access protections. Allow S3 versioning to propagate before initializing an environment. The bootstrap directory remains the only working copy for state bucket administration. Do not add a remote backend to it.

### 3. Configure preview after verifying the state bucket

The backend, budget and media bucket already exist for this project. Skip file creation and initial setup for an initialized preview. Preserve private settings and add only `amplify_app_name` using the verified Gen 3 app name. Review the [IAM validation procedure](iam.md#validate-a-future-saved-plan) before any separately authorized provisioning.

```powershell
# Switch to the root module that owns the account budget.
Set-Location "$tf/environments/preview"
# Verify the identity again before using a different state key.
aws sts get-caller-identity --profile echoweave
# Preserve both files and the existing remote backend. Stop if either file is missing.
if (!(Test-Path -LiteralPath backend.hcl) -or !(Test-Path -LiteralPath terraform.tfvars)) {
    throw 'Locate the verified preview configuration before proceeding'
}
# Verify the expected preview key and account privately. Set only amplify_app_name in terraform.tfvars.
# Install the new local module using the existing backend configuration and locked providers.
terraform init -backend-config=backend.hcl -input=false -lockfile=readonly
if ($LASTEXITCODE) { throw 'Stop and investigate the existing backend' }
# Validate the module and its types.
terraform validate
# Relative to phase 9.2, expect only secret metadata and one dedicated inline policy.
# If the four roles and four baseline policies are still pending, review them separately.
# Stop on duplicate budgets or unexpected changes to existing infrastructure.
terraform plan -out=preview.tfplan
```

Stop here. Inspect the plan privately. Review the [baseline IAM policies](iam.md#validate-a-future-saved-plan) and the [new secret policy](secrets-management.md#who-can-read-the-key) separately with Access Analyzer. Stop if any policy remains unresolved. Obtain separate approval for the exact saved plan before continuing.

```powershell
# Proceed ONLY with explicit approval for the reviewed preview plan.
terraform apply preview.tfplan
# Verify IAM and secret metadata and the unchanged budget and storage resources against the approved plan.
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
| S3 backend for each application environment | Restrict `s3:ListBucket` to the required prefix. Grant `s3:GetObject` and `s3:PutObject` on that root's state and lock objects. Only the lock requires `s3:DeleteObject`. Exclude state deletion and access to other keys. |
| Preview operator | In addition to backend access, grant `budgets:ViewBudget`, `budgets:ModifyBudget`, `budgets:ListTagsForResource`, `budgets:TagResource`, and `budgets:UntagResource` on the budget. Review `billing:GetBillingViewData` for the applicable billing view. ModifyBudget covers deletion, so separate read access from execution permissions. Exclude budget actions and PassRole. Review [media bucket administration](storage.md) separately. |
| Reviewer and recovery operator | Use `access-analyzer:ValidatePolicy` for review. For separate recovery access, allow `s3:ListBucketVersions`, `s3:GetObjectVersion`, and write access to the affected key. Do not allow version deletion. |

Treat this list as guidance. Review the [S3 operations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-with-s3-policy-actions.html), [Budgets permissions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_budgets.html), and [S3 security controls](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html) before granting access. Use federation, MFA, and temporary credentials with roles separate from the [application execution roles](architecture.md).


### Recover local bootstrap state

Stop all operators. Preserve the current file securely, verify the backup's integrity, account, bucket, lineage and serial, and obtain recovery authorization. Restore the verified copy to the designated local directory, then reconcile resource addresses and actual infrastructure before resuming. Never initialize a replacement bucket to recover a missing state file.

### Recover remote environment state

1. Stop writers and CI. Verify the account, bucket, key, and lock owner. Wait for active operations to finish. Only consider the [unlock procedure](https://developer.hashicorp.com/terraform/language/state/locking) for your own confirmed orphaned lock, with the exact lock ID and authorization. Never delete a lock without investigating it.
2. Keep an encrypted copy of the current state and record its version. Identify the latest intact version of that key in S3. Compare the lineage, serial number, and resources privately.
3. With authorization, [copy the selected version to the same key](https://docs.aws.amazon.com/AmazonS3/latest/userguide/RestoringPreviousVersions.html) to create a new version while preserving the history. Do not restore the lock. If the entire bucket is gone, its internal versioning cannot recover it. Use an independent backup and a reviewed reconstruction procedure.
4. Check `terraform state list`, compare the inventory, and review an authorized refresh-only plan before resuming operations. Do not apply changes automatically. Restoring old state does not roll back infrastructure changes or restore the Amplify database.
