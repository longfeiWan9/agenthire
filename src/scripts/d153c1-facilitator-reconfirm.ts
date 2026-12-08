import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { reconfirmBaseSepoliaFacilitator } from "../payment/autonomous/facilitator-reconfirm.ts";

async function main(): Promise<void> {
  const result = await reconfirmBaseSepoliaFacilitator();
  const outDir = join(process.cwd(), "docs/day15/evidence/d153c1");
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, "facilitator-reconfirm.json");
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    wrote: path,
    candidateId: result.provisionalCandidateId,
    endpoint: result.provisionalEndpoint,
    settlementProven: result.settlementProven,
    reachable: result.candidate?.reachable ?? false,
    httpStatus: result.candidate?.httpStatus ?? null,
    erc7710Present: result.candidate?.erc7710Present ?? false,
    matchesSdkProd: result.candidate?.matchesSdkProd ?? null,
    matchesSdkDev: result.candidate?.matchesSdkDev ?? null,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
