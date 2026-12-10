export const salaryStructureCsvHeaders=[
  "company_code","grade_code","employment_type","template_code","template_name","description","currency_code",
  "status","effective_from","effective_to","component_code","display_order","calculation_method",
  "fixed_monthly_amount","percent_of_ctc","formula",
] as const;

export type SalaryStructureCsvRow={row:number;values:string[]};
export type SalaryStructureCsvParseResult={
  rows:SalaryStructureCsvRow[];
  errors:{row:number;message:string}[];
};

export function parseSalaryStructureCsv(input:string):SalaryStructureCsvParseResult{
  const rows:SalaryStructureCsvRow[]=[];
  const errors:{row:number;message:string}[]=[];
  let values:string[]=[];
  let value="";
  let quoted=false;
  let afterQuote=false;
  let rowNumber=1;
  let rowStart=1;
  const finishValue=()=>{values.push(value);value="";afterQuote=false;};
  const finishRow=()=>{
    finishValue();
    if(values.some(cell=>cell.trim()!==""))rows.push({row:rowStart,values});
    values=[];
    rowStart=rowNumber+1;
  };

  for(let index=0;index<input.length;index++){
    const char=input[index]!;
    if(quoted){
      if(char==='"'){
        if(input[index+1]==='"'){value+='"';index++;}
        else{quoted=false;afterQuote=true;}
      }else{
        value+=char;
        if(char==="\n")rowNumber++;
      }
      continue;
    }
    if(afterQuote&&char!==","&&char!=="\r"&&char!=="\n"){
      errors.push({row:rowStart,message:"Unexpected text after a quoted CSV value."});
      return {rows,errors};
    }
    if(char==='"'){
      if(value.length>0){
        errors.push({row:rowStart,message:"A quote must start at the beginning of a CSV value."});
        return {rows,errors};
      }
      quoted=true;
    }else if(char===","){
      finishValue();
    }else if(char==="\n"){
      finishRow();
      rowNumber++;
      rowStart=rowNumber;
    }else if(char==="\r"){
      if(input[index+1]==="\n")continue;
      finishRow();
      rowNumber++;
      rowStart=rowNumber;
    }else{
      value+=char;
    }
  }
  if(quoted){
    errors.push({row:rowStart,message:"A quoted CSV value was not closed."});
    return {rows,errors};
  }
  if(value.length||values.length){
    finishValue();
    if(values.some(cell=>cell.trim()!==""))rows.push({row:rowStart,values});
  }
  return {rows,errors};
}

export function encodeCsvRow(values:readonly unknown[]):string{
  return values.map(value=>{
    const text=value===null||value===undefined?"":String(value);
    return `"${text.replaceAll('"','""')}"`;
  }).join(",");
}

export function protectSpreadsheetText(value:unknown):string{
  const text=value===null||value===undefined?"":String(value);
  return /^[\s\uFEFF]*[=+\-@]/.test(text)?`'${text}`:text;
}

export function restoreSpreadsheetText(value:string):string{
  return /^'[\s\uFEFF]*[=+\-@]/.test(value)?value.slice(1):value;
}

