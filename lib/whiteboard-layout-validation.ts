import type { WhiteboardCommandPlan } from "@/lib/whiteboard-commands";

export type BoardLayoutIssue={commandId:string;code:"horizontal-overflow"|"vertical-overflow"|"unsafe-margin";message:string};
export function validateWhiteboardLayout(plan:WhiteboardCommandPlan,width=1280,height=720):BoardLayoutIssue[]{
  const issues:BoardLayoutIssue[]=[];let cursorY=48;
  for(const [index,command] of plan.commands.entries()){
    if(command.action==="clear"){cursorY=48;continue;}if(command.action!=="write")continue;
    const size=command.fontSize||34,x=command.x??48,y=command.y??cursorY;
    const estimatedWidth=Array.from(command.text).length*size*.58;
    const lines=Math.max(1,Math.ceil(estimatedWidth/Math.max(100,width-x-48)));
    const bottom=y+lines*size*1.35;const id=command.id||`write-${index+1}`;
    if(x<24||y<24)issues.push({commandId:id,code:"unsafe-margin",message:"Writing touches the board edge."});
    if(command.x!==undefined&&estimatedWidth>width-x-24)issues.push({commandId:id,code:"horizontal-overflow",message:"Writing is wider than the visible board."});
    if(bottom>height-24)issues.push({commandId:id,code:"vertical-overflow",message:"Writing extends below the visible board and needs a new page."});
    cursorY=bottom+18;
  }
  return issues;
}
