import { privatePageRobots } from "@/lib/site-indexing";
import DeliveryScreen from "./screen";
export const dynamic = "force-dynamic";
// Search indexing switch (lib/site-indexing.ts): nothing is added while SITE_INDEXING is off; noindex once it is on.
export const metadata = { ...privatePageRobots() };
export default function Page() { return <DeliveryScreen />; }
