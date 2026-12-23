import { cookies } from "next/headers";
import { isTimeZone } from "@/lib/when";

/** The zone the person is looking from, or UTC on their very first visit. src/ui/clock.tsx saves it. */
export async function viewerTimeZone(): Promise<string> {
  const saved = decodeURIComponent((await cookies()).get("tz")?.value ?? "");
  return isTimeZone(saved) ? saved : "UTC";
}
