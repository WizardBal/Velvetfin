/* Validate the actual native automatic successor and resulting server state. */
'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),sourceFile=fs.realpathSync(__filename),sourceSha256=crypto.createHash('sha256').update(fs.readFileSync(sourceFile)).digest('hex');
function sourceIdentity(){if(crypto.createHash('sha256').update(fs.readFileSync(sourceFile)).digest('hex')!==sourceSha256)throw Error('next-up validator changed after module load');return{path:sourceFile,sha256:sourceSha256};}
function successor(episodes,item){
 const rows=(episodes||[]).filter(x=>x.Type==='Episode'&&x.SeriesId===item.SeriesId&&Number.isInteger(x.ParentIndexNumber)&&x.ParentIndexNumber>0&&Number.isInteger(x.IndexNumber)).slice().sort((a,b)=>a.ParentIndexNumber-b.ParentIndexNumber||a.IndexNumber-b.IndexNumber);
 const i=rows.findIndex(x=>x.Id===item.Id);return{ordered:rows,currentIndex:i,next:i>=0?rows[i+1]||null:null};
}
function failures(proof){
 const f=[],need=(value,name)=>{if(!value)f.push(name);};const p=proof||{},next=p.successor||{},session=p.autoSession||{},video=p.successorPlayback||{};
 need(!!p.userId&&!!p.currentId&&!!p.seriesId&&!!next.Id&&next.Id!==p.currentId&&next.SeriesId===p.seriesId,'ordered-successor');
 need(Array.isArray(p.orderedEpisodes)&&Number.isInteger(p.currentIndex)&&p.currentIndex>=0&&p.orderedEpisodes[p.currentIndex]?.Id===p.currentId&&p.orderedEpisodes[p.currentIndex+1]?.Id===next.Id,'api-episode-order');
 need(Number.isFinite(next.RunTimeTicks)&&next.RunTimeTicks>=250000000,'successor-fixture-duration');
 need(p.finished?.UserData?.Played===true&&p.finished?.Id===p.currentId,'current-marked-played');
 need(session.UserId===p.userId&&session.NowPlayingItem?.Id===next.Id&&!!session.Id&&session.Id===p.initialSessionId,'native-session-auto-advance');
 need(Number.isFinite(video.elapsedMonotonicMs)&&video.elapsedMonotonicMs>=7000&&Number.isFinite(video.before)&&Number.isFinite(video.after)&&video.after-video.before>=6&&!video.beforePaused&&!video.afterPaused,'successor-playback-progress');
 need(Array.isArray(p.resumeIds)&&!p.resumeIds.includes(p.currentId),'current-not-resumable');
 need(Array.isArray(p.nextUpIds)&&!p.nextUpIds.includes(p.currentId)&&Array.isArray(p.resumeIds)&&(p.nextUpIds.includes(next.Id)||p.resumeIds.includes(next.Id)),'successor-in-nextup-or-resume');
 return f;
}
module.exports={successor,failures,sourceIdentity};
