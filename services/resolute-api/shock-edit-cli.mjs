/** The operator's edit of a Shock Gauge edition (owner, Dec 10: Claude at HQ, with no owner login, must be able to fix the day's edition
 * quickly), run as a one-shot job on the Shock Gauge job service (it already holds RESOLUTE_RIZEL_DB_URL; no new secret):
 *
 *   RESOLUTE_SHOCK_EDIT='{"day":"2026-12-10","edits":[{"id":"<story id>","title":"FOMCで0.25%利上げ","summary":"…","rizel":{"ja":"…","en":"…"},"stars":4},
 *     {"id":"<other id>","delete":true}],"order":["<id>","<id>"]}' node services/resolute-api/shock-edit-cli.mjs
 *
 * {"day":"2026-12-10","list":true} lists the day's stories (place, id, ★, source URL). A story may be named by its place: {"at":1}.
 * Dry run by default (checks the edit and prints which fields of which stories would change); RESOLUTE_SHOCK_EDIT_APPLY=apply saves it.
 * The edit goes through the owner's checks, is saved compare-and-set on the day's revision, audited (resolute.shock_edit_audit) and, when
 * the day is already published, republished at once. Output: one JSON line of codes, ids and field names only (never the texts). */
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {resoluteDatabaseConfig} from '../../lib/resolute/database-config.ts';
import {operatorEdit} from './shock-edit.mjs';

export function readEditSpec(raw){
 let v;try{v=JSON.parse(String(raw??''));}catch{throw Error('EDIT_SPEC_UNREADABLE');}
 if(!v||typeof v!=='object'||typeof v.day!=='string')throw Error('EDIT_SPEC_UNREADABLE');
 return {day:v.day,edits:Array.isArray(v.edits)?v.edits:[],order:Array.isArray(v.order)?v.order:null,list:v.list===true};
}
export async function main(env=process.env,{makePool=config=>new pg.Pool({...config,max:1}),log=line=>console.log(line)}={}){
 const spec=readEditSpec(env.RESOLUTE_SHOCK_EDIT);
 const config=resoluteDatabaseConfig(env.RESOLUTE_RIZEL_DB_URL);
 if(new URL(config.connectionString).username!=='resolute_rizel_writer')throw Error('SCOPE');
 const pool=makePool(config);
 try{return await operatorEdit({pool,...spec,dryRun:env.RESOLUTE_SHOCK_EDIT_APPLY!=='apply',listOnly:spec.list,log});}
 finally{await pool.end?.().catch(()=>{});}
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
 main().then(r=>console.log(JSON.stringify({event:'RIZEL_SHOCK_OPERATOR_EDIT_RESULT',...r})),e=>{console.log(JSON.stringify({event:'RIZEL_SHOCK_OPERATOR_EDIT_RESULT',state:'failed',code:typeof e?.message==='string'&&/^[A-Z_]{3,40}$/.test(e.message)?e.message:'UNLISTED'}));process.exitCode=1;});
}
