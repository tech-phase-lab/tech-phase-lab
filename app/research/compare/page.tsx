import { privatePageRobots } from "@/lib/site-indexing";
import ComparisonScreen from "./screen";
export const metadata = { title: "銘柄比較 | Tech Phase PRO", ...privatePageRobots() };
export default function Page() { return <ComparisonScreen />; }
