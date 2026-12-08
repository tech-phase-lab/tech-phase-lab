import { cookies } from "next/headers";
import type { ComponentProps } from "react";
import { hasSessionCookie } from "@/lib/research/member-first-paint";
import ResoluteIdentity from "./identity";

/** ResoluteIdentity, told whether the browser holds no session at all (cookies only, no identity lookup). A visitor's page is then drawn
 * with its final 「RESOLUTEを使うにはログインしてください」 card in the first HTML instead of 「確認中…」 until the identity SDK has loaded
 * (owner: pages that 「無駄に2,3回切り替わりながら立ち上がる」). Purchase checks are unchanged: the tools still ask the entitlement API. */
export default async function ServerResoluteIdentity(props: Omit<ComponentProps<typeof ResoluteIdentity>, "visitor">) {
  const visitor = !hasSessionCookie((await cookies()).getAll());
  return <ResoluteIdentity {...props} visitor={visitor} />;
}
