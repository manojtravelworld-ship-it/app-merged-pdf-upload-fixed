export type GeometryTheorem = {
  id: string;
  name: string;
  requiredPremises: string[];
  conclusion: string;
  explanation: string;
};

export const GEOMETRY_THEOREMS: GeometryTheorem[] = [
  { id:"pythagoras", name:"Pythagoras theorem", requiredPremises:["right triangle"], conclusion:"a^2 + b^2 = c^2", explanation:"In a right triangle, the square of the hypotenuse equals the sum of the squares of the other two sides." },
  { id:"sss-congruence", name:"SSS congruence", requiredPremises:["three corresponding sides equal"], conclusion:"triangles are congruent", explanation:"Triangles with all three corresponding sides equal are congruent." },
  { id:"sas-congruence", name:"SAS congruence", requiredPremises:["two corresponding sides equal","included angles equal"], conclusion:"triangles are congruent", explanation:"Two corresponding sides and their included angles determine congruent triangles." },
  { id:"asa-congruence", name:"ASA congruence", requiredPremises:["two corresponding angles equal","included sides equal"], conclusion:"triangles are congruent", explanation:"Two corresponding angles and the included side determine congruent triangles." },
  { id:"aa-similarity", name:"AA similarity", requiredPremises:["two corresponding angles equal"], conclusion:"triangles are similar", explanation:"If two corresponding angles are equal, the triangles are similar." },
  { id:"triangle-angle-sum", name:"Triangle angle-sum theorem", requiredPremises:["triangle"], conclusion:"A + B + C = 180 degrees", explanation:"The interior angles of a triangle add to 180 degrees." },
  { id:"exterior-angle", name:"Exterior-angle theorem", requiredPremises:["triangle","exterior angle"], conclusion:"exterior angle = sum of two opposite interior angles", explanation:"A triangle's exterior angle equals the sum of its two remote interior angles." },
  { id:"circle-radius-tangent", name:"Radius-tangent theorem", requiredPremises:["tangent to circle","radius to point of contact"], conclusion:"radius is perpendicular to tangent", explanation:"The radius through the point of contact is perpendicular to the tangent." },
  { id:"same-segment", name:"Angles in the same segment", requiredPremises:["angles subtended by same chord"], conclusion:"angles are equal", explanation:"Angles subtended by the same chord in the same segment are equal." },
];

export function verifyGeometryTheorem(theoremId: string, suppliedPremises: string[]) {
  const theorem = GEOMETRY_THEOREMS.find(item => item.id === theoremId);
  if (!theorem) return { supported:false, reason:"The theorem is not in the approved syllabus rulebook." };
  const normalized = suppliedPremises.map(value => value.trim().toLowerCase());
  const missing = theorem.requiredPremises.filter(required => !normalized.includes(required));
  if (missing.length) return { supported:false, reason:`Missing required premise: ${missing.join(", ")}` };
  return { supported:true, theorem };
}
