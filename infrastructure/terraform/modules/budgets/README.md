# Monthly account budget

[Preview](../../environments/preview/main.tf) is the sole owner of the budget. The budget has no project, Region, service, or tag filters. Even with the `Environment=preview` tag, it includes production costs and spending by other projects within the account's billing scope. Before applying the configuration, verify the billing view and check whether you are using an AWS Organizations management account.

## Inputs and privacy

The module inherits the AWS provider configuration from its root module.

| Input | Purpose |
| --- | --- |
| `name` | Identifies the budget. |
| `amount_usd` | Sets the monthly cost budget in USD. |
| `actual_thresholds_usd` | Accepts one to four distinct positive amounts with up to two decimal places. Each threshold must be at or below the budget amount. |
| `emails` | Accepts one to ten unique recipients. Validation checks the email address format only. It cannot confirm delivery. |

Use a team distribution list. Recipient addresses appear in plans and state even though `outputs.tf` exposes only `name`. Restrict access to terminals, backups, and previous state versions as well.

## Notifications

The default configuration sends email when actual costs **exceed** USD 5, 10, or 15 and when forecasted monthly costs exceed USD 15. The forecast threshold tracks the configured budget amount. With `GREATER_THAN`, reaching the threshold exactly does not trigger an alert.

[CreateBudget](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_CreateBudget.html) documents a limit of five notifications at creation time. Although [Notification](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_Notification.html) describes up to ten, the module allows up to four actual cost alerts and one forecast alert so that all notifications fit in the creation request. Both types use `ABSOLUTE_VALUE`.

The budget excludes [credits, refunds, and discounts](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_CostTypes.html) and uses unblended, unamortized costs. Other cost types retain the defaults from [AWS provider 6.75.0](https://registry.terraform.io/providers/hashicorp/aws/6.75.0/docs/resources/budgets_budget). Use this budget to track spending before credits and discounts. The amount can differ from the net invoice.

Notifications can arrive late. Forecasts [may require about five weeks of usage history](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html). The module does not suspend services, configure SNS, apply service control policies, or create budget actions. Check spending during the hackathon even if no email arrives.

## Tests

Run [preview/tests/budgets.tftest.hcl](../../environments/preview/tests/budgets.tftest.hcl) from the preview root module. The budget module does not configure its own provider.
