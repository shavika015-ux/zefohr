import { useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { EmployeeFields } from "./employee-profile-tab-content";

type Data = Record<string, unknown>;
const words = (key: string) => key.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase()).replace(/\b(pf|esi|pt|lwf|vpf|eps|frro|coc|pan)\b/gi, (word) => word.toUpperCase());

/** Extra Add Employee fields. Renders nothing when none were saved or the viewer lacks access. */
export function EmployeeAdditionalDetails({ employeeId, embedded = false }: { employeeId: string; embedded?: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setData(null);
    setLoaded(false);
    setFailed(false);
    void api<{ saved: boolean; data: Data }>(`/hrms/core/employees/${employeeId}/details/additional_details`)
      .then((result) => { if (active) { setData(result.saved ? result.data : null); setLoaded(true); } })
      .catch(() => { if (active) { setFailed(true); setLoaded(true); } });
    return () => { active = false; };
  }, [employeeId]);
  if (!loaded) return <p role="status" className="employee-profile-category-note">Loading additional details…</p>;
  if (failed) return <p role="alert" className="employee-profile-category-note">Additional details could not be loaded.</p>;
  if (!data) return <p className="employee-profile-category-note">No additional details have been recorded.</p>;
  const { photo, ...rest } = data;
  const single = Object.entries(rest).filter(([, value]) => !Array.isArray(value) && value);
  const lists = Object.entries(rest).filter(([, value]) => Array.isArray(value) && value.length) as [string, Data[]][];
  if (embedded) return <div className="employee-additional">
    {typeof photo === "string" && photo && <img src={photo} alt="Employee photo" width={56} height={56} />}
    <EmployeeFields fields={single.map(([key, value]) => ({ label: words(key), value: String(value) }))} />
    {lists.map(([key, rows]) => <div key={key}><h4>{words(key)}</h4><ul>
      {rows.map((row, index) => <li key={index}>{Object.entries(row).map(([name, value]) => `${words(name)}: ${String(value)}`).join(" · ")}</li>)}
    </ul></div>)}
  </div>;
  return <section aria-label="Additional details" style={{ marginTop: 20 }}>
    <h3>Additional details</h3>
    {typeof photo === "string" && photo && <img src={photo} alt="Employee photo" width={90} height={90} style={{ borderRadius: "50%", objectFit: "cover" }} />}
    <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12 }}>
      {single.map(([key, value]) => <div key={key}><dt className="muted-copy">{words(key)}</dt><dd style={{ margin: 0 }}>{String(value)}</dd></div>)}
    </dl>
    {lists.map(([key, rows]) => <div key={key}><h4>{words(key)}</h4><ul>
      {rows.map((row, index) => <li key={index}>{Object.entries(row).map(([name, value]) => `${words(name)}: ${String(value)}`).join(" · ")}</li>)}
    </ul></div>)}
  </section>;
}
