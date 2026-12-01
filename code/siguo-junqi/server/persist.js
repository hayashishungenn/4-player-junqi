// Coalesce writes, serialize them, and make flush wait for every pending revision.
export function debouncedWriter(write,{interval=500,onError=error=>console.error('[持久化] 写入失败:',error.message)}={}){
  let timer=null,dirty=false,running=null,generation=0,flushed=0;
  function run(){
    if(running)return running;
    running=(async()=>{
      // 写入过程中若又有新修订（generation 增加），必须继续写，避免 flush 返回陈旧快照。
      while(dirty||generation!==flushed){
        dirty=false;flushed=generation;
        try{await write();}catch(error){dirty=true;throw error;}
      }
    })().finally(()=>{running=null;});
    return running;
  }
  function schedule(){
    dirty=true;generation++;
    if(!timer){timer=setTimeout(()=>{timer=null;run().catch(onError);},interval);timer.unref?.();}
  }
  schedule.flush=async()=>{
    if(timer){clearTimeout(timer);timer=null;}
    dirty=true;generation++;await run();
    if(dirty||generation!==flushed)await run();
  };
  return schedule;
}
