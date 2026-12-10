import { z } from "zod";

export const masterCodeSchema=z.string().trim().toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._/-]{0,39}$/);
export const masterValidityFields={
  effective_from:z.string().date().nullable().optional(),
  effective_to:z.string().date().nullable().optional(),
};
export function validateMasterValidity(value:{effective_from?:string|null;effective_to?:string|null},context:z.RefinementCtx){
  if(value.effective_from&&value.effective_to&&value.effective_to<value.effective_from)
    context.addIssue({code:"custom",path:["effective_to"],message:"End date must not precede start date."});
}
