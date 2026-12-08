"use client";
import { createContext, useContext } from "react";

/** True once the identity SDK has loaded with no session in this browser (app/resolute/identity.tsx). Speed audit, Dec 8: a signed-out
 * visitor waited ~10 s (three 401 retries 1.2 s, 2.4 s and 3.6 s apart) for 「RESOLUTEを使うにはログインしてください」; the retries are for
 * a sign-in cookie that is still refreshing, which cannot be the case when there is no session at all. Without the provider: false. */
const SignedOut = createContext(false);
export const SignedOutProvider = SignedOut.Provider;
export const useKnownSignedOut = () => useContext(SignedOut);
