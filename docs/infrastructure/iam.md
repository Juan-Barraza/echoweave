# Preview execution roles

The [IAM module](../../infrastructure/terraform/modules/iam/README.md) defines four roles and four baseline inline policies in [preview](../../infrastructure/terraform/environments/preview/main.tf). Each role has its own trust policy. Phase 9.3 adds a separate inline policy at the root granting only the Amplify role `secretsmanager:GetSecretValue` on the exact [invitation signing secret](secrets-management.md) ARN. The module's baseline policies and storage permissions are unchanged. Creating a role does not activate an integration.

## Trust and deployment

```mermaid
flowchart LR
  Operator[Authorized deployment identity] -. Pass only the selected role .-> Gen3[Amplify Gen 3 preview]
  Operator -. Pass one role per function .-> Lambda[Future Lambda functions]
  Gen3 --> Runtime[Amplify runtime]
  Lambda --> Process[Process media]
  Lambda --> Analyze[Analyze capsule]
  Lambda --> Cleanup[Cleanup]
  Runtime --> DB[Preview backend branches]
  Runtime -->|GetSecretValue| Signing[Preview invitation signing secret]
  Runtime -->|PUT and GET| Incoming[quarantine/incoming/]
  Runtime -->|GET| Validated[validated/]
  Process -->|GET| Incoming
  Process -->|PUT| Validated
  Cleanup -->|DELETE| Prefixes[quarantine/ + validated/ + derived/]
  Analyze --> AnalysisLogs[Analysis log streams only]
```

Arrows describe intended permissions after a future deployment. Each role also has write access to its own log streams. No service was connected in this phase.

All role names start with `{project}-{environment}-`. Each trust document allows only `sts:AssumeRole` by the named service. The [Gen 3 trust example](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html) permits an environment pattern. We use `ArnEquals` with one complete environment ARN and `StringEquals` on `aws:SourceAccount`. No other app, account, Region or environment can match.

```text
arn:{partition}:amplifygen3:{region}:{account}:app/{amplify_app_name}/environment/preview
```

Use the exact [Gen 3 app name](https://docs.aws.amazon.com/cli/latest/reference/amplifygen3-api/create-app.html) from the verified environment ARN. Add only `amplify_app_name` to the existing private preview inputs. The [example](../../infrastructure/terraform/environments/preview/terraform.tfvars.example) is illustrative. A display label, repository name or older-generation app ID may identify a different application.

The three [Lambda execution roles](https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html) trust only `lambda.amazonaws.com`. This principal does not identify an individual function. The deployment identity must control which function receives each role. Restrict [iam:PassRole](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_passrole.html) to the intended same-account role ARN and `iam:PassedToService` for the corresponding service. Restrict who can edit function code, deployment settings and execution policies. Grant no role-passing, IAM administration or infrastructure management to workloads.

## Permission matrix

All S3 paths are relative to the single preview media bucket. All object statements require [aws:ResourceAccount](https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazon-s3-policy-keys.html) to equal the provider's allowed account. This also protects against bucket name reuse by another account. Storage inputs are checked against the expected ARN and exact prefixes.

| Role suffix | Backend | `quarantine/incoming/*` | Other `quarantine/*` | `validated/*` | `derived/*` | Logs |
| --- | --- | --- | --- | --- | --- | --- |
| `amplify-runtime` | Connect and database token | PUT, GET | None | GET | None | Own streams |
| `process-media` | None | GET | None | PUT | None | Own streams |
| `analyze-capsule` | None | None | None | None | None | Own streams |
| `cleanup` | None | DELETE | DELETE | DELETE | DELETE | Own streams |

- `amplifygen3:Connect` allows the runtime to reach only `{environment_arn}/branch/*` with a matching `aws:ResourceAccount`. The suffix includes all preview deployment branches. Production uses a different environment ARN.
- `signin:CreateOAuth2Token` allows the database relay's Sign-In token only for `arn:{partition}:signin:*:*:service-principal/amplifygen3.amazonaws.com`. The Region and account wildcards follow the [documented service-principal ARN](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html). Access to a database still requires the restricted Connect grant.
- `s3:PutObject` lets the runtime sign an incoming upload and lets the processor persist accepted bytes under a separate validated key. Never issue a browser signature for validated writes. A future signer must authorize the request, bind its key and content type and return only a short-lived HTTPS PUT URL. Keep AWS credentials server-side.
- `s3:GetObject` lets the runtime check an incoming object and serve approved content after authorization. [HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html) requires this same action. It also permits reading the body. Never expose unvalidated bytes to the browser. Without `s3:ListBucket`, a missing object can return 403. The processor may read only incoming objects.
- `s3:DeleteObject` allows cleanup of known keys under the three prefixes. Verify the caller, withdrawal, active references and key ownership in a trusted service before deleting. The role cannot list the bucket, read objects or determine authorization by itself. Supply approved keys through a trusted job and reconcile retries and outstanding URLs.
- `logs:CreateLogStream` opens a stream and `logs:PutLogEvents` appends events. Both target only `arn:{partition}:logs:{region}:{account}:log-group:{group}:log-stream:*`. The wildcard accommodates generated stream names in a single group. See the [CloudWatch Logs action and resource table](https://docs.aws.amazon.com/service-authorization/latest/reference/list_logs.html).

No statement grants a bare wildcard resource. No role has managed policies, state access, S3 administration, bucket listing, role passing or cross-environment access in these documents. Review effective permissions separately, including external attachments, resource policies, session policies, permission boundaries and organization controls.

## Logging prerequisites

| Workload | Required group |
| --- | --- |
| Amplify server and middleware | `/aws/amplifygen3/{app}/preview/runtime-logs.local` |
| Each future Lambda | `/aws/lambda/{function-name}` with the exact function name equal to its role name |

[Gen 3 runtime logs](https://docs.aws.amazon.com/amplify/latest/userguide/monitoring-runtime-logs.html) use the literal `.local` suffix. No build, database or access log group is covered. Verify group ownership, availability and stream delivery before switching the execution role. Review additional build or cache permissions only if deployment evidence requires them.

[Lambda logging](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs.html) normally includes `logs:CreateLogGroup` for first use. To avoid that grant, the deployment owner must prepare the [function groups](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs-loggroups.html) before invocation. This module creates none. Check group retention, encryption, ingestion and storage costs. Exclude signed URLs, credentials, user data and raw analysis inputs from logs.

## Future Amplify Gen 3 integration

1. Confirm account, Region, app name, environment ARN, backend branches and the runtime group. Review the policy documents below. Inspect dependencies and build scripts first. [Amplify install and build commands](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html) receive the **entire execution role** in both modes, including backend and media permissions. Do not run untrusted preview builds with this role.
2. After separate authorization, assign `execution_roles.amplify_runtime.arn` to preview with the custom execution role setting. This requires deployment-side `iam:PassRole`. Retain `scoped`. Leave production, `amplify.jsonc` and the existing managed backend unchanged.
3. Connect the **existing** same-account media bucket through the [first-party S3 integration](https://docs.aws.amazon.com/amplify/latest/userguide/integrations-first-party.html) for preview only. Preserve Terraform ownership. A scoped session limits runtime access to supported defaults and connected integrations. Without the S3 integration, the inline grants alone cannot enable S3. The integration cannot widen the role's prefix permissions.
4. Inspect the future deployment's `SessionPolicy` and test both permitted and rejected operations. Confirm the database, logging and S3 intersection. Check the [2,048-character limit](https://docs.aws.amazon.com/cli/latest/reference/amplifygen3/create.html). A custom integration supplies configuration and needs `full` mode. Direct Lambda invocation and Secrets Manager reads currently lack a matching first-party integration. Adding IAM grants alone would leave those calls blocked in `scoped`.
5. Keep `scoped`. Reassess available integrations and the application design before any exception. In `full` the runtime receives all role permissions. No mode change is authorized. If assigned, even in scoped mode the role exposes its new secret read permission to install and build scripts.

### Temporary database credentials

[The server database client](../../src/server/db/client.ts) rejects remote `serviceDb()` calls without an explicit provider. The capsule, contribution and invitation repositories currently call it without one. Assigning a role alone cannot fix those calls.

In a later application phase, supply a server-only, refreshable provider using the temporary Gen 3 execution credentials from the SDK default credential chain. Inject it into privileged callers through the existing `AwsCredentialsProvider` interface. Require a session token, handle expiry and fail closed without a provider. Keep loopback mode development-only. Signed Data API requests use `service_role` and bypass RLS. Recheck identity, capsule membership and operation-specific authorization before each privileged RPC. Keep `userDb` on user JWTs and RLS. Never pass role credentials to a browser or store them in environment files.

## Future Lambda integration

Assign the three matching role ARNs from `execution_roles` only after confirming function and group names. Give each function exactly one role. The processor must read once into a bounded buffer, inspect and persist **those same bytes**, following the [promotion design](storage.md#future-promotion-of-verified-bytes). A second read or copy of the latest quarantine object can select different bytes after a replay. Verify checksums without granting broad reads. Derived writes and transcription await an approved design and exact API. The analyzer receives only an authorized input projection and has no Bedrock grant until the exact model or inference profile is reviewed. Cleanup receives authorized keys only.

Keep `lambda:InvokeFunction` disabled until exact qualified ARNs and callers are known. Test isolation and denied operations after deployment. No Lambda function, event source or integration is created here.

## Validate a future saved plan

The script below applies only to the original phase 9.2 plan containing exactly eight IAM creations. It will reject a combined plan or a phase 9.3 increment. For phase 9.3, follow the [separate identity policy review](secrets-management.md#who-can-read-the-key).

**Policy was NOT validated — manual review required before attachment.** Use the [isolated checks](terraform-guide.md#local-validation-from-the-repository-root) now. The following procedure is for Juan only after separate authorization for a real preview plan and AWS validation. It makes eight [IAM Access Analyzer validation requests](https://docs.aws.amazon.com/cli/latest/reference/accessanalyzer/validate-policy.html) and requires `access-analyzer:ValidatePolicy` on the reviewer identity. It attaches nothing.

Run from the initialized preview directory in a private PowerShell session with a verified AWS profile and private, encrypted temporary storage. Review drift and the plan first. Avoid transcripts, debug logs and CI artifacts. The complete plan may include confidential values. The script keeps it in memory, checks the expected eight creations and writes one policy at a time as UTF-8 without a BOM. Close the terminal afterward.

```powershell
$ErrorActionPreference = 'Stop'
$planPath = Read-Host 'Private path to the reviewed preview plan'
$profile = Read-Host 'Authorized AWS profile'
$region = Read-Host 'Verified preview Region'
$plan = terraform show -json $planPath | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$plan) { throw 'Could not read the plan' }
$changes = @($plan.resource_changes | Where-Object {
    $_.mode -eq 'managed' -and ($_.change.actions -join ',') -ne 'no-op'
})
if ($changes.Count -ne 8) { throw 'Expected exactly eight managed changes' }
$keys = 'amplify_runtime','process_media','analyze_capsule','cleanup'
$jobs = foreach ($key in $keys) {
    foreach ($kind in 'aws_iam_role','aws_iam_role_policy') {
        $address = 'module.iam.' + $kind + '.execution["' + $key + '"]'
        $match = @($changes | Where-Object { $_.address -ceq $address })
        if ($match.Count -ne 1 -or ($match[0].change.actions -join ',') -ne 'create') {
            throw "Unexpected plan at $address"
        }
        $after = $match[0].change.after
        $trust = $kind -eq 'aws_iam_role'
        $document = if ($trust) { $after.assume_role_policy } else { $after.policy }
        if ([string]::IsNullOrWhiteSpace($document)) { throw "Unknown policy at $address" }
        $null = $document | ConvertFrom-Json
        [pscustomobject]@{ Address = $address; Trust = $trust; Document = $document }
    }
}
$plan = $null
$changes = $null
$policyPath = [IO.Path]::GetTempFileName()
$findings = 0
try {
    foreach ($job in $jobs) {
        [IO.File]::WriteAllText($policyPath, $job.Document, [Text.UTF8Encoding]::new($false))
        $options = @('--profile', $profile, '--region', $region, '--no-cli-pager',
            '--output', 'json', '--policy-document', "file://$policyPath")
        if ($job.Trust) {
            $options += @('--policy-type', 'RESOURCE_POLICY',
                '--validate-policy-resource-type', 'AWS::IAM::AssumeRolePolicyDocument')
        } else {
            $options += @('--policy-type', 'IDENTITY_POLICY')
        }
        $result = aws accessanalyzer validate-policy @options | ConvertFrom-Json
        if ($LASTEXITCODE -ne 0 -or $null -eq $result.findings) {
            throw "Validation failed for $($job.Address)"
        }
        Write-Output "$($job.Address) findings = $($result.findings.Count)"
        $result.findings | Select-Object findingType, issueCode, findingDetails, learnMoreLink
        $findings += $result.findings.Count
    }
} finally {
    Remove-Item -LiteralPath $policyPath -Force
}
if ($findings -gt 0) { throw 'Review all findings before attachment' }
```

Resolve all findings and repeat validation on the final documents. A clean response cannot establish that a service will supply the expected context, that a log group exists or that deployment and application authorization are correct.
