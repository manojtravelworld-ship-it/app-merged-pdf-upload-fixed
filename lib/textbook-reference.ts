export type TextbookReference={page:number;paragraph:number};

const SMALL:Record<string,number>={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,first:1,second:2,third:3,fourth:4,fifth:5,sixth:6,seventh:7,eighth:8,ninth:9,tenth:10,eleventh:11,twelfth:12,thirteenth:13,fourteenth:14,fifteenth:15,sixteenth:16,seventeenth:17,eighteenth:18,nineteenth:19};
const TENS:Record<string,number>={twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
function spokenNumber(value:string){
  const direct=Number(value);if(Number.isInteger(direct)&&direct>=0)return direct;
  const words=value.toLowerCase().replace(/-/g," ").split(/\s+/).filter(word=>word!=="and");let total=0,current=0,used=false;
  for(const word of words){if(word in SMALL){current+=SMALL[word];used=true;}else if(word in TENS){current+=TENS[word];used=true;}else if(word==="hundred"){current=Math.max(1,current)*100;used=true;}else return 0;}
  total+=current;return used?total:0;
}

/**
 * Recognises ordinary classroom references without sending the question to an
 * AI first. "Paragraph", "para" and Malayalam page/paragraph words are
 * supported; the reverse order is accepted too.
 */
export function parseTextbookReference(input:string):TextbookReference|null{
  const text=String(input||"").normalize("NFKC");
  const pageWord="(?:page|pg\\.?|പേജ്)";
  const paragraphWord="(?:paragraph|para\\.?|ഖണ്ഡിക|പാരഗ്രാഫ്)";
  const forward=text.match(new RegExp(`${pageWord}\\s*#?\\s*(\\d{1,4})[\\s\\S]{0,50}?${paragraphWord}\\s*#?\\s*(\\d{1,3})`,"i"));
  const reverse=text.match(new RegExp(`${paragraphWord}\\s*#?\\s*(\\d{1,3})[\\s\\S]{0,50}?${pageWord}\\s*#?\\s*(\\d{1,4})`,"i"));
  const forwardWords=!forward?text.match(new RegExp(`${pageWord}\\s+([a-z-]+(?:\\s+(?:and\\s+)?[a-z-]+){0,4})[\\s,;:-]{1,12}${paragraphWord}\\s+([a-z-]+(?:\\s+[a-z-]+){0,2})`,"i")):null;
  const reverseWords=!reverse?text.match(new RegExp(`${paragraphWord}\\s+([a-z-]+(?:\\s+[a-z-]+){0,2})[\\s,;:-]{1,12}${pageWord}\\s+([a-z-]+(?:\\s+(?:and\\s+)?[a-z-]+){0,4})`,"i")):null;
  const page=forward?Number(forward[1]):reverse?Number(reverse[2]):forwardWords?spokenNumber(forwardWords[1]):reverseWords?spokenNumber(reverseWords[2]):0;
  const paragraph=forward?Number(forward[2]):reverse?Number(reverse[1]):forwardWords?spokenNumber(forwardWords[2]):reverseWords?spokenNumber(reverseWords[1]):0;
  return page>0&&paragraph>0?{page,paragraph}:null;
}

export function exactReferenceGrounding(reference:TextbookReference,text:string,previous?:string,next?:string){
  const neighbours=[previous&&`Previous paragraph (context only):\n${previous}`,next&&`Next paragraph (context only):\n${next}`].filter(Boolean).join("\n\n");
  return `EXACT TEXTBOOK REFERENCE — PAGE ${reference.page}, PARAGRAPH ${reference.paragraph}\n${text}${neighbours?`\n\n${neighbours}`:""}\n\nAnswer the student's question from the exact paragraph above. Treat the requested paragraph as primary evidence. Do not guess missing text or silently substitute a different page/paragraph.`;
}
