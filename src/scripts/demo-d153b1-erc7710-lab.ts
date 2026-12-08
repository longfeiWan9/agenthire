/**
 * D15.3-B1 — Offline ERC-7710 lab demo (local Anvil only).
 * NO_PUBLIC_DEPLOY / NO_REAL_PAYMENT / NO_PUSH.
 */

import {
  LAB_AGGREGATE_CEILING_ATOMIC,
  LAB_HIRE1_AMOUNT_ATOMIC,
  LAB_HIRE2_AMOUNT_ATOMIC,
  LAB_HIRE3_AMOUNT_ATOMIC,
  LAB_MODE,
  LAB_SELLER_LABEL,
  attemptLabHire,
  bootstrapErc7710LabEnvironment,
  createPeriodicParentPermission,
  readTokenBalance,
  stopLabAnvil,
} from "../payment/erc7710-lab/index.ts";

async function main(): Promise<void> {
  console.log("=== D15.3-B1 Offline ERC-7710 Lab Demo ===");
  console.log(LAB_MODE);
  console.log("fixture:", LAB_SELLER_LABEL);
  console.log(
    "budget:",
    `aggregate=${LAB_AGGREGATE_CEILING_ATOMIC} perPay<=2000 hires=${LAB_HIRE1_AMOUNT_ATOMIC}/${LAB_HIRE2_AMOUNT_ATOMIC}/${LAB_HIRE3_AMOUNT_ATOMIC}`,
  );

  const handles = await bootstrapErc7710LabEnvironment({ port: 8790 });
  try {
    console.log("DelegationManager:", handles.environment.DelegationManager);
    console.log(
      "ERC20PeriodTransferEnforcer:",
      handles.environment.caveatEnforcers.ERC20PeriodTransferEnforcer,
    );
    console.log("smartAccount:", handles.smartAccountAddress);
    console.log("token:", handles.token);

    const parent = await createPeriodicParentPermission(handles);
    console.log("parent enforcer:", parent.enforcer, "ceiling:", parent.periodAmount.toString());

    const h1 = await attemptLabHire({
      handles,
      parent,
      amountAtomic: LAB_HIRE1_AMOUNT_ATOMIC,
      hireId: "demo-1",
    });
    console.log("hire1", h1.ok ? "PASS" : `FAIL ${"reason" in h1 ? h1.reason : ""}`, h1.ok ? h1.settle.txHash : "");

    const h2 = await attemptLabHire({
      handles,
      parent,
      amountAtomic: LAB_HIRE2_AMOUNT_ATOMIC,
      hireId: "demo-2",
    });
    console.log("hire2", h2.ok ? "PASS" : `FAIL ${"reason" in h2 ? h2.reason : ""}`, h2.ok ? h2.settle.txHash : "");

    const h3 = await attemptLabHire({
      handles,
      parent,
      amountAtomic: LAB_HIRE3_AMOUNT_ATOMIC,
      hireId: "demo-3",
    });
    console.log(
      "hire3",
      h3.ok ? "UNEXPECTED PASS" : "FAIL (expected)",
      !h3.ok ? h3.enforcingContractOrCheck : "",
    );

    console.log("payTo balance:", (await readTokenBalance(handles, handles.payTo)).toString());
  } finally {
    await stopLabAnvil(handles.anvil);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
