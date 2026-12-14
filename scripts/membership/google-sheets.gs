/** @OnlyCurrentDoc */
// Bound to the owner's private Google spreadsheet. No web-app deployment needed.
// Production only (owner, Dec 10): every list is read from https://techphase.app, which uses the production Clerk instance.
// A preview deployment has its own Clerk users and must never feed this sheet.
// Tabs, refreshed about every 15 minutes:
//   会員自動同期           <- /api/research/member/sync              (all registered members)
//   Tech Phase PRO 購入者  <- /api/research/member/buyers/pro        (PRO contracts: card / PayPal)
//   RESOLUTE 購入者        <- /api/research/member/buyers/resolute   (RESOLUTE orders: card / bank transfer / PayPal, members and guests)
//   Tech Phase PRO 取消・テスト / RESOLUTE 取消・テスト <- the same lists: cancelled orders and test/operator purchases (owner, Dec 11)
// Each tab is replaced only by a complete list; on any failure the tab keeps its last data and the failure is written in row 3.
var TECH_PHASE_ORIGIN = 'https://techphase.app';
// [header, width]. 金額 and 自動更新 are left out when empty on every row of that list.
// Owner, Dec 11: narrower so the table fits without sideways scrolling (the IDs are grey and clipped anyway).
var BUYER_COLUMNS = [['購入日時（JST）',130],['プラン',150],['金額',80],['支払い方法',85],['氏名',120],['メールアドレス',210],['状態',190],
  ['有効期限（JST）',130],['自動更新',90],['区分',110],['会員ID',70],['管理ID',70]];
// Sales open Dec 13 12:00 JST; every purchase before it was a test (owner, Dec 11).
var LAUNCH_AT = new Date('2026-12-15T03:00:00Z');
var SET_ASIDE_TAB = {pro:'Tech Phase PRO 取消・テスト', resolute:'RESOLUTE 取消・テスト'};

function setupTechPhase() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty('SYNC_TOKEN') || Utilities.getUuid()+Utilities.getUuid();
  props.setProperties({SYNC_TOKEN:token, SHEET_ID:SpreadsheetApp.getActiveSpreadsheet().getId()});
  props.deleteProperty('VERCEL_BYPASS_SECRET'); // Preview-only setting; production needs none.
  ui.alert('Vercelに設定する値', 'Key: MEMBER_SHEET_SYNC_TOKEN（Production）\nValue: '+token+'\n\nこの値は公開せず、VercelのProduction環境変数に保存してください。保存・再デプロイ後に startTechPhase を実行します。', ui.ButtonSet.OK);
}
function startTechPhase() {
  syncTechPhase(); // Do not start a recurring trigger until a real sync succeeds.
  stopTechPhase();
  ScriptApp.newTrigger('syncTechPhase').timeBased().everyMinutes(15).create();
}
function stopTechPhase() {
  ScriptApp.getProjectTriggers().forEach(function(t){if(t.getHandlerFunction()==='syncTechPhase') ScriptApp.deleteTrigger(t);});
}
function syncTechPhase() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    var p = PropertiesService.getScriptProperties();
    if (!p.getProperty('SYNC_TOKEN') || !p.getProperty('SHEET_ID')) throw new Error('先に setupTechPhase を実行してください。');
    var ss=SpreadsheetApp.getActiveSpreadsheet();
    if(!ss || ss.getId()!==p.getProperty('SHEET_ID')) throw new Error('会員表を確認できません。');
    ss.setSpreadsheetTimeZone('Asia/Tokyo');
    var token=p.getProperty('SYNC_TOKEN'), errors=[];
    var jobs=[['会員自動同期',function(){syncMembers_(ss,token);}],
      ['Tech Phase PRO 購入者',function(){syncBuyers_(ss,token,'Tech Phase PRO 購入者','pro');}],
      ['RESOLUTE 購入者',function(){syncBuyers_(ss,token,'RESOLUTE 購入者','resolute');}]];
    // One tab failing never stops the others.
    jobs.forEach(function(job){
      try {job[1]();}
      catch(e){errors.push(job[0]+': '+e.message);markFailure_(ss,job[0],e.message);}
    });
    // A failed run shows in the Apps Script executions list (and its failure e-mail), as before.
    if(errors.length) throw new Error(errors.join(' / '));
  } finally {lock.releaseLock();}
}

function fetchList_(path, token) {
  var response = UrlFetchApp.fetch(TECH_PHASE_ORIGIN+path, {headers:{Authorization:'Bearer '+token},muteHttpExceptions:true,followRedirects:false});
  if (response.getResponseCode()!==200) throw new Error('同期失敗 HTTP '+response.getResponseCode()+'。既存データは保持しました。');
  return JSON.parse(response.getContentText());
}
function text_(v){var s=String(v==null?'':v); return /^[\s\x00-\x1f]*[=+@-]/.test(s)?"'"+s:s;}
function date_(v){if(!v)return '';var d=new Date(v);return isNaN(d.getTime())?'':d;}
function sheet_(ss,name,columns,rows){
  var sh=ss.getSheetByName(name)||ss.insertSheet(name);
  if(sh.getMaxRows()<rows+5)sh.insertRowsAfter(sh.getMaxRows(),rows+5-sh.getMaxRows());
  if(sh.getMaxColumns()<columns)sh.insertColumnsAfter(sh.getMaxColumns(),columns-sh.getMaxColumns());
  return sh;
}
function markFailure_(ss,name,message){
  var sh=ss.getSheetByName(name); if(!sh) return;
  sh.getRange('A3').setValue('最後の更新に失敗しました（'+Utilities.formatDate(new Date(),'Asia/Tokyo','yyyy/MM/dd HH:mm')+'）: '+message);
}
function writeTable_(sh,header,rows,oldLast){
  sh.getRange(5,1,rows.length+1,header.length).setValues([header].concat(rows));
  // Full current snapshot also removes retired rows; never append duplicates.
  if(oldLast>rows.length+5)sh.getRange(rows.length+6,1,oldLast-rows.length-5,header.length).clearContent();
  sh.getRange(5,1,1,header.length).setBackground('#183C34').setFontColor('#ffffff').setFontWeight('bold');
  sh.setFrozenRows(5);
}

function syncMembers_(ss, token) {
  var data = fetchList_('/api/research/member/sync', token);
  if (data.version!==1 || data.complete!==true || !Array.isArray(data.members) || data.members.length!==data.total) throw new Error('不完全な取得結果です。既存データは保持しました。');
  var seen = {};
  var rows = data.members.map(function(m){
    if(!m.id || seen[m.id])throw new Error('会員IDが重複しています。');
    seen[m.id]=true;
    return [text_(m.id),text_(m.kind),text_(m.name),text_(m.email),text_(m.plan),m.verified?'はい':'いいえ',date_(m.createdAt),date_(m.lastSignInAt),date_(m.proExpiresAt)];
  });
  var sh=sheet_(ss,'会員自動同期',9,rows.length), oldLast=sh.getLastRow();
  writeTable_(sh,['会員ID','区分','表示名','メールアドレス','プラン','メール確認済み','登録日時（JST）','最終ログイン（JST）','PRO有効期限（JST）'],rows,oldLast);
  sh.getRange('A1').setValue('Tech Phase 登録者管理');
  sh.getRange('A2:F2').setValues([['一般会員',data.members.filter(function(m){return m.kind==='一般';}).length,'運営',data.members.filter(function(m){return m.kind==='運営';}).length,'同期成功日時',new Date()]]);
  sh.getRange('F2').setNumberFormat('yyyy/mm/dd hh:mm:ss');
  sh.getRange('A3').setValue('約15分ごとに更新。会員自動同期シートへの手入力は次回更新で置き換わります。');
  sh.setColumnWidths(1,9,170);sh.setColumnWidth(1,300);sh.setColumnWidth(4,250);
  if(rows.length)sh.getRange(6,7,rows.length,3).setNumberFormat('yyyy/mm/dd hh:mm:ss');
}

// 「RESOLUTE 初回（発売記念価格） ¥7,980」 -> プラン 「RESOLUTE 初回（発売記念価格）」, 金額 「¥7,980」. No price: all of it is プラン.
function planParts_(plan){
  var s=String(plan==null?'':plan), m=s.match(/^(.*?)\s*([¥￥]\s*[\d,]+.*)$/);
  return m?[m[1],m[2]]:[s,''];
}
// Cancelled orders and test/operator purchases go to the 取消・テスト tab; every other row (whatever its status) stays in the main tab.
function setAside_(r){
  return /取消/.test(r.status||'') || r.kind==='運営' || /^hq-member-\d+@techphase\.app$/.test(r.email||'') || /^HQ Test Member/.test(r.name||'')
    || /@techphase\.app$/i.test(r.email||'') || (r.purchasedAt && new Date(r.purchasedAt) < LAUNCH_AT);
}
function statusColor_(status){
  var s=String(status||'');
  if(/取消|退会/.test(s)) return ['#EEEEEE','#666666'];
  if(/要確認|入金待ち|入金不足|決済失敗|停止/.test(s)) return ['#FFF2CC','#000000'];
  if(/解約済み|解約予約/.test(s)) return ['#FCE5CD','#000000'];
  if(/有効/.test(s)) return ['#D9EAD3','#000000'];
  return [null,'#000000'];
}
function buyerRecord_(r){
  var plan=planParts_(r.plan);
  return {'購入日時（JST）':date_(r.purchasedAt),'プラン':text_(plan[0]),'金額':text_(plan[1]),'支払い方法':text_(r.method),'氏名':text_(r.name),
    'メールアドレス':text_(r.email),'状態':text_(r.status),'有効期限（JST）':date_(r.accessUntil),'自動更新':text_(r.autoRenewal),'区分':text_(r.kind),
    '会員ID':text_(r.memberId),'管理ID':text_(r.id)};
}
// One tab. Row 5 down (header included) is cleared, values and formats, then written again, so no old colour or width stays.
function buyerTab_(ss,name,columns,records,counts){
  var header=columns.map(function(c){return c[0];});
  var values=records.map(function(rec){return header.map(function(h){return rec[h];});});
  var sh=sheet_(ss,name,header.length,values.length);
  sh.getRange(5,1,sh.getMaxRows()-4,sh.getMaxColumns()).clear();
  sh.getRange(5,1,values.length+1,header.length).setValues([header].concat(values));
  sh.getRange(5,1,1,header.length).setBackground('#183C34').setFontColor('#ffffff').setFontWeight('bold');
  sh.setFrozenRows(5);
  var col=function(h){return header.indexOf(h)+1;};
  columns.forEach(function(c,i){sh.setColumnWidth(i+1,c[1]);});
  ['会員ID','管理ID'].forEach(function(h){sh.getRange(5,col(h),values.length+1,1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setFontColor('#777777');});
  if(values.length){
    ['購入日時（JST）','有効期限（JST）'].forEach(function(h){sh.getRange(6,col(h),values.length,1).setNumberFormat('yyyy/mm/dd hh:mm');});
    var colors=records.map(function(rec){return statusColor_(rec['状態']);});
    sh.getRange(6,col('状態'),values.length,1).setBackgrounds(colors.map(function(c){return [c[0]];})).setFontColors(colors.map(function(c){return [c[1]];}))
      .setWrapStrategy(SpreadsheetApp.WrapStrategy.WRAP); // A long status wraps inside its cell instead of running into the next column (owner, Dec 14).
  }
  sh.getRange('A1').setValue(name+'（本番 techphase.app）');
  sh.getRange(2,1,1,sh.getMaxColumns()).clear();
  sh.getRange(2,1,1,counts.length+1).setValues([counts.concat([new Date()])]);
  // The counts stay plain numbers (a date format left on a count cell showed 8 as 1900/01/08, owner, Dec 14).
  counts.forEach(function(v,i){if(typeof v==='number')sh.getRange(2,i+1).setNumberFormat('0');});
  sh.getRange(2,counts.length+1).setNumberFormat('yyyy/mm/dd hh:mm:ss');
  sh.getRange('A3').setValue('約15分ごとに更新。このシートへの手入力は次回更新で置き換わります。メモは別のシートに書いてください。');
}

// One buyer list -> its main tab and its 取消・テスト tab, newest purchase first.
// 氏名 is the Clerk first/last name for members only (guests and bank orders have none).
function syncBuyers_(ss, token, name, list) {
  var data = fetchList_('/api/research/member/buyers/'+list, token);
  if (data.version!==1 || data.complete!==true || !Array.isArray(data.rows) || data.rows.length!==data.total) throw new Error('不完全な取得結果です。既存データは保持しました。');
  var seen = {};
  data.rows.forEach(function(r){
    if(!r.id || seen[r.id])throw new Error('管理IDが重複しています。');
    seen[r.id]=true;
  });
  var rows=data.rows.slice().reverse(), main=[], aside=[];
  rows.forEach(function(r){(setAside_(r)?aside:main).push(r);});
  var records=rows.map(buyerRecord_);
  var columns=BUYER_COLUMNS.filter(function(c){
    return (c[0]!=='金額' && c[0]!=='自動更新') || records.some(function(rec){return rec[c[0]]!=='';});
  });
  var counts=['有効',main.filter(function(r){return /有効/.test(r.status||'');}).length,
    '解約済み（期限まで利用可）',main.filter(function(r){return /解約済み|解約予約/.test(r.status||'');}).length,
    '要確認・入金待ち',main.filter(function(r){return /要確認|入金待ち|入金不足|決済失敗/.test(r.status||'');}).length,
    '取消・テスト（別タブ）',aside.length,'同期成功日時'];
  buyerTab_(ss,name,columns,main.map(buyerRecord_),counts);
  // A failure here leaves the main tab updated and is written only in the 取消・テスト tab's A3.
  try {buyerTab_(ss,SET_ASIDE_TAB[list],columns,aside.map(buyerRecord_),counts);}
  catch(e){markFailure_(ss,SET_ASIDE_TAB[list],e.message);}
}
