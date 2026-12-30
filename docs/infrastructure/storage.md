# Private media storage

The [preview root](../../infrastructure/terraform/environments/preview/main.tf) calls the [storage module](../../infrastructure/terraform/modules/storage/README.md). Production has no media resources. Bootstrap manages a different bucket exclusively for environment state. Juan confirmed the preview bucket and its security controls are provisioned. Phase 9.2 did not query or change them.

Solid edges show Terraform configuration. Dashed edges show the future application workflow. The existing browser code already describes the upload request. Phase 9.2 defines [execution permissions](iam.md). Attaching roles, signing, processing, publication and cleanup still require separate work.

```mermaid
flowchart LR
  P[Preview root] --> S[Storage module]
  S --> B[(Private S3 media bucket)]
  S --> C[Optional PUT CORS]
  S --> L[Optional quarantine expiration]
  B --> Q[quarantine/ prefix]
  B --> V[validated/ prefix]
  B --> D[derived/ prefix]
  L --> Q
  U[Browser] -. Request upload .-> A[Authorized server]
  A -. Short-lived PUT URL .-> U
  U -. Signed upload .-> Q
  Q -. Read once .-> W[Trusted processor]
  W -. Persist checked bytes .-> V
  W -. Generate derivatives .-> D
  W -. Record approved reference .-> DB[(PostgreSQL)]
```

## Bucket controls

The name is `{project}-{environment}-media-{account_id}-{region}`. The module checks the component syntax, length and reserved prefixes against [S3 naming rules](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html). The account and Region come from the same inputs as the inherited provider. Its default tags apply alongside the bucket's `Name` tag. A mock plan cannot establish global availability.

| Terraform resource | Effect |
| --- | --- |
| `aws_s3_bucket.media` | Creates a general purpose bucket with `force_destroy = false`. Terraform will not empty it during removal. |
| `aws_s3_bucket_public_access_block.media` | Blocks and ignores public ACLs, blocks public policies and restricts public buckets. |
| `aws_s3_bucket_ownership_controls.media` | [BucketOwnerEnforced](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ensure-object-ownership.html) disables ACLs and gives the bucket owner ownership of uploaded objects. |
| `aws_s3_bucket_server_side_encryption_configuration.media` | Explicitly sets default SSE-S3 encryption with `AES256`. |
| `aws_s3_bucket_policy.tls` | Denies `s3:*` to every principal when `aws:SecureTransport` is false, covering both the bucket and its objects. It grants no access. |
| `aws_s3_bucket_cors_configuration.upload` | Optional browser rule. Created only for a nonempty origin list. |
| `aws_s3_bucket_lifecycle_configuration.quarantine` | Optional age-based expiration. Created only for an approved positive number of days. |

Prefixes are key conventions. Terraform creates no folder objects. Generate independent opaque identifiers on the server, such as random UUIDs. Exclude usernames, email addresses, capsule titles, original filenames and user-supplied path segments.

| Example key | Future writer | Purpose |
| --- | --- | --- |
| `quarantine/incoming/{upload_id}` | Browser using a server-signed PUT for one key | Untrusted, temporary input |
| `validated/{object_id}` | Processor only | Exact bytes accepted by validation |
| `derived/{object_id}/{derivative_id}` | Processor only | Regenerable output subject to the same access checks |

## Browser uploads

The [contribution editor](../../src/features/contributions/editor.tsx) requests an upload, sends the body with `PUT`, `Content-Type: file.contentType` and `credentials: "omit"`, checks `put.ok` and calls the application to complete the upload. It needs no S3 response headers. The future signer must bind the method, key and content type and return a URL usable with precisely those request headers. Test the actual browser preflight and signed request together before rollout.

The [CORS rule](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html) permits only `PUT` and `Content-Type`. S3 handles preflight. The rule lists no `GET`, `HEAD`, `POST`, `DELETE`, wildcard or exposed header. CORS applies across the bucket and controls browser behavior. The signer and its IAM permissions must independently limit writes to `quarantine/incoming/`.

Use the [commented preview inputs](../../infrastructure/terraform/environments/preview/terraform.tfvars.example). Storage settings remain optional. The [execution roles](iam.md) require a separate Gen 3 app name.

- `media_allowed_origins = []` omits the rule. Use exact lowercase HTTPS DNS origins, with no user information, path, trailing slash, query or fragment. Use the browser's serialized origin, omitting default ports. Explicit ports must be between 1 and 65535.
- Preview alone accepts HTTP or HTTPS for `localhost`, `invite.localhost`, `127.0.0.1` and `[::1]`. [Local origin handling](../../src/server/http/response.ts) informs this list. The S3 URL itself must always use HTTPS.
- `media_cors_max_age_seconds = 300` controls successful preflight caching. URL validity and retention are independent settings.

## Future promotion of verified bytes

A [presigned URL](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) is a bearer credential. It can be replayed until it expires and another PUT can replace the same key. A completion callback, a reported MIME type or a successful metadata lookup cannot establish which bytes are safe.

1. Verify the caller's session, membership, upload limits and authorization. Register a pending upload bound to the author, capsule, declared type, size, unique key and deadline. Issue a short-lived PUT URL for that quarantine key only. Never log the URL.
2. Claim the pending job idempotently. Read the object once into a bounded private buffer or protected temporary file. Reject excess bytes while reading. Inspect the actual format and measured size against the [contract](../../src/contracts/v1.ts) and [database rules](../architecture/database.md). Accept positive sizes up to 5,000,000 bytes for JPEG, PNG or WebP and 2,000,000 bytes for WAV. Check audio encoding and a positive duration of at most 60 seconds. Reject mismatches, invalid media and expired uploads.
3. Compute a digest over that buffer and persist **the same bytes** under a fresh server-only validated key. Use a conditional create to prevent overwrites and verify the stored checksum. Never issue a second unqualified read or copy the latest quarantine object after inspection. Generate derivatives only from accepted bytes.
4. Recheck authorization, expiry and withdrawal before atomically publishing the approved reference in the database. Bind retries to the same job and digest. On failure, keep the object private and reconcile orphaned writes. A replay can only change quarantine. Never promote it again for a terminal job.

## Execution permissions and future integrations

The [preview IAM module](iam.md) implements only the grants below for application workloads. The infrastructure operator is separate. Use temporary credentials, separate environment roles and [least privilege](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html). Verify both the role and the effective [Amplify session permissions](architecture.md#future-integrations-and-permissions) before connecting the existing bucket.

| Principal | Intended scope |
| --- | --- |
| Preview infrastructure operator | Manage the named bucket, tags, public access block, ownership, encryption, policy and opted-in CORS and lifecycle settings. Review provider read requirements separately. Exclude routine object access and bucket deletion. |
| Amplify upload signer | `s3:PutObject` and verification via `s3:GetObject` under `quarantine/incoming/*`. Never mint browser writes to validated or derived keys. |
| Processor | `s3:GetObject` on incoming uploads and `s3:PutObject` on validated keys. Derived writes remain pending. |
| Amplify delivery | `s3:GetObject` on approved validated objects after checking the current access decision. Never serve quarantine. |
| Cleanup worker | `s3:DeleteObject` on authorized, unreferenced keys in this environment. The worker has no listing or read access. |

Keep application identities away from state, IAM administration and bucket configuration. Restrict signing credentials and review any wider grants already present. Evaluate [S3 monitoring](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html), including CloudTrail data events, a separate encrypted access log destination and CloudWatch metrics, with privacy, retention and cost review.

## Retention and removal

New media buckets remain unversioned. [S3 Versioning](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html) could pin a source version and help recover overwrites, but it would retain older private bytes, increase storage costs and require deletion of each version and delete marker. The single-read design avoids relying on versioning. There is no versioning resource to detect or reverse out-of-band enablement. Verify this assumption before use. State bucket versioning is independent.

`quarantine_expiration_days = null` disables expiration. Until a retention period is approved, abandoned uploads can accumulate indefinitely. Review existing objects before enabling a rule because [S3 Lifecycle expiration](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html) can also affect older objects and runs asynchronously. Allow time for processing and retries. No automatic expiration applies to `validated/` or `derived/`.

On withdrawal, immediately block new signatures and publication, invalidate pending jobs, check remaining authorized references and remove unreferenced originals and derivatives. Account for outstanding URLs, retries and late PUTs. Reconcile quarantine again after signatures expire. Verify removal without logging private content. Lifecycle alone cannot implement withdrawal.

For decommissioning, stop traffic and signing, drain jobs, wait for outstanding URLs, review retention obligations and inventory all keys. Obtain explicit approval before deleting data. Verify the bucket is empty, review any unexpected versions and remove only the approved resources. `force_destroy = false` does not protect individual objects or prevent deletion of an empty bucket. Consider retaining the empty bucket to prevent name reuse.

## Cost and local review

At illustrative [S3 Standard rates](https://aws.amazon.com/s3/pricing/) in `us-east-1`, 1 GB-month plus 1,000 PUT and 1,000 GET requests costs about USD 0.0284 (`0.023 + 0.005 + 0.0004`). See the [AWS rate example](https://docs.aws.amazon.com/solutions/latest/automated-security-response-on-aws/cost.html) and [capsule model](costs.md). Count quarantine, validated copies, derivatives, retries and processing requests in the totals. This example excludes transfer, monitoring, compute, taxes and credits.

Run the [isolated PowerShell checks](terraform-guide.md#local-validation-from-the-repository-root). Inspect the [mock test evidence](../evidence/terraform-storage.md) before requesting a separate deployment review.
