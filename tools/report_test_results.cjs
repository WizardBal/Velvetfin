/* Node's actual test events, not file annotations alone, establish execution. */
const fs=require('node:fs'),path=require('node:path'),{fileURLToPath}=require('node:url');
const root=path.resolve(__dirname,'..');
function behaviourIds(file,line,name){
 const ids=new Set(String(name||'').match(/\bVF-\d{4}\b/g)||[]);
 if(!file||!line)return [...ids];
 const absolute=file.startsWith('file:')?fileURLToPath(file):path.resolve(file);
 if(!absolute.startsWith(root+path.sep))return [...ids];
 const lines=fs.readFileSync(absolute,'utf8').split(/\r?\n/);
 // An annotation belongs only to the immediately following declaration.
 for(let i=Number(line)-2;i>=0;i--){
  const text=lines[i].trim();
  if(!text)continue;
  if(!text.startsWith('//'))break;
  if(/^\/\/\s*proves\s*:/.test(text))for(const id of text.match(/\bVF-\d{4}\b/g)||[])ids.add(id);
 }
 return [...ids].sort();
}
async function* reporter(events){
 const tests=[];
 const runId=process.env.VELVETFIN_UNIT_RUN_ID;
 const trace=!!runId&&process.env.VELVETFIN_TRACE_TEST_ACTIVITY==='1';
 for await(const event of events){
  const ended=event.type==='test:pass'||event.type==='test:fail';
  const activity=trace&&(event.type==='test:dequeue'||event.type==='test:complete');
  if(!ended&&!activity)continue;
  const data=event.data,absolute=data.file?(data.file.startsWith('file:')?fileURLToPath(data.file):path.resolve(data.file)):null;
  const file=absolute?path.relative(root,absolute).replace(/\\/g,'/'):null;
  if(activity){
   if(file&&data.line){
    const op=event.type==='test:dequeue'?'start':'end';
    fs.writeSync(2,'UNIT ACTIVITY '+JSON.stringify({
     runId,op,utc:new Date().toISOString(),file,line:data.line,column:data.column,name:data.name
    })+'\n');
   }
   continue;
  }
  tests.push({name:data.name,file,line:data.line||null,
   passed:event.type==='test:pass'&&!data.skip&&!data.todo,skipped:!!data.skip,todo:!!data.todo,
   behaviours:behaviourIds(data.file,data.line,data.name),duration_ms:data.details?.duration_ms,
   ...(event.type==='test:fail'?{error:String(data.details?.error?.message||data.details?.error||'test failed')}: {})});
 }
 yield JSON.stringify({...(runId?{runId}:{}),passed:tests.length>0&&tests.every(x=>x.passed),tests},null,2)+'\n';
}
module.exports=reporter;
module.exports.behaviourIds=behaviourIds;
