import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const code=ts.transpileModule(readFileSync(new URL('../app/research/identity-provider.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function fixture(signedIn,loaded=true) {
 let calls=0;
 const target={exports:{}};
 new Function('require','module','exports',code)(id=>{
  if(id==='react')return {...require('react'),useCallback:fn=>fn,useRef:initial=>({current:initial}),useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useEffect:()=>{}};
  if(id==='@clerk/nextjs')return {ClerkProvider:()=>null,useAuth:()=>({isLoaded:loaded,isSignedIn:signedIn,sessionId:signedIn?'session_fixture':null,getToken:async()=>{calls++;return 'fixture';}})};
  if(id==='@clerk/localizations')return {jaJP:{},enUS:{}};
  if(id==='next/navigation')return {usePathname:()=>'/research/market'};
  if(id==='../resolute/use-diagnosis-session')return {useDiagnosisSessionIdentity:()=>{}};
  if(id==='./use-research-language')return {useResearchLanguage:()=>['ja']};
  if(id==='@/lib/research/member-recovery')return {waitForIdentity:task=>task};
  if(id==='@/lib/clerk-appearance')return {clerkAppearance:{}};
  return require(id);
 },target,target.exports);
 const wrapper=target.exports.default({enabled:true,children:null});
 // ClerkProvider > WordingReady.Provider > IdentitySession
 const session=wrapper.props.children.props.children;
 const refresh=session.type(session.props).props.value;
 return {refresh,calls:()=>calls};
}
test('server signed-out hint does not wait for browser SDK/token startup',async()=>{
 const f=fixture(false);await f.refresh(true);assert.equal(f.calls(),0);
});
test('signed-in sessions still renew and share an in-flight request',async()=>{
 const f=fixture(true);await Promise.all([f.refresh(true),f.refresh(true)]);assert.equal(f.calls(),1);
});
test('unknown identity remains unverified without starting token work',async()=>{
 const f=fixture(undefined,false);await assert.rejects(f.refresh(),/identity-loading/);assert.equal(f.calls(),0);
});
test('the sign-in wording is not part of the first script: loaded beside the page, forms wait for it (speed, Nov 26)',()=>{
 const source=readFileSync(new URL('../app/research/identity-provider.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(source,/^import .*@clerk\/localizations/m);
 assert.match(source,/import\("@clerk\/localizations\/ja-JP"\), import\("@clerk\/localizations\/en-US"\)/);
 for (const file of ['../app/research/account/screen.tsx','../app/research/account/security/screen.tsx','../app/research/write/writer.tsx']) assert.match(readFileSync(new URL(file,import.meta.url),'utf8'),/useIdentityWordingReady\(\)/);
});

test("the sign-in forms wait for their wording at most ten seconds, then show with the default wording (speed review, Nov 26)", () => {
  const source = readFileSync(new URL("../app/research/identity-provider.tsx", import.meta.url), "utf8");
  assert.match(source, /export const WORDING_WAIT_MS = 10_000;/);
  assert.match(source, /setTimeout\(\(\) => setWordingLate\(true\), WORDING_WAIT_MS\)/);
  assert.match(source, /<WordingReady\.Provider value=\{wordingReady \|\| wordingLate\}>/);
});
