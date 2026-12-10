import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, Pool } from "pg";

/** Test-only Unix-socket database. No environment database URLs or TCP access. */
export async function localPostgres(){
  const root=await mkdtemp(join(tmpdir(),"zefohr-masters-"));const data=join(root,"data");
  const options={host:root,port:55442,database:"postgres",user:"test_admin"};
  const admin=new Client(options);const pool=new Pool({...options,max:4});
  let connected=false,started=false;
  const command=(binary:string,args:string[])=>{
    const result=spawnSync(binary,args,{encoding:"utf8",timeout:30000});
    if(result.status!==0)throw new Error(`Local PostgreSQL ${binary} failed; install PostgreSQL server tools and pgcrypto. No external database was contacted.`);
  };
  const stop=async()=>{
    await pool.end();if(connected)await admin.end();
    if(started)command("pg_ctl",["-D",data,"-m","immediate","-w","stop"]);
    await rm(root,{recursive:true,force:true});
  };
  try{
    command("initdb",["-D",data,"-A","trust","-U","test_admin","--no-locale","--encoding=UTF8"]);
    command("pg_ctl",["-D",data,"-l",join(root,"postgres.log"),"-o",`-F -h '' -k '${root}' -p 55442`,"-w","start"]);started=true;
    await admin.connect();connected=true;
    await admin.query("CREATE ROLE zefohr_trial_app NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT");
    const directory=new URL("../tenant-migrations/",import.meta.url);
    for(const file of (await readdir(directory)).filter(file=>/^\d{3}_.+\.sql$/.test(file)).sort())
      await admin.query(await readFile(new URL(file,directory),"utf8"));
    // Reapply newest controls to verify idempotence without resetting records.
    await admin.query(await readFile(new URL("014_hrms_master_controls.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("015_hrms_organisation_references.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("016_hrms_departments_cost_centers.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("016_hrms_departments_cost_centers.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("017_hrms_designation_extensions.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("017_hrms_designation_extensions.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("018_hrms_locations_reporting.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("018_hrms_locations_reporting.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("019_hrms_recruitment.sql",directory),"utf8"));
    await admin.query(await readFile(new URL("019_hrms_recruitment.sql",directory),"utf8"));
    await admin.query(`GRANT SELECT,INSERT,UPDATE ON core_legal_entities TO zefohr_trial_app;
      GRANT SELECT,INSERT,UPDATE,DELETE ON core_departments TO zefohr_trial_app;
      GRANT SELECT,INSERT,UPDATE ON core_employees TO zefohr_trial_app;
      GRANT SELECT,INSERT ON core_employment_history TO zefohr_trial_app;
      GRANT SELECT,INSERT,UPDATE,DELETE ON core_designations TO zefohr_trial_app;
      GRANT SELECT,INSERT,UPDATE ON core_locations,core_reporting_types,core_employee_reporting_relationships TO zefohr_trial_app;
      GRANT SELECT ON core_master_action_permissions TO zefohr_trial_app;
      GRANT SELECT,INSERT ON core_master_audit,core_master_seed_claims,core_designation_catalogue_entries TO zefohr_trial_app;
      GRANT SELECT,INSERT,UPDATE ON core_business_units,core_job_families,core_grades,core_bands,core_cost_centers TO zefohr_trial_app;
      GRANT SELECT,INSERT,UPDATE ON recruitment_candidates TO zefohr_trial_app`);
    return {admin,pool,stop};
  }catch(error){await stop();throw error;}
}
