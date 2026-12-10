import { redirect } from "next/navigation";

/** Alias for Payment Policies — canonical route remains /spending-policies. */
export default function PaymentPoliciesAliasPage() {
  redirect("/spending-policies");
}
