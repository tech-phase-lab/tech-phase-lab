"use client";
import {useEffect,useState} from 'react';

/** The story 今日やること's 「★○のニュースを読む」 links to (?story=<id>): '' when there is none (owner, member-audit-1208 AD06). */
export function linkedStoryId():string{
 try{const id=typeof window==='undefined'?null:new URLSearchParams(window.location.search).get('story');return id&&id.length<=200?id:'';}catch{return '';}
}
/** How long the linked story stays highlighted after it is opened. */
export const STORY_FLASH_MS=2400;
/** Brings the linked story into view and highlights it briefly once it is on the page (`present`). The element carries
 * data-story-id; the highlight is the returned flag (the caller sets data-linked on it). */
export function useStoryFlash(id:string,present:boolean):boolean{
 const [done,setDone]=useState(false);
 useEffect(()=>{
  if(!id||!present)return;
  const reduce=typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const frame=requestAnimationFrame(()=>{try{document.querySelector(`[data-story-id="${CSS.escape(id)}"]`)?.scrollIntoView({block:'start',behavior:reduce?'auto':'smooth'});}catch{/* no scroll */}});
  const timer=setTimeout(()=>setDone(true),STORY_FLASH_MS);
  return()=>{cancelAnimationFrame(frame);clearTimeout(timer);};
 },[id,present]);
 return !!id&&present&&!done;
}
