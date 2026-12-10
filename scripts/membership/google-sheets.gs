/** @OnlyCurrentDoc */
// Bound to the owner's private Google spreadsheet. No web-app deployment needed.
// Production only (owner, Dec 10): every list is read from https://techphase.app, which uses the production Clerk instance.
// A preview deployment has its own Clerk users and must never feed this sheet.
// Tabs, refreshed about every 15 minutes:
//   会員自動同期           <- /api/research/member/sync              (all registered members)
//   Tech Phase PRO 購入者  <- /api/research/member/buyers/pro        (PRO contracts: card / PayPal)
//   RESOLUTE 購入者        <- /api/research/member/buyers/resolute   (RESOLUTE orders: card / bank transfer / PayPal, members and guests)
// Each tab is replaced only by a complete list; on any failure the tab keeps its last data and the failure is written in row 3.
var TECH_PHASE_ORIGIN = 'https://techphase.app';
var BUYER_HEADER = ['購入日時（JST）','プラン','支払い方法','メールアドレス','氏名','状態','区分','有効期限（JST）','自動更新','会員ID','管理ID'];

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

// One buyer tab, newest purchase first. 氏名 is the Clerk first/last name for members only (guests and bank orders have none).
function syncBuyers_(ss, token, name, list) {
  var data = fetchList_('/api/research/member/buyers/'+list, token);
  if (data.version!==1 || data.complete!==true || !Array.isArray(data.rows) || data.rows.length!==data.total) throw new Error('不完全な取得結果です。既存データは保持しました。');
  var seen = {};
  var rows = data.rows.map(function(r){
    if(!r.id || seen[r.id])throw new Error('管理IDが重複しています。');
    seen[r.id]=true;
    return [date_(r.purchasedAt),text_(r.plan),text_(r.method),text_(r.email),text_(r.name),text_(r.status),text_(r.kind),date_(r.accessUntil),text_(r.autoRenewal),text_(r.memberId),text_(r.id)];
  });
  rows.reverse();
  var sh=sheet_(ss,name,BUYER_HEADER.length,rows.length), oldLast=sh.getLastRow();
  writeTable_(sh,BUYER_HEADER,rows,oldLast);
  var count=function(test){return data.rows.filter(test).length;};
  sh.getRange('A1').setValue(name+'（本番 techphase.app）');
  sh.getRange('A2:H2').setValues([['件数',data.total,'運営（テスト購入）',count(function(r){return r.kind==='運営';}),'要確認・入金待ち',
    count(function(r){return /要確認|入金待ち|入金不足|決済失敗/.test(r.status||'');}),'同期成功日時',new Date()]]);
  sh.getRange('H2').setNumberFormat('yyyy/mm/dd hh:mm:ss');
  sh.getRange('A3').setValue('約15分ごとに更新。このシートへの手入力は次回更新で置き換わります。メモは別のシートに書いてください。');
  sh.setColumnWidths(1,BUYER_HEADER.length,150);sh.setColumnWidth(2,230);sh.setColumnWidth(4,250);sh.setColumnWidth(6,240);sh.setColumnWidth(10,280);sh.setColumnWidth(11,330);
  if(rows.length){sh.getRange(6,1,rows.length,1).setNumberFormat('yyyy/mm/dd hh:mm');sh.getRange(6,8,rows.length,1).setNumberFormat('yyyy/mm/dd hh:mm');}
}
