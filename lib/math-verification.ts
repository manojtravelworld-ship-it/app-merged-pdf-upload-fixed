import { createHash } from "node:crypto";
import {
  derivative, det, evaluate, inv, lusolve, mean, median, multiply, simplify, std, variance,
} from "mathjs";
import { verifyGeometryTheorem } from "@/lib/geometry-theorems";

export type MathBranch = "algebra"|"trigonometry"|"calculus"|"statistics"|"probability"|"matrix"|"coordinate-geometry"|"geometry";
export type VerificationRequest = {
  branch?: MathBranch|"auto";
  expression?: string;
  evidence?: string;
  operation?: string;
  variable?: string;
  data?: number[];
  matrix?: number[][];
  matrixB?: number[][];
  vector?: number[];
  theoremId?: string;
  premises?: string[];
  domain?: [number,number];
};

const SAFE_EXPRESSION=/^[0-9A-Za-z+\-*/^().,=\s]+$/;
const compact=(value:string)=>value.toLowerCase().replace(/\s+/g,"").replace(/::/g,"");
const formula=(value:unknown)=>String(value).replace(/\s+/g," ").trim();

function branchFor(request:VerificationRequest):MathBranch {
  if(request.branch&&request.branch!=="auto")return request.branch;
  if(request.theoremId)return "geometry";
  if(request.matrix)return "matrix";
  if(request.data)return request.operation?.includes("probab")?"probability":"statistics";
  const value=request.expression||"";
  if(/diff|derivative|integral|integrate|limit/i.test(`${request.operation} ${value}`))return "calculus";
  if(/\b(?:sin|cos|tan|sec|csc|cot)\b/i.test(value))return "trigonometry";
  if(request.operation==="graph"||request.domain)return "coordinate-geometry";
  return "algebra";
}

function grounded(request:VerificationRequest):boolean {
  if(!request.expression||!request.evidence)return true;
  return compact(request.evidence).includes(compact(request.expression));
}

function certificate(request:VerificationRequest, branch:MathBranch, engine:string, payload:unknown){
  const digest=createHash("sha256").update(JSON.stringify({request,branch,engine,payload})).digest("hex");
  return {version:1,branch,engine,grounded:true,digest,verifiedAt:new Date().toISOString()};
}

export function verifyMath(request:VerificationRequest){
  const branch=branchFor(request);
  if(!grounded(request))return {supported:false,branch,reason:"The expression is not present in the supplied textbook evidence."};
  if(request.expression&&(!SAFE_EXPRESSION.test(request.expression)||request.expression.length>300))return {supported:false,branch,reason:"Unsupported or unsafe mathematical notation."};
  try{
    if(branch==="geometry"){
      const checked=verifyGeometryTheorem(request.theoremId||"",request.premises||[]);
      if(!checked.supported)return {...checked,branch};
      const theorem=checked.theorem!;
      const steps=[
        {reason:`Confirm the premises for ${theorem.name}.`,text:(request.premises||[]).join("; ")},
        {reason:theorem.explanation,text:theorem.conclusion},
      ];
      return {supported:true,branch,steps,result:theorem.conclusion,certificate:certificate(request,branch,"AI Guru theorem rulebook",steps)};
    }
    if(branch==="statistics"||branch==="probability"){
      const data=(request.data||[]).map(Number);
      if(!data.length||data.some(value=>!Number.isFinite(value)))return {supported:false,branch,reason:"A finite numeric data set is required."};
      const operation=(request.operation||"mean").toLowerCase();
      const calculators:Record<string,()=>unknown>={
        mean:()=>mean(data),median:()=>median(data),variance:()=>variance(data),standard_deviation:()=>std(data),
        probability:()=>{if(data.length!==2)throw Error("Probability expects favourable and total outcomes.");return data[0]/data[1];},
      };
      const calculate=calculators[operation];
      if(!calculate)return {supported:false,branch,reason:"That statistical operation is not approved."};
      const result=calculate();
      const steps=[{reason:"Use only the supplied values.",text:data.join(", ")},{reason:`Apply the ${operation.replaceAll("_"," ")} rule.`,text:formula(result)}];
      return {supported:true,branch,steps,result,certificate:certificate(request,branch,"Math.js",steps)};
    }
    if(branch==="matrix"){
      const operation=(request.operation||"determinant").toLowerCase();
      let result:unknown;
      if(operation==="determinant")result=det(request.matrix!);
      else if(operation==="inverse")result=inv(request.matrix!);
      else if(operation==="multiply"&&request.matrixB)result=multiply(request.matrix!,request.matrixB);
      else if(operation==="solve"&&request.vector)result=lusolve(request.matrix!,request.vector);
      else return {supported:false,branch,reason:"That matrix operation is not approved."};
      const steps=[{reason:`Apply the ${operation} operation to the supplied matrix.`,text:formula(JSON.stringify(request.matrix))},{reason:"Check the deterministic result.",text:formula(JSON.stringify(result))}];
      return {supported:true,branch,steps,result,certificate:certificate(request,branch,"Math.js",steps)};
    }
    if(branch==="coordinate-geometry"){
      const expression=request.expression||"";
      const domain=request.domain||[-5,5];
      const compiled=evaluate.bind(null);
      const points=[] as {x:number;y:number}[];
      for(let x=domain[0];x<=domain[1];x+=(domain[1]-domain[0])/20){
        const y=Number(compiled(expression,{x}));
        if(Number.isFinite(y))points.push({x:Number(x.toFixed(4)),y:Number(y.toFixed(4))});
      }
      const visual={type:"graph",expression,domain,label:`y = ${expression}`};
      const steps=[{reason:"Evaluate the function at ordered x-values.",text:`Domain ${domain[0]} to ${domain[1]}`},{reason:"Plot the verified coordinate pairs.",text:`${points.length} points`}];
      return {supported:points.length>1,branch,steps,result:points,visual,certificate:certificate(request,branch,"Math.js + typed graph renderer",steps)};
    }
    if(branch==="calculus"){
      const expression=request.expression||"";
      const variable=request.variable||"x";
      const operation=(request.operation||"derivative").toLowerCase();
      if(operation!=="derivative")return {supported:false,branch,reason:"Only symbolic differentiation is currently verified by the installed engine."};
      const result=derivative(expression,variable).toString();
      const steps=[{reason:`Differentiate with respect to ${variable}.`,text:`d/d${variable} (${expression})`},{reason:"Simplify the derivative.",text:result}];
      return {supported:true,branch,steps,result,certificate:certificate(request,branch,"Math.js symbolic derivative",steps)};
    }
    const expression=request.expression||"";
    if(branch==="trigonometry"){
      const result=simplify(expression).toString();
      const steps=[{reason:"Apply approved trigonometric and algebraic simplification rules.",text:expression},{reason:"Write the simplified equivalent expression.",text:result}];
      return {supported:true,branch,steps,result,certificate:certificate(request,branch,"Math.js simplify",steps)};
    }
    if(expression.includes("=")){
      const [left,right]=expression.split("=");
      const difference=simplify(`(${left})-(${right})`).toString();
      const steps=[{reason:"Move both sides into one difference for verification.",text:`(${left}) - (${right})`},{reason:"Simplify the difference.",text:difference}];
      return {supported:true,branch,steps,result:difference,certificate:certificate(request,branch,"Math.js equality verifier",steps)};
    }
    const result=simplify(expression).toString();
    const steps=[{reason:"Simplify using deterministic algebraic rules.",text:result}];
    return {supported:true,branch,steps,result,certificate:certificate(request,branch,"Math.js simplify",steps)};
  }catch(error){
    return {supported:false,branch,reason:error instanceof Error?error.message:"The deterministic engine could not verify this problem."};
  }
}
