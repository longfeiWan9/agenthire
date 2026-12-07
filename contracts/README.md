# AgentHire local spending contracts (D14.2)

LOCAL_ANVIL_ONLY. Not for public deploy.

```bash
forge install foundry-rs/forge-std --no-commit
forge build
forge test --match-contract SpendingPolicyDelegationManagerTest
pnpm demo:d142:vertical-slice
```
