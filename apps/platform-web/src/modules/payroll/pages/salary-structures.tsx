import { useEffect, useState, type FormEvent } from "react";
import { Archive, ArrowDown, ArrowUp, CirclePlus, Download, FileUp, History, Pencil, Save, X } from "lucide-react";
import { ApiError, api, downloadBlob } from "../../../lib/api";
import { masters, type MasterRecord } from "../../../lib/masters";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { Link, useLocation, useSearch } from "wouter";
import { defaultSalaryMasterLabels, loadSalaryMasterLabels } from "./salary-master-labels";
import "./payroll-component-master.css";
import { componentKinds } from "./salary-components";
import { percentOfGross } from "./pay-component-types";

type Company=Pick<MasterRecord,"id"|"code"|"legal_name"|"trade_name"|"currency_code"|"status">;
type Grade=Pick<MasterRecord,"id"|"code"|"name"|"status">;
type PayComponent={
  id:string;code:string;name:string;name_on_payslip:string|null;amount_per_month:string|null;percentage?:string|null;
  component_type:"earning"|"deduction"|"employer_contribution"|"reimbursement";
  description:string|null;calculation_basis:"manual"|"fixed_amount"|"percent_of_gross"|"formula";
  bonus_wage:boolean|null;gratuity_wage:boolean|null;taxable:boolean|null;
  archived_at:string|null;max_amount_per_month:string|null;counts_for_overtime_rate:boolean|null;
  tax_exemption_section:"none"|"80c"|"80d"|"hra_rent"|"home_loan"|"nps"|"other"|null;
  show_on_payslip:boolean;is_active:boolean;counts_as_wages:boolean|null;pf_wage:boolean|null;esi_wage:boolean|null;
};
type CalculationMethod="fixed_monthly"|"percent_of_ctc"|"formula";
type StructureLine={
  id?:string;key:string;pay_component_id:string;display_order:number;calculation_method:CalculationMethod;
  fixed_monthly_amount:string;percent_of_ctc:string;formula:string;
  component_code?:string;component_name?:string;component_type?:PayComponent["component_type"];
  archived_at?:string|null;
};
type Structure={
  id:string;company_id:string;grade_id:string|null;employment_type:string|null;code:string;name:string;description:string|null;
  currency_code:string;status:"draft"|"active"|"inactive";effective_from:string|null;effective_to:string|null;
  company_name:string;grade_name:string|null;grade_code:string|null;component_count:number;lines?:StructureLine[];
};
type FormState={
  company_id:string;grade_id:string;employment_type:string;target_mode:"grade"|"employment_type";
  code:string;name:string;description:string;currency_code:string;
  status:"draft"|"active"|"inactive";effective_from:string;effective_to:string;lines:StructureLine[];
};
type Preview={
  annual_ctc:string;monthly_ctc:string;total_allocated_monthly:string;unallocated_monthly:string;
  over_allocated:boolean;lines:{component_code:string;component_name:string;component_type:string;monthly_amount:string;annual_amount:string}[];
};
type AuditEntry={
  id:string;action:string;actor_user_id:string;changed_fields:string[];
  before_value:Record<string,unknown>|null;after_value:Record<string,unknown>|null;created_at:string;
};
type ImportPreview={
  valid:boolean;template_count:number;line_count:number;
  templates:{code:string;name:string;component_count:number;source_rows:number[]}[];
  errors:{row:number;message:string}[];
};
const salaryCsvHeaders=[
  "company_code","grade_code","employment_type","template_code","template_name","description","currency_code","status",
  "effective_from","effective_to","component_code","display_order","calculation_method",
  "fixed_monthly_amount","percent_of_ctc","formula",
];
const employmentTypes:Record<string,string>={
  full_time:"Full-time",part_time:"Part-time",contractor:"Contractor",intern:"Intern",
};
const emptyForm:FormState={
  company_id:"",grade_id:"",employment_type:"",target_mode:"grade",code:"",name:"",description:"",currency_code:"INR",
  status:"draft",effective_from:"",effective_to:"",lines:[],
};
const newLine=(index:number):StructureLine=>({
  key:`line-${Date.now()}-${index}`,pay_component_id:"",display_order:index+1,
  calculation_method:"fixed_monthly",fixed_monthly_amount:"",percent_of_ctc:"",formula:"",
});

function linePayload(lines:StructureLine[]){
  return lines.map((line,index)=>({
    pay_component_id:line.pay_component_id,display_order:index+1,calculation_method:line.calculation_method,
    fixed_monthly_amount:line.calculation_method==="fixed_monthly"?(line.fixed_monthly_amount||null):null,
    percent_of_ctc:line.calculation_method==="percent_of_ctc"?(line.percent_of_ctc||null):null,
    formula:line.calculation_method==="formula"?(line.formula.trim()||null):null,
  }));
}

// Carries the save confirmation from the editor page back to the list page.
let savedNotice="";

export function SalaryStructuresPage({templateId}:{templateId?:string}){
  const [,setLocation]=useLocation();
  const search=useSearch();
  const showEditor=templateId!==undefined;
  const [companies,setCompanies]=useState<Company[]>([]);
  const [grades,setGrades]=useState<Grade[]>([]);
  const [components,setComponents]=useState<PayComponent[]>([]);
  const [structures,setStructures]=useState<Structure[]>([]);
  const [companyId,setCompanyId]=useState("");
  const [form,setForm]=useState<FormState>(emptyForm);
  const [editing,setEditing]=useState("");
  const [startFrom,setStartFrom]=useState("");
  const [annualCtc,setAnnualCtc]=useState("");
  const [preview,setPreview]=useState<Preview|null>(null);
  const [previewError,setPreviewError]=useState("");
  const [auditRecordId,setAuditRecordId]=useState("");
  const [auditEntries,setAuditEntries]=useState<AuditEntry[]>([]);
  const [auditBusy,setAuditBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notEnabled,setNotEnabled]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState(()=>{const value=savedNotice;savedNotice="";return value;});
  const [importCsv,setImportCsv]=useState("");
  const [importFileName,setImportFileName]=useState("");
  const [importPreview,setImportPreview]=useState<ImportPreview|null>(null);
  const [importBusy,setImportBusy]=useState(false);
  const [salaryLabels,setSalaryLabels]=useState(defaultSalaryMasterLabels);
  const [labelsWarning,setLabelsWarning]=useState("");

  useEffect(()=>{
    let live=true;
    void loadSalaryMasterLabels().then(({labels,systemSettingsReady})=>{
      if(!live)return;
      setSalaryLabels(labels);
      if(!systemSettingsReady)setLabelsWarning("Owner Admin salary labels are not connected yet; built-in labels are shown.");
    }).catch(()=>{
      if(live)setLabelsWarning("Shared salary labels could not be loaded; built-in labels are shown.");
    });
    return()=>{live=false;};
  },[]);

  const loadStructures=async(id=companyId)=>{
    const query=new URLSearchParams();
    if(id)query.set("company_id",id);
    const response=await api<{items:Structure[]}>(`/hrms/payroll/setup/salary-structures?${query}`);
    setStructures(response.items);
  };

  useEffect(()=>{
    let live=true;
    setLoading(true);setError("");setNotEnabled(false);
    Promise.all([
      masters.list("companies",new URLSearchParams({page:"1",page_size:"100"})),
      api<{items:PayComponent[]}>("/hrms/payroll/setup/components"),
      api<{items:Structure[]}>("/hrms/payroll/setup/salary-structures"),
    ]).then(([companyList,componentList,structureList])=>{
      if(!live)return;
      setCompanies(companyList.items.filter(item=>item.status==="active") as Company[]);
      setComponents(componentList.items);
      setStructures(structureList.items);
    }).catch(problem=>{
      if(!live)return;
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load salary templates.");
    }).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[]);

  useEffect(()=>{
    if(!companyId){setGrades([]);return;}
    let live=true;
    const query=new URLSearchParams({company_id:companyId,page:"1",page_size:"100"});
    masters.list("grades",query).then(result=>{
      if(live)setGrades(result.items.filter(item=>item.status==="active") as Grade[]);
    }).catch(problem=>{
      if(live)setError(problem instanceof Error?problem.message:"Could not load grades for this company.");
    });
    return()=>{live=false;};
  },[companyId]);

  useEffect(()=>{
    if(!showEditor||!form.company_id||!annualCtc||Number(annualCtc)<=0||!form.lines.length||
       form.lines.some(line=>!line.pay_component_id||
         (line.calculation_method==="fixed_monthly"&&!line.fixed_monthly_amount)||
         (line.calculation_method==="percent_of_ctc"&&!line.percent_of_ctc)||
         (line.calculation_method==="formula"&&!line.formula.trim()))){
      setPreview(null);setPreviewError("");return;
    }
    let live=true;
    setPreviewError("");
    const timeout=setTimeout(()=>{
      void api<Preview>("/hrms/payroll/setup/salary-structures/preview",{
        method:"POST",
        body:JSON.stringify({company_id:form.company_id,annual_ctc:annualCtc,lines:linePayload(form.lines)}),
      }).then(result=>{if(live){setPreview(result);setPreviewError("");}})
        .catch(problem=>{if(live){setPreview(null);setPreviewError(problem instanceof Error?problem.message:"Could not calculate this preview.");}});
    },350);
    return()=>{live=false;clearTimeout(timeout);};
  },[showEditor,form.company_id,form.lines,annualCtc]);

  const company=companies.find(item=>item.id===form.company_id);
  const wageReviewLines=preview?.lines.filter(line=>line.component_type==="earning").map(line=>({line,component:components.find(item=>item.code===line.component_code)}))??[];
  const wageReviewReady=wageReviewLines.length>0&&wageReviewLines.every(({component})=>component!==undefined&&typeof component.counts_as_wages==="boolean");
  const wageReviewTotal=wageReviewLines.reduce((sum,{line})=>sum+Number(line.monthly_amount),0);
  const excludedShare=wageReviewTotal>0
    ?wageReviewLines.reduce((sum,{line,component})=>sum+(component?.counts_as_wages===false?Number(line.monthly_amount):0),0)/wageReviewTotal*100
    :0;
  const includedComponentIds=new Set(form.lines.map(line=>line.pay_component_id));
  const primaryLineKeys=new Set(components.flatMap(component=>{
    const line=form.lines.find(item=>item.pay_component_id===component.id);
    return line?[line.key]:[];
  }));
  const secondaryLines=form.lines.filter(line=>!primaryLineKeys.has(line.key));
  // Starter earnings keep the reference order; other components follow.
  const referenceOrder=Object.keys(componentKinds);
  const rank=(code:string)=>{const index=referenceOrder.indexOf(code);return index<0?referenceOrder.length:index;};
  const templateComponents=[...components].sort((first,second)=>rank(first.code)-rank(second.code));
  const targetSelection=form.target_mode==="grade"
    ?(form.grade_id?`grade:${form.grade_id}`:"")
    :(form.employment_type?`employment_type:${form.employment_type}`:"");

  const selectCompany=(id:string)=>{
    setCompanyId(id);setForm(current=>({...current,company_id:id,grade_id:"",currency_code:companies.find(item=>item.id===id)?.currency_code||"INR"}));
    setImportPreview(null);
  };
  const downloadTemplate=()=>{
    downloadBlob(new Blob([`\uFEFF${salaryCsvHeaders.map(value=>`"${value}"`).join(",")}\r\n`],{type:"text/csv;charset=utf-8"}),
      "salary-structure-import-template.csv");
  };
  const exportCompany=async()=>{
    if(!companyId)return;
    setBusy(true);setError("");setNotice("");
    try{
      const result=await api<{csv:string;filename:string}>(
        `/hrms/payroll/setup/salary-structures/export?company_id=${encodeURIComponent(companyId)}`,
      );
      downloadBlob(new Blob([`\uFEFF${result.csv}`],{type:"text/csv;charset=utf-8"}),result.filename);
      setNotice("Salary templates exported.");
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not export salary templates.");}
    finally{setBusy(false);}
  };
  const previewImport=async()=>{
    if(!companyId||!importCsv)return;
    setImportBusy(true);setError("");setNotice("");setImportPreview(null);
    try{
      const result=await api<ImportPreview>("/hrms/payroll/setup/salary-structures/import/preview",{
        method:"POST",body:JSON.stringify({company_id:companyId,csv:importCsv}),
      });
      setImportPreview(result);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not preview the CSV import.");}
    finally{setImportBusy(false);}
  };
  const commitImport=async()=>{
    if(!companyId||!importCsv||!importPreview?.valid)return;
    setImportBusy(true);setError("");setNotice("");
    try{
      const result=await api<{items:Structure[]}>("/hrms/payroll/setup/salary-structures/import/commit",{
        method:"POST",body:JSON.stringify({company_id:companyId,csv:importCsv}),
      });
      setNotice(`${result.items.length} salary ${result.items.length===1?"template was":"templates were"} imported.`);
      setImportCsv("");setImportFileName("");setImportPreview(null);
      await loadStructures(companyId);
    }catch(problem){setImportPreview(null);setError(problem instanceof Error?problem.message:"Could not import salary templates.");}
    finally{setImportBusy(false);}
  };
  const beginCreate=()=>setLocation(`/payroll/salary-structures/new${companyId?`?company=${encodeURIComponent(companyId)}`:""}`);
  const copyFromTemplate=async(id:string)=>{
    setStartFrom(id);
    if(!id){
      const selectedCompany=companies.find(item=>item.id===form.company_id);
      setForm({...emptyForm,company_id:form.company_id,currency_code:selectedCompany?.currency_code||"INR"});
      setAnnualCtc("");setPreview(null);setPreviewError("");
      return;
    }
    setBusy(true);setError("");
    try{
      const structure=await api<Structure>(`/hrms/payroll/setup/salary-structures/${id}`);
      setCompanyId(structure.company_id);
      setForm({
        company_id:structure.company_id,grade_id:structure.grade_id||"",employment_type:structure.employment_type||"",
        target_mode:structure.employment_type?"employment_type":"grade",code:"",name:"",description:structure.description||"",
        currency_code:structure.currency_code,status:"draft",effective_from:"",effective_to:"",
        lines:(structure.lines||[]).map((line,index)=>({
          key:`copied-${Date.now()}-${index}`,pay_component_id:line.pay_component_id,display_order:index+1,
          calculation_method:line.calculation_method,fixed_monthly_amount:line.fixed_monthly_amount||"",
          percent_of_ctc:line.percent_of_ctc||"",formula:line.formula||"",component_code:line.component_code,
          component_name:line.component_name,component_type:line.component_type,archived_at:line.archived_at,
        })),
      });
      setAnnualCtc("");setPreview(null);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not copy this template.");}
    finally{setBusy(false);}
  };
  const beginEdit=async(id:string)=>{
    setBusy(true);setError("");setNotice("");
    try{
      const structure=await api<Structure>(`/hrms/payroll/setup/salary-structures/${id}`);
      setEditing(structure.id);setCompanyId(structure.company_id);
      setForm({
        company_id:structure.company_id,grade_id:structure.grade_id||"",employment_type:structure.employment_type||"",
        target_mode:structure.employment_type?"employment_type":"grade",code:structure.code,name:structure.name,
        description:structure.description||"",currency_code:structure.currency_code,status:structure.status,
        effective_from:structure.effective_from||"",effective_to:structure.effective_to||"",
        lines:(structure.lines||[]).map((line,index)=>({
          id:line.id,key:line.id||`existing-${index}`,pay_component_id:line.pay_component_id,
          display_order:index+1,calculation_method:line.calculation_method,
          fixed_monthly_amount:line.fixed_monthly_amount||"",percent_of_ctc:line.percent_of_ctc||"",
          formula:line.formula||"",component_code:line.component_code,component_name:line.component_name,
          component_type:line.component_type,archived_at:line.archived_at,
        })),
      });
      setAnnualCtc("");setPreview(null);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not open this salary template.");}
    finally{setBusy(false);}
  };

  useEffect(()=>{
    if(loading||notEnabled||templateId===undefined)return;
    if(templateId!=="new"){void beginEdit(templateId);return;}
    const requested=new URLSearchParams(search).get("company");
    const selected=companies.find(item=>item.id===requested)??(companies.length===1?companies[0]:undefined);
    if(!selected)return;
    setCompanyId(selected.id);
    setForm({...emptyForm,company_id:selected.id,currency_code:selected.currency_code||"INR"});
  },[loading,notEnabled,templateId]);

  const updateLine=(key:string,patch:Partial<StructureLine>)=>{
    setForm(current=>({...current,lines:current.lines.map(line=>line.key===key?{...line,...patch}:line)}));
  };
  const toggleComponent=(component:PayComponent,included:boolean)=>{
    setForm(current=>{
      const existing=current.lines.some(line=>line.pay_component_id===component.id);
      if(included&&existing)return current;
      const addedLine={...newLine(current.lines.length),pay_component_id:component.id,component_code:component.code,
        component_name:component.name,component_type:component.component_type,
        fixed_monthly_amount:component.amount_per_month||""};
      const lines=included?[...current.lines,addedLine]:current.lines.filter(line=>line.pay_component_id!==component.id);
      return {...current,lines:lines.map((line,index)=>({...line,display_order:index+1}))};
    });
  };
  const moveLine=(index:number,direction:-1|1)=>{
    setForm(current=>{
      const target=index+direction;
      if(target<0||target>=current.lines.length)return current;
      const lines=[...current.lines];
      [lines[index],lines[target]]=[lines[target]!,lines[index]!];
      return {...current,lines:lines.map((line,i)=>({...line,display_order:i+1}))};
    });
  };

  const save=async(event:FormEvent)=>{
    event.preventDefault();
    const incomplete=form.lines.filter(line=>
      (line.calculation_method==="fixed_monthly"&&!line.fixed_monthly_amount)||
      (line.calculation_method==="percent_of_ctc"&&!line.percent_of_ctc)||
      (line.calculation_method==="formula"&&!line.formula.trim()));
    if(incomplete.length){
      const names=incomplete.map(line=>components.find(item=>item.id===line.pay_component_id)?.name??line.component_name??"a component");
      setNotice("");
      setError(`Not saved. Enter an amount, percentage or formula for: ${names.join(", ")}. Or untick what this template does not need.`);
      const sections=incomplete.map(line=>(event.target as HTMLFormElement).querySelector<HTMLDetailsElement>(`details[data-line="${line.key}"]`));
      sections.forEach(section=>{if(section)section.open=true;});
      sections[0]?.querySelector("input")?.focus();
      return;
    }
    setBusy(true);setError("");setNotice("");
    try{
      const payload={
        company_id:form.company_id,grade_id:form.target_mode==="grade"?form.grade_id:null,
        employment_type:form.target_mode==="employment_type"?form.employment_type:null,
        code:form.code.trim().toLowerCase(),
        name:form.name.trim(),description:form.description.trim()||null,currency_code:form.currency_code,
        status:form.status,effective_from:form.effective_from||null,effective_to:form.effective_to||null,
        lines:linePayload(form.lines),
      };
      await api(editing?`/hrms/payroll/setup/salary-structures/${editing}`:"/hrms/payroll/setup/salary-structures",{
        method:editing?"PATCH":"POST",body:JSON.stringify(payload),
      });
      savedNotice=editing?"Salary template updated.":"Salary template created.";
      setLocation("/payroll/salary-structures");
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not save this salary template.");}
    finally{setBusy(false);}
  };

  const deactivate=async(structure:Structure)=>{
    if(!window.confirm(`Deactivate “${structure.name}”? Employees assigned to it must be moved first.`))return;
    setBusy(true);setError("");setNotice("");
    try{
      const detail=await api<Structure>(`/hrms/payroll/setup/salary-structures/${structure.id}`);
      await api(`/hrms/payroll/setup/salary-structures/${structure.id}`,{
        method:"PATCH",body:JSON.stringify({
          company_id:detail.company_id,grade_id:detail.grade_id,employment_type:detail.employment_type,
          code:detail.code,name:detail.name,
          description:detail.description,currency_code:detail.currency_code,status:"inactive",
          effective_from:detail.effective_from,effective_to:detail.effective_to,
          lines:linePayload((detail.lines||[]).map((line,index)=>({
            key:line.id||`deactivate-${index}`,pay_component_id:line.pay_component_id,
            display_order:index+1,calculation_method:line.calculation_method,
            fixed_monthly_amount:line.fixed_monthly_amount||"",percent_of_ctc:line.percent_of_ctc||"",
            formula:line.formula||"",
          }))),
        }),
      });
      setNotice("Salary template deactivated.");
      await loadStructures(companyId);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not deactivate this salary template.");}
    finally{setBusy(false);}
  };

  const openAudit=async(id:string)=>{
    setAuditBusy(true);setError("");setAuditRecordId(id);setAuditEntries([]);
    try{
      const result=await api<{items:AuditEntry[]}>(`/hrms/payroll/setup/salary-structures/${id}/audit`);
      setAuditEntries(result.items);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not load the salary template history.");}
    finally{setAuditBusy(false);}
  };

  if(loading)return <LoadingState/>;
  return <div className="hrms-page">
      <PageHeading title={templateId===undefined?"Salary templates":templateId==="new"?"Create salary template":"Edit salary template"}
      description="A template is a named set of salary components. Each employee is assigned one separately."
      action={showEditor?<Link className="secondary-button" href="/payroll/salary-structures">Back to salary templates</Link>
        :<div className="salary-page-actions"><Link className="secondary-button" href="/payroll/salary-components">Salary components</Link>
          <button type="button" className="primary-button" disabled={busy||!companies.length} onClick={beginCreate}><CirclePlus size={15}/>New salary template</button></div>}/>
    {error&&!(showEditor&&editing===templateId)&&templateId!=="new"&&<div className="hr-alert error" role="alert">{error}</div>}
    {notice&&<div className="hr-alert success" role="status">{notice}</div>}
    {labelsWarning&&<div className="hr-alert" role="status">{labelsWarning}</div>}
    {notEnabled?<section className="panel"><EmptyState title="Payroll is not enabled">Salary templates are part of the Payroll module.</EmptyState></section>:
    <section className={`panel salary-structures-panel${showEditor?" is-editor":""}`}>
      {!showEditor&&<>
      <div className="warning-banner salary-structure-scope">
        Template setup and preview only. No salary values are prefilled, and this does not calculate statutory deductions or change payroll runs.
      </div>
      <div className="salary-structure-toolbar">
        <label className="salary-company-filter"><span>Company / legal entity</span>
          <select value={companyId} disabled={busy||importBusy} onChange={event=>selectCompany(event.target.value)}>
            <option value="">All companies</option>
            {companies.map(item=><option key={item.id} value={item.id}>{item.trade_name||item.legal_name||item.code}</option>)}
          </select>
        </label>
        <div className="salary-structure-toolbar-actions">
          <button className="secondary-button" disabled={busy||!companyId} onClick={()=>void exportCompany()}><Download size={14}/>Export CSV</button>
        </div>
      </div>
      <section className="salary-import-panel" aria-label="Import salary templates">
        <div><h2>Import salary templates</h2>
          <p>Select a company first. Imports only add new templates and never replace existing edits.</p></div>
        <div className="salary-import-controls">
          <label className="secondary-button salary-import-file"><FileUp size={14}/>{importFileName||"Choose CSV file"}
            <input key={importFileName||"empty"} aria-label="Choose salary template CSV" type="file" accept=".csv,text/csv" disabled={!companyId||importBusy}
              onChange={event=>{
                const file=event.currentTarget.files?.[0];
                setImportPreview(null);
                if(!file){setImportCsv("");setImportFileName("");return;}
                setImportCsv("");setImportFileName("");
                if(file.size>450_000){setError("CSV files must be 450 KB or smaller.");return;}
                setError("");
                void file.text().then(text=>{setImportCsv(text);setImportFileName(file.name);setError("");})
                  .catch(()=>setError("Could not read the selected CSV file."));
              }}/>
          </label>
          <button className="secondary-button" onClick={downloadTemplate} disabled={importBusy}>Download template</button>
          <button className="primary-button" onClick={()=>void previewImport()} disabled={!companyId||!importCsv||importBusy}>
            {importBusy?"Checking…":"Preview import"}
          </button>
        </div>
        {importPreview&&<div className="salary-import-preview" aria-live="polite">
          {importPreview.valid?<div className="hr-alert success">
            Ready to add {importPreview.template_count} template{importPreview.template_count===1?"":"s"} and {importPreview.line_count} component line{importPreview.line_count===1?"":"s"}. No existing templates will be changed.
          </div>:<div className="hr-alert error">Fix the CSV row errors below. Nothing has been saved.</div>}
          {importPreview.templates.length>0&&<ul className="salary-import-template-list">
            {importPreview.templates.map(item=><li key={item.code}><strong>{item.name}</strong> · {item.code} · {item.component_count} lines</li>)}
          </ul>}
          {importPreview.errors.length>0&&<ul className="salary-import-errors">
            {importPreview.errors.map((item,index)=><li key={`${item.row}-${index}`}><strong>Row {item.row}:</strong> {item.message}</li>)}
          </ul>}
          <div className="salary-import-footer">
            <button className="secondary-button" disabled={importBusy} onClick={()=>{setImportPreview(null);}}>Clear preview</button>
            <button className="primary-button" disabled={!importPreview.valid||importBusy} onClick={()=>void commitImport()}>
              {importBusy?"Importing…":"Import templates"}
            </button>
          </div>
        </div>}
      </section>
      {companies.length===0&&<div className="hr-alert">Add an active company / legal entity before creating salary templates.</div>}
      {structures.length===0?<EmptyState title="No salary templates yet">Create a draft template for a company and grade or employee type. It will not affect payroll until an administrator activates it.</EmptyState>:
        <div className="salary-structure-table-wrap"><table className="data-table salary-structure-table">
          <thead><tr><th>Template</th><th>Applies to</th><th>Components</th><th>Status</th><th>Effective dates</th><th>Action</th></tr></thead>
          <tbody>{structures.filter(item=>!companyId||item.company_id===companyId).map(item=><tr key={item.id}>
            <td><strong>{item.name}</strong><small>{item.company_name} · {item.code}</small></td>
            <td>{item.grade_name??item.employment_type?.replaceAll("_"," ")}<small>{item.grade_code??"Employee type"}</small></td>
            <td>{item.component_count}</td>
            <td><span className={`salary-status ${item.status}`}>{item.status}</span></td>
            <td>{item.effective_from||"—"} – {item.effective_to||"Open"}</td>
            <td><div className="salary-row-actions">
              <Link className="secondary-button" href={`/payroll/salary-structures/${item.id}`}><Pencil size={13}/>Edit</Link>
              <button className="icon-button" title="View change history" aria-label={`View history for ${item.name}`} disabled={auditBusy} onClick={()=>void openAudit(item.id)}><History size={14}/></button>
              {item.status==="active"&&<button className="icon-button" title="Deactivate" aria-label={`Deactivate ${item.name}`} disabled={busy} onClick={()=>void deactivate(item)}><Archive size={14}/></button>}
            </div></td>
          </tr>)}</tbody>
        </table></div>}
      {auditRecordId&&<section className="salary-audit-panel">
        <div className="salary-editor-heading"><div><span className="eyebrow">AUDIT TRAIL</span><h2>Salary template changes</h2></div>
          <button className="icon-button" aria-label="Close audit history" onClick={()=>{setAuditRecordId("");setAuditEntries([]);}}><X size={15}/></button>
        </div>
        {auditBusy?<div className="salary-lines-empty">Loading history…</div>:auditEntries.length===0?<div className="salary-lines-empty">No audit events found.</div>:
          <div className="salary-audit-list">{auditEntries.map(entry=><article key={entry.id}>
            <div><strong>{entry.action.replaceAll("_"," ")}</strong><small>{new Date(entry.created_at).toLocaleString()} · {entry.actor_user_id}</small></div>
            <p>Changed: {entry.changed_fields.join(", ")||"—"}</p>
            <details><summary>Before and after values</summary><pre>{JSON.stringify({before:entry.before_value,after:entry.after_value},null,2)}</pre></details>
          </article>)}</div>}
      </section>}

      </>}

      {showEditor&&(templateId==="new"||editing===templateId?<form className="salary-structure-editor" onSubmit={event=>void save(event)}>
        <div className="salary-template-layout">
        <div className="salary-template-main">
        <section className="salary-template-details">
         <div className="salary-lines-heading salary-template-details-heading"><div><h3>Template details</h3><p>A template is a named set of components. Each employee is assigned one separately.</p></div></div>
        <div className="salary-structure-fields">
          <label className="salary-template-name-field"><span>Template name *</span><input required minLength={2} maxLength={120} value={form.name} onChange={event=>setForm(current=>({...current,name:event.target.value}))} placeholder="Name this employer-defined template"/></label>
          {!editing&&<label className="salary-template-start-field"><span>Start from</span><select disabled={!form.company_id||busy} value={startFrom} onChange={event=>void copyFromTemplate(event.target.value)}>
            <option value="">Blank template</option>{structures.filter(item=>item.company_id===form.company_id&&item.status!=="inactive").map(item=><option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
          </select></label>}
          <label><span>Company *</span><select required value={form.company_id} onChange={event=>{
            const id=event.target.value;const selected=companies.find(item=>item.id===id);
            setStartFrom("");
            setCompanyId(id);setForm(current=>({...current,company_id:id,grade_id:"",currency_code:selected?.currency_code||"INR"}));
          }}><option value="">Select company</option>{companies.map(item=><option key={item.id} value={item.id}>{item.trade_name||item.legal_name||item.code}</option>)}</select></label>
          <label><span>Applies to *</span><select required value={targetSelection} disabled={!form.company_id||busy} onChange={event=>{
            const [mode,value]=event.target.value.split(":",2);
            setForm(current=>mode==="grade"
              ?({...current,target_mode:"grade",grade_id:value||"",employment_type:""})
              :({...current,target_mode:"employment_type",grade_id:"",employment_type:value||""}));
          }}>
            <option value="">Select grade or employee type</option>
            <optgroup label="Employee type">{Object.entries(employmentTypes).map(([value,label])=><option key={value} value={`employment_type:${value}`}>{label}</option>)}</optgroup>
            <optgroup label="Grade / band">
              {form.target_mode==="grade"&&form.grade_id&&!grades.some(item=>item.id===form.grade_id)&&
                <option value={`grade:${form.grade_id}`}>{form.grade_id} · saved grade</option>}
              {grades.map(item=><option key={item.id} value={`grade:${item.id}`}>{item.name||item.code} · {item.code}</option>)}
            </optgroup>
          </select></label>
          <label><span>Template code *</span><input required minLength={2} maxLength={40} pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{1,39}" value={form.code} onChange={event=>setForm(current=>({...current,code:event.target.value}))} placeholder="e.g. g5-standard"/></label>
          <label className="salary-description"><span>Description</span><textarea maxLength={1000} value={form.description} onChange={event=>setForm(current=>({...current,description:event.target.value}))} placeholder="Optional employer notes"/></label>
        </div>
        <details className="salary-template-advanced">
          <summary>Currency, status and effective dates</summary>
          <div className="salary-structure-fields">
          <label><span>Currency</span><input value={form.currency_code} maxLength={3} onChange={event=>setForm(current=>({...current,currency_code:event.target.value.toUpperCase()}))}/></label>
          <label><span>Status</span><select value={form.status} onChange={event=>setForm(current=>({...current,status:event.target.value as FormState["status"]}))}>
            <option value="draft">Draft</option><option value="active">Active</option><option value="inactive" disabled={!editing}>Inactive</option>
          </select></label>
          <label><span>Effective from</span><input type="date" value={form.effective_from} onChange={event=>setForm(current=>({...current,effective_from:event.target.value}))}/></label>
          <label><span>Effective to</span><input type="date" value={form.effective_to} onChange={event=>setForm(current=>({...current,effective_to:event.target.value}))}/></label>
          </div>
        </details>
        </section>

        <section className="salary-inclusion-section">
          <div className="salary-lines-heading">
            <div><h3>Components in this template</h3><p>Choose the components to include. Calculation details stay available on each selected row.</p></div>
            <div className="salary-inclusion-tools">
              <span className="salary-inclusion-count">{form.lines.length} selected · {components.length} components</span>
            </div>
          </div>
          {components.length===0?<div className="salary-lines-empty">No pay components are available. Add or activate components in Payroll setup first.</div>:
            <div className="salary-inclusion-table-wrap">
              <table className="salary-inclusion-table">
                <thead><tr><th>In</th><th>Component</th><th>Calculation</th><th>Wages</th><th>PF</th><th>ESI</th><th>Bonus</th><th>Gratuity</th><th>Income tax</th></tr></thead>
                <tbody>{templateComponents.map(component=>{
                  const line=form.lines.find(item=>item.pay_component_id===component.id);
                  const order=line?form.lines.findIndex(item=>item.key===line.key):-1;
                  const excluded=Boolean(component.archived_at)||component.is_active===false;
                  const basis=percentOfGross(component)||component.description;
                  const calculation=!line?(basis||"Not configured"):line.calculation_method==="fixed_monthly"
                    ?`Flat${line.fixed_monthly_amount?` · ${form.currency_code} ${line.fixed_monthly_amount}`:" · amount not set"}`
                    :line.calculation_method==="percent_of_ctc"
                      ?`${line.percent_of_ctc||"Not set"}% of monthly CTC`
                      :`Formula${line.formula?` · ${line.formula}`:" · not set"}`;
                  const flagLabel=(value:boolean|null)=>value===null?"Not set":value?"Wages":"Excluded";
                  const mark=(value:boolean|null)=>value===null?"Not set":value?"✓":"–";
                  return <tr key={component.id} className={line?"is-included":""}>
                    <td><input type="checkbox" aria-label={`Include ${component.name}`} checked={Boolean(line)}
                      disabled={excluded&&!line} onChange={event=>toggleComponent(component,event.currentTarget.checked)}/></td>
                    <td><strong>{component.name}</strong><small>{componentKinds[component.code]??component.code}{component.archived_at?" · archived":component.is_active===false?" · inactive":""}</small></td>
                    <td className="salary-inclusion-calculation">
                      {line&&basis&&<span className="salary-inclusion-basis">{basis}</span>}
                      <span>{calculation}</span>
                      {line&&<details className="salary-line-config" data-line={line.key}>
                        <summary>Edit calculation</summary>
                        <div className="salary-line-config-grid">
                          <label><span>Calculation method</span><select value={line.calculation_method} onChange={event=>{
                            const method=event.target.value as CalculationMethod;
                            updateLine(line.key,{calculation_method:method,fixed_monthly_amount:"",percent_of_ctc:"",formula:""});
                          }}>{Object.entries(salaryLabels.template_calculation_method).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
                          {line.calculation_method==="fixed_monthly"&&<label><span>Monthly amount</span><input type="number" min="0" step="0.01" value={line.fixed_monthly_amount} onChange={event=>updateLine(line.key,{fixed_monthly_amount:event.target.value})} placeholder="Enter amount"/></label>}
                          {line.calculation_method==="percent_of_ctc"&&<label><span>Percent of monthly CTC</span><input type="number" min="0" max="1000" step="0.0001" value={line.percent_of_ctc} onChange={event=>updateLine(line.key,{percent_of_ctc:event.target.value})} placeholder="Enter %"/></label>}
                          {line.calculation_method==="formula"&&<label className="salary-formula-field"><span>Formula</span><input value={line.formula} onChange={event=>updateLine(line.key,{formula:event.target.value})} placeholder="[basic] * 0.40"/></label>}
                          <div className="salary-line-actions">
                            <button type="button" className="icon-button" title="Move up" aria-label={`Move ${component.name} up`} disabled={order===0} onClick={()=>moveLine(order,-1)}><ArrowUp size={13}/></button>
                            <button type="button" className="icon-button" title="Move down" aria-label={`Move ${component.name} down`} disabled={order===form.lines.length-1} onClick={()=>moveLine(order,1)}><ArrowDown size={13}/></button>
                            <button type="button" className="icon-button danger" title="Remove component" aria-label={`Remove ${component.name}`} onClick={()=>toggleComponent(component,false)}><X size={14}/></button>
                          </div>
                        </div>
                      </details>}
                    </td>
                    <td><span className={`salary-classification ${component.counts_as_wages===null?"is-unset":component.counts_as_wages?"is-wages":"is-excluded"}`}>{flagLabel(component.counts_as_wages)}</span></td>
                    <td>{mark(component.pf_wage)}</td>
                    <td>{mark(component.esi_wage)}</td>
                    <td>{mark(component.bonus_wage)}</td>
                    <td>{mark(component.gratuity_wage)}</td>
                    <td>{component.taxable===null?"Not set":component.taxable?"Taxable":"Exempt"}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>}
        </section>

        {secondaryLines.length>0&&<details className="salary-secondary-lines">
          <summary>Additional or unavailable saved lines · {secondaryLines.length}</summary>
          <div className="salary-secondary-line-list">{secondaryLines.map((line,index)=>{
            const lineOrder=form.lines.findIndex(item=>item.key===line.key);
            return <div className="salary-secondary-line-row" key={line.key}>
              <label><span>Pay component</span><select value={line.pay_component_id} onChange={event=>{
                const component=components.find(item=>item.id===event.target.value);
                updateLine(line.key,{pay_component_id:event.target.value,component_code:component?.code,component_name:component?.name,component_type:component?.component_type});
              }}>
                {!components.some(item=>item.id===line.pay_component_id)&&<option value={line.pay_component_id}>{line.component_name||line.component_code||"Unavailable saved component"}</option>}
                {components.map(component=><option key={component.id} value={component.id} disabled={(Boolean(component.archived_at)||component.is_active===false)&&component.id!==line.pay_component_id}>{component.name} · {component.code}</option>)}
              </select></label>
              <label><span>Calculation</span><select value={line.calculation_method} onChange={event=>updateLine(line.key,{calculation_method:event.target.value as CalculationMethod,fixed_monthly_amount:"",percent_of_ctc:"",formula:""})}>
                {Object.entries(salaryLabels.template_calculation_method).map(([value,label])=><option key={value} value={value}>{label}</option>)}
              </select></label>
              {line.calculation_method==="fixed_monthly"&&<label><span>Monthly amount</span><input type="number" min="0" step="0.01" value={line.fixed_monthly_amount} onChange={event=>updateLine(line.key,{fixed_monthly_amount:event.target.value})}/></label>}
              {line.calculation_method==="percent_of_ctc"&&<label><span>Percent of monthly CTC</span><input type="number" min="0" max="1000" step="0.0001" value={line.percent_of_ctc} onChange={event=>updateLine(line.key,{percent_of_ctc:event.target.value})}/></label>}
              {line.calculation_method==="formula"&&<label><span>Formula</span><input value={line.formula} onChange={event=>updateLine(line.key,{formula:event.target.value})} placeholder="[basic] * 0.40"/></label>}
              <div className="salary-line-actions">
                <button type="button" className="icon-button" aria-label="Move extra line up" disabled={lineOrder===0} onClick={()=>moveLine(lineOrder,-1)}><ArrowUp size={13}/></button>
                <button type="button" className="icon-button" aria-label="Move extra line down" disabled={lineOrder===form.lines.length-1} onClick={()=>moveLine(lineOrder,1)}><ArrowDown size={13}/></button>
                <button type="button" className="icon-button danger" aria-label="Remove extra line" onClick={()=>setForm(current=>({...current,lines:current.lines.filter(item=>item.key!==line.key).map((item,i)=>({...item,display_order:i+1}))}))}><X size={14}/></button>
              </div>
            </div>;
          })}</div>
        </details>}

        <details className="salary-template-ctc">
        <summary>Annual CTC preview and monthly breakup</summary>
        <div className="salary-preview">
          <div className="salary-preview-header"><div><h3>Monthly breakup preview</h3><p>Illustrative only; no statutory deduction or take-home calculation.</p></div>
            <label><span>Annual CTC</span><div className="salary-ctc-input"><b>{form.currency_code||company?.currency_code||"INR"}</b><input type="number" min="0.01" step="0.01" value={annualCtc} onChange={event=>setAnnualCtc(event.target.value)} placeholder="Enter annual CTC"/></div></label>
          </div>
          {previewError&&<div className="salary-preview-error" role="alert">{previewError}</div>}
          {preview?<><div className="salary-preview-totals">
            <div><span>Monthly CTC</span><strong>{form.currency_code} {preview.monthly_ctc}</strong></div>
            <div><span>Monthly allocated</span><strong>{form.currency_code} {preview.total_allocated_monthly}</strong></div>
            <div><span>{preview.over_allocated?"Over CTC":"Unallocated"}</span><strong className={preview.over_allocated?"over":""}>{form.currency_code} {preview.unallocated_monthly}</strong></div>
          </div><div className="salary-preview-lines">{preview.lines.map((line,index)=><div key={`${line.component_code}-${index}`}>
            <span>{line.component_name}<small>{line.component_type.replace("_"," ")}</small></span>
            <strong>{form.currency_code} {line.monthly_amount}<small>Annual {form.currency_code} {line.annual_amount}</small></strong>
          </div>)}</div></>:<div className="salary-lines-empty">Enter an annual CTC and complete component lines to see the monthly preview.</div>}
        </div>
        </details>
        </div>
        <aside className="salary-template-rail">
          <section className="salary-template-wage-rule">
            <span className="eyebrow">TEMPLATE REVIEW</span><h3>50% wage rule</h3>
            {preview&&wageReviewReady?<><strong className={excludedShare>=50?"is-review":"is-ready"}>{excludedShare.toFixed(1)}%</strong>
              <p>{excludedShare>=50
                ?"The excluded share reaches 50% or more. Review the wage treatment before activation."
                :"of template earning lines are classified outside wages. Below 50%, so nothing is added back to wages in this preliminary check."}</p></>:
              <p>{preview?"One or more component wage classifications are not configured.":"Enter an annual CTC and complete component lines for an indicative review."}</p>}
            <small>Indicative configuration check only. Confirm the applicable statutory treatment independently.</small>
          </section>
          <section className="salary-template-after-save">
            <h3>After you save</h3>
            <p>After activation, the template is available for assignment in Add Employee.</p>
            <p>Existing templates and employee assignments are not changed.</p>
            <p>Saving does not change employee pay or locked payroll.</p>
            <Link className="salary-template-add-link" href="/payroll/salary-components/new">Missing a component? Add salary component</Link>
          </section>
        </aside>
        </div>
        {error&&<div className="hr-alert error" role="alert">{error}</div>}
        <div className="salary-editor-footer">
          <button type="button" className="secondary-button" onClick={()=>setLocation("/payroll/salary-structures")}>Cancel</button>
          <button type="submit" className="primary-button" disabled={busy||!form.company_id||
            (form.target_mode==="grade"?!form.grade_id:!form.employment_type)}><Save size={14}/>{busy?"Saving…":editing?"Save changes":"Save template"}</button>
        </div>
      </form>:!error&&<LoadingState label="Loading salary template…"/>)}
    </section>}
  </div>;
}
