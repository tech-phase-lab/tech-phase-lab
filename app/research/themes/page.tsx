import { privatePageRobots } from "@/lib/site-indexing";
import ThemeRankingScreen from "./screen";
export const metadata = { title: "テーマランキング | Tech Phase PRO", ...privatePageRobots() };
export default function Page() { return <ThemeRankingScreen />; }
