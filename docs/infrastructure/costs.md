# EchoWeave cost estimates

Monthly estimates in USD for `us-east-1` as of December 29, 2026. The estimates use public prices and do not rely on account billing data.

**Phases 8.1 and 8.2 cover only S3 state storage and a budget.** Local validation incurs no charges for these resources. Once provisioned, the two resources would cost approximately USD 0.00288 per month under the state storage assumptions below. The other rows estimate future application costs.

## Rates, assumptions, and calculations

`N` is the number of new capsules. The model covers the first month in one active environment with no existing media. It assumes a full month of storage for each object. A representative capsule contains two 30-second audio clips, two photos, and text. The media account for 0.006 billable GB, four writes, and ten reads per capsule. Audio duration and token counts are estimates to verify with Jhon once measurements are available.

| Service and source | Monthly cost in USD before credits and free tier allowances |
| --- | --- |
| [Amplify Gen 3 Basic](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html) | USD 0 within the plan limits described below. |
| [S3 Standard](https://aws.amazon.com/s3/pricing/) · [AWS reference rates](https://docs.aws.amazon.com/solutions/latest/automated-security-response-on-aws/cost.html) | The first 50 TB cost USD 0.023 per GB-month. State, including versions and lock files, costs `0.1 × 0.023 + 100 × 0.005/1000 + 200 × 0.0004/1000`. Media costs `N × (0.006 × 0.023 + 4 × 0.005/1000 + 10 × 0.0004/1000)`. The two request rates cover PUT/LIST and GET, respectively. |
| [On-demand Lambda on x86](https://aws.amazon.com/lambda/pricing/) | Four invocations per capsule, each using 512 MiB for 3 seconds. `N × (4 × 0.20/1000000 + 4 × 0.5 × 3 × 0.0000166667)`. |
| [Secrets Manager](https://aws.amazon.com/secrets-manager/pricing/) | One secret and two API calls per capsule. `0.40 + 2 × N × 0.05/10000`. |
| [Amazon Transcribe synchronous transcription](https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-transcribe-sync-api/) · [TranscribeAudio API](https://docs.aws.amazon.com/transcribe/latest/APIReference/API_TranscribeAudio.html) | Per-second billing without PII redaction. `N × 2 × 30/60 × 0.007`. Recalculate before switching to streaming or batch jobs. |
| [Amazon Bedrock](https://aws.amazon.com/bedrock/pricing/) · [Nova Lite v1 rates per million tokens](https://aws.amazon.com/blogs/machine-learning/prompting-for-the-best-price-performance/) | On-demand text inference with a total of 6,000 input tokens and 1,500 output tokens per capsule. `N × (6000 × 0.06 + 1500 × 0.24)/1000000`. Verify the model and Region before enabling inference. |
| [CloudWatch Logs Standard](https://aws.amazon.com/cloudwatch/pricing/) | Each capsule generates 0.0002 GB of ingested logs and 0.0001 GB-months of compressed storage. `N × (0.0002 × 0.50 + 0.0001 × 0.03)`. |
| [AWS Budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/) | USD 0 for monitoring and notifications. No actions or scheduled reports. |

| Monthly cost in USD | 25 capsules | 100 capsules | 500 capsules |
| --- | ---: | ---: | ---: |
| Basic and Budgets | 0 | 0 | 0 |
| State | 0.00288 | 0.00288 | 0.00288 |
| Media | 0.00405 | 0.01620 | 0.08100 |
| Lambda | 0.00252 | 0.01008 | 0.05040 |
| Secrets Manager | 0.40025 | 0.40100 | 0.40500 |
| TranscribeAudio | 0.17500 | 0.70000 | 3.50000 |
| Nova Lite | 0.01800 | 0.07200 | 0.36000 |
| CloudWatch | 0.00258 | 0.01030 | 0.05150 |
| **Gross total, rounded after summing** | **0.61** | **1.21** | **4.45** |
| Total if free tier allowances cover all Lambda and Logs usage | 0.60 | 1.19 | 4.35 |

## Factors that can change the bill

- **Amplify Basic** costs USD 0 per account. The account shares 5 vCPU-hours and 400 GB-hours of compute, including builds, across Regions. Shared allowances also include one million CDN requests, 100 GB of data transfer, and 2 GB-months of database storage with a maximum of 1 GB-month per branch. Basic includes 100 BCU-hours per backend and supports up to 1 BCU, 25 apps, two environments per app, two backends, and ten concurrent branches. It does not include point-in-time recovery.
- **Capacity** depends on more than capsule count. Measure SSR, builds, and BCU-hours. Exhausting compute allowances can pause SSR and block builds. Amplify may pause the backend if it exhausts its compute allowance or a branch reaches 1 GiB of physical storage. Resolve the cause and resume the backend. Upgrading to Pro at USD 20 per month would exceed the budget on its own.
- **Free tier allowances** include one million requests and 400,000 GB-seconds per month for Lambda. CloudWatch shares 5 GB per month across ingestion, storage, and queries. Check eligibility and usage by other projects. The gross total excludes these allowances and assumes no free trials for other services.
- **Promotional credits** can reduce the amount due. The model makes no assumptions about balances, eligibility, or expiration dates. The [budget](../../infrastructure/terraform/modules/budgets/README.md) excludes credits, discounts, and refunds. It still depends on AWS metering and cannot reconstruct list prices for free usage.
- **Audio duration and retention** affect the estimate. At 500 capsules, each additional minute of audio per capsule adds USD 3.50. Retaining another 500 capsules without deletions adds USD 0.069 per month in storage. State versions never expire automatically. Monitor their size and count.
- **Excluded costs** include billable outbound traffic, copies and quarantine storage, retries, support, taxes, another secret per environment, replication, cross-Region transfers, domains, custom metrics, alarms, queries, auditing, and additional KMS keys. Review public pricing when changing the Region or architecture. The account budget includes other projects and never stops spending.
