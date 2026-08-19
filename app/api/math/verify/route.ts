import { NextRequest, NextResponse } from "next/server";
import { verifyMath } from "@/lib/math-verification";

export const runtime="nodejs";

export async function POST(request:NextRequest){
  try{
    return NextResponse.json(verifyMath(await request.json()));
  }catch(error){
    return NextResponse.json({supported:false,reason:error instanceof Error?error.message:"Invalid verification request"},{status:400});
  }
}
