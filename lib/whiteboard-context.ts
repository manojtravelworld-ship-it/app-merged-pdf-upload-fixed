"use client";

export type WhiteboardContextSnapshot={
  title:string;
  current:string[];
  selected:Array<{label:string;lines:string[]}>;
  recent:Array<{title:string;lines:string[];kind:"lesson"|"doubt"}>;
};

let snapshot:WhiteboardContextSnapshot={title:"",current:[],selected:[],recent:[]};

export const whiteboardContext={
  get:()=>snapshot,
  set:(next:WhiteboardContextSnapshot)=>{snapshot=next;},
  asGroundingText:()=>{
    const pages=snapshot.recent.slice(-5).map((page,index)=>
      `WHITEBOARD PAGE ${index+1}: ${page.title}\n${page.lines.join("\n")}`
    );
    if(snapshot.current.length)pages.push(`CURRENT VISIBLE WHITEBOARD: ${snapshot.title}\n${snapshot.current.join("\n")}`);
    if(snapshot.selected.length)pages.push(`STUDENT-SELECTED WHITEBOARD AREAS (highest priority for this doubt):\n${snapshot.selected.map(area=>`${area.label}:\n${area.lines.join("\n")}`).join("\n\n")}`);
    return pages.join("\n\n").slice(0,12000);
  },
};
