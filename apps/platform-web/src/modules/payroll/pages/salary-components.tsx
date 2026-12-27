import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Archive, CirclePlus, RotateCcw } from "lucide-react";
import { ApiError, api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { percentOfGross, type PayComponent } from "./pay-component-types";
import "./payroll-component-master.css";

const basisLabel:Record<PayComponent["calculation_basis"],string>={manual:"Not configured",fixed_amount:"Fixed amount",percent_of_gross:"Percentage of gross",formula:"Formula"};
export const componentKinds:Record<string,string>={
  basic:"Fixed",dearness_allowance:"Fixed",house_rent_allowance:"Fixed",special_allowance:"Fixed",
  conveyance_allowance:"Fixed",shift_night_allowance:"Variable",overtime:"Variable",
  minimum_wage_top_up:"Auto",arrears:"Auto",commission_incentive:"Variable",statutory_bonus:"Variable",
  leave_encashment:"Variable",
};
const componentTabs=[
  {key:"earning",label:"Earnings"},
  {key:"deduction",label:"Deductions"},
  {key:"employer_contribution",label:"Employer contributions"},
  {key:"reimbursement",label:"Reimbursements"},
] as const;
type ComponentTab=typeof componentTabs[number]["key"];
const mark=(value:boolean|null)=>value===true?"✓":value===false?"–":"Not set";

export function SalaryComponentsPage(){
  const [components,setComponents]=useState<PayComponent[]>([]);
  const [templateCount,setTemplateCount]=useState<number|null>(null);
  const [tab,setTab]=useState<ComponentTab>("earning");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notEnabled,setNotEnabled]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const load=async()=>{
    try{
      const result=await api<{items:PayComponent[]}>("/hrms/payroll/setup/components");
      setComponents(result.items);
    }catch(problem){
      if(problem instanceof ApiError&&problem.code==="MODULE_NOT_ENABLED")setNotEnabled(true);
      else setError(problem instanceof Error?problem.message:"Could not load salary components.");
    }finally{setLoading(false);}
  };
  useEffect(()=>{
    void load();
    void api<{items:unknown[]}>("/hrms/payroll/setup/salary-structures")
      .then(result=>setTemplateCount(result.items.length)).catch(()=>setTemplateCount(null));
  },[]);

  const toggleArchived=async(item:PayComponent)=>{
    setBusy(true);setError("");setNotice("");
    try{
      await api(`/hrms/payroll/setup/components/${item.id}/${item.archived_at?"restore":"archive"}`,{method:"POST"});
      setNotice(item.archived_at?"Salary component restored.":"Salary component archived.");
      await load();
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not update the salary component.");}
    finally{setBusy(false);}
  };
  const shown=components.filter(item=>item.component_type===tab);

  return <div className="hrms-page">
    <PageHeading title="Salary components" description="Each component records how it is treated for wages, PF, ESI, bonus, gratuity and income tax."
      action={<div className="salary-page-actions">
        <Link className="secondary-button" href="/payroll/salary-structures">Templates{templateCount===null?"":` · ${templateCount}`}</Link>
        <Link className="primary-button" href="/payroll/salary-components/new"><CirclePlus size={15}/>Add salary component</Link>
      </div>}/>
    {error&&<div className="hr-alert error" role="alert">{error}</div>}
    {notice&&<div className="hr-alert success" role="status">{notice}</div>}
    {notEnabled?<section className="panel"><EmptyState title="Payroll is not enabled">Salary components are part of the Payroll module.</EmptyState></section>:
    <section className="panel pay-component-master-panel">
      <div className="policy-tabs pay-component-category-tabs" role="tablist" aria-label="Salary component categories">
        {componentTabs.map(({key,label})=><button key={key} type="button" role="tab" aria-selected={tab===key}
          className={tab===key?"active":""} onClick={()=>setTab(key)}>
          {label} <span>{components.filter(item=>item.component_type===key).length}</span>
        </button>)}
      </div>
      {loading?<LoadingState label="Loading salary components…"/>:
        <div className="pay-component-reference-wrap">
          {shown.length===0?<p className="pay-component-empty">No components in this category yet.</p>:
          <table className="pay-component-reference-table" aria-label="Salary component classifications">
            <thead><tr><th>Component</th><th>Calculation</th><th>Wages</th><th>PF</th><th>ESI</th><th>Bonus</th><th>Gratuity</th><th>Income tax</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{shown.map(item=><tr key={item.id} className={item.archived_at?"is-archived":""}>
              <td><strong>{item.name}</strong><small>{componentKinds[item.code]??(item.calculation_basis==="fixed_amount"?"Fixed":item.calculation_basis==="formula"?"Auto":"Variable")}{item.is_active===false?" · Inactive":""}</small>{item.archived_at&&<span className="pay-component-archived">Archived</span>}</td>
              <td>{percentOfGross(item)||item.description||basisLabel[item.calculation_basis]}</td>
              <td><span className={`pay-component-wages ${item.counts_as_wages===true?"is-wages":item.counts_as_wages===false?"is-excluded":""}`}>{item.counts_as_wages===null?"Not set":item.counts_as_wages?"Wages":"Excluded"}</span></td>
              <td>{mark(item.pf_wage)}</td><td>{mark(item.esi_wage)}</td><td>{mark(item.bonus_wage)}</td><td>{mark(item.gratuity_wage)}</td>
              <td>{item.taxable===null?"Not set":item.taxable?"Taxable":"Exempt"}</td>
              <td><div className="pay-component-row-actions">
                {busy||item.archived_at?<button type="button" className="secondary-button" disabled>Edit</button>
                  :<Link className="secondary-button" href={`/payroll/salary-components/${item.id}`}>Edit</Link>}
                <button type="button" className="icon-button" aria-label={`${item.archived_at?"Restore":"Archive"} ${item.name}`} disabled={busy} onClick={()=>void toggleArchived(item)}>{item.archived_at?<RotateCcw size={14}/>:<Archive size={14}/>}</button>
              </div></td>
            </tr>)}</tbody>
          </table>}
        </div>}
    </section>}
  </div>;
}
