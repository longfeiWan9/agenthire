import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

type Params = Promise<{ categoryId: string }>;

/** Category shelves redirect into Discover with a category filter. */
export default async function CategoryRedirectPage({
  params,
}: {
  readonly params: Params;
}) {
  const { categoryId } = await params;
  const decoded = decodeURIComponent(categoryId);
  redirect(`/?category=${encodeURIComponent(decoded)}`);
}
