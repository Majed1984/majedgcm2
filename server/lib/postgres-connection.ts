/** Keep passwords out of process arguments, command errors and operator logs. */
export function postgresConnection(raw:string) {
 const url=new URL(raw);
 if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname||!url.pathname.slice(1))throw new Error('A valid PostgreSQL connection is required.');
 const env:NodeJS.ProcessEnv={...process.env,PGHOST:url.hostname.replace(/^\[|\]$/g,''),PGPORT:url.port||'5432',PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:decodeURIComponent(url.pathname.slice(1))};
 const mapped:Record<string,string>={sslmode:'PGSSLMODE',sslcert:'PGSSLCERT',sslkey:'PGSSLKEY',sslrootcert:'PGSSLROOTCERT',connect_timeout:'PGCONNECT_TIMEOUT'};
 for(const [key,value]of url.searchParams){if(mapped[key])env[mapped[key]]=value;else if(!['schema','connection_limit','pool_timeout','pgbouncer'].includes(key))throw new Error('Unsupported PostgreSQL connection parameter.');}
 return {url,env};
}
