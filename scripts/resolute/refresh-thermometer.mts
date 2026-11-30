/** Standalone worker, not attached to the approved morning job. Disabled by default.
 * Schedule after infrastructure acceptance; clock/session checks are inside the worker.
 */
import { Pool } from 'pg';
import { refreshThermometer } from '../../lib/resolute/thermometer-runtime.ts';
import { leaseFromEnv } from '../../lib/resolute/twelve-lease.ts';
import { watchJob } from '../../lib/resolute/job-log.ts';
const env = process.env;
// The first line of every run (Nov 30: the Nov 27 run was killed at its memory limit and printed nothing); RESOLUTE_JOB_END closes it.
const job = watchJob('thermometer-refresh', 'refresh');
if (env.RESOLUTE_THERMOMETER_COLLECT_ENABLED !== '1') {
  console.log(JSON.stringify({status:'disabled'}));
} else if (!env.RESOLUTE_THERMOMETER_WRITE_DATABASE_URL || !env.TWELVE_DATA_API_KEY) {
  console.log(JSON.stringify({status:'not-configured'})); process.exitCode=1;
} else {
  const pool = new Pool({connectionString:env.RESOLUTE_THERMOMETER_WRITE_DATABASE_URL,max:1,connectionTimeoutMillis:3000,statement_timeout:60000});
  try {
    const db = await pool.connect();
    try {
    // Twelve Data (Nov 26): 14 requests of 10 symbols, leased from the monitor's allocator ('warm': members first) and paced at
    // 70 credits a minute (about two minutes), never in one burst; stopped after 7 minutes (the container's limit is 10).
    const lease = leaseFromEnv(env, { tier: 'warm', perMinute: 70, deadline: Date.now() + 420_000 });
    console.log(JSON.stringify({ ...await refreshThermometer(db,{enabled:true,apiKey:env.TWELVE_DATA_API_KEY,lease},new Date(),fetch), lease: lease.report() }));
    }
    finally { db.release(); }
  } catch (error) {
    // One clear line for every failure (Nov 30): where it stopped and a fixed code (an error name or a database code), never a message,
    // URL or key. 'connect' = the database could not be reached; 'refresh' = the snapshot was not stored.
    const cause = (error as { cause?: unknown })?.cause ?? error, stage = (error as Error)?.message === 'thermometer-refresh-failed' ? 'refresh' : 'connect';
    const code = [(cause as { code?: unknown })?.code, (cause as Error)?.name].find(v => typeof v === 'string' && /^[A-Za-z0-9_]{2,40}$/.test(v)) ?? 'unknown';
    console.error(JSON.stringify({ event: 'RESOLUTE_THERMOMETER_REFRESH', status: 'failed', stage, code })); process.exitCode=1;
  }
  finally { await pool.end(); }
}
job.end();
