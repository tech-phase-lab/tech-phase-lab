// A RIZEL line stub that keeps the Dec 10 line rules (shock-rebuild-1210 §7): one line per type, 60–100 characters, a fact of the
// story (its first term), no stock phrase, and each type with its own opening and endings, so the lines of one edition never read
// alike. The tests that are about selection (not about the wording) use it in place of the model.
import {lineTerms} from '../../lib/resolute/shock-redo.ts';
import {SUMMARY_QUESTION} from '../../lib/resolute/risk.ts';

export const STUB_LINES={
 surprise:t=>`見出しより大事な点は少し別の所にあります。${t}で私が重く見るのは市場がまだ値段に入れきれていない中身の方だという事実です。`,
 past:t=>`似た局面は過去にもありましたが今回は前提も規模もまるで違います。${t}をあの時と同じ下げの再来と見るのは早すぎます。`,
 next:t=>`今日の反応だけで話は終わらず物語はまだ途中にあると言える段階です。${t}の本当の意味を決めるのは次の発表で出てくる数字です。`,
 scale:t=>`数字の大きさを実感に直すと見え方がかなり変わってきます。${t}で一晩に変わる中身は見出しの印象よりずっと小さな話です。`,
 who:t=>`同じ業種でも受ける傷の深さは会社ごとに別物です。${t}が一番効くのは利益の薄い会社で稼ぐ大手とは立場が逆と言えるほどです。`,
 feeling:t=>`大きな見出しで手放したくなるのは自然な気持ちでしょう。${t}の一晩の値動きで長い結果まで決まることはないと私は断じます。`,
 cut:t=>`一言で言えば今日の主役は派手な見出しではなく地味な中身の方でした。${t}の本当の論点はそこにあると私ははっきり断言します。`,
 contrarian:t=>`皆が不安を口にする日ほど本当に強い会社の姿がはっきり見えるのです。${t}が話題の今日はその見極めにちょうど向いた一日です。`,
};
/** The story's word the line names (a company or a term of its headline / summary). */
export function stubTerm(article){
 const q=SUMMARY_QUESTION.ja,t=String(article?.ja?.content??'').trim(),summary=t.endsWith(q)?t.slice(0,-q.length).trim():t;
 const terms=lineTerms({title:article?.ja?.title??'',summary,titleEn:article?.en?.title??''}).filter(w=>!/\d/.test(w)&&[...w].length>=2&&[...w].length<=10);
 const w=terms[0]??'この件';
 return [...w].length<6?`${w}の一件`:w;
}
/** The draft stub: the given type's line about the story. */
export const stubDraft=async({article,pattern})=>({ja:STUB_LINES[pattern?.key??'surprise'](stubTerm(article)),en:'A line in English.',by:'ai'});
