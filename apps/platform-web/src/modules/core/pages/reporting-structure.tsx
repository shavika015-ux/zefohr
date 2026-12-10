import { useEffect, useMemo, useState } from "react";
import { GitBranch, Network, RefreshCw, Search, UsersRound } from "lucide-react";
import { api } from "../../../lib/api";
import { EmptyState, LoadingState } from "../../../components/ui";
import { PageHeading } from "../../../components/workspace-layout";
import { TypedReportingRelationships } from "./typed-reporting-relationships";

type Employee = {
  id: string;
  employee_code: string;
  full_name: string;
  job_title: string | null;
  department_name: string | null;
  manager_id: string | null;
  manager_name: string | null;
  status: "active" | "on_leave" | "terminated";
};
type Page = { items: Employee[]; next_cursor: string | null };
type OrgNode = Employee & { reports: OrgNode[]; totalDirectReports: number };

const statusLabels = { active: "Active", on_leave: "On leave", terminated: "Terminated" };

async function fetchOrganization() {
  const all: Employee[] = [];
  let cursor: string | null = null;
  for (let pageNumber = 0; pageNumber < 200; pageNumber += 1) {
    const params = new URLSearchParams({ limit: "100" });
    if (cursor) params.set("cursor", cursor);
    const page = await api<Page>(`/hrms/core/employees?${params}`);
    all.push(...page.items);
    if (!page.next_cursor) return all;
    cursor = page.next_cursor;
  }
  throw new Error("The reporting structure exceeds 20,000 employees. Narrow the view from the employee directory.");
}

function buildTree(employees: Employee[]) {
  const byId = new Map(employees.map((employee) => [employee.id, employee]));
  const children = new Map<string, Employee[]>();
  const roots: Employee[] = [];
  for (const employee of employees) {
    if (employee.manager_id && byId.has(employee.manager_id)) {
      const reports = children.get(employee.manager_id) ?? [];
      reports.push(employee);
      children.set(employee.manager_id, reports);
    } else {
      roots.push(employee);
    }
  }
  const rendered = new Set<string>();
  let cycleDetected = false;
  const build = (employee: Employee, parents = new Set<string>()): OrgNode | null => {
    if (parents.has(employee.id)) {
      cycleDetected = true;
      return null;
    }
    if (rendered.has(employee.id)) return null;
    rendered.add(employee.id);
    const nextParents = new Set(parents).add(employee.id);
    const reports = (children.get(employee.id) ?? [])
      .map((report) => build(report, nextParents))
      .filter((report): report is OrgNode => report !== null);
    return { ...employee, reports, totalDirectReports: (children.get(employee.id) ?? []).length };
  };
  const tree = roots.map((employee) => build(employee)).filter((node): node is OrgNode => node !== null);
  for (const employee of employees) {
    if (!rendered.has(employee.id)) {
      const disconnected = build(employee);
      if (disconnected) tree.push(disconnected);
    }
  }
  return { tree, cycleDetected };
}

function filterTree(node: OrgNode, query: string): OrgNode | null {
  const reports = node.reports.map((report) => filterTree(report, query)).filter((item): item is OrgNode => item !== null);
  const searchable = [node.full_name, node.employee_code, node.job_title, node.department_name]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
  return !query || searchable.includes(query) || reports.length ? { ...node, reports } : null;
}

function ReportingNode({ node, depth, search }: { node: OrgNode; depth: number; search: string }) {
  return <li className="reporting-node">
    <details open={Boolean(search) || depth === 0}>
      <summary className="reporting-person">
        <span className="reporting-avatar">{node.full_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
        <span className="reporting-person-info">
          <span className="reporting-person-title"><strong>{node.full_name}</strong><span className={`reporting-status ${node.status}`}>{statusLabels[node.status]}</span></span>
          <span className="reporting-person-meta">{node.job_title || "Role not set"} · {node.department_name || "No department"}</span>
          <span className="reporting-person-code">{node.employee_code} · {node.totalDirectReports} direct {node.totalDirectReports === 1 ? "report" : "reports"}</span>
        </span>
        {node.totalDirectReports > 0 && <span className="reporting-toggle" aria-hidden="true"><GitBranch size={15} />{node.totalDirectReports}</span>}
      </summary>
      {node.reports.length > 0 && <ul className="reporting-children">
        {node.reports.map((report) => <ReportingNode key={report.id} node={report} depth={depth + 1} search={search} />)}
      </ul>}
    </details>
  </li>;
}

export function ReportingStructurePage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetchOrganization()
      .then((items) => { if (active) setEmployees(items); })
      .catch((problem) => { if (active) setError(problem instanceof Error ? problem.message : "Could not load the reporting structure."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  const { tree, cycleDetected } = useMemo(() => buildTree(employees), [employees]);
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleTree = useMemo(
    () => tree.map((node) => filterTree(node, normalizedSearch)).filter((node): node is OrgNode => node !== null),
    [tree, normalizedSearch],
  );
  const managers = useMemo(() => {
    const employeeIds = new Set(employees.map((employee) => employee.id));
    return new Set(employees.map((employee) => employee.manager_id).filter((id): id is string => Boolean(id && employeeIds.has(id)))).size;
  }, [employees]);

  return <>
    <PageHeading title="Reporting structure" description="See reporting lines and direct teams across your workspace." action={<button className="secondary-button" onClick={() => setReload((current) => current + 1)} disabled={loading}><RefreshCw size={15} />Refresh</button>} />
    {error && <div className="error-banner" role="alert">{error}<button className="secondary-button compact-button" onClick={() => setReload((current) => current + 1)}>Try again</button></div>}
    {loading ? <LoadingState label="Loading reporting structure…" /> : error ? null : employees.length === 0 ? <section className="panel"><EmptyState title="No employee reporting lines yet">Add employees and assign their managers to build the organization view.</EmptyState></section> : <>
      <div className="reporting-summary">
        <article className="panel reporting-stat"><span className="module-icon blue"><UsersRound size={18} /></span><div><strong>{employees.length}</strong><span>Employees</span></div></article>
        <article className="panel reporting-stat"><span className="module-icon violet"><Network size={18} /></span><div><strong>{managers}</strong><span>People managers</span></div></article>
        <article className="panel reporting-stat"><span className="module-icon teal"><GitBranch size={18} /></span><div><strong>{tree.length}</strong><span>Reporting groups</span></div></article>
      </div>
      {cycleDetected && <p className="error-banner" role="status">A legacy reporting cycle was found. The view stops that loop to remain readable; update the affected manager assignments.</p>}
      <div className="hr-toolbar reporting-toolbar"><label className="hr-search"><Search size={16} /><input aria-label="Search reporting structure" placeholder="Find a person, title, or department" value={search} onChange={(event) => setSearch(event.target.value)} /></label><span className="reporting-result-count">{visibleTree.length} {visibleTree.length === 1 ? "group" : "groups"}</span></div>
      {visibleTree.length ? <section className="panel reporting-panel" aria-label="Organization chart">
        <ul className="reporting-tree">{visibleTree.map((node) => <ReportingNode key={node.id} node={node} depth={0} search={normalizedSearch} />)}</ul>
      </section> : <section className="panel"><EmptyState title="No matching people">Try a different name, job title, employee ID, or department.</EmptyState></section>}
    </>}
    <TypedReportingRelationships />
  </>;
}
