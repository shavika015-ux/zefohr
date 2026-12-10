import { readdir, readFile } from "node:fs/promises";
import { pool,seed } from "./store";
import { discoverPages } from "./seo";
import pino from "pino";
const logger = pino();
const command=process.argv[2];
try {
  if(command==="migrate" || command==="setup"){
    if(process.env.REPLIT_DEPLOYMENT) throw new Error("Use Replit Publish to apply production schema changes.");
    const directory=new URL("../migrations/",import.meta.url);
    const migrations=(await readdir(directory)).filter(file=>/^\d{3}_.+\.sql$/.test(file)).sort();
    for(const migration of migrations){
      await pool.query(await readFile(new URL(migration,directory),"utf8"));
      logger.info({migration},"Database migration applied");
    }
    logger.info("Development schema ready");
  }
  if(command==="seed" || command==="setup"){
    await seed(process.argv.includes("--reset"));
    await discoverPages();
    logger.info("Content seeded without overwriting edits");
  }
} catch(error){logger.error({error},"Database setup failed");process.exitCode=1;}
finally{await pool.end();}
