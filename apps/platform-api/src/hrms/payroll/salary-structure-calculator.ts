import { moneyToPaise,paiseToMoney } from "./payroll.schema.js";

export type SalaryCalculationLine = {
  component_code:string;
  component_name:string;
  component_type:"earning"|"deduction"|"employer_contribution"|"reimbursement";
  calculation_method:"fixed_monthly"|"percent_of_ctc"|"formula";
  rounding_rule?:"nearest_rupee"|"round_up_rupee"|"round_down_rupee"|"exact_paise"|null;
  prorate_by_paid_days?:boolean|null;
  fixed_monthly_amount?:string|null;
  percent_of_ctc?:string|null;
  formula?:string|null;
};

type Token=
  |{kind:"number";value:number}
  |{kind:"component";value:string}
  |{kind:"ctc"}
  |{kind:"operator";value:"+"|"-"|"*"|"/"|"("|")"}
  |{kind:"eof"};
type Expression=
  |{kind:"number";value:number}
  |{kind:"component";code:string}
  |{kind:"ctc"}
  |{kind:"unary";operator:"+"|"-";value:Expression}
  |{kind:"binary";operator:"+"|"-"|"*"|"/";left:Expression;right:Expression};

const roundMoney=(value:number)=>Math.round((value+Number.EPSILON)*100)/100;
function roundComponentAmount(value:number,rule:SalaryCalculationLine["rounding_rule"]){
  if(rule==="nearest_rupee")return Math.round(value);
  if(rule==="round_up_rupee")return Math.ceil(value-Number.EPSILON);
  if(rule==="round_down_rupee")return Math.floor(value+Number.EPSILON);
  return roundMoney(value);
}

function tokenize(source:string):Token[]{
  const tokens:Token[]=[];
  let offset=0;
  while(offset<source.length){
    const character=source[offset]!;
    if(/\s/.test(character)){offset++;continue;}
    if(character==="["){
      const end=source.indexOf("]",offset+1);
      if(end<0)throw new Error("Close each component reference with ].");
      const code=source.slice(offset+1,end).trim();
      if(!/^[a-z0-9][a-z0-9_-]{1,39}$/i.test(code))throw new Error("Use a valid pay component code inside [brackets].");
      tokens.push({kind:"component",value:code.toLowerCase()});
      offset=end+1;
      continue;
    }
    if(/[0-9.]/.test(character)){
      const match=source.slice(offset).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
      if(!match)throw new Error("Use a valid number in the formula.");
      const value=Number(match[0]);
      if(!Number.isFinite(value))throw new Error("Formula numbers must be finite.");
      tokens.push({kind:"number",value});
      offset+=match[0].length;
      continue;
    }
    if(/[A-Za-z_]/.test(character)){
      const match=source.slice(offset).match(/^[A-Za-z_][A-Za-z0-9_]*/)!;
      if(match[0].toUpperCase()!=="CTC")throw new Error(`Unknown formula name “${match[0]}”. Use CTC or [component_code].`);
      tokens.push({kind:"ctc"});
      offset+=match[0].length;
      continue;
    }
    if("+-*/()".includes(character)){
      tokens.push({kind:"operator",value:character as "+"|"-"|"*"|"/"|"("|")"});
      offset++;
      continue;
    }
    throw new Error(`Unsupported formula character “${character}”.`);
  }
  tokens.push({kind:"eof"});
  return tokens;
}

function parse(source:string):Expression{
  const tokens=tokenize(source);
  let cursor=0;
  const peek=()=>tokens[cursor]!;
  const take=()=>tokens[cursor++]!;
  const primary=():Expression=>{
    const token=take();
    if(token.kind==="number")return {kind:"number",value:token.value};
    if(token.kind==="component")return {kind:"component",code:token.value};
    if(token.kind==="ctc")return {kind:"ctc"};
    if(token.kind==="operator"&&token.value==="("){
      const value=additive();
      const close=take();
      if(close.kind!=="operator"||close.value!==")")throw new Error("Add a closing parenthesis to the formula.");
      return value;
    }
    if(token.kind==="operator"&&(token.value==="+"||token.value==="-"))return {kind:"unary",operator:token.value,value:primary()};
    throw new Error("Formula is incomplete.");
  };
  const multiplicative=():Expression=>{
    let left=primary();
    while(true){
      const next=peek();
      if(next.kind!=="operator"||(next.value!=="*"&&next.value!=="/"))break;
      const operator=(take() as {kind:"operator";value:"*"|"/"}).value;
      left={kind:"binary",operator,left,right:primary()};
    }
    return left;
  };
  const additive=():Expression=>{
    let left=multiplicative();
    while(true){
      const next=peek();
      if(next.kind!=="operator"||(next.value!=="+"&&next.value!=="-"))break;
      const operator=(take() as {kind:"operator";value:"+"|"-"}).value;
      left={kind:"binary",operator,left,right:multiplicative()};
    }
    return left;
  };
  const expression=additive();
  if(peek().kind!=="eof")throw new Error("Formula has extra text after the expression.");
  return expression;
}

function componentReferences(expression:Expression,result=new Set<string>()):Set<string>{
  if(expression.kind==="component")result.add(expression.code);
  else if(expression.kind==="unary")componentReferences(expression.value,result);
  else if(expression.kind==="binary"){
    componentReferences(expression.left,result);
    componentReferences(expression.right,result);
  }
  return result;
}

function evaluate(expression:Expression,ctc:number,components:Map<string,number>):number{
  if(expression.kind==="number")return expression.value;
  if(expression.kind==="ctc")return ctc;
  if(expression.kind==="component"){
    if(!components.has(expression.code))throw new Error(`Formula references [${expression.code}] before it is defined.`);
    return components.get(expression.code)!;
  }
  if(expression.kind==="unary"){
    const value=evaluate(expression.value,ctc,components);
    return expression.operator==="-"?-value:value;
  }
  const left=evaluate(expression.left,ctc,components);
  const right=evaluate(expression.right,ctc,components);
  if(expression.operator==="/"&&right===0)throw new Error("Formula divides by zero.");
  const result=expression.operator==="+"?left+right:
    expression.operator==="-"?left-right:
    expression.operator==="*"?left*right:left/right;
  if(!Number.isFinite(result))throw new Error("Formula result is not a finite amount.");
  return result;
}

export function validateSalaryStructureFormulas(lines:SalaryCalculationLine[]){
  const seenCodes=new Set<string>();
  for(const line of lines){
    const code=line.component_code.toLowerCase();
    if(seenCodes.has(code))throw new Error(`Component ${line.component_code} appears more than once.`);
    if(line.calculation_method==="formula"){
      if(!line.formula?.trim())throw new Error(`Enter a formula for ${line.component_name}.`);
      const refs=componentReferences(parse(line.formula));
      for(const ref of refs){
        if(!seenCodes.has(ref))throw new Error(`Formula for ${line.component_name} must reference an earlier component; [${ref}] is not available yet.`);
      }
    }else if(line.calculation_method==="fixed_monthly"){
      const amount=Number(line.fixed_monthly_amount);
      if(!Number.isFinite(amount)||amount<0)throw new Error(`Enter a non-negative monthly amount for ${line.component_name}.`);
    }else{
      const percent=Number(line.percent_of_ctc);
      if(!Number.isFinite(percent)||percent<0||percent>1000)throw new Error(`Enter a percentage from 0 to 1000 for ${line.component_name}.`);
    }
    seenCodes.add(code);
  }
}

export function calculateSalaryBreakdown(annualCtc:number,lines:SalaryCalculationLine[]){
  if(!Number.isFinite(annualCtc)||annualCtc<=0||annualCtc>999_999_999_999.99)
    throw new Error("Enter an annual CTC greater than zero.");
  validateSalaryStructureFormulas(lines);
  const annual=roundMoney(annualCtc);
  const monthly=roundMoney(annual/12);
  const values=new Map<string,number>();
  const calculated=lines.map((line,index)=>{
    let amount=0;
    if(line.calculation_method==="fixed_monthly")amount=Number(line.fixed_monthly_amount);
    else if(line.calculation_method==="percent_of_ctc")amount=monthly*Number(line.percent_of_ctc)/100;
    else amount=evaluate(parse(line.formula??""),monthly,values);
    if(!Number.isFinite(amount)||amount>999_999_999_999.99)
      throw new Error(`Formula for ${line.component_name} exceeds the supported monthly amount.`);
    amount=roundComponentAmount(amount,line.rounding_rule);
    if(amount<0)throw new Error(`Formula for ${line.component_name} produced a negative amount.`);
    values.set(line.component_code.toLowerCase(),amount);
    return {
      component_code:line.component_code,
      component_name:line.component_name,
      component_type:line.component_type,
      rounding_rule:line.rounding_rule??null,
      prorate_by_paid_days:line.prorate_by_paid_days??null,
      monthly_amount:amount.toFixed(2),
      annual_amount:roundMoney(amount*12).toFixed(2),
      display_order:index+1,
    };
  });
  const allocated=roundMoney(calculated.reduce((sum,line)=>sum+Number(line.monthly_amount),0));
  return {
    annual_ctc:annual.toFixed(2),
    monthly_ctc:monthly.toFixed(2),
    total_allocated_monthly:allocated.toFixed(2),
    unallocated_monthly:roundMoney(monthly-allocated).toFixed(2),
    over_allocated:allocated>monthly,
    lines:calculated,
  };
}

export function calculateEmployeePayrollAmounts(annualCtc:number,lines:SalaryCalculationLine[]){
  const breakdown=calculateSalaryBreakdown(annualCtc,lines);
  if(breakdown.over_allocated)
    throw new Error("The salary structure allocates more than this employee’s monthly CTC. Fix the template before payroll.");
  let grossPaise=0;
  let deductionsPaise=0;
  for(const line of breakdown.lines){
    const paise=Math.round(Number(line.monthly_amount)*100);
    if(line.component_type==="earning")grossPaise+=paise;
    else if(line.component_type==="deduction")deductionsPaise+=paise;
  }
  if(grossPaise<=0)throw new Error("The assigned salary structure needs at least one positive earning component.");
  if(deductionsPaise>grossPaise)throw new Error("Employee deductions in the salary structure exceed gross earnings.");
  return {
    gross_amount:(grossPaise/100).toFixed(2),
    deductions_amount:(deductionsPaise/100).toFixed(2),
    net_amount:((grossPaise-deductionsPaise)/100).toFixed(2),
    monthly_ctc:breakdown.monthly_ctc,
    unallocated_monthly:breakdown.unallocated_monthly,
    lines:breakdown.lines,
  };
}

const maxPayrollAmountPaise=99_999_999_999n;

function proratePaise(amount:bigint,payableDays:number,workingDays:number){
  const numerator=BigInt(Math.round(payableDays*100));
  const denominator=BigInt(Math.round(workingDays*100));
  return (amount*numerator+denominator/2n)/denominator;
}
function roundComponentPaise(amount:bigint,rule:SalaryCalculationLine["rounding_rule"]){
  if(!rule||rule==="exact_paise")return amount;
  const rupee=100n;
  const whole=amount/rupee;
  const fraction=amount%rupee;
  if(rule==="round_down_rupee")return whole*rupee;
  if(rule==="round_up_rupee")return (whole+(fraction>0n?1n:0n))*rupee;
  return (whole+(fraction>=50n?1n:0n))*rupee;
}

export function calculateProratedPayrollAmounts(
  base:ReturnType<typeof calculateEmployeePayrollAmounts>,
  payableWorkingDays:number,
  scheduledWorkingDays:number,
  additionalDeductionsAmount:string,
){
  if(!Number.isFinite(scheduledWorkingDays)||scheduledWorkingDays<=0||
     !Number.isFinite(payableWorkingDays)||payableWorkingDays<0||
     payableWorkingDays>scheduledWorkingDays){
    throw new Error("Locked attendance must contain valid payable and scheduled working-day totals.");
  }
  if(payableWorkingDays===0)throw new Error("This employee has no payable working days in the selected month.");
  const lines=base.lines.map(line=>{
    const monthly=moneyToPaise(line.monthly_amount);
    const adjusted=line.prorate_by_paid_days===false
      ?monthly
      :proratePaise(monthly,payableWorkingDays,scheduledWorkingDays);
    const rounded=roundComponentPaise(adjusted,line.rounding_rule);
    return {...line,payroll_amount:paiseToMoney(rounded)};
  });
  const gross=lines.reduce((sum,line)=>line.component_type==="earning"
    ?sum+moneyToPaise(line.payroll_amount):sum,0n);
  const structureDeductions=lines.reduce((sum,line)=>line.component_type==="deduction"
    ?sum+moneyToPaise(line.payroll_amount):sum,0n);
  const recordedDeductions=moneyToPaise(additionalDeductionsAmount);
  const deductions=structureDeductions+recordedDeductions;
  if(gross>maxPayrollAmountPaise||deductions>maxPayrollAmountPaise){
    throw new Error("Calculated payroll exceeds the supported amount.");
  }
  if(deductions>gross)throw new Error("Recorded deductions and advance recoveries exceed prorated gross pay.");
  return {
    gross_amount:paiseToMoney(gross),
    salary_deductions_amount:paiseToMoney(structureDeductions),
    additional_deductions_amount:paiseToMoney(recordedDeductions),
    deductions_amount:paiseToMoney(deductions),
    net_amount:paiseToMoney(gross-deductions),
    scheduled_working_days:scheduledWorkingDays.toFixed(2),
    payable_working_days:payableWorkingDays.toFixed(2),
    lines,
  };
}
