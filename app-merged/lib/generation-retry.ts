export type RetryFailureKind="quota"|"network"|"malformed"|"incomplete"|"unknown";
export type RetryAttempt={attempt:number;kind:RetryFailureKind;message:string;delayMs:number};

export function classifyGenerationFailure(error:unknown):RetryFailureKind{
  const text=String(error instanceof Error?error.message:error).toLowerCase();
  if(/429|quota|rate.?limit/.test(text))return"quota";
  if(/network|fetch|timeout|socket|temporar/.test(text))return"network";
  if(/json|parse|malformed|unexpected character/.test(text))return"malformed";
  if(/incomplete|coverage|missing output|validation/.test(text))return"incomplete";
  return"unknown";
}

export async function withGenerationRetry<T>(run:(attempt:number)=>Promise<T>,options:{attempts?:number;baseDelayMs?:number;signal?:AbortSignal;onRetry?:(event:RetryAttempt)=>void}={}):Promise<T>{
  const attempts=Math.max(1,options.attempts??3),base=Math.max(100,options.baseDelayMs??650);
  let last:unknown;
  for(let attempt=1;attempt<=attempts;attempt++){
    if(options.signal?.aborted)throw new DOMException("Generation cancelled","AbortError");
    try{return await run(attempt);}catch(error){
      last=error;if(attempt===attempts)break;
      const kind=classifyGenerationFailure(error);
      const multiplier=kind==="quota"?2.5:kind==="network"?1.6:1;
      const delayMs=Math.round(base*Math.pow(2,attempt-1)*multiplier+Math.random()*180);
      options.onRetry?.({attempt,kind,message:String(error instanceof Error?error.message:error),delayMs});
      await new Promise<void>((resolve,reject)=>{const id=setTimeout(resolve,delayMs);options.signal?.addEventListener("abort",()=>{clearTimeout(id);reject(new DOMException("Generation cancelled","AbortError"));},{once:true});});
    }
  }
  throw last;
}
