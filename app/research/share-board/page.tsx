import { loadShareBoardView } from "@/lib/research/share-board-server";
import { ABOVE_CARD, CARD_HEIGHT, CARD_WIDTH } from "@/lib/research/share-board";
import ShareBoardScreen from "./screen";

export const dynamic = "force-dynamic";

/** How long the page waits for the shared copy before it opens without it (the screen then asks the API). */
const INITIAL_WAIT_MS = 700;
/** The card keeps its 368 × 556 shape (owner pack share-board-2-1201 §2); this sets its scale before the first paint, and again on resize,
 * so a 360-wide phone never sees the full-size card overflow (the same rule as lib/research/share-board.ts shareScale). */
const scaleBoot = `(function(){function s(){var w=innerWidth,h=innerHeight,f=Math.min((w-16)/${CARD_WIDTH},(h-16)/${CARD_HEIGHT + ABOVE_CARD}),v=Math.max(.5,w>=700?Math.min(460/${CARD_WIDTH},f):Math.min(1,(w-16)/${CARD_WIDTH}));var t=document.getElementById('sb-scale');if(!t){t=document.createElement('style');t.id='sb-scale';document.head.appendChild(t);}t.textContent=':root{--sb-scale:'+v+'}';}s();addEventListener('resize',s);})();`;

/** シェアボード (owner packs share-board-1201 and share-board-2-1201; FREE, signed-out visitors included, no PRO mark). The server draws the
 * cards from the shared snapshots (lib/research/share-board-server.ts; never the provider) straight into the first HTML. */
export default async function ShareBoardPage() {
  const initial = await Promise.race([loadShareBoardView().catch(() => null), new Promise<null>(resolve => setTimeout(() => resolve(null), INITIAL_WAIT_MS))]);
  return <><script dangerouslySetInnerHTML={{ __html: scaleBoot }} /><ShareBoardScreen initial={initial} /></>;
}
