import { redirect } from "next/navigation";

/** Legacy /assistant alias — Assistant lives inside Hire. */
export default function AssistantAliasPage() {
  redirect(
    process.env.NODE_ENV !== "production"
      ? "/hire?assistant=deterministic"
      : "/hire",
  );
}
