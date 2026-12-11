/** The owner page's RIZEL line settings (owner, Dec 11; services/resolute-api/owner-line.mjs). Pure, browser-safe. */
/** The edition line, if any, and the stories whose own line is not shown. */
export type LineSettings={line:{ja:string;en:string;enBy:string|null}|null;hidden:string[];storyLines?:boolean};
/** A story's choice on the page; show false = 「リゼルの一言を入れる」 unticked: the line is kept but not shown to members. */
export type Choice={stars:number;rizel:string;show?:boolean};
/** The edition line as typed: enEdited = the owner changed the English (kept as typed). */
export type OverallLine={ja:string;en:string;enEdited:boolean};
/** The edition's saved line as the page's fields. */
export const baseOverall=(day:{line?:LineSettings}):OverallLine=>({ja:day.line?.line?.ja??'',en:day.line?.line?.en??'',enEdited:false});
/** The ticked-off stories among the picked ones. */
export const hiddenOf=(order:readonly string[],choice:Record<string,Choice>)=>order.filter(id=>choice[id]?.show===false);
/** True when the line settings differ from the saved ones. */
export function lineChanged(day:{line?:LineSettings},order:readonly string[],choice:Record<string,Choice>,overall:OverallLine):boolean{
 const saved=[...(day.line?.hidden??[])].filter(id=>order.includes(id)).sort().join(),now=[...hiddenOf(order,choice)].sort().join(),base=baseOverall(day);
 return saved!==now||overall.ja.trim()!==base.ja.trim()||overall.enEdited&&overall.en.trim()!==base.en.trim();
}
