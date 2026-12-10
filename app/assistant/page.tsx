import { redirect } from "next/navigation";

/** Legacy /assistant alias — Assistant lives inside Hire. */
export default function AssistantAliasPage() {
  redirect("/hire?assistant=deterministic");
}
