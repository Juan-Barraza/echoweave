# EchoWeave AWS architecture

Bootstrap manages an S3 bucket for environment state and permanently keeps its own state locally. Preview defines an account-wide budget, a separate private media bucket, four execution roles and invitation signing secret metadata. Production declares an S3 backend but has no managed resources. The diagram describes the configuration and future connections in the proposed Region, `us-east-1`. Juan confirmed the state bucket, preview backend, budget and private media bucket are already provisioned. Phase 9.3 did not query live resources or verify deployment status.

```mermaid
flowchart LR
  Juan[Juan using temporary credentials] --> B[Terraform bootstrap]
  B -->|Own state| Local[(Local bootstrap state)]
  B -->|Manages| S[(Private S3 state bucket)]
  P[Terraform preview] -->|Separate state and lock| S
  P --> V[(Private preview media bucket)]
  P --> I[Four preview IAM roles and inline policies]
  P -->|Metadata only| K[Preview invitation signing secret]
  I -->|Amplify role only, GetSecretValue| K
  P --> C[Account-wide AWS budget]
  C -->|Notifications| E[Operations email]
  R[Terraform production] -. Future state .-> S
  subgraph Gen3[Amplify Gen 3 per environment]
    H[Hosting and Next.js SSR] --> A[Auth]
    H --> D[Data API]
    D --> DB[(PostgreSQL 17 with RLS)]
    M[SQL migrations] --> DB
  end
  U[Browser] --> H
  subgraph Future[Future Terraform resources per environment]
    F[Lambda functions for media processing, analysis, and cleanup]
    L[CloudWatch]
    F -. Future validation and promotion .-> V
    F --> L
    F --> T[TranscribeAudio and Bedrock]
  end
  H -. Environment role permissions .-> F
  H -. Future upload signature .-> U
  H -. Future server read pending scoped access .-> K
  U -. Future presigned PUT to quarantine .-> V
```

## Ownership and isolation

| Owner | Responsibilities |
| --- | --- |
| Amplify Gen 3 | `amplify.jsonc`, hosting, content distribution, SSR, environments, deployments, Auth, Data API, PostgreSQL, and migration execution. |
| Terraform | The state bucket, its security settings, the monthly budget, preview media storage, [execution roles](iam.md) and [secret metadata](secrets-management.md). Later phases cover production media, additional roles and policies, functions and observability. |
| Juan | Infrastructure, the modular monolith's API, migrations, security, integration, packaging, and cleanup. Deployments require explicit authorization. |
| Deiver | Authentication UI, invitations, capture, uploads, and the waiting screen. |
| Daniel | The reveal experience and a standalone demo that uses approved material. |
| Jhon | Media processing and AI adapters, transcription, analysis, and the associated tests. |

Terraform leaves Amplify-managed resources under Amplify's control and defines no resources from earlier Amplify generations. RDS, standalone Cognito, servers, containers, API Gateway, NAT, and an additional CloudFront distribution are outside the scope of this design.

Local development still uses `bun run dev` without AWS or Docker. The [local full-stack workflow](../aws/local-development.md) stays the same. The five migrations, the [contract awaiting approval](../equipo/CONTRATO_V1.md), and the [backend architecture](../architecture/backend-architecture.md) remain independent of Terraform.

Resource names follow `echoweave-{environment}-{resource}`. The state and media buckets use `echoweave-tfstate-{account_id}-{region}` and `{project}-{environment}-media-{account_id}-{region}` respectively. Common tags are Project, Environment, ManagedBy, Application, and CostCenter.

Keep the application separate from the state bucket. Scope state access to each root module's object key. Use separate roles, media buckets, database branches, and secret references for each environment. Separate quarantined and validated media by prefix. Tags and distinct keys alone cannot enforce access controls. Use the default Terraform workspace in each root module. If the environments move to separate accounts, review the backend and the single budget for each account before use.

## Private media in preview

The [storage design](storage.md) covers `quarantine/`, `validated/` and `derived/`, including how a processor can promote verified bytes safely. The bucket enforces TLS and disables ACLs. CORS and quarantine expiration require explicit configuration. The [IAM module](iam.md) limits signed uploads to `quarantine/incoming/`. Application signing, processing, deployment and deletion remain pending.

## Future integrations and permissions

The [Amplify Gen 3 permissions guide](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html) and [role permissions modes](https://docs.aws.amazon.com/cli/latest/reference/amplifygen3/create.html) describe the execution role that the CLI creates. It can include `PowerUserAccess`. Use a least-privilege role for each environment. Restrict its trust policy to the AWS account and Amplify environment with `aws:SourceAccount` and `aws:SourceArn`. Never grant `AdministratorAccess` to the runtime. Review dependencies and scripts carefully because installation and build commands receive the role's full permissions even in `scoped` mode.

1. Keep the default `scoped` mode. The session policy limits server code to core operations and connected integrations. It can only restrict permissions the role already has. Stay within the 2,048-character limit. Connect the **existing media bucket** in the same account by name or ARN through the S3 integration and associate it with the correct environment. Terraform retains control of the bucket policy and lifecycle. Limit object access to PUT and verification GET on incoming uploads and GET on validated content. Avoid unrestricted reads, deletion, and state access. Verify the deployment's effective session policy.
2. Before deploying, check whether native integrations cover direct Lambda invocation and Secrets Manager reads. A `custom` integration supplies configuration only, requires `full` mode, and grants no permissions. If `full` is necessary, obtain authorization and replace the broad role before switching modes. The server will receive all of the role's permissions. Grant only the required Amplify permissions for logs, caching, and `amplifygen3:Connect` to the corresponding backend, the necessary media operations, `lambda:InvokeFunction` on the designated aliases, and `secretsmanager:GetSecretValue` on the environment's secret. Pass only references. Exclude infrastructure management, IAM administration, budget access, and secret writes.
3. Assign the separate Lambda execution roles defined for preview. The media function may read incoming uploads and write validated objects. Transcription and Bedrock permissions remain disabled until the API and model or inference profile are confirmed. Cleanup deletes only objects and derivatives in the current environment for authorized withdrawals. Limit log access and retention per function. Verify the exact actions and resources before creating roles. Check the session, membership, and continued authorization before returning approved data projections or short-lived presigned URLs to the browser. Never send `analysisInput` or quarantined content.
4. For privileged operations outside the loopback interface, `src/server/db/client.ts` requires a temporary credentials provider with a session token. Connecting it to the role and verifying server-side authorization remain pending. Keep JWTs and RLS for user queries. Never enable local mode in production.

### Invitation signing key

The [preview root](../../infrastructure/terraform/environments/preview/main.tf) binds the existing Amplify role to the exact ARN of `{project}/preview/invitations/signing-key`. The [secrets module](../../infrastructure/terraform/modules/secrets/README.md) manages metadata only. Initial population requires a separate operator. The Lambda roles have no grant. Scoped sessions currently block direct reads, while builds would inherit the role's read permission.

Local signing still uses `ECHOWEAVE_INVITE_SIGNING_KEY` with 32 bytes encoded as 64 hexadecimal characters. Future server code will use temporary credentials and the configured ARN for a bounded, in-memory lookup. See [initial population, idempotent retries and rotation](secrets-management.md) before connecting Amplify or changing key versions.

Keep secret values out of secret version data sources, `random_password`, `local-exec`, tfvars files, outputs, logs, and `NEXT_PUBLIC_*` variables. Marking an output as sensitive still leaves its value in Terraform state.

### Planned auditing

Evaluate CloudTrail data events, S3 server access logs in a separate encrypted destination, CloudWatch metrics, and alarms for policy changes and access failures. Limit retention and costs. When enabling CloudTrail and CloudWatch Logs, encrypt their destinations with KMS, validate log integrity, and restrict service permissions by source and account where applicable. Omit user content, email addresses, presigned URLs, and tokens from logs.

These phases do not provision auditing services. See [cost estimates](costs.md), [operations and recovery](terraform-guide.md), and [IAM least privilege](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html).
