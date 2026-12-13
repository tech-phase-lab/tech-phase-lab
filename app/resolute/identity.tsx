"use client";
import type { ThermometerSnapshot } from "@/lib/resolute/thermometer-view";
import { useAuth } from "@clerk/nextjs";
import { useDiagnosisSessionIdentity } from "./use-diagnosis-session";
import HomeScreen from "./home/screen";
import DiagnosisScreen from "./screen";
import SimulationScreen from "./simulation/screen";
import NotificationScreen from "./notifications-screen";
import TaxScreen from "./tax/screen";
import ThermometerScreen from "./thermometer/screen";
import NotebookScreen from "./notebook/screen";
import WallScreen from "./wall/screen";
import TonightScreen from "./tonight/screen";
import NewsScreen from "./news/screen";
import { lastViewSession, viewSession } from "@/lib/resolute/view-memory";
import { SignedOutProvider } from "./identity-state";
function Screens({ simulation=false, notification, extra, thermometerSnapshot }: {thermometerSnapshot?:ThermometerSnapshot;simulation?:boolean;notification?:"alerts"|"morning";extra?:"home"|"tax"|"thermometer"|"notebook"|"wall"|"tonight"|"news"}) {
 const {isLoaded,sessionId:loadedSession}=useAuth();
 useDiagnosisSessionIdentity(isLoaded,loadedSession);
 // A new sign-in (or sign-out) forgets what the previous one was shown. Until sign-in has loaded on this page, the
 // session this tab already knows keeps the screen in place, so it is not built twice when loading finishes (owner, Nov 17).
 const known=lastViewSession();
 if(isLoaded) viewSession(loadedSession ?? null);
 const sessionId=isLoaded ? loadedSession : known;
 if(extra==="home")return <HomeScreen snapshot={thermometerSnapshot} key={sessionId ?? "signed-out"} identityReady={isLoaded}/>;
 if(extra==="wall")return <WallScreen key={sessionId ?? "signed-out"} identityReady={isLoaded}/>;
 if(extra==="tonight")return <TonightScreen key={sessionId ?? "signed-out"} identityReady={isLoaded} snapshot={thermometerSnapshot}/>;
 if(extra==="news")return <NewsScreen key={sessionId ?? "signed-out"} identityReady={isLoaded} snapshot={thermometerSnapshot}/>;
 // Session replacement discards all private answers and in-flight writes.
 if(extra==="notebook")return <NotebookScreen key={sessionId ?? "signed-out"} identityReady={isLoaded}/>;
 if(extra==="tax")return <TaxScreen key={sessionId ?? "signed-out"} identityReady={isLoaded}/>;
 if(extra==="thermometer")return <ThermometerScreen snapshot={thermometerSnapshot} key={sessionId ?? "signed-out"} identityReady={isLoaded}/>;
 if(notification)return <NotificationScreen key={sessionId ?? "signed-out"} identityReady={isLoaded} mode={notification}/>;
 return simulation ? <SimulationScreen key={sessionId ?? "signed-out"} identityReady={isLoaded} /> :
 <DiagnosisScreen key={sessionId ?? "signed-out"} identityReady={isLoaded} draftSession={sessionId ?? undefined} />;
}
/** The screens, told when the identity SDK has loaded with no session (identity-state.ts: no 401 retries for a signed-out visitor).
 * `visitor` (server-identity.tsx): the server saw no session cookie at all, so the same is known before the SDK has loaded and the
 * signed-out card is drawn in the first HTML. */
export default function ResoluteIdentity({visitor=false,...props}: {visitor?:boolean;thermometerSnapshot?:ThermometerSnapshot;simulation?:boolean;notification?:"alerts"|"morning";extra?:"home"|"tax"|"thermometer"|"notebook"|"wall"|"tonight"|"news"}) {
 const {isLoaded,sessionId}=useAuth();
 return <SignedOutProvider value={isLoaded ? !sessionId : visitor}><Screens {...props}/></SignedOutProvider>;
}
